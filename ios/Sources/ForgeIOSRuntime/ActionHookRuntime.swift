import Foundation
import JavaScriptCore

public enum ActionHookRuntimeError: Error, LocalizedError {
    case invalidModule
    case missingFunction(String)
    case exception(String)
    case unsupportedResult(String)

    public var errorDescription: String? {
        switch self {
        case .invalidModule:
            return "Hook module did not evaluate to an object."
        case .missingFunction(let name):
            return "Hook function '\(name)' was not found."
        case .exception(let message):
            return "Hook execution failed: \(message)"
        case .unsupportedResult(let detail):
            return "Hook returned an unsupported value: \(detail)"
        }
    }
}

public enum ActionHookRuntime {
    // All projected contexts use the same window namespace and export rules.
    static let lookupHandlerScript = #"""
            const lookupHandler=key=>{
              const ns=aliases.find(alias=>typeof key==='string' && key.startsWith(alias+'.'));
              const method=ns ? key.slice(ns.length+1) : (typeof key==='string' && !key.includes('.') ? key : null);
              if(!method || !Object.prototype.hasOwnProperty.call(module,method) || typeof module[method]!=='function')throw runtimeError('Missing action: '+key);
              const fn=module[method];
              return typeof reads==='object' && reads ? reads.tracked(fn) : fn;
            };
        """#

    // Page changes and an explicit fetch in one action share the same
    // datasource input signal on Web. Only implicit page reads can be folded.
    static let collectionActionScript = #"""
            const sameFormValue = (a,b) => {
              if (a === b) return true;
              if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
              const keys = Object.keys(a);
              return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && sameFormValue(a[k],b[k]));
            };
            const formActions = (state,ref,effects) => {
              let accepted = state.acceptedForm ?? state.form ?? {};
              const write = (payload,seed) => {
                const values = payload?.values ?? (payload?.parameters ? {} : payload) ?? {};
                state.form = Object.keys(values).length ? values : (payload?.parameters ?? {});
                if (seed) accepted = state.form;
                effects.push({kind:seed ? 'seedForm' : 'form',ref,value:state.form});
                return true;
              };
              const isFormDirty = () => !sameFormValue(accepted,state.form ?? {});
              return {
                isFormDirty, isFormNotDirty:()=>!isFormDirty(),
                setFormData:payload=>write(payload,true),
                setEditedFormData:payload=>write(payload,false),
                resetFormDirty:()=>{
                  accepted = state.form ?? {};
                  effects.push({kind:'resetFormDirty',ref,value:accepted});
                }
              };
            };
            const pendingPages = new Map();
            const collectionActions = (ref, state) => ({
              peekInput: () => state.input || {},
              getInputParameters: () => state.input?.parameters || {},
              getPage: () => state.input?.page ?? 1,
              getPageSize: () => state.pageSize,
              setInputParameters: parameters => {
                const value = parameters && typeof parameters === 'object' ? parameters : {};
                state.input = {...state.input, parameters:value};
                effects.push({kind:'input', ref, value});
                return true;
              },
              setPage: (page, options) => {
                if (!Number.isSafeInteger(page) || page < 1) throw runtimeError('A positive page number is required.');
                state.input = {...state.input, page};
                pendingPages.set(ref, {kind:'fetch', ref, page, implicitPage:true, value:{cache:options?.cache}});
              },
              fetchCollection: options => {
                const page = pendingPages.get(ref)?.page;
                pendingPages.delete(ref);
                effects.push({kind:'fetch', ref, page, value:options || {}});
                return true;
              }
            });
            const collectionEffects = () => pendingPages.size ? [...effects, ...pendingPages.values()] : effects;
        """#

    public static func invoke(
        code: String,
        functionName: String,
        props: JSONValue = .object([:]),
        snapshot: (@Sendable (String) -> JSONValue?)? = nil
    ) throws -> JSONValue? {
        guard let result = try evaluate(code: code, functionName: functionName, props: props, snapshot: snapshot) else { return nil }
        return try jsonValue(from: result)
    }

    static func installUUID(in context: JSContext) {
        let crypto: JSValue
        if let existing = context.objectForKeyedSubscript("crypto"), !existing.isUndefined, !existing.isNull {
            crypto = existing
        } else {
            guard let object = JSValue(newObjectIn: context) else { return }
            context.setObject(object, forKeyedSubscript: "crypto" as NSString)
            crypto = object
        }
        guard !crypto.hasProperty("randomUUID") else { return }
        let randomUUID: @convention(block) () -> String = { UUID().uuidString.lowercased() }
        crypto.setObject(randomUUID, forKeyedSubscript: "randomUUID" as NSString)
    }

    private static func evaluate(code: String, functionName: String, props: JSONValue,
                                 snapshot: (@Sendable (String) -> JSONValue?)?) throws -> JSValue? {
        guard let context = JSContext() else { throw ActionHookRuntimeError.invalidModule }
        installUUID(in: context)
        if let snapshot {
            let lookup: @convention(block) (String) -> Any = { ref in
                snapshot(ref).map(foundationValue(from:)) ?? NSNull()
            }
            context.setObject(lookup, forKeyedSubscript: "__forgeSnapshot" as NSString)
        }
        var capturedError: ActionHookRuntimeError?
        context.exceptionHandler = { _, exception in
            let message = exception?.toString() ?? "Unknown JavaScript error"
            capturedError = .exception(message)
        }
        context.evaluateScript(abortScript)
        guard let module = context.evaluateScript(code) else {
            throw capturedError ?? .invalidModule
        }
        if let capturedError {
            throw capturedError
        }
        let fn = resolvePropertyPath(functionName, on: module)
        guard let fn, !fn.isUndefined else {
            throw ActionHookRuntimeError.missingFunction(functionName)
        }
        let argument = JSValue(object: foundationValue(from: props), in: context)
        let result = fn.call(withArguments: argument.map { [$0] } ?? [])
        if let capturedError {
            throw capturedError
        }
        guard let result, !result.isUndefined, !result.isNull else {
            return nil
        }
        return result
    }

    private static func resolvePropertyPath(_ path: String, on root: JSValue) -> JSValue? {
        let direct = root.forProperty(path)
        if let direct, !direct.isUndefined {
            return direct
        }
        let segments = path
            .split(separator: ".")
            .map(String.init)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !segments.isEmpty else {
            return root.forProperty(path)
        }
        var current: JSValue? = root
        for segment in segments {
            current = current?.forProperty(segment)
            if current?.isUndefined != false {
                return current
            }
        }
        return current
    }

    private static func foundationValue(from value: JSONValue) -> Any {
        switch value {
        case .string(let string):
            return string
        case .number(let number):
            return number
        case .bool(let bool):
            return bool
        case .array(let values):
            return values.map(foundationValue(from:))
        case .object(let values):
            return values.mapValues(foundationValue(from:))
        case .null:
            return NSNull()
        }
    }

    private static func jsonValue(from value: JSValue) throws -> JSONValue {
        guard let object = value.toObject() else {
            return .null
        }
        return try jsonValue(fromAny: object)
    }

    private static func jsonValue(fromAny value: Any) throws -> JSONValue {
        switch value {
        case is NSNull:
            return .null
        case let string as String:
            return .string(string)
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() {
                return .bool(number.boolValue)
            }
            return .number(number.doubleValue)
        case let array as [Any]:
            return .array(try array.map(jsonValue(fromAny:)))
        case let dict as [String: Any]:
            return .object(try dict.mapValues(jsonValue(fromAny:)))
        default:
            throw ActionHookRuntimeError.unsupportedResult(String(describing: type(of: value)))
        }
    }
}

extension ActionHookRuntime {
    typealias WriteText = @Sendable (String) async throws -> Void
    typealias Reader = @Sendable (_ ref: String, _ options: [String: JSONValue]) async throws -> JSONValue

    // Only the ordinary action and success-hook entry points enable this scope.
    // Keep promises in their originating JSContext. Swift receives JSON requests,
    // never an authored callback, and invokes the module only once.
    static let readScript = #"""
        const reads=readable ? (()=>{
          let count=0, waiting=0, asynchronous=false, failure;
          const queue=[], pending=new Map(), errors=new WeakMap();
          function track(value,done){
            if(!value||typeof value.then!=='function'){done?.(value);return value;}
            asynchronous=true;
            ++waiting;
            Promise.resolve(value).then(result=>{--waiting;done?.(result)},error=>{
              --waiting;failure ||= {id:errors.get(error)??0};
            });
            return value;
          }
          function fetchRecords(ref, options={}) {
            const id=++count;
            return new Promise((resolve,reject)=>{
              const {parameters={},filter={},page,pageSize,cache,invocationId,signal}=options;
              pending.set(id,{resolve,reject,signal});
              const request={parameters,filter,page,pageSize,cache,invocationId};
              if(signal)request.abortable=true;
              queue.push({id,ref,options:request});
            });
          }
          // A timer cannot borrow an activation from its scheduling callback.
          // Only the direct call and its awaited read continuation can enqueue a write.
          let enabled=false, resume=false, used=false;
          const writeText=text=>{
            if(!enabled || used || typeof text!=='string')throw new Error('Clipboard write unavailable.');
            used=true;
            const id=++count;
            return new Promise((resolve,reject)=>{
              pending.set(id,{resolve,reject});
              queue.push({id,text});
            });
          };
          return {
            fetchRecords,
            beginWrite(){
              enabled=true;
              Object.defineProperty(globalThis,'navigator',{
                value:Object.freeze({clipboard:Object.freeze({writeText})})
              });
            },
            endWrite(value){
              enabled=false;
              resume=!!count && !!value && typeof value.then==='function' && !timers.length;
            },
            tracked:fn=>(...args)=>track(fn(...args)),
            finish:(value,output)=>{
              const directPromise=!!value&&typeof value.then==='function';
              let result, completed=false, resumed=false;
              track(value,v=>{result=v;completed=true});
              if(!asynchronous && !count)return output(result);
              return {
                next(){
                  enabled=false;
                  if(failure)return {failure};
                  if(queue.length){
                    const request=queue.shift();
                    // After a read only the still-pending caller can own a write.
                    // Detached microtasks may enqueue work before this turn drains.
                    if(resumed && completed && Object.hasOwn(request,'text'))return {cancelled:true};
                    return pending.get(request.id).signal?.aborted ? {cancelled:true} : {request};
                  }
                  if(waiting || (directPromise && !count) || pending.size)return {unsupported:true};
                  return {output:{...output(result),usedReader:count>0}};
                },
                settle({id,response,error}){
                  const deferred=pending.get(id);pending.delete(id);
                  if(!deferred)return false;
                  if(error) {
                    const reason=Object.assign(new Error(error.message),error);
                    errors.set(reason,id);deferred.reject(reason);
                  } else {
                    resumed=true;
                    enabled=resume && !used && !completed;
                    deferred.resolve(response);
                  }
                  return true;
                }
              };
            }
          };
        })() : null;
        """#

    static func invokeReading(code: String, arguments: [String: JSONValue], snapshot: @escaping @Sendable (String) -> JSONValue?,
                              read: Reader, writeText: WriteText? = nil) async throws -> JSONValue? {
        try Task.checkCancellation()
        guard let runner = try evaluate(code: code, functionName: "run", props: .object(arguments), snapshot: snapshot) else { return nil }
        guard runner.hasProperty("next") else { return try jsonValue(from: runner) }
        var remainingWrite = writeText
        var causes: [Int: Error] = [:]
        while true {
            try Task.checkCancellation()
            guard let step = runner.invokeMethod("next", withArguments: []),
                  let state = try jsonValue(from: step).objectValue else { throw ActionHookRuntimeError.invalidModule }
            if let result = state["output"] { return result }
            if state["cancelled"] == .bool(true) { throw CancellationError() }
            if let failure = state["failure"] {
                if let id = failure.objectValue?["id"]?.intValue, let error = causes[id] { throw error }
                throw ActionHookRuntimeError.exception("Asynchronous hook failed.")
            }
            guard let request = state["request"]?.objectValue, let id = request["id"]?.intValue else {
                throw ActionHookRuntimeError.unsupportedResult("An asynchronous hook must settle through a declared read.")
            }
            var settlement: [String: JSONValue] = ["id": .number(Double(id))]
            do {
                try Task.checkCancellation()
                if let text = request["text"]?.stringValue {
                    guard let write = remainingWrite else { throw ActionHookRuntimeError.unsupportedResult("Clipboard write unavailable.") }
                    remainingWrite = nil
                    try await write(text)
                    settlement["response"] = .null
                } else if let ref = request["ref"]?.stringValue, let options = request["options"]?.objectValue {
                    settlement["response"] = try await read(ref, options)
                } else {
                    throw ActionHookRuntimeError.invalidModule
                }
            } catch {
                if isForgeCancellationError(error) || Task.isCancelled { throw error }
                causes[id] = error
                let status = (error as NSError).code
                let message = request["text"] == nil ? "The datasource read failed." : "Clipboard write unavailable."
                var detail: [String:JSONValue] = ["message":.string(message)]
                if (error as NSError).domain == "Forge.DataSource.HTTP" {
                    detail["status"] = .number(Double(status))
                }
                settlement["error"] = .object(detail)
            }
            try Task.checkCancellation()
            guard runner.invokeMethod("settle", withArguments: [foundationValue(from:.object(settlement))])?.toBool() == true else {
                throw ActionHookRuntimeError.invalidModule
            }
        }
    }
}
