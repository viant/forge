package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.*

data class UIActionEffect(val kind: String, val ref: String?, val value: JsonElement)
data class UIActionProjectionResult(val effects: List<UIActionEffect>, val result: JsonElement?)

/** Snapshot-only metadata UI execution. The wrapper can describe effects but cannot access host APIs. */
object UIActionProjection {
    suspend fun invoke(
        code: String,
        functionName: String,
        namespace: String?,
        source: String,
        snapshots: JsonObject,
        windowForm: JsonObject,
        props: JsonObject,
        authorization: JsonObject = JsonObject(emptyMap()),
        readOnly: Boolean = false,
        windowKey: String? = null,
        actionNamespaces: List<String> = emptyList(),
        verification: JsonObject = JsonObject(emptyMap()),
        hookMetadata: JsonObject = JsonObject(emptyMap()),
        draftSnapshot: Boolean = false
    ): UIActionProjectionResult {
        val name = namespace?.takeIf { functionName.startsWith("$it.") }
            ?.let { functionName.removePrefix("$it.") } ?: functionName
        val wrapper = """
            (() => {
              const timers = [];
              const setTimeout = (fn, delay = 0) => {
                if (delay !== 0) throw new Error('Delayed UI action timers are unsupported');
                timers.push(fn); return timers.length;
              };
              let activeEffects = null;
              const window = {open: href => {if(activeEffects)activeEffects.push({kind:'openURL',ref:null,value:{href}});return true;}};
              const module = (
            $code
              );
              return { run: ({name, source, snapshots, windowForm, props, authorization, readOnly, windowKey, actionNamespaces, verification, hookMetadata, draftSnapshot}) => {
                const effects = [], contexts = {}; activeEffects = effects;
                const signal = (state, key, kind, ref) => {
                  const holder = {peek: () => state[key]};
                  Object.defineProperty(holder, 'value', {get: () => state[key], set: value => {state[key]=value;effects.push({kind,ref,value});}});
                  return holder;
                };
                const windowState={value:windowForm}, windowFormSignal = signal(windowState, 'value', 'windowForm', null);
                const lookupHandler = key => {
                  const ns=actionNamespaces.find(alias=>typeof key==='string' && key.startsWith(alias+'.'));
                  const method=ns && key.slice(ns.length+1);
                  if(!method || !Object.hasOwn(module,method) || typeof module[method]!=='function')throw Error('Missing action: '+key);
                  return module[method];
                };
                const configured = (operation, payload, context) => {
                  const key = payload?.key || payload?.execution?.args?.[0];
                  const fields = verification.fields;
                  const spec = fields && Object.hasOwn(fields,key) && fields[key];
                  if (!spec) return operation === 'validate' ? 'Verification is unavailable.' : undefined;
                  const receipt = verification.receipts?.[spec.state];
                  if (operation === 'output') {
                    if (!receipt || !spec.outputSource || receipt.request[spec.outputSource] !== payload.source) return;
                    if ((!receipt.hasRecord && payload.record === undefined) ||
                        (receipt.hasRecord && receipt.record === payload.record) ||
                        (typeof payload.record === 'number' && typeof receipt.record === 'string' &&
                          receipt.record.trim() && Number(receipt.record) === payload.record)) return receipt.outcome?.fieldValue;
                    return;
                  }
                  if (operation === 'validate') {
                    const values = payload?.values ?? snapshots[spec.form]?.form ?? {};
                    const requested = lookupHandler(spec.request)({form:values,context});
                    if (!requested) return '';
                    if (receipt && (receipt.hasRecord ? receipt.record : undefined) === values[spec.record] &&
                        spec.identity.every(field => requested[field] === receipt.request[field])) {
                      const outcome = receipt.outcome;
                      if (!outcome) return spec.messages.pending;
                      if (outcome.status === 'error') return outcome.errors?.join(' ') || spec.messages.invalid;
                      if (outcome.confirmationRequired && !receipt.acknowledged) return spec.messages.confirm;
                      if (['verified','warning'].includes(outcome.status) && windowState.value[spec.state+'Status'] === outcome.status) return '';
                    }
                    return spec.messages.required;
                  }
                  if (operation === 'load' || operation === 'invalidate') {
                    effects.push({kind:'configuredField',ref:context.identity.dataSourceRef,value:{operation,key}});
                    return true;
                  }
                };
                const contextFor = ref => {
                  if (!Object.prototype.hasOwnProperty.call(snapshots, ref)) return undefined;
                  if (contexts[ref]) return contexts[ref];
                  const state = snapshots[ref];
                  const ctx = {
                    identity:{dataSourceRef:ref}, Context:contextFor, authorization, metadata:{...hookMetadata,windowKey},
                    ...(actionNamespaces.length ? {lookupHandler} : {}),
                    signals:{
                      authorization:{peek:()=>authorization,get value(){return authorization;}}, control:{peek:()=>state.control,get value(){return state.control;}},
                      form:signal(state,'form','form',ref), collection:{peek:()=>state.collection||[],get value(){return state.collection||[];}},
                      selection:{peek:()=>state.selection||{},get value(){return state.selection||{};}},
                      input:{peek:()=>state.input||{},get value(){return state.input||{};}},
                      metrics:{peek:()=>state.metrics||{},get value(){return state.metrics||{};}}, windowForm:windowFormSignal
                    },
                    handlers:{
                      dataSource:{
                        getFormData:()=>state.form||{}, getCollection:()=>state.collection||[], peekFullCollection:()=>state.collection||[], getCollectionInfo:()=>state.metrics||{}, getPage:()=>state.input?.page ?? 1, getPageSize:()=>state.pageSize,
                        getSelection:()=>state.selection||{},peekSelection:()=>state.selection||{},peekInput:()=>state.input||{},getInputParameters:()=>state.input?.parameters||{},peekFilter:()=>state.input?.filter||{},peekWindowFormData:()=>windowFormSignal.peek(),
                        setFormData: payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                        setEditedFormData:payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                        setCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                        replaceCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                        setSelected:payload=>{const value=payload||{};state.selection=value;effects.push({kind:'selection',ref,value});return true;},
                        clearSelection:()=>{effects.push({kind:'resetSelection',ref,value:{}});return true;},
                        setWindowFormField:payload=>{const field=payload?.item?.dataField||payload?.item?.field||payload?.field;if(!field)return false;windowState.value={...windowState.value,[field]:payload?.value};effects.push({kind:'windowFormPatch',ref:null,value:{[field]:payload?.value}});return true;},
                        setInputParameters:value=>{state.input=value||{};effects.push({kind:'input',ref,value:state.input});return true;},
                        setFilter:value=>{effects.push({kind:'filter',ref,value:value||{}});return true;},
                        fetchCollection:options=>{effects.push({kind:'fetch',ref,value:options||{}});return true;},
                        resetSelection:()=>{effects.push({kind:'resetSelection',ref,value:{}});return true;}
                      },
                      window:{
                        validateConfiguredField:value=>configured('validate',value,ctx),
                        outputConfiguredField:value=>configured('output',value,ctx),
                        loadConfiguredField:value=>configured('load',value,ctx),
                        invalidateConfiguredField:value=>configured('invalidate',value,ctx),
                        openDialog:value=>{effects.push({kind:'openDialog',ref:null,value:value||{}});return true;},
                        closeDialog:value=>{effects.push({kind:'closeDialog',ref:null,value:value||{}});return true;},
                        openWindow:value=>{effects.push({kind:'openWindow',ref:null,value:value||{}});return true;},
                        openTarget:value=>{effects.push({kind:'openTarget',ref:null,value:value||{}});return true;}
                      }
                    }
                  };
                  contexts[ref]=ctx;return ctx;
                };
                const draftContext=()=>{
                  const state=snapshots[source]||{};
                  const values={form:props.form,input:state.input,selection:state.selection,windowForm,authorization};
                  const signals={};
                  for(const [key,value] of Object.entries(values)){
                    signals[key]={peek:()=>value,get value(){return value;},
                      set value(_){throw new Error('A draft hook cannot change a live signal.');}};
                  }
                  return {identity:{dataSourceRef:source},metadata:{windowKey},authorization,signals,lookupHandler};
                };
                const fn=module[name];if(typeof fn!=='function'||(draftSnapshot&&!Object.hasOwn(module,name)))throw new Error('Missing UI action: '+name);
                const result=fn({...props,context:draftSnapshot?draftContext():contextFor(source)});
                if(result&&typeof result.then==='function')throw new Error('Async UI actions are unsupported');
                if(draftSnapshot && result != null &&
                    (typeof result !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(result)))) {
                  throw new Error('The settlement action must return a plain form patch.');
                }
                let count=0;while(timers.length){if(++count>100)throw new Error('UI action timer limit exceeded');timers.shift()();}
                if(readOnly && effects.length)throw new Error('Command preparation must not modify window state.');
                return {effects,result:result===undefined && readOnly ? props.value : result};
              }};
            })()
        """.trimIndent()
        val envelope = ActionHookRuntime.invoke(
            wrapper,
            "run",
            JsonObject(mapOf("name" to JsonPrimitive(name), "source" to JsonPrimitive(source), "snapshots" to snapshots, "windowForm" to windowForm, "props" to props, "authorization" to authorization, "readOnly" to JsonPrimitive(readOnly), "windowKey" to (windowKey?.let(::JsonPrimitive) ?: JsonNull), "actionNamespaces" to JsonUtil.anyToElement(actionNamespaces), "verification" to verification, "hookMetadata" to hookMetadata, "draftSnapshot" to JsonPrimitive(draftSnapshot)))
        ) as? JsonObject ?: return UIActionProjectionResult(emptyList(), null)
        val effects = (envelope["effects"] as? JsonArray).orEmpty().mapNotNull { raw ->
            val obj = raw as? JsonObject ?: return@mapNotNull null
            val kind = (obj["kind"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            UIActionEffect(kind, (obj["ref"] as? JsonPrimitive)?.contentOrNull, obj["value"] ?: JsonNull)
        }
        return UIActionProjectionResult(effects, envelope["result"]?.takeUnless { it is JsonNull })
    }
}
