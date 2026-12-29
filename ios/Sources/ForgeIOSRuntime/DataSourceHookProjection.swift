import Foundation

/// Runs synchronous lifecycle hooks against a snapshot and returns ordered effects.
/// The adapter has no network access; the runtime must validate and apply effects.
public struct DataSourceHookProjectionResult: Sendable, Equatable {
    public let effects: [JSONValue]
    var usedReader = false
    public let result: JSONValue?
}

public enum DataSourceHookProjection {
    public static func invoke(code: String, function: String, namespace: String?, source: String,
                              snapshots: [String: JSONValue], collection: [[String: JSONValue]],
                              windowForm: [String: JSONValue] = [:],
                              authorization: [String: JSONValue] = [:],
                              aliases: [String] = [], snapshot: (@Sendable (String) -> JSONValue?)? = nil) throws -> DataSourceHookProjectionResult {
        try invoke(code: code, function: function, namespace: namespace, source: source, snapshots: snapshots,
                   collection: collection, windowForm: windowForm, authorization: authorization, aliases: aliases,
                   httpStatus: nil, snapshot: snapshot)
    }

    static func invoke(code: String, function: String, namespace: String?, source: String,
                       snapshots: [String: JSONValue], collection: [[String: JSONValue]],
                       windowForm: [String: JSONValue], authorization: [String: JSONValue],
                       aliases: [String], httpStatus: Int?, snapshot: (@Sendable (String) -> JSONValue?)?) throws -> DataSourceHookProjectionResult {
        var name = function
        if let namespace, name.hasPrefix(namespace + ".") { name.removeFirst(namespace.count + 1) }
        let result = try ActionHookRuntime.invoke(code: script(code), functionName: "run", props: .object([
            "name": .string(name), "source": .string(source), "snapshots": .object(snapshots),
            "httpStatus": httpStatus.map { .number(Double($0)) } ?? .null,
            "windowForm": .object(windowForm), "collection": .array(collection.map(JSONValue.object)),
            "authorization": .object(authorization), "aliases": .array((aliases.isEmpty ? [namespace].compactMap { $0 } : aliases).map(JSONValue.string))
        ]), snapshot: snapshot)
        return decode(result)
    }

    static func invokeReading(code: String, function: String, scope: MutationScope,
                              collection: [[String:JSONValue]], read: ActionHookRuntime.Reader) async throws -> DataSourceHookProjectionResult {
        let name: String
        if let namespace = scope.metadata.actionNamespace(for: function) {
            name = String(function.dropFirst(namespace.count + 1))
        } else if !function.contains(".") {
            name = function
        } else {
            throw ActionHookRuntimeError.missingFunction(function)
        }
        let result = try await ActionHookRuntime.invokeReading(code: script(code), arguments: [
            "name": .string(name), "source": .string(scope.source),
            "snapshots": .object([:]), "readable": .bool(true), "windowForm": .object(scope.windowForm),
            "collection": .array(collection.map(JSONValue.object)), "authorization": .object(scope.metadata.authorizationSnapshot),
            "windowKey": .string(scope.windowKey), "aliases": .array(scope.metadata.actionNamespaces.map(JSONValue.string))
        ], snapshot: { scope.actionState($0, includeFetchFlags: true, includeCollection: $0 != scope.source) }, read: read)
        return decode(result)
    }

    private static func script(_ code: String) -> String {
        return #"""
        (() => {
          const window = {AbortController, AbortSignal};
          const timers = [];
          const setTimeout = (fn, delay = 0) => {
            if (delay !== 0) throw new Error('Delayed lifecycle timers are unsupported');
            timers.push(fn); return timers.length;
          };
          const module = (
        """# + code + #"""
          );
          return { run: ({name, source, snapshots, collection, windowForm, authorization, windowKey, aliases, readable, httpStatus}) => {
            const runtimeError=message=>new Error(message);
        """# + ActionHookRuntime.readScript + ActionHookRuntime.lookupHandlerScript + ActionHookRuntime.collectionActionScript + #"""
            const effects = [];
            const windowFormSignal = {
              peek: () => windowForm,
              get value() { return windowForm; },
              set value(value) {
                const patch = Object.fromEntries(Object.entries(value).filter(([key, next]) => !Object.is(windowForm[key], next)));
                windowForm = value;
                if (Object.keys(patch).length) effects.push({kind:'windowFormPatch', value:patch});
              }
            };
            const contexts = Object.create(null);
            const contextFor = ref => {
              if (contexts[ref]) return contexts[ref];
              const state = Object.hasOwn(snapshots, ref) ? snapshots[ref] :
                typeof __forgeSnapshot === 'function' ? __forgeSnapshot(ref) : null;
              if (!state) return undefined;
              if (reads && ref===source) state.collection=collection;
              const read = key => ({get value() { return state[key] || {}; }, peek: () => state[key] || {}});
              const form = { peek: () => state.form || {} };
              Object.defineProperty(form, 'value', {
                get: () => state.form || {},
                set: value => { state.form = value; effects.push({kind:'form', ref, value}); }
              });
              const ctx = {
                identity: {dataSourceRef: ref},
                Context: contextFor, lookupHandler, metadata:{windowKey},
                authorization,
                signals: {form, windowForm:windowFormSignal,
                  authorization: {value: authorization, peek: () => authorization},
                  input: read('input'), control: read('control'), selection: read('selection'),
                  collection: {get value() { return state.collection || []; }, peek: () => state.collection || []}},
                handlers: {dataSource: {
                  getFormData: () => state.form || {},
                  ...formActions(state,ref,effects),
                  getCollection: () => state.collection || [],
                  peekSelection: () => state.selection || {},
                  setSelected: value => { state.selection = value || {}; effects.push({kind:'selection', ref, value:state.selection}); return true; },
                  ...collectionActions(ref, state)
                }}
              };
              if(reads){
                ctx.signals.metrics=read('metrics');
                ctx.handlers.dataSource.getCollectionInfo=()=>state.dataInfo||state.metrics||{};
                ctx.handlers.dataSource.fetchRecords=options=>reads.fetchRecords(ref,options);
                Object.defineProperty(ctx.signals.collection,'value',{
                  get:()=>state.collection||[],set:value=>{
                    if(!Array.isArray(value))throw runtimeError('An updated collection requires rows.');
                    state.collection=value;effects.push({kind:'collection',ref,value});
                  }
                });
              }
              contexts[ref] = ctx; return ctx;
            };
            const fn = module[name];
            if (!Object.hasOwn(module,name) || typeof fn !== 'function') throw new Error('Missing lifecycle hook: ' + name);
            const args = {context:contextFor(source), collection};
            if(reads) args.payload={rows:collection, dataInfo:args.context.handlers.dataSource.getCollectionInfo(),
                                    metrics:args.context.signals.metrics.peek()};
            if (httpStatus != null) args.error = {status:httpStatus};
            const result = fn(args);
            if (!reads && result && typeof result.then === 'function') throw new Error('Async lifecycle hooks are unsupported');
            let count = 0;
            while (timers.length) {
              if (++count > 100) throw new Error('Lifecycle timer limit exceeded');
              timers.shift()();
            }
            const output=value=>({effects:collectionEffects(),result:value===undefined?null:value});
            return reads ? reads.finish(result,output) : output(result);
          }};
        })()
        """#
    }

    private static func decode(_ result: JSONValue?) -> DataSourceHookProjectionResult {
        let object = result?.objectValue ?? [:]
        return DataSourceHookProjectionResult(
            effects: object["effects"]?.arrayValue ?? [], usedReader: object["usedReader"] == .bool(true),
            result: object["result"] == .null ? nil : object["result"]
        )
    }
}
