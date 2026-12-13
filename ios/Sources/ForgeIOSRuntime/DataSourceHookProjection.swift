import Foundation

/// Runs synchronous lifecycle hooks against a snapshot and returns ordered effects.
/// The adapter has no network access; the runtime must validate and apply effects.
public struct DataSourceHookProjectionResult: Sendable, Equatable {
    public let effects: [JSONValue]
    public let result: JSONValue?
}

public enum DataSourceHookProjection {
    public static func invoke(code: String, function: String, namespace: String?, source: String,
                              snapshots: [String: JSONValue], collection: [[String: JSONValue]],
                              windowForm: [String: JSONValue] = [:],
                              authorization: [String: JSONValue] = [:],
                              snapshot: (@Sendable (String) -> JSONValue?)? = nil) throws -> DataSourceHookProjectionResult {
        var name = function
        if let namespace, name.hasPrefix(namespace + ".") { name.removeFirst(namespace.count + 1) }
        let wrapper = #"""
        (() => {
          const timers = [];
          const setTimeout = (fn, delay = 0) => {
            if (delay !== 0) throw new Error('Delayed lifecycle timers are unsupported');
            timers.push(fn); return timers.length;
          };
          const module = (
        """# + code + #"""
          );
          return { run: ({name, source, snapshots, collection, windowForm, authorization}) => {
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
              const read = key => ({get value() { return state[key] || {}; }, peek: () => state[key] || {}});
              const form = { peek: () => state.form || {} };
              Object.defineProperty(form, 'value', {
                get: () => state.form || {},
                set: value => { state.form = value; effects.push({kind:'form', ref, value}); }
              });
              const ctx = {
                identity: {dataSourceRef: ref},
                Context: contextFor,
                authorization,
                signals: {form, windowForm:windowFormSignal,
                  authorization: {value: authorization, peek: () => authorization},
                  input: read('input'), control: read('control'), selection: read('selection'),
                  collection: {get value() { return state.collection || []; }, peek: () => state.collection || []}},
                handlers: {dataSource: {
                  getFormData: () => state.form || {},
                  setFormData: payload => { form.value = payload?.values ?? payload ?? {}; return true; },
                  getCollection: () => state.collection || [],
                  peekSelection: () => state.selection || {},
                  setSelected: value => { state.selection = value || {}; effects.push({kind:'selection', ref, value:state.selection}); return true; },
                  setInputParameters: value => { state.input = value; effects.push({kind:'input', ref, value}); },
                  fetchCollection: options => { effects.push({kind:'fetch', ref, value: options || {}}); }
                }}
              };
              contexts[ref] = ctx; return ctx;
            };
            const fn = module[name];
            if (typeof fn !== 'function') throw new Error('Missing lifecycle hook: ' + name);
            const result = fn({context:contextFor(source), collection});
            if (result && typeof result.then === 'function') throw new Error('Async lifecycle hooks are unsupported');
            let count = 0;
            while (timers.length) {
              if (++count > 100) throw new Error('Lifecycle timer limit exceeded');
              timers.shift()();
            }
            return {effects, result: result === undefined ? null : result};
          }};
        })()
        """#
        let result = try ActionHookRuntime.invoke(code: wrapper, functionName: "run", props: .object([
            "name": .string(name), "source": .string(source), "snapshots": .object(snapshots),
            "windowForm": .object(windowForm), "collection": .array(collection.map(JSONValue.object)),
            "authorization": .object(authorization)
        ]), snapshot: snapshot)
        let object = result?.objectValue ?? [:]
        return DataSourceHookProjectionResult(
            effects: object["effects"]?.arrayValue ?? [],
            result: object["result"] == .null ? nil : object["result"]
        )
    }
}
