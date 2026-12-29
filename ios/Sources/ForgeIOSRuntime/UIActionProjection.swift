import Foundation

public struct UIActionProjectionResult: Sendable, Equatable {
    public let effects: [JSONValue]
    var usedReader = false
    public let result: JSONValue?
    public let returnedValue: Bool
}

struct ReceiptSettlementActionError: Error {
    let message: String
}

/// Snapshot-only metadata UI execution. JavaScript can describe effects but has no host or network access.
public enum UIActionProjection {
    // Resolve the declared exports once per installed window definition. This
    // evaluates the action module, never the callback or its datasource hooks.
    static func failureExports(in metadata: WindowMetadata) -> Set<String> {
        let names = Set(metadata.dialogs.flatMap { $0.actions.compactMap { $0.mutationCommand?.failureHandler } })
        guard !names.isEmpty, let code = metadata.actions?.code else { return [] }
        let candidates = names.compactMap { handler -> JSONValue? in
            guard let namespace = metadata.actionNamespace(for: handler) else { return nil }
            return .object(["key": .string(handler), "name": .string(String(handler.dropFirst(namespace.count + 1)))])
        }
        guard !candidates.isEmpty, let exports = try? ActionHookRuntime.invoke(code: script(code),
            functionName: "exports", props: .array(candidates))?.arrayValue else { return [] }
        return Set(exports.compactMap(\.stringValue))
    }

    public static func invoke(code: String, function: String, namespace: String?, source: String,
                              snapshots: [String: JSONValue], windowForm: [String: JSONValue],
                              props: [String: JSONValue], authorization: [String: JSONValue] = [:],
                              windowKey: String = "", aliases: [String] = [], selectionPreparation: Bool = false, requirePlainPatch: Bool = false,
                              readOnlyResult: Bool = false, failureAction: Bool = false, snapshot: (@Sendable (String) -> JSONValue?)? = nil) throws -> UIActionProjectionResult {
        var name = function
        if let namespace, name.hasPrefix(namespace + ".") { name.removeFirst(namespace.count + 1) }
        let envelope = try ActionHookRuntime.invoke(code: script(code), functionName: "run", props: .object([
            "name": .string(name), "source": .string(source), "selectionPreparation": .bool(selectionPreparation), "snapshots": .object(snapshots),
            "windowForm": .object(windowForm), "props": .object(props), "requirePlainPatch": .bool(requirePlainPatch),
            "readOnlyResult": .bool(readOnlyResult), "failureAction": .bool(failureAction),
            "authorization": .object(authorization), "windowKey": .string(windowKey), "aliases": .array(aliases.map(JSONValue.string))
        ]), snapshot: snapshot)?.objectValue ?? [:]
        return try decode(envelope)
    }

    static func invokeReading(code: String, function: String, namespace: String, scope: MutationScope,
                              props: [String: JSONValue], read: ActionHookRuntime.Reader,
                              writeText: ActionHookRuntime.WriteText? = nil) async throws -> UIActionProjectionResult {
        let name = String(function.dropFirst(namespace.count + 1))
        let result = try await ActionHookRuntime.invokeReading(code: script(code), arguments: [
            "name": .string(name), "source": .string(scope.source), "snapshots": .object([:]), "readable": .bool(true),
            "userWrite": .bool(writeText != nil),
            "windowForm": .object(scope.windowForm), "props": .object(props), "authorization": .object(scope.metadata.authorizationSnapshot),
            "windowKey": .string(scope.windowKey), "aliases": .array(scope.metadata.actionNamespaces.map(JSONValue.string))
        ], snapshot: { key in
            // Return a synchronous admission decision to JS. The window owner
            // rechecks against live state when the projected effect is applied.
            let prefix = "__forgeWindowReview:"
            if key.hasPrefix(prefix) {
                guard let request = try? JSONDecoder().decode(WindowReview.self, from: Data(key.dropFirst(prefix.count).utf8)),
                      let review = ReviewedDialogPresentation([request.onResult: request.reviewedScope],
                          authorization: scope.metadata.authorizationSnapshot, arguments: request.parameters ?? [:])
                else { return .bool(false) }
                return .bool(scope.admitsReviewed(request.reviewedScope, review: review))
            }
            return scope.actionSnapshot(key, includeFetchFlags: true)
        }, read: read, writeText: writeText)
        return try decode(result?.objectValue ?? [:])
    }

    private struct WindowReview: Decodable {
        let onResult: String
        let reviewedScope: [MutationReviewedScopeDef]
        let parameters: [String: JSONValue]?
    }

    private static func script(_ code: String) -> String {
        return #"""
        (() => {
          const timers=[];
          const errorPrototype=Error.prototype;
          // The receipt action can call these helpers, so distinguish their errors from authored feedback.
          let frameworkErrors;
          const runtimeError=message=>{const error=new Error(message);frameworkErrors?.add(error);return error;};
          const setTimeout=(fn,delay=0)=>{if(delay!==0)throw runtimeError('Delayed UI action timers are unsupported');timers.push(fn);return timers.length;};
          let activeEffects=null;
          const window={AbortController,AbortSignal,crypto:globalThis.crypto,get navigator(){return globalThis.navigator;},open:href=>{if(activeEffects)activeEffects.push({kind:'openURL',ref:null,value:{href}});return true;}};
          const module=(
        """# + code + #"""
          );
          const ownAction=name=>Object.hasOwn(module,name) && typeof module[name]==='function';
          return {exports:items=>items.filter(item=>ownAction(item.name)).map(item=>item.key),
          run:({name,source,snapshots,windowForm,props,authorization,aliases,windowKey,readable,userWrite,selectionPreparation,requirePlainPatch,readOnlyResult,failureAction})=>{
            const effects=[],contexts=Object.create(null);activeEffects=effects;
            const signal=(state,key,kind,ref)=>{const holder={peek:()=>state[key]};Object.defineProperty(holder,'value',{get:()=>state[key],set:value=>{state[key]=value;effects.push({kind,ref,value});}});return holder;};
            const windowState={value:windowForm},windowFormSignal=signal(windowState,'value','windowForm',null);
        """# + ActionHookRuntime.readScript + ActionHookRuntime.lookupHandlerScript + ActionHookRuntime.collectionActionScript + #"""
            const preparationContext=()=>{
              const signals={};
              for(const key of ['form','input','selection','authorization','windowForm']){
                let value,captured=false;
                const read=()=>{if(!captured){value=__forgeSnapshot(key);captured=true;}return value;};
                signals[key]={peek:read,get value(){return read();},set value(_){throw runtimeError('Selection preparation cannot change a live signal.');}};
              }
              return {identity:{dataSourceRef:source},metadata:{windowKey},signals,lookupHandler,get authorization(){return signals.authorization.peek();}};
            };
            const verificationSpecs=Object.create(null);
            const verificationSpec=key=>{
              if(typeof key!=='string' || typeof __forgeSnapshot!=='function')return null;
              if(!Object.hasOwn(verificationSpecs,key))verificationSpecs[key]=__forgeSnapshot('__forgeVerification:'+key);
              return verificationSpecs[key];
            };
            const verificationJSONEqual=(left,right)=>{
              if(left===right)return true;
              if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
              const keys=Object.keys(left);
              return keys.length===Object.keys(right).length&&keys.every(key=>Object.hasOwn(right,key)&&verificationJSONEqual(left[key],right[key]));
            };
            const verificationTupleEqual=(identity,left,right)=>identity.every(field=>
              Object.hasOwn(left,field)===Object.hasOwn(right,field)&&verificationJSONEqual(left[field],right[field]));
            const validVerificationGroup=(identity,requests)=>Array.isArray(requests)&&requests.every((request,index)=>
              request&&typeof request==='object'&&!Array.isArray(request)&&
              identity.some(field=>Object.hasOwn(request,field)&&request[field]!=null&&(typeof request[field]!=='string'||request[field].trim()!==''))&&
              !requests.slice(0,index).some(prior=>verificationTupleEqual(identity,prior,request)));
            const verificationRequestMatches=(spec,requested,stored)=>spec.multipleRequests===true
              ? Array.isArray(stored)&&requested.length===stored.length&&requested.every((request,index)=>
                  verificationTupleEqual(spec.identity,request,stored[index]))
              : spec.identity.every(field=>requested[field]===stored[field]);
            const verificationReceipt=(spec,context,values)=>{
              const receipt=spec.receipt;
              const request=lookupHandler(spec.request)({context,form:values});
              if(spec.multipleRequests===true){
                if(request==null || (Array.isArray(request)&&!request.length))return {applicable:false};
                if(!validVerificationGroup(spec.identity,request))return {invalid:true};
              } else if(!request)return {applicable:false};
              const matches=receipt && receipt.record===values[spec.record] &&
                verificationRequestMatches(spec,request,receipt.request);
              return {applicable:true,receipt:matches?receipt:undefined};
            };
            const verificationActions={
              validateConfiguredField:({context,key,values})=>{
                const spec=verificationSpec(key);
                if(!spec)return 'Verification is unavailable.';
                const form=context.Context(spec.form)?.signals.form.peek()||{};
                const current=verificationReceipt(spec,context,form);
                const candidate=values===undefined?current:verificationReceipt(spec,context,values);
                if(candidate.invalid)return spec.messages.invalid||spec.messages.required||'Verification is unavailable.';
                if(!candidate.applicable)return '';
                const receipt=current.receipt&&candidate.receipt;
                if(!receipt)return spec.messages.required;
                if(receipt.status==='pending')return spec.messages.pending;
                if(receipt.status==='error')return receipt.errors.join(' ')||spec.messages.invalid;
                if(receipt.needsConfirmation)return spec.messages.confirm;
                if(['verified','warning'].includes(receipt.status)&&windowFormSignal.peek()[spec.state+'Status']===receipt.status)return '';
                return spec.messages.required;
              },
              outputConfiguredField:({context,key,record,source})=>{
                const spec=verificationSpec(key);
                if(!spec?.outputSource)return;
                const form=context.Context(spec.form)?.signals.form.peek()||{};
                const {receipt}=verificationReceipt(spec,context,form);
                if(receipt?.request[spec.outputSource]!==source || !receipt)return;
                if(receipt.record===record || (typeof record==='number' && typeof receipt.record==='string' && receipt.record.trim() && Number(receipt.record)===record))return receipt.output;
              }
            };
            for(const operation of ['invalidate','load']){
              const name=operation+'ConfiguredField';
              verificationActions[name]=({key})=>{
                const spec=verificationSpec(key);
                if(!spec)return false;
                delete spec.receipt;
                effects.push({kind:'configuredVerification',value:{action:'window.'+name,key}});
                return true;
              };
            }
            const openTarget=value=>{
              const target=value?.target??value;
              if(target && Object.hasOwn(target,'onResult')){
                const name=target.onResult;
                if(target.kind!=='window'||typeof target.windowKey!=='string'||!target.windowKey.trim()||
                   typeof name!=='string'||!name.includes('.')||target.awaitResult===true||target.outbound!=null)return false;
                try {
                  lookupHandler(name);
                  if(target.reviewedScope!==undefined && (!reads || !__forgeSnapshot('__forgeWindowReview:'+JSON.stringify({
                    onResult:name,reviewedScope:target.reviewedScope,parameters:target.parameters
                  }))))return false;
                } catch { return false; }
              }
              effects.push({kind:'openTarget',ref:null,value:value||{}});
              return true;
            };
            const finishWindow=(kind,value)=>{
              if(value?.windowId!=null || value?.windowID!=null)return false;
              effects.push({kind,ref:null,value:value?.payload});
              return true;
            };
            const contextFor=ref=>{
              if(Object.hasOwn(contexts,ref))return contexts[ref];
              const state=Object.hasOwn(snapshots,ref)?snapshots[ref]:typeof __forgeSnapshot==='function'?__forgeSnapshot(ref):null;
              if(!state)return undefined;
              const ctx={identity:{dataSourceRef:ref},Context:contextFor,authorization,metadata:{windowKey},
                lookupHandler,
                signals:{authorization:{peek:()=>authorization,value:authorization},control:{peek:()=>state.control||{},value:state.control||{}},
                form:signal(state,'form','form',ref),collection:{peek:()=>state.collection||[],get value(){return state.collection||[];}},
                selection:{peek:()=>state.selection||{},get value(){return state.selection||{};}},input:{peek:()=>state.input||{},get value(){return state.input||{};}},
                metrics:{peek:()=>state.metrics||{},get value(){return state.metrics||{};}},windowForm:windowFormSignal
              },handlers:{dataSource:{
                peekFormData:()=>state.form||{},getFormData:()=>state.form||{},getCollection:()=>state.collection||[],peekFullCollection:()=>state.collection||[],getCollectionInfo:()=>state.dataInfo||state.metrics||{},
                getSelection:()=>state.selection||{},peekSelection:()=>state.selection||{},peekFilter:()=>state.input?.filter||{},peekWindowFormData:()=>windowFormSignal.peek(),
                setFormData:payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                setEditedFormData:payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                setCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                replaceCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                setSelected:payload=>{const value=payload||{};state.selection=value;effects.push({kind:'selection',ref,value});return true;},
                clearSelection:()=>{effects.push({kind:'resetSelection',ref,value:{}});return true;},
                setWindowFormField:payload=>{const field=payload?.item?.dataField||payload?.item?.field||payload?.field;if(!field)return false;windowState.value={...windowState.value,[field]:payload?.value};effects.push({kind:'windowFormPatch',ref:null,value:{[field]:payload?.value}});return true;},
                ...collectionActions(ref,state),setFilter:payload=>{
                  const explicit=payload?.filter;
                  const wrapped=explicit&&typeof explicit==='object'&&!Array.isArray(explicit);
                  const filter=wrapped?explicit:(payload||{});
                  if(wrapped)state.input={...state.input,filter,page:1};
                  effects.push({kind:'filter',ref,value:filter,resetPage:!!wrapped});return true;
                },
                resetSelection:()=>{effects.push({kind:'resetSelection',ref,value:{}});return true;}
              },window:{...verificationActions,openDialog:value=>{effects.push({kind:'openDialog',ref:null,value:value||{}});return true;},closeDialog:value=>{effects.push({kind:'closeDialog',ref:null,value:value||{}});return true;},openWindow:value=>{effects.push({kind:'openWindow',ref:null,value:value||{}});return true;},openTarget,commit:value=>finishWindow('commitWindow',value),commitWindow:value=>finishWindow('commitWindow',value),closeWindow:value=>finishWindow('closeWindow',value)}}};
              if(reads){
                ctx.handlers.dataSource.fetchRecords=options=>reads.fetchRecords(ref,options);
                ctx.signals.collection=signal(state,'collection','collection',ref);
              }
              contexts[ref]=ctx;return ctx;
            };
            const fn=module[name];if(typeof fn!=='function'||(requirePlainPatch&&!ownAction(name)))throw new Error('Missing UI action: '+name);
            if(readOnlyResult){
              frameworkErrors=new WeakSet();
              const freeze=value=>{
                if(value!==null&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}
              };
              freeze(props.result);
              if(failureAction)freeze(props.form);
            }
            const actionProps={...props,context:selectionPreparation?preparationContext():contextFor(source)};
            if(failureAction)delete actionProps.context.lookupHandler;
            let result;
            try {
              if(userWrite)reads.beginWrite();
              result=fn(actionProps);
              if(userWrite)reads.endWrite(result);
            } catch (error) {
              if(readOnlyResult && error && typeof error==='object' && Object.getPrototypeOf(error)===errorPrototype && !frameworkErrors.has(error)) {
                const message=Object.getOwnPropertyDescriptor(error,'message')?.value;
                if(typeof message==='string')return {receiptActionError:message};
              }
              throw error;
            }
            if(!reads&&result&&typeof result.then==='function')throw new Error('Async UI actions are unsupported');
            if(requirePlainPatch && result != null &&
                (typeof result !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(result)))) {
              throw new Error('The settlement action must return a plain form patch.');
            }
            let count=0;while(timers.length){if(++count>100)throw new Error('UI action timer limit exceeded');timers.shift()();}
            const output=value=>({effects:collectionEffects(),result:value===undefined?null:value,returnedValue:value!==undefined});
            return reads ? reads.finish(result,output) : output(result);
          }};
        })()
        """#
    }

    private static func decode(_ envelope: [String: JSONValue]) throws -> UIActionProjectionResult {
        if let authoredMessage = envelope["receiptActionError"]?.stringValue,
           let firstLine = authoredMessage.split(maxSplits: 1, omittingEmptySubsequences: false, whereSeparator: \.isNewline).first {
            throw ReceiptSettlementActionError(message: firstLine.trimmingCharacters(in: .whitespaces))
        }
        return UIActionProjectionResult(
            effects: envelope["effects"]?.arrayValue ?? [], usedReader: envelope["usedReader"] == .bool(true),
            result: envelope["result"] == .null ? nil : envelope["result"], returnedValue: envelope["returnedValue"]?.boolValue == true
        )
    }
}
