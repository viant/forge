package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.*

data class DataSourceLifecycleEffect(val kind: String, val ref: String?, val value: JsonElement)
data class DataSourceLifecycleProjection(val effects: List<DataSourceLifecycleEffect>, val result: JsonElement?)

internal fun projectedSelection(value: Map<*, *>): SelectionState {
    val rows = (value["selection"] as? List<*>).orEmpty().mapNotNull {
        JsonUtil.asStringMap(it).takeIf { row -> row.isNotEmpty() }
    }
    val selected = JsonUtil.asStringMap(value["selected"]).takeIf { it.isNotEmpty() } ?: rows.lastOrNull()
    return SelectionState(selected = selected, selection = rows, rowIndex = (value["rowIndex"] as? Number)?.toInt() ?: -1)
}

/** Executes synchronous metadata lifecycle hooks against snapshots and returns ordered effects. */
object DataSourceHookProjection {
    suspend fun invoke(
        code: String,
        functionName: String,
        namespace: String?,
        source: String,
        snapshots: JsonObject,
        collection: List<Map<String, Any?>>,
        windowForm: Map<String, Any?> = emptyMap(),
        authorization: Map<String, JsonElement> = emptyMap()
    ): DataSourceLifecycleProjection {
        return project(code, functionName, namespace, source, snapshots, collection, windowForm, authorization)
    }

    internal suspend fun project(
        code: String,
        functionName: String,
        namespace: String?,
        source: String,
        snapshots: JsonObject,
        collection: List<Map<String, Any?>>?,
        windowForm: Map<String, Any?> = emptyMap(),
        authorization: Map<String, JsonElement> = emptyMap(),
        reads: DataSourceRuntime.HookReads? = null,
        metadata: WindowMetadata? = reads?.metadata,
        httpStatus: Int? = null,
        dataInfo: Map<String, Any?>? = null
    ): DataSourceLifecycleProjection {
        val name = namespace?.takeIf { functionName.startsWith("$it.") }
            ?.let { functionName.removePrefix("$it.") } ?: functionName
        val wrapper = """
            (() => {
              const timers = [];
              const setTimeout = (fn, delay = 0) => {
                if (delay !== 0) throw new Error('Delayed lifecycle timers are unsupported');
                timers.push(fn); return timers.length;
              };
              const module = (
            $code
              );
              return { run: ({name, source, snapshots, collection, windowForm, authorization, declared, actionNamespaces, windowId, windowKey, httpStatus, dataInfo},records) => {
                $hookLookup
                const effects = [];
                collection ??= snapshots[source]?.collection || [];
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
                $projectedFormHandlers
                const contextFor = ref => {
                  if (!Object.hasOwn(snapshots,ref) && !(declared && Object.hasOwn(declared,ref))) return undefined;
                  if (contexts[ref]) return contexts[ref];
                  const state = Object.hasOwn(snapshots,ref) ? snapshots[ref] : declared[ref];
                  const read = key => ({get value() { return state[key] || {}; }, peek: () => state[key] || {}});
                  const form = { peek: () => state.form || {} };
                  Object.defineProperty(form, 'value', {
                    get: () => state.form || {},
                    set: value => { state.form = value; effects.push({kind:'form', ref, value}); }
                  });
                  const ctx = {
                    identity: {dataSourceRef: ref,windowId}, metadata:{windowKey},
                    Context: contextFor, lookupHandler,
                    authorization,
                    signals: {form, windowForm:windowFormSignal,
                      authorization: {value: authorization, peek: () => authorization},
                      input: read('input'), control: read('control'), selection: read('selection'),
                      collection: {get value() { return state.collection || []; }, peek: () => state.collection || [],
                        set value(rows){state.collection=rows;effects.push({kind:'collection',ref,value:rows});}}},
                    handlers: {dataSource: {
                      ...(records ? {fetchRecords:options=>records.fetch(ref,options),
                        getCollectionInfo:()=>ref===source ? dataInfo : state.metrics||{}} : {}),
                      getFormData: () => state.form || {},
                      ...formActions(state,ref,effects),
                      getCollection: () => state.collection || [],
                      peekSelection: () => state.selection || {},
                      setSelected: value => { state.selection = value || {}; effects.push({kind:'selection', ref, value:state.selection}); return true; },
                      getPage: () => state.input?.page ?? 1,
                      getInputParameters: () => state.input?.parameters || {},
                      peekInput: () => state.input || {},
                      peekFilter: () => state.input?.filter || {},
                      ...($projectedInputHandlers)(state,ref,effects)
                    }}
                  };
                  if (records) ctx.signals.metrics = read('metrics');
                  contexts[ref] = ctx; return ctx;
                };
                const fn = module[name];
                if (typeof fn !== 'function') throw new Error('Missing lifecycle hook: ' + name);
                const args = {context:contextFor(source), collection};
                if (dataInfo != null) args.payload = {rows:collection, dataInfo, metrics:args.context.signals.metrics.peek()};
                if (httpStatus != null) args.error = {status:httpStatus};
                const result = fn(args);
                if (result && typeof result.then === 'function' && !records?.started) throw new Error('Async lifecycle hooks are unsupported');
                let count = 0;
                while (timers.length) {
                  if (++count > 100) throw new Error('Lifecycle timer limit exceeded');
                  timers.shift()();
                }
                return {effects, result: result === undefined ? null : result};
              }};
            })()
        """.trimIndent()
        val result = ActionHookRuntime.invoke(
            code = wrapper,
            functionName = "run",
            props = JsonObject(
                mapOf(
                    "name" to JsonPrimitive(name),
                    "source" to JsonPrimitive(source),
                    "snapshots" to snapshots,
                    "windowForm" to JsonUtil.anyToElement(windowForm),
                    "authorization" to JsonObject(authorization),
                    "actionNamespaces" to JsonUtil.anyToElement(metadata?.actionNamespaces ?: listOfNotNull(namespace)),
                    "declared" to (metadata?.declaredActionSources ?: JsonNull),
                    "windowId" to (reads?.windowId?.let(::JsonPrimitive) ?: JsonNull),
                    "windowKey" to (metadata?.windowKey?.let(::JsonPrimitive) ?: JsonNull),
                    "httpStatus" to (httpStatus?.let(::JsonPrimitive) ?: JsonNull),
                    "dataInfo" to (dataInfo?.let(JsonUtil::anyToElement) ?: JsonNull),
                    "collection" to (collection?.let(JsonUtil::anyToElement) ?: JsonNull)
                )
            ),
            fallbackName = null, reads = reads
        ) as? JsonObject ?: return DataSourceLifecycleProjection(emptyList(), null)
        val effects = (result["effects"] as? JsonArray).orEmpty().mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            val kind = (obj["kind"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            val ref = (obj["ref"] as? JsonPrimitive)?.contentOrNull
            if (ref == null && kind != "windowFormPatch") return@mapNotNull null
            DataSourceLifecycleEffect(kind, ref, obj["value"] ?: JsonNull)
        }
        return DataSourceLifecycleProjection(effects, result["result"]?.takeUnless { it is JsonNull })
    }
}
