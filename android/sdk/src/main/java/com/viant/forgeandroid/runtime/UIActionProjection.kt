package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.*

data class UIActionEffect(val kind: String, val ref: String?, val value: JsonElement)
data class UIActionProjectionResult(val effects: List<UIActionEffect>, val result: JsonElement?)
internal class ReceiptSettlementActionError(message: String) : IllegalArgumentException(message)

internal class TableValueColumn(
    val descriptor: JsonObject, val events: List<ExecutionDef>
) {
    val executions = events.map { JsonUtil.json.encodeToJsonElement(ExecutionDef.serializer(), it) }
}

internal class TableValueFailure(val values: Map<Int, Map<String, Any?>>, val failedColumns: Set<String>) :
    IllegalArgumentException("A table value handler failed.")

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
        draftSnapshot: Boolean = false,
        readOnlyResult: Boolean = false
    ): UIActionProjectionResult {
        return project(code, functionName, namespace, source, snapshots, windowForm, props,
            authorization, readOnly, windowKey, actionNamespaces, verification, hookMetadata, draftSnapshot, readOnlyResult)
    }

    internal suspend fun project(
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
        draftSnapshot: Boolean = false,
        readOnlyResult: Boolean = false,
        reads: DataSourceRuntime.HookReads? = null,
        failureSnapshot: Boolean = false
    ): UIActionProjectionResult {
        val name = namespace?.takeIf { functionName.startsWith("$it.") }
            ?.let { functionName.removePrefix("$it.") } ?: functionName
        val wrapper = wrapper(code)
        val envelope = ActionHookRuntime.invoke(
            wrapper,
            "run",
            JsonObject(mapOf("name" to JsonPrimitive(name), "source" to JsonPrimitive(source), "snapshots" to snapshots, "windowForm" to windowForm, "props" to props, "authorization" to authorization, "readOnly" to JsonPrimitive(readOnly), "windowKey" to (windowKey?.let(::JsonPrimitive) ?: JsonNull), "actionNamespaces" to JsonUtil.anyToElement(actionNamespaces), "verification" to verification, "hookMetadata" to hookMetadata, "draftSnapshot" to JsonPrimitive(draftSnapshot), "readOnlyResult" to JsonPrimitive(readOnlyResult), "failureSnapshot" to JsonPrimitive(failureSnapshot),
                "declared" to (reads?.metadata?.declaredActionSources ?: JsonNull),
                "windowId" to (reads?.windowId?.let(::JsonPrimitive) ?: JsonNull))),
            fallbackName = null, reads = reads
        ) as? JsonObject ?: return UIActionProjectionResult(emptyList(), null)
        if (readOnlyResult) (envelope["receiptActionError"] as? JsonPrimitive)?.contentOrNull?.let {
            throw ReceiptSettlementActionError(it)
        }
        val effects = (envelope["effects"] as? JsonArray).orEmpty().mapNotNull { raw ->
            val obj = raw as? JsonObject ?: return@mapNotNull null
            val kind = (obj["kind"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            UIActionEffect(kind, (obj["ref"] as? JsonPrimitive)?.contentOrNull, obj["value"] ?: JsonNull)
        }
        return UIActionProjectionResult(effects, envelope["result"]?.takeUnless { it is JsonNull })
    }

    internal suspend fun displayValues(
        code: String, metadata: WindowMetadata, source: DataSourceContext,
        snapshots: JsonObject, windowForm: Map<String, Any?>, columns: JsonObject,
        rows: List<Map<String, Any?>>
    ): Map<Int, Map<String, Any?>> {
        val display = buildJsonObject {
            put("windowId", source.window.windowId)
            put("sourcePrefix", source.window.identity.dataSourceId(""))
            put("namespace", metadata.namespace.orEmpty())
            put("declared", metadata.declaredActionSources)
            put("columns", columns)
            if (rows !== source.collection.peek()) put("rows", JsonUtil.anyToElement(rows))
            put("values", JsonObject(columns.keys.associateWith { key ->
                JsonArray(rows.map { JsonUtil.anyToElement(SelectorUtil.resolve(it, key)) })
            }))
        }
        val result = ActionHookRuntime.invoke(wrapper(code), "run", buildJsonObject {
            put("display", display)
            put("source", source.dataSourceRef)
            put("snapshots", snapshots)
            put("windowForm", JsonUtil.anyToElement(windowForm))
            put("authorization", JsonObject(metadata.authorizationSnapshot))
            put("windowKey", metadata.windowKey)
            put("actionNamespaces", JsonUtil.anyToElement(metadata.actionNamespaces))
        }) as? JsonObject ?: error("Missing display values.")
        val projected = result.getValue("values").jsonArray
        check(projected.size == rows.size) { "Incomplete display values." }
        val values = buildMap {
            projected.forEachIndexed { index, row ->
                if (row.jsonObject.isNotEmpty()) put(index, row.jsonObject.mapValues { JsonUtil.elementToAny(it.value) })
            }
        }
        val failures = result.getValue("failures").jsonArray
        if (failures.isNotEmpty()) throw TableValueFailure(values, failures.map { it.jsonPrimitive.content }.toSet())
        return values
    }

    private fun wrapper(code: String) = """
            (() => {
              const timers = [];
              const setTimeout = (fn, delay = 0) => {
                if (delay !== 0) throw new Error('Delayed UI action timers are unsupported');
                timers.push(fn); return timers.length;
              };
              let activeEffects = null;
              const window = {crypto, navigator, AbortController, AbortSignal, open: href => {if(activeEffects)activeEffects.push({kind:'openURL',ref:null,value:{href}});return true;}};
              const module = (
            $code
              );
              return { run: ({name, source, snapshots, windowForm, props, authorization, readOnly, windowKey, actionNamespaces, verification, hookMetadata, draftSnapshot, readOnlyResult, failureSnapshot, display, declared, windowId},records) => {
                const effects = [], contexts = Object.create(null); activeEffects = effects;
                const signal = (state, key, kind, ref) => {
                  const holder = {peek: () => state[key]};
                  Object.defineProperty(holder, 'value', {configurable:!!display, get: () => state[key], set: value => {state[key]=value;effects.push({kind,ref,value});}});
                  return holder;
                };
                const windowState={value:windowForm}, windowFormSignal = signal(windowState, 'value', 'windowForm', null);
                $hookLookup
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
                const configured = (operation, payload, context) => {
                  const key = payload?.key || payload?.execution?.args?.[0];
                  const fields = verification.fields;
                  const spec = fields && Object.hasOwn(fields,key) && fields[key];
                  if (!spec || (spec.multipleRequests===true && (!spec.identity?.length || spec.resultField!=null || spec.outputSource!=null))) {
                    return operation === 'validate' ? 'Verification is unavailable.' : undefined;
                  }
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
                    const form = snapshots[spec.form]?.form ?? {};
                    const values = payload?.values ?? form;
                    const adapt = lookupHandler(spec.request);
                    const requested = adapt({form:values,context});
                    const grouped = spec.multipleRequests===true;
                    if (grouped) {
                      if (requested==null || (Array.isArray(requested)&&!requested.length)) return '';
                      if (!validVerificationGroup(spec.identity,requested)) return spec.messages.invalid||spec.messages.required||'Verification is unavailable.';
                    } else if (!requested) return '';
                    const matches = (draft,request) => receipt && (receipt.hasRecord ? receipt.record : undefined) === draft[spec.record] &&
                      verificationRequestMatches(spec,request,receipt.request);
                    const liveRequest = grouped && values!==form ? adapt({form,context}) : requested;
                    if (matches(values,requested) &&
                        (!grouped || (validVerificationGroup(spec.identity,liveRequest) && matches(form,liveRequest)))) {
                      const outcome = receipt.outcome;
                      if (!outcome) return spec.messages.pending;
                      if (outcome.status === 'error') return outcome.errors?.join(' ') || spec.messages.invalid;
                      if (outcome.confirmationRequired && !receipt.acknowledged) return spec.messages.confirm;
                      if (['verified','warning'].includes(outcome.status) && windowState.value[spec.state+'Status'] === outcome.status) return '';
                    }
                    return spec.messages.required;
                  }
                  if (operation === 'load' || operation === 'invalidate') {
                    if (spec.multipleRequests===true && receipt) delete verification.receipts[spec.state];
                    effects.push({kind:'configuredField',ref:context.identity.dataSourceRef,value:{operation,key}});
                    return true;
                  }
                };
                const finishWindow = (kind,value) => {
                  if(value && (Object.hasOwn(value,'windowId') || Object.hasOwn(value,'windowID'))) return false;
                  effects.push({kind,ref:null,value:{payload:value?.payload??{}}});
                  return true;
                };
                const contextFor = ref => {
                  const available = display?.declared || declared;
                  if (!Object.hasOwn(snapshots,ref) && !(available && Object.hasOwn(available,ref))) return undefined;
                  if (contexts[ref]) return contexts[ref];
                  const state = Object.hasOwn(snapshots,ref) ? snapshots[ref] : available[ref];
                  const identity = display ? {windowId:display.windowId, dataSourceRef:ref,
                    dataSourceId:display.sourcePrefix+ref, ns:display.namespace} : {dataSourceRef:ref,windowId};
                  const ctx = {
                    identity, Context:contextFor, authorization, metadata:{...hookMetadata,windowKey},
                    ...(actionNamespaces.length ? {lookupHandler} : {}),
                    signals:{
                      authorization:{peek:()=>authorization,get value(){return authorization;}}, control:{peek:()=>state.control,get value(){return state.control;}},
                      form:signal(state,'form','form',ref), collection:{peek:()=>state.collection||[],get value(){return state.collection||[];},
                        set value(rows){state.collection=rows;effects.push({kind:'collection',ref,value:rows});}},
                      selection:{peek:()=>state.selection||{},get value(){return state.selection||{};}},
                      input:{peek:()=>state.input||{},get value(){return state.input||{};}},
                      metrics:{peek:()=>state.metrics||{},get value(){return state.metrics||{};}}, windowForm:windowFormSignal
                    },
                    handlers:{
                      dataSource:{
                        ...(records ? {fetchRecords:options=>records.fetch(ref,options)} : {}),
                        getFormData:()=>state.form||{}, getCollection:()=>state.collection||[], peekFullCollection:()=>state.collection||[], getCollectionInfo:()=>state.metrics||{}, getPage:()=>state.input?.page ?? 1, getPageSize:()=>state.pageSize,
                        getSelection:()=>state.selection||{},peekSelection:()=>state.selection||{},peekInput:()=>state.input||{},getInputParameters:()=>state.input?.parameters||{},peekFilter:()=>state.input?.filter||{},peekWindowFormData:()=>windowFormSignal.peek(),
                        setFormData: payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                        setEditedFormData:payload=>{const value=payload&&payload.values!==undefined?payload.values:payload;state.form=value||{};effects.push({kind:'form',ref,value:state.form});return true;},
                        setCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                        replaceCollection:payload=>{const value=Array.isArray(payload)?payload:(payload?.rows||[]);state.collection=value;effects.push({kind:'collection',ref,value});return true;},
                        setSelected:payload=>{const value=payload||{};state.selection=value;effects.push({kind:'selection',ref,value});return true;},
                        clearSelection:()=>{effects.push({kind:'resetSelection',ref,value:{}});return true;},
                        setWindowFormField:payload=>{const field=payload?.item?.dataField||payload?.item?.field||payload?.field;if(!field)return false;windowState.value={...windowState.value,[field]:payload?.value};effects.push({kind:'windowFormPatch',ref:null,value:{[field]:payload?.value}});return true;},
                        ...($projectedInputHandlers)(state,ref,effects),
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
                        openTarget:value=>{
                          const target=value?.target ?? value;
                          if(target && Object.hasOwn(target,'onResult')){
                            const action=target.onResult;
                            const ns=actionNamespaces.find(alias=>typeof action==='string' && action.startsWith(alias+'.'));
                            if(!ns || target.kind!=='window' || target.awaitResult===true || value?.awaitResult===true ||
                               target.outbound!=null || value?.outbound!=null ||
                               target.windowId!=null || target.windowID!=null ||
                               !Object.hasOwn(module,action.slice(ns.length+1)) ||
                               typeof module[action.slice(ns.length+1)]!=='function') return false;
                          }
                          effects.push({kind:'openTarget',ref:null,value:value||{}});return true;
                        },
                        commit:value=>finishWindow("commitWindow",value),
                        commitWindow:value=>finishWindow("commitWindow",value),
                        closeWindow:value=>finishWindow("closeWindow",value),
                        cancel:value=>finishWindow("closeWindow",value)
                      }
                    }
                  };
                  if(display) {
                    // Wrappers may carry invocation-local annotations. Protect the signal
                    // accessors and the underlying data independently of those annotations.
                    const reject = () => {throw Error('Display signals are read-only.');};
                    for (const signal of Object.values(ctx.signals)) {
                      if (!Object.getOwnPropertyDescriptor(signal,'peek')?.configurable) continue;
                      const peek = signal.peek;
                      Object.defineProperties(signal,{
                        peek:{get:()=>peek,set:reject,configurable:false},
                        value:{get:peek,set:reject,configurable:false}
                      });
                    }
                    Object.freeze(ctx.signals);
                    freeze(ctx.identity);freeze(ctx.handlers);freeze(ctx.metadata);Object.freeze(ctx);
                  }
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
                  if (failureSnapshot) {
                    freeze(values);
                    return {identity:{dataSourceRef:source},metadata:{windowKey},authorization,signals};
                  }
                  return {identity:{dataSourceRef:source},metadata:{windowKey},authorization,signals,lookupHandler};
                };
                const freeze = value => {
                  if(value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
                    Object.freeze(value);
                    for(const child of Object.values(value))freeze(child);
                  }
                };
                if(display){
                  // One isolate invocation per snapshot. Display callbacks cannot publish
                  // effects or change the inputs seen by a later cell.
                  freeze(snapshots);freeze(display);freeze(windowState);freeze(authorization);freeze(effects);
                  const context = contextFor(source);
                  const columns = [], failures = new Set();
                  for (const [key,{col,colIndex,hooks}] of Object.entries(display.columns)) {
                    try {
                      const handlers = hooks.map(({execution,parameters}) =>
                        ({execution,parameters,fn:lookupHandler(execution.handler)}));
                      columns.push({key,col,colIndex,handlers});
                    } catch { failures.add(key); }
                  }
                  const rows = display.rows || snapshots[source].collection;
                  const values = rows.map((row,rowIndex)=>{
                    const result = Object.create(null);
                    for(const {key,col,colIndex,handlers} of columns){
                      try {
                        const value = display.values[key][rowIndex];
                        let computed;
                        for(const {fn,execution,parameters} of handlers) {
                          computed = fn({context,row,rowIndex,col,colIndex,execution,parameters,value});
                          if(computed && typeof computed.then==='function')throw Error('Async display actions are unsupported');
                        }
                        if(computed !== undefined)result[key]=computed;
                      } catch { failures.add(key); }
                    }
                    return result;
                  });
                  return {values,failures:[...failures]};
                }
                const fn=module[name];if(typeof fn!=='function'||(draftSnapshot&&!Object.hasOwn(module,name)))throw new Error('Missing UI action: '+name);
                if(readOnlyResult) freeze(props.result);
                const args={...props,context:draftSnapshot?draftContext():contextFor(source)};
                let result;
                try { result=records ? records.invoke(fn,args) : fn(args); }
                catch (error) {
                  if (readOnlyResult && error instanceof Error && Object.getPrototypeOf(error)===Error.prototype && typeof error.message==='string') {
                    const message=error.message.split(/\r?\n/,1)[0].trim();
                    if (message) return {receiptActionError:message};
                  }
                  throw error;
                }
                if(result&&typeof result.then==='function'&&!records?.started)throw new Error('Async UI actions are unsupported');
                if(draftSnapshot && result != null &&
                    (typeof result !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(result)))) {
                  throw new Error('The settlement action must return a plain form patch.');
                }
                if(failureSnapshot && result != null && Object.hasOwn(result,'state') &&
                    (!result.state || ![Object.prototype,null].includes(Object.getPrototypeOf(result.state)))) {
                  throw new Error('The failure state must be a plain object.');
                }
                let count=0;while(timers.length){if(++count>100)throw new Error('UI action timer limit exceeded');timers.shift()();}
                if(readOnly && effects.length)throw new Error('Command preparation must not modify window state.');
                return {effects,result:result===undefined && readOnly ? props.value : result};
              }};
            })()
        """.trimIndent()
}
