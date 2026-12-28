import Foundation

/// Evaluates display-only column hooks without changing datasource records.
/// Callers retain the raw row for selection, navigation, and mutations.
public enum TableValueProjection {
    public static func value(
        row: [String: JSONValue],
        column: ColumnDef,
        code: String,
        namespace: String? = nil,
        actionNamespace: ((String) -> String?)? = nil
    ) throws -> JSONValue? {
        try override(row: row, column: column, code: code, namespace: namespace, actionNamespace: actionNamespace)
            ?? row[column.id ?? column.name ?? column.key ?? column.label ?? ""]
    }

    package static func override(row: [String: JSONValue], column: ColumnDef, code: String, namespace: String? = nil,
                                 actionNamespace: ((String) -> String?)? = nil) throws -> JSONValue? {
        let key = column.id ?? column.name ?? column.key ?? column.label ?? ""
        let result = try batch(rows: [row], columns: [column], code: code, scope: nil,
                               namespace: namespace, actionNamespace: actionNamespace)
        if !result.failures.isEmpty { throw ActionHookRuntimeError.exception("Column value hook failed.") }
        return result.values.first?[key]
    }

    package struct Batch: Sendable {
        package let values: [[String: JSONValue]]
        package let failures: [String]
    }

    /// One runtime snapshot and one evaluation per batch, with lazy access to
    /// declared siblings. No datasource or transport is activated by a display hook.
    package static func project(runtime: ForgeRuntime, windowID: String, source: String,
                                rows: [[String: JSONValue]], columns: [ColumnDef]) async throws -> Batch? {
        guard !Task.isCancelled, !rows.isEmpty,
              let scope = await runtime.mutationScope(windowID: windowID, source: source),
              let code = scope.metadata.actions?.code, !code.isEmpty else { return nil }
        let result = try batch(rows: rows, columns: columns, code: code, scope: scope,
                               namespace: nil, actionNamespace: nil)
        guard !Task.isCancelled, let live = await runtime.windowMetadata(id: windowID),
              live.parentReaders?.revision == scope.metadata.parentReaders?.revision,
              live.authorizationSnapshot == scope.metadata.authorizationSnapshot else { return nil }
        return result
    }

    private static func batch(rows: [[String: JSONValue]], columns: [ColumnDef], code: String, scope: MutationScope?,
                              namespace: String?, actionNamespace: ((String) -> String?)?) throws -> Batch {
        let descriptors: [JSONValue] = columns.enumerated().compactMap { index, column in
            let hooks: [JSONValue] = column.on.compactMap { event in
                guard event.event?.lowercased() == "onvalue", scope == nil || event.async != true else { return nil }
                var method = event.action
                if let prefix = actionNamespace?(method) ?? namespace, method.hasPrefix(prefix + ".") {
                    method.removeFirst(prefix.count + 1)
                }
                let parameters = event.parameters.isEmpty ? [:] : scope?.resolvedParameters(event.parameters, target: scope?.source ?? "") ?? [:]
                return .object(["name": .string(method), "handler": .string(event.action), "args": .array(event.args.map(JSONValue.string)),
                                "parameters": .object(parameters)])
            }
            guard !hooks.isEmpty else { return nil }
            var col: [String: JSONValue] = [:]
            col["id"] = column.id.map(JSONValue.string)
            col["name"] = column.name.map(JSONValue.string)
            col["key"] = column.key.map(JSONValue.string)
            col["label"] = column.label.map(JSONValue.string)
            col["type"] = column.type.map(JSONValue.string)
            return .object(["col": .object(col), "index": .number(Double(index)), "hooks": .array(hooks),
                            "key": .string(column.id ?? column.name ?? column.key ?? column.label ?? "")])
        }
        guard !descriptors.isEmpty else { return Batch(values: [], failures: []) }
        let wrapper = #"""
        (()=>{
          const module=(
        """# + code + #"""
          );
          return {run:({bound,source,windowKey,windowForm,authorization,aliases,rows,columns})=>{
            const runtimeError=message=>new Error(message);
        """# + ActionHookRuntime.lookupHandlerScript + #"""
            const freeze=value=>{
              if(value && typeof value==='object' && !Object.isFrozen(value)){
                Object.freeze(value);
                for(const child of Object.values(value))freeze(child);
              }
              return value;
            };
            // An authored helper may attach private bookkeeping to this batch's
            // wrapper. Its read accessors and deeply frozen data stay immutable.
            const signal=value=>Object.defineProperties({},{
              peek:{value:()=>value,enumerable:true},
              value:{get:()=>value,enumerable:true,set(){throw runtimeError('A display hook cannot write a signal.');}}
            });
            const contexts=Object.create(null), metadata=Object.freeze({windowKey});
            const shared={windowForm:signal(freeze(windowForm)),authorization:signal(freeze(authorization))};
            freeze(rows);
            const contextFor=ref=>{
              if(typeof ref!=='string')return undefined;
              if(Object.hasOwn(contexts,ref))return contexts[ref];
              const snapshot=__forgeSnapshot(ref);
              if(!snapshot && ref!==source)return undefined;
              const state=freeze(snapshot||{});
              const collection=ref===source?rows:state.collection;
              const signals=Object.freeze({...shared,collection:signal(collection),form:signal(state.form),input:signal(state.input),
                control:signal(state.control),selection:signal(state.selection),metrics:signal(state.metrics)});
              const dataSource=Object.freeze({
                getFormData:signals.form.peek,peekFormData:signals.form.peek,getCollection:signals.collection.peek,
                peekFullCollection:signals.collection.peek,getSelection:signals.selection.peek,peekSelection:signals.selection.peek,
                peekWindowFormData:shared.windowForm.peek,peekInput:signals.input.peek,getInputParameters:()=>state.input?.parameters,
                peekFilter:()=>state.input?.filter,getPage:()=>state.input?.page??1,getPageSize:()=>state.pageSize,
                getCollectionInfo:()=>state.dataInfo||state.metrics
              });
              return contexts[ref]=Object.freeze({identity:Object.freeze({dataSourceRef:ref}),metadata,authorization,
                signals,handlers:Object.freeze({dataSource}),lookupHandler,Context:contextFor});
            };
            const context=contextFor(source), failures=new Set();
            const prepared=[];
            for(const {col,index,key,hooks} of columns){
              try{
                const handlers=hooks.map(hook=>{
                  const fn=bound ? lookupHandler(hook.handler) : Object.hasOwn(module,hook.name)?module[hook.name]:null;
                  return {fn,parameters:freeze(hook.parameters),execution:freeze({handler:hook.handler,event:'onValue',args:hook.args})};
                });
                prepared.push({col:freeze(col),index,key,hooks:handlers});
              }catch{failures.add(key);}
            }
            const values=rows.map((row,rowIndex)=>{
              const output=Object.create(null);
              for(const {col,index,key,hooks} of prepared){
                try{
                  // Window handlers receive the same cell selection. Only the last
                  // synchronous result overrides it. Standalone callers retain chaining.
                  let value=row[key], result;
                  for(const {fn,execution,parameters} of hooks){
                    result=fn({context,row,rowIndex,col,colIndex:index,value,execution,parameters});
                    if(typeof result?.then==='function')throw runtimeError('Display hooks must be synchronous.');
                    if(!bound && result!==undefined)output[key]=value=result;
                  }
                  if(bound && result!==undefined)output[key]=result;
                }catch{delete output[key];failures.add(key);}
              }
              return output;
            });
            return {values,failures:Array.from(failures)};
          }};
        })()
        """#
        let result = try ActionHookRuntime.invoke(code: wrapper, functionName: "run", props: .object([
            "bound": .bool(scope != nil), "source": .string(scope?.source ?? ""), "windowKey": .string(scope?.windowKey ?? ""),
            "windowForm": .object(scope?.windowForm ?? [:]), "authorization": .object(scope?.metadata.authorizationSnapshot ?? [:]),
            "aliases": .array((scope?.metadata.actionNamespaces ?? []).map(JSONValue.string)),
            "rows": .array(rows.map(JSONValue.object)), "columns": .array(descriptors)
        ]), snapshot: { ref in scope?.actionState(ref, includeFetchFlags: true, includeCollection: ref != scope?.source) })
        guard let values = result?.objectValue?["values"]?.arrayValue, values.count == rows.count else {
            throw ActionHookRuntimeError.invalidModule
        }
        return Batch(values: values.map { $0.objectValue ?? [:] },
                     failures: result?.objectValue?["failures"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }
}
