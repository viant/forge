package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.booleanOrNull
import java.util.concurrent.atomic.AtomicBoolean
import java.lang.ref.WeakReference
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.WeakHashMap

class DataSourceRuntime(
    private val signals: SignalRegistry,
    private val restClient: RestClient,
    private val scope: CoroutineScope,
    private val reportRequestInspectionOnly: Boolean = false,
    private val authorizeReportRead: ((DataSourceContext, InputState) -> Boolean)? = null
) {
    data class LoaderResult(
        val rows: List<Map<String, Any?>> = emptyList(),
        val metrics: Map<String, Any?> = emptyMap(),
        val form: Map<String, Any?>? = null,
        val selection: Map<String, Any?>? = null,
        val rowIndex: Int? = null,
        val response: JsonElement? = null,
        val dataInfo: Map<String, Any?> = emptyMap()
    ) {
        internal var admittedParentInputs: JsonElement? = null
    }

    private data class PreparedCompletion(val windowId: String, val instanceRef: String, val result: CompletableDeferred<PreparedReportFetchResult>)
    private val preparedCompletions = java.util.concurrent.ConcurrentHashMap<String, PreparedCompletion>()
    private val jobs = mutableMapOf<String, Job>()
    private val registeredContexts = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.ConcurrentHashMap<String, DataSourceContext>>()
    internal fun registeredSource(windowId: String, ref: String) = registeredContexts[windowId]?.get(ref)
    fun registeredWindowContexts(windowId: String): Map<String, DataSourceContext> = registeredContexts[windowId]?.toMap().orEmpty()
    private val parameterResolver = ParameterResolver()
    private var executor: ((ExecutionDef, DataSourceContext, Map<String, Any?>) -> Unit)? = null
    @Volatile private var collectionLoader: (suspend (DataSourceContext, String?, Boolean, Map<String, Any?>?) -> LoaderResult?)? = null

    fun setExecutor(executor: (ExecutionDef, DataSourceContext, Map<String, Any?>) -> Unit) {
        this.executor = executor
    }

    fun setCollectionLoader(loader: suspend (DataSourceContext) -> LoaderResult?) {
        setRequestLoader { context, _, _, _ -> loader(context) }
    }

    internal fun setRequestLoader(loader: suspend (DataSourceContext, String?, Boolean, Map<String, Any?>?) -> LoaderResult?) {
        synchronized(parentReads) {
            collectionLoader = loader
            parentReads.clear()
        }
    }

    internal val readTransport: Any? get() = collectionLoader

    fun attach(window: WindowContext, dataSourceRef: String): DataSourceContext {
        return attachConfigured(window, dataSourceRef, dataSourceRef)
    }

    /**
     * Attaches an independently addressable request to a configured data source.
     * Report documents can reference several logical datasets backed by the same
     * service; using the logical dataset id keeps their input, rows and loading
     * state isolated without changing metadata/parameter resolution semantics.
     */
    fun attachConfigured(
        window: WindowContext,
        instanceRef: String,
        dataSourceRef: String
    ): DataSourceContext {
        return attachInternal(window, instanceRef, dataSourceRef, required = true)!!
    }

    fun attachOrNull(window: WindowContext, dataSourceRef: String): DataSourceContext? {
        return attachInternal(window, dataSourceRef, dataSourceRef, required = false)
    }

    fun attachConfiguredOrNull(
        window: WindowContext,
        instanceRef: String,
        dataSourceRef: String
    ): DataSourceContext? {
        return attachInternal(window, instanceRef, dataSourceRef, required = false)
    }

    private fun attachInternal(
        window: WindowContext,
        instanceRef: String,
        dataSourceRef: String,
        required: Boolean
    ): DataSourceContext? {
        val dsId = window.identity.dataSourceId(instanceRef)
        val dataSource = window.metadata.peek()?.dataSources?.get(dataSourceRef)
            ?: if (required) error("DataSource not found: $dataSourceRef") else return null

        val selectionMode = dataSource.selectionMode ?: "single"
        val initialSelection = if (selectionMode == "multi") SelectionState(selection = emptyList()) else SelectionState()

        val ctx = DataSourceContext(
            window = window,
            dataSourceRef = dataSourceRef,
            dataSource = dataSource,
            collection = signals.collection(dsId),
            form = signals.form(dsId),
            selection = signals.selection(dsId, initialSelection),
            input = signals.input(dsId),
            control = signals.control(dsId),
            metrics = signals.metrics(dsId),
            eventDispatcher = { execution, args -> executor?.invoke(execution, this, args) },
            selectionHook = { row, rowIndex -> applySelectionHook(this, row, rowIndex) },
            instanceRef = instanceRef,
            preparedAuthorization = { proposed ->
                val owned = window.metadata.peek()?.let { dataSourceRef in reportOwnedDataSourceRefs(it) } == true
                !owned || authorizeReportRead?.invoke(registeredContexts[window.windowId]?.get(instanceRef) ?: error("The datasource is not registered."), proposed) != false
            },
            enqueueReviewed = { source, request ->
                scope.launch { withContext(Dispatchers.IO) { fetchCollection(source, requestedInput = request) } }
            },
            preparedRegister = { id -> preparedCompletions[id] = PreparedCompletion(window.windowId, instanceRef, CompletableDeferred()) },
            preparedAwait = { id ->
                val completion = checkNotNull(preparedCompletions[id]) { "The prepared report dispatch is unavailable." }
                check(completion.windowId == window.windowId && completion.instanceRef == instanceRef) { "The prepared report dispatch belongs to another datasource." }
                try { completion.result.await() } finally { preparedCompletions.remove(id, completion) }
            }
        )
        registeredContexts.computeIfAbsent(window.windowId) { java.util.concurrent.ConcurrentHashMap() }[instanceRef] = ctx
        if (!jobs.containsKey(dsId)) {
            applyInitialParameters(ctx)
            jobs[dsId] = scope.launch(Dispatchers.IO) {
                ctx.input.flow.collectLatest { input ->
                    if (input.fetch) {
                        fetchCollection(ctx, requestedInput = input)
                    }
                }
            }
        }
        return ctx
    }

    fun detachWindow(windowId: String) {
        preparedCompletions.entries.filter { it.value.windowId == windowId }.forEach { (id, completion) ->
            preparedCompletions.remove(id, completion); completion.result.cancel(CancellationException("Report window closed."))
        }
        registeredContexts.remove(windowId)
        jobs.keys.filter { it.startsWith(windowId) }.forEach { key ->
            jobs.remove(key)?.cancel()
        }
    }

    /** Invoke the configured reader without publishing input, rows, lifecycle events, or auto-selection. */
    internal suspend fun readSelectionRows(window: WindowContext, ref: String, parameters: Map<String, Any?>, invocationId: String,
        exact: Boolean = false, current: (() -> Boolean)? = null, allowObjectResult: Boolean = false,
        mutationPreparation: Boolean = false): List<Map<String, Any?>> {
        val (request, loaded, response) = detachedRead(window, ref, parameters, invocationId, exact, current, mutationPreparation = mutationPreparation)
        val envelope = if (mutationPreparation && allowObjectResult && loaded?.rows?.isEmpty() == true) {
            loaded.response as? JsonObject
        } else null
        val rows = loaded?.rows?.takeIf { envelope == null } ?: run {
            val body = response ?: checkNotNull(envelope).mapValues { JsonUtil.elementToAny(it.value) }
            val selector = request.dataSource.selectors?.data
            val records = collectionValue(body, selector, requireRecords = true)
            require((allowObjectResult && records is Map<*, *>) || (records is List<*> && records.all { it is Map<*, *> })) {
                "The selection reader did not return records in the expected shape."
            }
            normalizeCollection(records)
        }
        return if (exact || mutationPreparation) rows else applyResourceModel(request, rows)
    }

    /** Install a detached object as an ordinary reader result without starting a second fetch. */
    internal fun publishPreparedObject(
        reader: DataSourceContext, parameters: Map<String, Any?>, rows: List<Map<String, Any?>>,
        invocationId: String, current: () -> Boolean
    ): Boolean {
        val priorInput = reader.input.peek()
        val priorControl = reader.control.peek()
        val priorRows = reader.collection.peek()
        if (priorInput.fetch || priorControl.loading || priorControl.inactive || !current()) return false
        val input = InputState(parameters = reader.snapshotCommandParameters(parameters))
        val pending = ControlState(loading = true, requestId = invocationId)
        // A detached response has no ordinary parent-read receipt. Never reuse the previous one.
        synchronized(parentReads) { parentReads.remove(reader.collection) }
        var complete = false
        try {
            reader.control.set(pending)
            if (!current() || reader.control.peek() !== pending || reader.input.peek() !== priorInput) return false
            reader.input.set(input)
            if (!current() || reader.control.peek() !== pending || reader.input.peek() != input || reader.collection.peek() !== priorRows) return false
            reader.collection.set(rows)
            if (!current() || reader.control.peek() !== pending || reader.input.peek() != input || reader.collection.peek() != rows) return false
            finishFetch(reader, rows = rows)
            complete = current() && reader.input.peek() == input && reader.collection.peek() == rows &&
                reader.control.peek() == ControlState(resolved = true, requestId = invocationId)
            return complete
        } finally {
            // Signal observers can synchronously change scope or start another read.
            if (!complete && reader.control.peek().requestId == invocationId) {
                if (reader.collection.peek() === rows) reader.collection.set(priorRows)
                if (reader.input.peek() === input) reader.input.set(priorInput)
                reader.control.update { if (it.requestId == invocationId) priorControl else it }
            }
        }
    }

    internal suspend fun readVerificationResponse(window: WindowContext, ref: String, parameters: Map<String, Any?>,
        invocationId: String, current: () -> Boolean): JsonElement {
        val (_, loaded, response) = detachedRead(window, ref, parameters, invocationId, false, current, raw = true)
        return loaded?.response ?: JsonUtil.anyToElement(response ?: mapOf("rows" to loaded?.rows.orEmpty()))
    }

    /** One hook, one live owner. Observers exist only while a declared read is outstanding. */
    internal inner class HookReads(
        private val source: DataSourceContext, val metadata: WindowMetadata,
        private val admitted: () -> Boolean = { true },
        private val clipboard: UserClipboardWrite? = null,
        private val button: ItemDef? = null,
        private val windows: WindowRuntime? = null,
        dialogId: String? = null
    ) {
        private val transport = readTransport
        private val form = source.window.windowFormSignal().peek()
        private val rows = source.collection.peek()
        private val input = source.input.peek()
        private val observedInput = input.reviewedWriter?.visibleFileInput ?: input
        private val invalid = AtomicBoolean()
        private val observers = mutableListOf<() -> Unit>()
        private val live = registeredSource(source.window.windowId, source.instanceRef) ?: source
        private val dialog = dialogId?.let { live.window.dialogSignal(it) }
        private val presentation = dialog?.peek()
        // Table cells omit the dialog ID. Snapshot presentations declared on the cell's source.
        private val origins = if (windows == null || dialog != null) null else
            metadata.dialogIdsBySource[source.dataSourceRef]?.associateWith { live.window.dialogSignal(it).peek() }
        private val originalSelection = source.selection.peek()
        private val originalForm = source.form.peek()

        fun ownsPresentation(id: String, shown: DialogState): Boolean {
            val original = if (dialog === live.window.dialogSignal(id)) presentation else origins?.get(id)
            return original === shown && current() &&
                live.selection.peek() === originalSelection && live.form.peek() === originalForm
        }

        private var watchingAbort = false
        @Volatile private var activeRead: Job? = null
        val windowId get() = live.window.windowId

        private fun invalidate() {
            invalid.set(true)
            activeRead?.cancel()
        }

        private fun observeAbort() {
            if (watchingAbort) return
            watchingAbort = true
            if (windows != null) observers += windows.observeRemoval(live.window, ::invalidate)
            if (dialog != null && presentation != null) watch(dialog, presentation)
            if (clipboard == null) watch(live.form, live.form.peek())
        }

        private fun current(): Boolean = !invalid.get() && admitted() &&
            live.window.signals.ownsMetadata(windowId, live.window.metadata) &&
            live.window.metadata.peek() === metadata && readTransport === transport &&
            live.window.windowFormSignal().peek() === form && live.collection.peek() === rows && live.input.peek() === observedInput &&
            input.refreshOwner?.invoke() != false && input.reviewedWriter?.current?.invoke() != false

        fun requireCurrent() {
            if (!current()) throw HookSuperseded()
        }

        private fun <T> watch(signal: Signal<T>, initial: T, fields: List<DashboardConditionDef>? = null) {
            observers += signal.observeChanges { value ->
                if (value !== initial && (fields == null || fields.any { it.scopedValue(value) != it.scopedValue(initial) })) {
                    invalidate()
                }
            }
        }

        private fun <T> watchFields(signal: Signal<T>, fields: List<DashboardConditionDef>) =
            watch(signal, signal.peek(), fields)

        fun close() = observers.forEach { it() }

        val canWriteText get() = clipboard != null

        private fun observeOwner() {
            if (observers.isEmpty()) {
                watch(live.window.metadata, metadata)
                watch(live.window.windowFormSignal(), form)
                watch(live.collection, rows)
                watch(live.input, observedInput)
                if (clipboard != null) {
                    watch(live.form, live.form.peek())
                    watch(live.selection, live.selection.peek())
                    // Remember intervening changes, even if access returns before the read completes.
                    for ((owner, fields) in button?.buttonFields.orEmpty()) {
                        val store = if (owner.ref.isEmpty()) owner.copy(ref = live.dataSourceRef) else owner
                        if (store.ref !in metadata.dataSources) continue
                        store.signal(live.window)?.let { watchFields(it, fields) }
                    }
                }
            }
        }

        /** The table owns the option read. No page replaces the configured reader's live rows or input. */
        suspend fun filterOptions(ref: String, bypassCache: Boolean): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
            requireCurrent()
            observeOwner()
            val reader = registeredSource(windowId, ref)?.takeIf { metadata.dataSources[ref] === it.dataSource } ?: live.window.context(ref)
            val initial = reader.input.peek()
            watch(reader.input, initial)
            val definition = reader.dataSource
            require(requestMethod(definition) in setOf("GET", "POST")) { "Filter options require a reader." }
            val paging = definition.paging
            val aggregate = paging?.aggregate == true
            val size = paging?.size ?: 0
            val limit = if (aggregate) paging?.maxPages ?: 0 else 1
            if (aggregate) {
                require(paging?.enabled == true && !definition.paginationMode.equals("client", true) &&
                    !paging.mode.equals("cursor", true)) { "Aggregate choices require page or offset paging." }
                require(size > 0 && limit > 0 && (limit - 1L) * size <= Int.MAX_VALUE) {
                    "Aggregate choices require a positive page size and bounded maxPages."
                }
            }
            val base = resolveReaderInputs(reader)
            require(parameterResolver.requiredRefreshInputsReady(definition.parameters, base)) { "Filter choice inputs are incomplete." }
            val records = mutableListOf<Map<String, Any?>>()
            val identity = if (aggregate) definition.selectionKeyFields.map { it.split('.') } else emptyList()
            val keys = mutableSetOf<List<String>>()
            for (page in 1..limit) {
                val parameters = base.toMutableMap()
                applyPaging(reader, page) { name, value -> parameters[name] = value }
                val (request, loaded, response) = detachedRead(live.window, ref, parameters, null, false, ::current,
                    recordsInput = InputState(parameters = parameters, filter = initial.filter, page = page, refreshBypassCache = bypassCache))
                val rows = loaded?.rows ?: run {
                    val data = collectionValue(checkNotNull(response), definition.selectors?.data, requireRecords = true)
                    require(data is List<*> && data.all { it is Map<*, *> }) { "Expected a list of filter choices." }
                    normalizeCollection(data)
                }
                require(!aggregate || rows.size <= size) { "Invalid aggregate page size." }
                if (identity.isNotEmpty()) for (row in rows) {
                    val key = identity.map { path ->
                        SelectorUtil.resolveParts(row, path, null)?.toString()?.takeIf(String::isNotEmpty)
                            ?: error("Missing aggregate row identity.")
                    }
                    require(keys.add(key)) { "Duplicate aggregate row identity." }
                }
                records.addAll(rows)
                if (!aggregate || rows.size < size) {
                    val modeled = applyResourceModel(request, records)
                    val result = applyNamedFetchHooks(request, applyCollectionHook(request, modeled), listOf(ref), this@HookReads)
                    requireCurrent()
                    return@withContext result
                }
            }
            error("Aggregate paging exceeded its $limit-page bound.")
        }

        suspend fun fulfill(request: JsonObject): JsonElement {
            if ("writeText" in request) {
                val text = (request["writeText"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                requireNotNull(text) { "A clipboard write requires text." }
                checkNotNull(clipboard) { "Clipboard access requires a native click." }.consume(live, text, ::requireCurrent)
                return kotlinx.serialization.json.JsonNull
            }
            currentCoroutineContext().ensureActive()
            requireCurrent()
            observeOwner()
            val ref = (request["ref"] as? JsonPrimitive)?.contentOrNull ?: error("Missing datasource reference.")
            require(ref in metadata.dataSources) { "The requested datasource is unavailable." }
            val parameters = request.getValue("parameters").jsonObject.mapValues { JsonUtil.elementToAny(it.value) }
            val filter = request.getValue("filter").jsonObject.mapValues { JsonUtil.elementToAny(it.value) }
            requireSafeParameterKeys(parameters)
            requireSafeParameterKeys(filter)
            val invocation = (request["invocationId"] as? JsonPrimitive)?.contentOrNull
            val query = InputState(parameters = parameters, filter = filter,
                page = (request["page"] as? JsonPrimitive)?.intOrNull,
                refreshBypassCache = ((request["cache"] as? JsonObject)?.get("bypassCache") as? JsonPrimitive)?.booleanOrNull == true)
            val abortable = (request["abortable"] as? JsonPrimitive)?.booleanOrNull == true
            if (abortable) observeAbort()
            val (context, loaded, response) = withContext(Dispatchers.IO) {
                // Only cancel this physical attempt. The caller still owns cleanup and the JS lease.
                if (abortable) activeRead = currentCoroutineContext()[Job]
                try {
                    detachedRead(live.window, ref, parameters, invocation, false, ::current, recordsInput = query,
                        pageSize = (request["pageSize"] as? JsonPrimitive)?.intOrNull)
                } finally {
                    activeRead = null
                }
            }
            requireCurrent()
            if (loaded != null) return JsonObject(mapOf(
                "rows" to JsonUtil.anyToElement(loaded.rows), "metrics" to JsonUtil.anyToElement(loaded.metrics),
                "dataInfo" to JsonUtil.anyToElement(loaded.dataInfo)))
            val body = checkNotNull(response)
            val records = collectionValue(body, context.dataSource.selectors?.data, requireRecords = true)
            require(records is Map<*,*> || records is List<*> && records.all { it is Map<*,*> }) {
                "The requested datasource did not return records."
            }
            val (info, metrics) = collectionMetadata(body, context.dataSource)
            return JsonObject(mapOf("rows" to JsonUtil.anyToElement(normalizeCollection(records)),
                "dataInfo" to JsonUtil.anyToElement(info),
                "metrics" to JsonUtil.anyToElement(metrics)))
        }
    }

    internal class HookSuperseded : IllegalStateException("The datasource hook no longer owns its input.")

    private data class DetachedRead(val request: DataSourceContext, val loaded: LoaderResult?, val response: Map<String, Any?>?)

    private suspend fun detachedRead(window: WindowContext, ref: String, parameters: Map<String, Any?>, invocationId: String?,
        exact: Boolean, current: (() -> Boolean)?, raw: Boolean = false, mutationPreparation: Boolean = false,
        recordsInput: InputState? = null, pageSize: Int? = null): DetachedRead {
        val detachedContext = currentCoroutineContext()
        fun requireCurrent() {
            detachedContext.ensureActive()
            if (current?.invoke() == false) {
                if (recordsInput != null) throw HookSuperseded()
                if (mutationPreparation) throw MutationPrepareReadSuperseded()
                if (raw) throw CancellationException("Verification scope was superseded.")
                error("The scoped read is no longer authorized.")
            }
        }
        requireCurrent()
        val metadata = window.metadata.peek() ?: error("Window metadata is unavailable.")
        val declared = metadata.dataSources[ref] ?: error("Scoped reader is unavailable: $ref")
        val definition = if (pageSize == null) declared else declared.copy(paging = (declared.paging ?: PagingDef()).copy(size = pageSize))
        require(ref !in reportOwnedDataSourceRefs(metadata)) { "This reader requires report admission." }
        if (mutationPreparation) {
            require(requestMethod(definition) in setOf("GET", "POST")) { "The command preparation datasource must be a reader." }
        }
        val request = DataSourceContext(window.captureRequest(window.peekWindowForm(), metadata), ref, definition,
            Signal(emptyList()), Signal(emptyMap()), Signal(SelectionState()), Signal(recordsInput ?: InputState(parameters = parameters)),
            Signal(ControlState()), Signal(emptyMap()), { _, _ -> })
        val reader = collectionLoader
        val result = if (reader != null) {
            requireCurrent()
            val receipt = reader(request, invocationId, exact || mutationPreparation || recordsInput != null, null) ?: error("The scoped reader did not acknowledge the request: $ref")
            DetachedRead(request, receipt, null)
        } else {
            val binding = buildRequest(request, suppliedInputs = parameters, detachedReadId = invocationId, exactInputs = exact,
                mutationPreparation = mutationPreparation)
                ?: error("No physical scoped reader is configured: $ref")
            val response = when {
                recordsInput != null -> restClient.requestCancellable(definition.service?.endpoint, binding.method,
                    binding.uri, binding.body, responseParser(requireRecords = true), ::requireCurrent, recordsInput.refreshBypassCache)
                mutationPreparation -> restClient.requestCancellable(definition.service?.endpoint, binding.method,
                    binding.uri, binding.body, responseParser(requireRecords = true), ::requireCurrent)
                exact || raw -> kotlinx.coroutines.runInterruptible(Dispatchers.IO) {
                    requireCurrent()
                    executeRequest(definition.service?.endpoint, binding, requireRecords = true, bypassCache = true)
                }
                else -> executeRequest(definition.service?.endpoint, binding, requireRecords = true)
            }
            DetachedRead(request, null, response)
        }
        requireCurrent()
        return result
    }

    // An ordinary successful read may qualify for parent preparation. The receipt
    // shares the installed collection signal; it never owns another copy of its rows.
    private data class ParentRead(
        val owner: WeakReference<WindowMetadata>, val actor: String, val bindings: JsonElement,
        val inputs: JsonElement? = null, val fromLoader: Boolean = false,
        val rows: WeakReference<List<Map<String, Any?>>>? = null, val settled: ControlState? = null
    ) {
        fun belongsTo(metadata: WindowMetadata?) =
            metadata != null && owner.get() === metadata && actor == JsonObject(metadata.authorizationSnapshot).toString()
    }
    private val parentReads = WeakHashMap<Signal<List<Map<String, Any?>>>, ParentRead>()

    private fun admitParentRead(live: DataSourceContext, ctx: DataSourceContext): ParentRead? {
        val metadata = ctx.window.metadata.peek() ?: return null
        if (ctx.dataSourceRef !in metadata.preparedParentReaders) return null
        val input = ctx.input.peek()
        return synchronized(parentReads) {
            parentReads.remove(live.collection)
            if (ctx.instanceRef != ctx.dataSourceRef || ctx.dataSourceRef in metadata.reportReadOwners ||
                (input.preparedDispatchId != null && input.refreshOwner == null) || input.filter.isNotEmpty() || input.page != null ||
                ctx.window.metadata.peek()?.dataSources?.get(ctx.dataSourceRef) !== ctx.dataSource) return@synchronized null
            ParentRead(WeakReference(metadata), JsonObject(metadata.authorizationSnapshot).toString(),
                JsonUtil.anyToElement(input.parameters)).also { parentReads[live.collection] = it }
        }
    }

    private fun settleParentRead(live: DataSourceContext, receipt: ParentRead?, data: List<Map<String, Any?>>,
        inputs: JsonElement?, fromLoader: Boolean) {
        if (receipt == null || inputs == null || data.size != 1) return
        synchronized(parentReads) {
            val rows = live.collection.peek()
            if (parentReads[live.collection] !== receipt || !receipt.belongsTo(live.window.metadata.peek()) ||
                !live.window.signals.ownsMetadata(live.window.windowId, live.window.metadata) || rows != data) return
            parentReads[live.collection] = receipt.copy(inputs = inputs, fromLoader = fromLoader,
                rows = WeakReference(rows), settled = live.control.peek())
        }
    }

    internal fun currentParentRows(window: WindowContext, ref: String, parameters: Map<String, Any?>): List<Map<String, Any?>>? {
        val source = registeredSource(window.windowId, ref) ?: return null
        val input = source.input.peek()
        val control = source.control.peek()
        if (control.inactive || control.loading || !control.resolved || control.error != null || input.fetch ||
            input.filter.isNotEmpty() || input.page != null) return null
        val receipt = synchronized(parentReads) { parentReads[source.collection] } ?: return null
        val rows = source.collection.peek()
        val declared = JsonUtil.anyToElement(parameters)
        if (!receipt.belongsTo(window.metadata.peek()) || control !== receipt.settled || rows !== receipt.rows?.get() ||
            receipt.inputs != declared || JsonUtil.anyToElement(input.parameters) != receipt.bindings) return null
        if (input.parameters.any { (key, value) -> declared.jsonObject[key] != JsonUtil.anyToElement(value) }) return null
        val current = if (receipt.fromLoader) resolveReaderInputs(source) else buildDatasourceFetchInputs(source)
        return rows.takeIf { receipt.inputs == JsonUtil.anyToElement(current) && synchronized(parentReads) { parentReads[source.collection] === receipt } }
    }

    private suspend fun fetchCollection(live: DataSourceContext, lifecyclePath: List<String> = emptyList(), requestedInput: InputState = live.input.peek()) {
        val ctx = live.captureRequest(requestedInput)
        val currentPath = lifecyclePath + ctx.dataSourceRef
        val commitGuard = requestedInput.preparedGuard
        val reportOwned = live.window.metadata.peek()?.let { live.dataSourceRef in reportOwnedDataSourceRefs(it) } == true
        if (reportOwned && reportRequestInspectionOnly) { failPrepared(ctx, "Debug report inspection is active."); return }
        val refreshOwner = requestedInput.refreshOwner
        val deferDraft = refreshOwner != null && requestedInput.synchronizeForm
        val retainSelection = deferDraft || (refreshOwner != null && requestedInput.retainRefreshSelection)
        val rawCommandReceipt = requestedInput.preparedDispatchId != null && requestedInput.rawCommandReceipt
        val reviewed = requestedInput.reviewedWriter.takeIf { requestedInput.preparedDispatchId != null }
        val preparationDispatch = reviewed != null && requestedInput.installReviewedInputAtDispatch
        fun publishLoading() = ctx.publishLoading(requestedInput.preparedDispatchId)
        val beginPreparation: (() -> Unit)? = if (preparationDispatch) {
            {
                checkNotNull(reviewed).begin {
                    live.installReviewedInput(requestedInput)
                    publishLoading()
                }
            }
        } else null
        var physicalRows: List<*>? = null
        var receivedResponse = false
        fun admissionCurrent() = (!reportOwned || commitGuard != null) && commitGuard?.invoke() != false &&
            refreshOwner?.invoke() != false &&
            ((commitGuard == null && refreshOwner == null) || live.input.peek().preparedDispatchId == requestedInput.preparedDispatchId) &&
            (!reportOwned || authorizeReportRead?.invoke(live, requestedInput) != false)
        fun canCommit() = admissionCurrent() && reviewed?.current?.invoke() != false
        fun admitEffects(error: Throwable? = null): Boolean {
            if (!admissionCurrent()) {
                failPrepared(ctx, "The prepared report dispatch is stale or unauthorized.")
                return false
            }
            if (reviewed == null || (error !is ReviewedWriterNotInvoked && reviewed.current())) return true
            val cause = if (!reviewed.dispatched) error as? ReviewedWriterNotInvoked ?: ReviewedWriterNotInvoked() else error
            // Preserve the original invocation's physical evidence without publishing to the replacement.
            val dispatchId = requestedInput.preparedDispatchId
            ctx.control.update { if (it.requestId == dispatchId) it.copy(loading = false, requestId = null) else it }
            val rows = physicalRows
            if (dispatchId != null) preparedCompletions[dispatchId]?.result?.complete(PreparedReportFetchResult(
                JsonUtil.anyToElement(rows.orEmpty()).jsonArray, JsonObject(emptyMap()), cause?.message, cause,
                recordsConfirmed = rows != null || (cause != null && !receivedResponse)))
            return false
        }
        fun canPublishSuccess() = admitEffects() &&
            (requestedInput.preparedDispatchId != null || live.input.peek() === requestedInput)
        fun skipRead() {
            requestedInput.preparedDispatchId?.let { id ->
                preparedCompletions[id]?.result?.complete(PreparedReportFetchResult(JsonArray(emptyList()), JsonObject(emptyMap()), null, recordsConfirmed = false))
            }
            if (requestedInput.fetch) live.input.update { current ->
                if (current === requestedInput) current.copy(fetch = false) else current
            }
        }
        if (!admitEffects()) {
            if (refreshOwner != null) skipRead()
            return
        }
        val ordinary = requestedInput.preparedDispatchId == null || refreshOwner != null
        val parameters = ctx.dataSource.parameters
        var checkedRefreshInputs: Map<String, Any?>? = null
        if (ordinary && (requestedInput.checkRefreshDependencies || parameters.any { it.required == true } || ctx.dataSource.paging != null)) {
            val resolved = resolveReaderInputs(ctx)
            if (!parameterResolver.requiredRefreshInputsReady(parameters, resolved)) {
                skipRead()
                return
            }
            checkedRefreshInputs = resolved
        }
        val parentRead = if (preparationDispatch) null else admitParentRead(live, ctx)
        if (!preparationDispatch) publishLoading()

        try {
            val loaderResult = collectionLoader?.let { loader ->
                if (beginPreparation == null) reviewed?.begin() else beginPreparation.invoke()
                loader(ctx, null, false, checkedRefreshInputs).also {
                    if (preparationDispatch) checkNotNull(it) { "The command writer did not acknowledge the request." }
                }
            }
            if (loaderResult != null) {
                if (reviewed != null) physicalRows = loaderResult.rows
                receivedResponse = true
                currentCoroutineContext().ensureActive()
                if (!admitEffects()) return
                val evidence = if (rawCommandReceipt) JsonUtil.anyToElement(loaderResult.rows).jsonArray else null
                val modeled = applyResourceModel(ctx, loaderResult.rows)
                val data = applyNamedFetchHooks(ctx, applyCollectionHook(ctx, modeled), currentPath)
                currentCoroutineContext().ensureActive()
                if (!admitEffects()) return
                ctx.collection.set(data)
                if (!deferDraft && loaderResult.form != null) {
                    ctx.seedForm(loaderResult.form)
                }
                if (!retainSelection && loaderResult.selection != null) {
                    val preparedSelection = applySelectionHook(
                        ctx,
                        loaderResult.selection,
                        loaderResult.rowIndex ?: -1
                    )
                    currentCoroutineContext().ensureActive()
                    if (!admitEffects()) return
                    ctx.selection.set(
                        SelectionState(
                            selected = preparedSelection,
                            rowIndex = loaderResult.rowIndex ?: -1
                        )
                    )
                    if (loaderResult.form == null) {
                        ctx.seedForm(preparedSelection)
                    }
                } else if (!retainSelection && ctx.dataSource.autoSelect != false && data.isNotEmpty() && ctx.peekSelection().selected == null) {
                    ctx.toggleSelection(data.first(), 0, commitGuard = { canCommit() })
                }
                currentCoroutineContext().ensureActive()
                if (!admitEffects()) return
                ctx.metrics.set(loaderResult.metrics)
                val result = mapOf("collection" to data, "dataInfo" to loaderResult.dataInfo)
                trigger(ctx, "onFetch", result, currentPath)
                publishSuccessfulFetch(ctx, result, currentPath, current = ::canPublishSuccess) {
                    finishFetch(ctx, rows = data, metrics = loaderResult.metrics, invocationEvidence = evidence)
                    if (parentRead != null && data == modeled)
                        settleParentRead(live, parentRead, data, loaderResult.admittedParentInputs, fromLoader = true)
                }
                return
            }

            val endpoint = ctx.dataSource.service?.endpoint
            var admittedInputs: JsonElement? = null
            val captureInputs: ((Map<String, Any?>) -> Unit)? = parentRead?.let {
                { values -> admittedInputs = JsonUtil.anyToElement(values) }
            }
            val request = buildRequest(ctx, suppliedInputs = checkedRefreshInputs.orEmpty(), captureInputs = captureInputs) ?: run {
                val message = when {
                    reportOwned -> "The report datasource has no physical loader."
                    requestedInput.preparedDispatchId != null && refreshOwner == null -> "The command datasource has no physical loader."
                    else -> null
                }
                finishFetch(ctx, error = message, cause = message?.let(::IllegalStateException))
                return
            }

            val requireRecords = requestedInput.requireCommandRecords && requestedInput.preparedDispatchId != null
            if (beginPreparation == null) reviewed?.begin()
            val response = executeRequest(endpoint, request, requireRecords, bypassCache = requestedInput.refreshBypassCache,
                admitTransport = beginPreparation)
            receivedResponse = true
            currentCoroutineContext().ensureActive()
            if (reviewed == null && !admitEffects()) return
            val rawRows = collectionValue(response, ctx.dataSource.selectors?.data, requireRecords)
            if (reviewed != null) {
                physicalRows = rawRows as? List<*>
                if (!admitEffects()) return
            }
            // The displayed collection may transform or filter records. A checked receipt belongs
            // to the selected physical response, before any resource model or onFetch hook.
            val evidence = if (rawCommandReceipt && rawRows is List<*>) JsonUtil.anyToElement(rawRows).jsonArray else null
            val modeled = applyResourceModel(ctx, normalizeCollection(rawRows))
            val data = applyNamedFetchHooks(ctx, applyCollectionHook(ctx, modeled), currentPath)
            currentCoroutineContext().ensureActive()
            val (dataInfo, metrics) = collectionMetadata(response, ctx.dataSource)
            if (!admitEffects()) return
            ctx.collection.set(data)
            if (!retainSelection && ctx.dataSource.autoSelect != false && data.isNotEmpty() && ctx.peekSelection().selected == null) {
                ctx.toggleSelection(data.first(), 0, commitGuard = { canCommit() })
            }
            currentCoroutineContext().ensureActive()
            if (!admitEffects()) return
            ctx.metrics.set(metrics)
            val result = mapOf("collection" to data, "response" to response, "dataInfo" to dataInfo)
            trigger(ctx, "onFetch", result, currentPath)
            // The datasource still exposes object rows. A correlated command receipt may also contain JSON scalars.
            val invocationRows = if (requireRecords && rawRows is List<*> && rawRows.any { it !is Map<*, *> }) rawRows else data
            publishSuccessfulFetch(ctx, result, currentPath, current = ::canPublishSuccess) {
                finishFetch(ctx, rows = invocationRows, metrics = metrics,
                    recordsConfirmed = rawRows is List<*>, invocationEvidence = evidence)
                if (parentRead != null && rawRows is List<*> && rawRows.size == 1 && rawRows[0] is Map<*, *> && data == modeled)
                    settleParentRead(live, parentRead, data, admittedInputs, fromLoader = false)
            }
        } catch (e: CancellationException) {
            failPrepared(ctx, "The prepared report query was cancelled.", e)
            throw e
        } catch (e: Exception) {
            if (!admitEffects(e)) return
            trigger(ctx, "onError", mapOf("error" to (e.message ?: "Unknown error")), currentPath,
                httpStatus = (e as? HttpResponseException)?.status?.takeIf { it in 100..599 })
            if (!admitEffects()) return
            finishFetch(ctx, error = e.message ?: e.javaClass.simpleName, cause = e, recordsConfirmed = !receivedResponse)
        } finally {
            if (requestedInput.fetch) {
                live.input.update { current ->
                    if (current === requestedInput) current.copy(fetch = false, refresh = false, requireCommandRecords = false, rawCommandReceipt = false, reviewedWriter = null) else current
                }
            }
        }
    }

    private fun executeRequest(endpoint: String?, request: DataSourceRequest, requireRecords: Boolean, bypassCache: Boolean = false,
        admitTransport: (() -> Unit)? = null): Map<String, Any?> {
        return restClient.request(endpoint, request.method, request.uri, request.body, responseParser(requireRecords),
            singleAttempt = requireRecords, bypassCache = bypassCache, admitTransport = admitTransport)
    }

    private fun responseParser(requireRecords: Boolean): (String) -> Map<String, Any?> = { body ->
        val value = JsonUtil.elementToAny(JsonUtil.json.parseToJsonElement(body))
        if (requireRecords && value is List<*>) mapOf("data" to value) else JsonUtil.asStringMap(value)
    }

    private fun failPrepared(ctx: DataSourceContext, message: String, cause: Throwable? = null) {
        ctx.input.peek().preparedDispatchId?.let { preparedCompletions[it]?.result?.completeExceptionally(IllegalStateException(message, cause)) }
    }

    private suspend fun publishSuccessfulFetch(
        source: DataSourceContext,
        result: Map<String, Any?>,
        path: List<String>,
        current: () -> Boolean,
        finish: () -> Unit,
    ) {
        val prepared = source.input.peek().preparedDispatchId != null
        if (!current()) return
        // A dependent read started by an ordinary success hook sees the settled parent.
        if (!prepared) finish()
        trigger(source, "onSuccess", result, path)
        // Command callers receive the physical receipt after the lifecycle effects.
        if (prepared && current()) finish()
    }

    private fun finishFetch(ctx: DataSourceContext, error: String? = null, rows: List<*> = emptyList<Any?>(), metrics: Map<String, Any?> = emptyMap(), cause: Throwable? = null, recordsConfirmed: Boolean = true, invocationEvidence: JsonArray? = null) {
        ctx.control.set(ctx.control.peek().copy(loading = false, error = error, resolved = true))
        ctx.input.peek().preparedDispatchId?.let { id -> preparedCompletions[id]?.result?.complete(PreparedReportFetchResult(invocationEvidence ?: JsonUtil.anyToElement(rows).jsonArray, JsonUtil.anyToElement(metrics).jsonObject, error, cause, recordsConfirmed)) }
    }

    private suspend fun applyCollectionHook(
        ctx: DataSourceContext,
        rows: List<Map<String, Any?>>
    ): List<Map<String, Any?>> {
        val code = ctx.window.metadata.peek()?.actions?.code?.trim().orEmpty()
        if (code.isBlank()) {
            return rows
        }
        val result = ActionHookRuntime.invoke(
            code = code,
            functionName = "prepareCollection",
            props = JsonObject(
                mapOf(
                    "collection" to JsonArray(rows.map(JsonUtil::anyToElement))
                )
            )
        ) ?: return rows
        return when (result) {
            is JsonArray -> result.mapNotNull { element ->
                JsonUtil.elementToAny(element) as? Map<*, *>
            }.map { row ->
                row.entries.associate { it.key.toString() to it.value }
            }
            else -> rows
        }
    }

    private suspend fun applyResourceModel(ctx: DataSourceContext, rows: List<Map<String, Any?>>): List<Map<String, Any?>> {
        val modelRef = ctx.dataSource.resourceModelRef ?: return rows
        val metadata = ctx.window.metadata.peek() ?: return rows
        val code = metadata.actions?.code?.trim().orEmpty()
        val hook: ResourceModelHook? = if (code.isBlank()) null else { name, value ->
            val result = ActionHookRuntime.invoke(code, name, JsonUtil.anyToElement(value))
            result?.let(JsonUtil::elementToAny) ?: value
        }
        return rows.map { row ->
            JsonUtil.asStringMap(ResourceModelRuntime.unmarshal(row, modelRef, metadata.schemas, metadata.resourceModels, hook))
        }
    }

    private suspend fun applySelectionHook(
        ctx: DataSourceContext,
        row: Map<String, Any?>,
        rowIndex: Int
    ): Map<String, Any?> {
        val code = ctx.window.metadata.peek()?.actions?.code?.trim().orEmpty()
        if (code.isBlank()) {
            return row
        }
        val result = ActionHookRuntime.invoke(
            code = code,
            functionName = "prepareSelection",
            props = JsonObject(
                mapOf(
                    "selected" to JsonUtil.anyToElement(row),
                    "rowIndex" to JsonPrimitive(rowIndex)
                )
            )
        ) ?: return row
        return (JsonUtil.elementToAny(result) as? Map<*, *>)
            ?.entries
            ?.associate { it.key.toString() to it.value }
            ?: row
    }

    private fun buildRequest(ctx: DataSourceContext, suppliedInputs: Map<String, Any?> = emptyMap(), detachedReadId: String? = null,
        captureInputs: ((Map<String, Any?>) -> Unit)? = null, exactInputs: Boolean = false,
        mutationPreparation: Boolean = false): DataSourceRequest? {
        val baseUri = ctx.dataSource.service?.uri ?: ctx.dataSource.uri ?: return null
        val method = requestMethod(ctx.dataSource)
        require(!exactInputs || method == "POST") { "The HTTP verification reader must accept a request body for the exact ID array." }
        return if (method == "GET") {
            DataSourceRequest(method = "GET", uri = if (mutationPreparation)
                appendRequestQuery(baseUri, (ctx.dataSource.params + suppliedInputs).mapNotNull { (key, value) ->
                    val encoded = when (value) {
                        null -> null
                        is Map<*, *>, is List<*> -> null
                        else -> value.toString()
                    }
                    encoded?.let { key to it }
                }.toMap()) else buildRequestUri(ctx, baseUri))
        } else {
            DataSourceRequest(
                method = method,
                uri = baseUri,
                body = buildRequestBody(ctx, baseUri,
                    if (mutationPreparation && isDatasourceFetchRoute(baseUri)) ctx.dataSource.params + suppliedInputs else suppliedInputs,
                    detachedReadId, captureInputs, exactInputs || mutationPreparation)
            )
        }
    }

    private fun buildRequestUri(ctx: DataSourceContext, baseUri: String): String {
        val query = linkedMapOf<String, String>()

        ctx.dataSource.params.forEach { (key, value) ->
            query[key] = value
        }

        ctx.dataSource.parameters.forEach { parameter ->
            if (isCompactParameter(parameter)) {
                return@forEach
            }
            val target = parameter.to ?: return@forEach
            if (!(target.endsWith(":query") || target == "query" || target.endsWith(":input.query"))) {
                return@forEach
            }
            val name = parameter.name ?: return@forEach
            val value = resolveParameterValue(ctx, parameter) ?: return@forEach
            query[name] = value.toString()
        }
        compactInputValues(ctx, "query").forEach { (key, value) ->
            if (value != null) query[key] = value.toString()
        }

        ctx.input.peek().filter.forEach { (key, value) ->
            if (value != null) {
                query[key] = value.toString()
            }
        }

        applyPaging(ctx) { name, value -> query[name] = value.toString() }

        return appendRequestQuery(baseUri, query)
    }

    private fun appendRequestQuery(baseUri: String, query: Map<String, String>): String {
        if (query.isEmpty()) return baseUri
        val separator = if (baseUri.contains("?")) "&" else "?"
        val encoded = query.entries.joinToString("&") { (key, value) ->
            "${urlEncode(key)}=${urlEncode(value)}"
        }
        return baseUri + separator + encoded
    }

    private fun buildRequestBody(ctx: DataSourceContext, baseUri: String, suppliedInputs: Map<String, Any?>, detachedReadId: String?,
        captureInputs: ((Map<String, Any?>) -> Unit)?, exactInputs: Boolean = false): String {
        val payload = if (isDatasourceFetchRoute(baseUri)) {
            val effective = if (exactInputs) suppliedInputs else buildDatasourceFetchInputs(ctx) + suppliedInputs
            captureInputs?.invoke(effective)
            buildMap<String, Any?> {
                put("inputs", effective)
                if (detachedReadId != null || ctx.input.peek().refreshBypassCache) put("cache", mapOf("bypassCache" to true))
                if (detachedReadId != null) put("invocationId", detachedReadId)
            }
        } else {
            if (exactInputs) suppliedInputs else buildBodyParameters(ctx)
        }
        return JsonUtil.json.encodeToString(
            kotlinx.serialization.json.JsonElement.serializer(),
            JsonUtil.anyToElement(payload)
        )
    }

    private fun buildDatasourceFetchInputs(ctx: DataSourceContext): Map<String, Any?> {
        val inputs = linkedMapOf<String, Any?>()
        ctx.dataSource.params.forEach { (key, value) -> inputs[key] = value }
        ctx.dataSource.parameters.forEach { parameter ->
            if (isCompactParameter(parameter)) {
                return@forEach
            }
            val target = parameter.to ?: return@forEach
            if (!(target.endsWith(":query") || target == "query" || target.endsWith(":input.query"))) {
                return@forEach
            }
            val name = parameter.name ?: return@forEach
            inputs[name] = resolveParameterValue(ctx, parameter) ?: return@forEach
        }
        inputs.putAll(compactInputValues(ctx, "query"))
        applyPaging(ctx) { name, value -> inputs[name] = value }
        ctx.input.peek().filter.forEach { (key, value) ->
            if (value != null) {
                inputs[key] = value
            }
        }
        return inputs
    }

    private fun buildBodyParameters(ctx: DataSourceContext): Map<String, Any?> {
        val body = linkedMapOf<String, Any?>()
        ctx.dataSource.parameters.forEach { parameter ->
            if (isCompactParameter(parameter)) {
                return@forEach
            }
            val target = parameter.to ?: return@forEach
            if (!(target.endsWith(":body") || target == "body" || target.endsWith(":input.body"))) {
                return@forEach
            }
            val name = parameter.name ?: return@forEach
            body[name] = resolveParameterValue(ctx, parameter) ?: return@forEach
        }
        body.putAll(compactInputValues(ctx, "body"))
        return body
    }

    private fun isCompactParameter(parameter: ParameterDef): Boolean =
        parameter.from?.contains(":") == true && parameter.to?.contains(":") == true

    private fun compactInputValues(ctx: DataSourceContext, store: String): Map<String, Any?> {
        val resolved = parameterResolver.resolve(ctx.dataSource.parameters, ctx)
        val dataSourceValues = resolved.inbound[ctx.dataSourceRef].orEmpty()
        return JsonUtil.asStringMap(JsonUtil.asStringMap(dataSourceValues["input"])[store])
    }

    private fun resolveReaderInputs(ctx: DataSourceContext): Map<String, Any?> {
        val parameters = ctx.dataSource.parameters
        val compact = parameters.any(::isCompactParameter)
        val legacy = if (compact) parameters.filterNot(::isCompactParameter) else parameters
        val values = parameterResolver.resolveFlat(legacy, ctx)
        if (!compact && ctx.dataSource.paging == null) return values
        return buildMap {
            putAll(values)
            if (compact) putAll(compactInputValues(ctx, "query"))
            applyPaging(ctx) { key, value -> put(key, value) }
        }
    }

    private inline fun applyPaging(ctx: DataSourceContext, page: Int = ctx.input.peek().page ?: 1, put: (String, Int) -> Unit) {
        val paging = ctx.dataSource.paging ?: return
        if (paging.enabled == false || ctx.dataSource.paginationMode.equals("client", true)) return
        val key = paging.parameters["page"]?.takeIf { it.isNotBlank() } ?: "page"
        val size = paging.size?.takeIf { it > 0 }
        val mode = paging.mode?.trim()
        // Web retains the historical offset parameter convention only when mode is omitted.
        if (mode.equals("offset", true) || (mode.isNullOrEmpty() && key.equals("offset", true))) {
            put(key, (page.coerceAtLeast(1) - 1) * (size ?: 0))
        } else if (!mode.equals("cursor", true)) {
            put(key, page)
        }
        if (size != null) put(paging.parameters["size"]?.takeIf { it.isNotBlank() } ?: "size", size)
    }

    private fun isDatasourceFetchRoute(uri: String): Boolean =
        Regex("""(^|/)v1/api/datasources/[^/]+/fetch(?:\?.*)?$""").containsMatchIn(uri)

    private fun resolveParameterValue(ctx: DataSourceContext, parameter: ParameterDef): Any? {
        val source = ((parameter.from ?: "").ifBlank { parameter.input ?: "" }).lowercase()
        if (source == "metadata" && !parameter.location.isNullOrBlank()) {
            return parameterResolver.resolveMetadataInput(ctx.window.metadata.peek(), parameter)
        }
        val (sourceContext, location) = resolveSourceContext(ctx, parameter.location)
        return when (source) {
            "const" -> parameter.locationAny() ?: parameter.value?.let(JsonUtil::elementToAny)
            "form" -> location?.let { SelectorUtil.resolve(sourceContext.peekForm(), it) }
            "datasource" -> resolveFromLegacyDataSource(sourceContext, location)
            "metrics" -> location?.let {
                SelectorUtil.resolve(sourceContext.metrics.peek(), it)
                    ?: SelectorUtil.resolve(sourceContext.collection.peek().firstOrNull().orEmpty(), it)
            }
            "filter", "input.query", "query" -> location?.let { SelectorUtil.resolve(sourceContext.peekFilter(), it) }
            "input" -> location?.let { SelectorUtil.resolve(inputObject(sourceContext.input.peek()), it) }
            "selection" -> location?.let { SelectorUtil.resolve(sourceContext.peekSelection().selected ?: emptyMap<String, Any?>(), it) }
            "windowform" -> location?.let { SelectorUtil.resolve(ctx.window.peekWindowForm(), it) }
            else -> {
                parameter.value?.let(JsonUtil::elementToAny)
                    ?: parameter.selector?.let { SelectorUtil.resolve(ctx.window.peekWindowForm(), it) }
                    ?: location?.let { SelectorUtil.resolve(sourceContext.peekFilter(), it) }
                    ?: parameter.locationAny()
            }
        }
    }

    private fun resolveFromLegacyDataSource(ctx: DataSourceContext, location: String?): Any? {
        val path = location.orEmpty()
        val candidates = listOf(
            ctx.peekSelection().selected,
            ctx.peekForm(),
            ctx.peekFilter(),
            inputObject(ctx.input.peek())
        )
        return candidates.firstNotNullOfOrNull { candidate ->
            candidate?.let { if (path.isBlank()) it else SelectorUtil.resolve(it, path) }
        }
    }

    private fun inputObject(input: InputState): Map<String, Any?> {
        val output = linkedMapOf<String, Any?>(
            "filter" to input.filter,
            "parameters" to input.parameters,
            "fetch" to input.fetch,
            "refresh" to input.refresh
        )
        if (input.page != null) {
            output["page"] = input.page
        }
        return output
    }

    private fun resolveSourceContext(ctx: DataSourceContext, rawLocation: String?): Pair<DataSourceContext, String?> {
        val location = rawLocation?.trim().orEmpty()
        if (location.isEmpty()) {
            return ctx to rawLocation
        }
        val dotIndex = location.indexOf('.')
        if (dotIndex <= 0) {
            return ctx to location
        }
        val possibleRef = location.substring(0, dotIndex)
        val metadata = ctx.window.metadata.peek()
        if (possibleRef == ctx.dataSourceRef) return ctx to location.substring(dotIndex + 1)
        if (metadata?.dataSources?.containsKey(possibleRef) == true) {
            return ctx.window.context(possibleRef) to location.substring(dotIndex + 1)
        }
        return ctx to location
    }

    private fun urlEncode(value: String): String = URLEncoder.encode(value, StandardCharsets.UTF_8.toString())

    private fun collectionValue(response: Map<String, Any?>, selector: String?, requireRecords: Boolean): Any? =
        if (selector.isNullOrBlank()) {
            response["data"] ?: response["entries"] ?: response["Rows"] ?: response["rows"] ?: response
        } else {
            selectValue(response, selector) ?: if (requireRecords) null else
                response["data"] ?: response["entries"] ?: response["Rows"] ?: response["rows"]
        }

    private fun normalizeCollection(raw: Any?): List<Map<String, Any?>> = when (raw) {
        is List<*> -> raw.mapNotNull { normalizeMap(it) }
        is Map<*, *> -> listOf(normalizeMap(raw))
        else -> emptyList()
    }

    // Use the same scoped page information for regular and dependent reads.
    private fun collectionMetadata(response: Map<String, Any?>, dataSource: DataSourceDef):
        Pair<Map<String, Any?>, Map<String, Any?>> {
        fun selected(source: Map<String, Any?>, path: String?): Any? =
            if (path == null || path.none { it != '.' && !it.isWhitespace() }) null else selectValue(source, path)
        fun summary(name: String, path: String?): Map<String, Any?>? {
            val value = response[name] as? Map<*, *> ?: selected(response, path) as? Map<*, *> ?: return null
            return normalizeMap(value)
        }
        val declared = summary("dataInfo", dataSource.selectors?.dataInfo)
        val metrics = summary("metrics", dataSource.selectors?.metrics)
        val page = declared ?: normalizeMap(response["info"] ?: response["Info"])
        val info = declared?.toMutableMap() ?: linkedMapOf()
        dataSource.paging?.dataInfoSelectors?.forEach { (name, path) ->
            if (name !in info) (selected(page, path) ?: selected(response, path))?.let { info[name] = it }
        }
        for (name in listOf("pageCount", "totalCount", "nextCursor", "prevCursor", "hasMore", "cursor")) {
            if (name !in info) (page[name] ?: response[name])?.let { info[name] = it }
        }
        if ("totalCount" !in info) (page["recordCount"] ?: response["recordCount"])?.let { info["totalCount"] = it }
        return info to (metrics ?: declared ?: info)
    }

    private fun selectValue(response: Map<String, Any?>, selector: String?): Any? {
        val path = selector?.trim().orEmpty()
        if (path.isEmpty()) {
            return response
        }
        return SelectorUtil.resolve(response, path)
    }

    @Suppress("UNCHECKED_CAST")
    private fun normalizeMap(value: Any?): Map<String, Any?> {
        return when (value) {
            is Map<*, *> -> value.entries.associate { it.key.toString() to it.value }
            else -> emptyMap()
        }
    }

    private suspend fun trigger(
        ctx: DataSourceContext,
        event: String,
        args: Map<String, Any?> = emptyMap(),
        lifecyclePath: List<String> = listOf(ctx.dataSourceRef),
        httpStatus: Int? = null
    ) {
        val metadata = ctx.window.metadata.peek()
        val current = ctx.input.peek().reviewedWriter?.current
        ctx.dataSource.on
            .filter { it.event == event }
            .forEach { execution ->
                if (current?.invoke() == false) return
                val handler = execution.handler?.trim().orEmpty()
                val code = metadata?.actions?.code?.trim().orEmpty()
                if (event == "onFetch") {
                    return@forEach
                } else if (metadata != null && code.isNotBlank() && metadata.actionNamespace(handler) != null) {
                    runLifecycleHook(ctx, execution, code, metadata, args["collection"] as? List<Map<String, Any?>> ?: ctx.collection.peek(),
                        lifecyclePath, httpStatus, args["dataInfo"] as? Map<String, Any?>)
                } else {
                    executor?.invoke(execution, ctx, args)
                }
            }
    }

    private suspend fun runLifecycleHook(
        source: DataSourceContext,
        execution: ExecutionDef,
        code: String,
        metadata: WindowMetadata,
        collection: List<Map<String, Any?>>,
        lifecyclePath: List<String>,
        httpStatus: Int?,
        dataInfo: Map<String, Any?>?
    ) {
        val handler = execution.handler ?: return
        try {
            val projection = DataSourceHookProjection.project(
                reads = if (execution.event == "onSuccess") HookReads(source, metadata) else null,
                httpStatus = httpStatus,
                dataInfo = dataInfo,
                metadata = metadata,
                code = code,
                functionName = handler,
                namespace = metadata.actionNamespace(handler),
                source = source.dataSourceRef,
                snapshots = lifecycleSnapshots(source, metadata, includeMetrics = dataInfo != null),
                windowForm = source.window.windowFormSignal().peek(),
                collection = collection.takeUnless { it === source.collection.peek() },
                authorization = metadata.authorizationSnapshot
            )
            applyLifecycleEffects(source, projection.effects, lifecyclePath)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            println("Forge datasource hook failed [$handler] event=${execution.event} cause=${error.javaClass.simpleName}")
        }
    }

    private suspend fun applyNamedFetchHooks(
        source: DataSourceContext,
        rows: List<Map<String, Any?>>,
        lifecyclePath: List<String>,
        owner: HookReads? = null
    ): List<Map<String, Any?>> {
        val metadata = source.window.metadata.peek() ?: return rows
        val code = metadata.actions?.code?.trim().orEmpty()
        if (code.isBlank()) return rows
        var current = rows
        source.dataSource.on.filter { it.event == "onFetch" }.forEach { execution ->
            val handler = execution.handler?.trim().orEmpty()
            if (metadata.actionNamespace(handler) == null) {
                executor?.invoke(execution, source, mapOf("collection" to current))
                return@forEach
            }
            try {
                val projection = DataSourceHookProjection.project(
                    metadata = metadata,
                    code = code,
                    functionName = handler,
                    namespace = metadata.actionNamespace(handler),
                    source = source.dataSourceRef,
                    snapshots = lifecycleSnapshots(source, metadata),
                    windowForm = source.window.windowFormSignal().peek(),
                    collection = current,
                    authorization = metadata.authorizationSnapshot
                )
                owner?.requireCurrent()
                applyLifecycleEffects(source, projection.effects, lifecyclePath)
                val transformed = projection.result as? JsonArray
                if (transformed != null) {
                    current = transformed.mapNotNull { JsonUtil.elementToAny(it) as? Map<*, *> }
                        .map { row -> row.entries.associate { it.key.toString() to it.value } }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // Detached choices must never publish untransformed rows on a hook failure.
                if (owner != null) throw error
                println("Forge datasource onFetch hook failed [$handler] cause=${error.javaClass.simpleName}")
            }
        }
        return current
    }

    internal fun actionContexts(source: DataSourceContext, metadata: WindowMetadata): Map<String, DataSourceContext> =
        buildMap {
            registeredContexts[source.window.windowId]?.forEach { (ref, context) ->
                if (context.dataSourceRef == ref && metadata.dataSources[ref] === context.dataSource) put(ref, context)
            }
            put(source.dataSourceRef, source)
        }

    private fun lifecycleSnapshots(source: DataSourceContext, metadata: WindowMetadata, includeMetrics: Boolean = false): JsonObject =
        JsonObject(actionContexts(source, metadata).mapValues { (_, context) ->
            val selection = context.selection.peek()
            JsonObject(buildMap {
                context.projectForm(this)
                put("collection", JsonUtil.anyToElement(context.collection.peek()))
                if (includeMetrics) put("metrics", JsonUtil.anyToElement(context.metrics.peek()))
                put("input", JsonUtil.anyToElement(context.input.peek().bindingValues()))
                put("control", JsonUtil.anyToElement(context.control.peek().bindingValues()))
                put("selection", JsonUtil.anyToElement(mapOf(
                    "selected" to selection.selected, "selection" to selection.selection, "rowIndex" to selection.rowIndex)))
            })
        })

    private suspend fun applyLifecycleEffects(
        source: DataSourceContext,
        effects: List<DataSourceLifecycleEffect>,
        lifecyclePath: List<String>
    ) {
        val request = source.input.peek()
        val current = request.reviewedWriter?.current
        val expected = request.reviewedWriter?.visibleFileInput ?: request
        effects.forEach { effect ->
                currentCoroutineContext().ensureActive()
                if (current?.invoke() == false) return
                if (effect.kind == "windowFormPatch") {
                    val live = registeredSource(source.window.windowId, source.instanceRef) ?: return
                    if (live.input.peek() !== expected ||
                        live.window.metadata.peek()?.authorizationSnapshot != source.window.metadata.peek()?.authorizationSnapshot) return
                    val values = (JsonUtil.elementToAny(effect.value) as? Map<*, *>) ?: return@forEach
                    val patch = values.entries.associate { it.key.toString() to it.value }
                    val files = source.input.peek().reviewedWriter?.fileOwner
                    if (files != null) files.applyPatch(patch)
                    else live.window.setWindowFormValue(patch, bumpPrefillRevision = false)
                    return@forEach
                }
                val ref = effect.ref ?: return@forEach
                val liveSource = registeredSource(source.window.windowId, source.instanceRef) ?: return
                val target = if (ref == source.dataSourceRef) liveSource else liveSource.window.contextOrNull(ref) ?: return@forEach
                when (effect.kind) {
                    "collection" -> {
                        if (liveSource.input.peek() !== expected ||
                            liveSource.window.metadata.peek() !== source.window.metadata.peek()) return
                        target.collection.set(effect.value.jsonArray.map { row ->
                            row.jsonObject.mapValues { JsonUtil.elementToAny(it.value) }
                        })
                    }
                    "selection" -> {
                        val live = registeredSource(source.window.windowId, source.instanceRef) ?: return
                        if (live.input.peek() !== expected ||
                            live.window.metadata.peek()?.authorizationSnapshot != source.window.metadata.peek()?.authorizationSnapshot) return
                        val value = JsonUtil.elementToAny(effect.value) as? Map<*, *> ?: return@forEach
                        target.setSelection(projectedSelection(value))
                    }
                    "form", "seedForm", "resetFormDirty" -> if (effect.value is JsonObject) {
                        target.applyProjectedForm(effect.kind, JsonUtil.asStringMap(JsonUtil.elementToAny(effect.value)))
                    }
                    "request" -> applyProjectedRequest(target, JsonUtil.asStringMap(JsonUtil.elementToAny(effect.value)), lifecyclePath)
                }
        }
    }

    /** Commit one projected input, page and filter snapshot, with at most one physical read. */
    internal suspend fun applyProjectedRequest(
        target: DataSourceContext, change: Map<String, Any?>, lifecyclePath: List<String>? = null,
        resultOwner: (() -> Boolean)? = null
    ): PreparedReportFetchResult? {
        val previous = target.input.peek()
        val parameters = change["parameters"]?.let { target.snapshotCommandParameters(JsonUtil.asStringMap(it)) }
        val fetch = when (change["trigger"]) {
            "page" -> !target.dataSource.paginationMode.equals("client", true)
            "filter" -> !target.dataSource.filterMode.equals("client", true)
            "fetch", "rawFilter" -> true
            else -> {
                if (parameters != null) target.setInputParameters(parameters)
                return null
            }
        }
        val next = InputState(
            parameters = parameters ?: previous.parameters,
            filter = change["filter"]?.let(JsonUtil::asStringMap) ?: previous.filter,
            page = if ("page" in change) (change["page"] as? Number)?.toInt() else previous.page,
            refreshBypassCache = (change["cache"] as? Map<*, *>)?.get("bypassCache") == true
        )
        if (!fetch) {
            target.input.set(next)
        } else if (lifecyclePath != null) {
            if (target.dataSourceRef in lifecyclePath || lifecyclePath.size >= 16) {
                println("Forge datasource hook cycle rejected: $lifecyclePath -> ${target.dataSourceRef}")
                return null
            }
            target.input.set(next)
            fetchCollection(target, lifecyclePath)
        } else if (resultOwner != null) {
            val owner = currentCoroutineContext()
            return target.refreshAndAwait(bypassCache = next.refreshBypassCache, checkRefreshDependencies = true,
                currentOwner = { owner.isActive && resultOwner() }, request = next)
        } else {
            target.fetchBoundCollection(next)
        }
        return null
    }

    @Suppress("UNCHECKED_CAST")
    private fun applyInitialParameters(ctx: DataSourceContext) {
        val windowParameters = ctx.window.parameters
        if (windowParameters.isEmpty()) {
            return
        }
        val scoped = windowParameters[ctx.dataSourceRef] as? Map<String, Any?>
        val payload = scoped ?: windowParameters
        if (payload.isEmpty()) {
            return
        }

        val inputPayload = payload["input"] as? Map<String, Any?> ?: emptyMap()
        val query = inputPayload["query"] as? Map<String, Any?> ?: emptyMap()
        val mergedFilter = linkedMapOf<String, Any?>().apply {
            putAll(query)
            putAll(ctx.input.peek().filter)
        }

        if (mergedFilter.isNotEmpty() || payload["page"] != null) {
            val nextInput = ctx.input.peek().copy(
                filter = mergedFilter,
                parameters = payload,
                page = (payload["page"] as? Number)?.toInt() ?: ctx.input.peek().page
            )
            ctx.input.set(nextInput)
        } else if (payload.isNotEmpty()) {
            ctx.input.set(ctx.input.peek().copy(parameters = payload))
        }

        val formSeed = payload
            .filterKeys { it != "input" && it != "page" && it != "selection" && it != "selected" }
            .filterValues { it !is Map<*, *> || it.keys.none { key -> key in setOf("query", "path", "headers", "body") } }
        if (formSeed.isNotEmpty() && ctx.peekForm().isEmpty()) {
            ctx.seedForm(formSeed)
        }

        applyInitialSelection(ctx, payload)
    }

    @Suppress("UNCHECKED_CAST")
    private fun applyInitialSelection(ctx: DataSourceContext, payload: Map<String, Any?>) {
        if (ctx.peekSelection().selected != null) {
            return
        }
        val seed = (payload["selection"] as? Map<String, Any?>)
            ?: (payload["selected"] as? Map<String, Any?>)
            ?: return
        if (seed.isEmpty()) {
            return
        }
        val rowIndex = (payload["rowIndex"] as? Number)?.toInt() ?: -1
        scope.launch { ctx.toggleSelection(seed, rowIndex) }
    }
}

private data class DataSourceRequest(
    val method: String,
    val uri: String,
    val body: String = "{}"
)

class DataSourceContext(
    val window: WindowContext,
    val dataSourceRef: String,
    val dataSource: DataSourceDef,
    val collection: Signal<List<Map<String, Any?>>>,
    val form: Signal<Map<String, Any?>>,
    val selection: Signal<SelectionState>,
    val input: Signal<InputState>,
    val control: Signal<ControlState>,
    val metrics: Signal<Map<String, Any?>>,
    private val eventDispatcher: DataSourceContext.(ExecutionDef, Map<String, Any?>) -> Unit = { _, _ -> },
    private val selectionHook: suspend DataSourceContext.(Map<String, Any?>, Int) -> Map<String, Any?> = { row, _ -> row },
    val instanceRef: String = dataSourceRef,
    private val preparedAuthorization: (InputState) -> Boolean = { true },
    private val preparedRegister: (String) -> Unit = {},
    private val preparedAwait: suspend (String) -> PreparedReportFetchResult = { error("Prepared report completion is unavailable.") },
    private val enqueueReviewed: ((DataSourceContext, InputState) -> Unit)? = null
) {
    fun peekForm(): Map<String, Any?> = form.peek()
    fun setForm(values: Map<String, Any?>) = form.set(values)
    fun setFormField(key: String, value: Any?) = form.update { current -> current + (key to value) }

    internal fun sourceForm(): SourceForm? =
        window.signals.sourceForm(window.identity.dataSourceId(instanceRef), form)

    internal data class SubmittedField(val present: Boolean, val value: Any?, val fileRevision: Long, val pending: Boolean)

    internal fun captureFormFields(names: Collection<String>): Map<String, SubmittedField> {
        if (names.isEmpty()) return emptyMap()
        val owner = sourceForm()
        return synchronized(form) {
            val current = form.peek()
            names.associateWith { field ->
                SubmittedField(field in current, snapshotInputValue(current[field]), owner?.revision(field) ?: 0L,
                    owner?.reading(field) == true)
            }
        }
    }

    internal fun submittedFieldsCurrent(submitted: Map<String, SubmittedField>, guardedValues: Set<String> = emptySet()): Boolean {
        if (submitted.isEmpty()) return true
        val owner = sourceForm()
        return synchronized(form) {
            val live = if (guardedValues.isEmpty()) emptyMap() else form.peek()
            submitted.all { (field, captured) ->
                (owner?.revision(field) ?: 0L) == captured.fileRevision && !captured.pending &&
                    (field !in guardedValues || ((field in live) == captured.present && snapshotInputValue(live[field]) == captured.value))
            }
        }
    }

    /** Returns true only when newer values in the submitting form prevented the entire patch. */
    internal fun applySuccessFormState(patch: JsonObject, submitted: Map<String, SubmittedField>, isCurrent: () -> Boolean): Boolean = synchronized(form) {
        var conflict = false
        val owner = sourceForm()
        form.update { live ->
            val current = isCurrent()
            conflict = current && (submitted.any { (field, captured) ->
                (owner?.revision(field) ?: 0L) != captured.fileRevision
            } || patch.keys.any { field ->
                val captured = submitted.getValue(field)
                (field in live) != captured.present || snapshotInputValue(live[field]) != captured.value
            })
            if (current && !conflict) live + patch.mapValues { JsonUtil.elementToAny(it.value) } else live
        }
        conflict
    }

    internal fun clearSubmittedFormFields(submitted: Map<String, SubmittedField>, isCurrent: () -> Boolean): Unit = synchronized(form) {
        if (submitted.isEmpty()) return@synchronized
        val owner = sourceForm()
        form.update { live ->
            if (!isCurrent()) return@update live
            var edited: MutableMap<String, Any?>? = null
            for ((field, captured) in submitted) {
                if ((owner?.revision(field) ?: 0L) != captured.fileRevision) continue
                val original = captured.value
                val value = live[field]
                if (value == null || (value is List<*> && value.isEmpty()) || snapshotInputValue(value) != original) continue
                val next = edited ?: live.toMutableMap().also { edited = it }
                next[field] = if (original is List<*>) emptyList<Any?>() else null
            }
            edited ?: live
        }
    }

    fun peekSelection(): SelectionState = selection.peek()
    fun setSelection(state: SelectionState) {
        // Use the selected row as a seed only for a form without an accepted value.
        synchronized(form) {
            selection.set(state)
            val owner = sourceForm()
            if (owner != null && owner.baseline() == null) state.selected?.let { owner.accept(it) }
        }
    }

    fun resetSelection(selectionModeOverride: String? = null) {
        val mode = selectionModeOverride?.takeIf { it.isNotBlank() } ?: dataSource.selectionMode ?: "single"
        if (mode == "multi") {
            selection.set(SelectionState(selection = emptyList()))
        } else {
            selection.set(SelectionState())
        }
    }

    fun peekFilter(): Map<String, Any?> = input.peek().filter

    fun hasSelection(): Boolean {
        val current = selection.peek()
        val mode = dataSource.selectionMode ?: "single"
        return if (mode == "multi") {
            current.selection.isNotEmpty()
        } else {
            current.selected != null
        }
    }

    private fun acceptedForm() = sourceForm()?.baseline() ?: peekSelection().selected.orEmpty()

    fun isFormDirty(): Boolean = synchronized(form) { peekForm() != acceptedForm() }

    internal fun seedForm(values: Map<String, Any?>) = synchronized(form) {
        val owner = sourceForm()
        if (owner == null) setForm(values) else owner.accept(values, replace = true)
    }

    // A delayed action must not make a replacement draft clean.
    internal fun acceptIfCurrent(values: Map<String, Any?>) = synchronized(form) {
        if (peekForm() == values) sourceForm()?.accept(values)
    }

    internal fun applyProjectedForm(kind: String, values: Map<String, Any?>) {
        when (kind) {
            "seedForm" -> seedForm(values)
            "resetFormDirty" -> acceptIfCurrent(values)
            "form" -> setForm(values)
        }
    }

    internal fun projectForm(target: MutableMap<String, JsonElement>) {
        val (current, accepted) = synchronized(form) { peekForm() to acceptedForm() }
        target["form"] = JsonUtil.anyToElement(current)
        if (current != accepted) target["acceptedForm"] = JsonUtil.anyToElement(accepted)
    }

    fun setFilterValue(key: String, value: Any?) {
        val next = input.peek().filter.toMutableMap()
        next[key] = value
        input.set(input.peek().copy(filter = next, preparedGuard = null, preparedWindowForm = null, preparedMetadata = null, preparedDispatchId = null, preparedReadPermit = null, refreshOwner = null, refreshBypassCache = false))
    }

    fun fetchCollection() {
        input.update { current -> current.copy(fetch = true, refresh = !current.refresh, refreshOwner = null, refreshBypassCache = false,
            preparedDispatchId = if (current.refreshOwner == null) current.preparedDispatchId else null) }
    }
    // A selected table needs the same ownership and cancellation as a refresh, but no
    // materialized command receipt. Its LaunchedEffect lives only for the selected reader.
    internal suspend fun fetchSelectedCollection() {
        if (dataSource.autoFetch == false) return
        fetchBoundCollection(input.peek())
    }

    internal fun publishLoading(requestId: String?) {
        val previous = control.peek()
        if (requestId != null && previous.requestId == requestId && previous.loading) return
        control.set(previous.copy(loading = true, error = null, resolved = false, requestId = requestId))
    }

    internal suspend fun fetchBoundCollection(request: InputState, openingDialog: Boolean = false) {
        val metadata = window.metadata.peek()
        val owner = currentCoroutineContext()
        owner.ensureActive()
        val id = java.util.UUID.randomUUID().toString()
        // collectLatest may still be joining a cancelled transport. The new presentation
        // owns the pending state immediately, including while waiting for that handoff.
        if (openingDialog) publishLoading(id)
        withOwnedRefresh(id, request.refreshBypassCache, true, {
            owner.isActive && window.signals.ownsMetadata(window.windowId, window.metadata) && window.metadata.peek() === metadata
        }, request) {
            input.flow.first { it.preparedDispatchId != id || !it.fetch }
        }
    }

    /** Use the refresh's own completion even if the reader enters and leaves loading in the same turn. */
    internal suspend fun refreshAndAwait(bypassCache: Boolean = false, checkRefreshDependencies: Boolean = false,
        draft: DraftSubmission? = null, resetPage: Boolean = false, retainSelection: Boolean = false,
        request: InputState? = null, currentOwner: () -> Boolean): PreparedReportFetchResult = coroutineScope {
        check(currentOwner()) { "The refresh is no longer current." }
        val id = java.util.UUID.randomUUID().toString()
        preparedRegister(id)
        val completion = async(start = CoroutineStart.UNDISPATCHED) { preparedAwait(id) }
        val ownDraft = draft?.takeIf { it.owns(this@DataSourceContext) }
        withOwnedRefresh(id, bypassCache, checkRefreshDependencies, currentOwner, request, synchronizeForm = ownDraft != null,
            resetPage = resetPage, retainSelection = retainSelection) {
            // A second input can replace this one before collectLatest even observes it.
            val superseded = async(start = CoroutineStart.UNDISPATCHED) { input.flow.first { it.preparedDispatchId != id } }
            try {
                select {
                    completion.onAwait { result ->
                        if (ownDraft != null && result.recordsConfirmed && result.cause == null && result.error == null &&
                            input.peek().preparedDispatchId == id && currentOwner()) ownDraft.refreshed(id)
                        result
                    }
                    superseded.onAwait { error("The requested refresh was superseded.") }
                }
            } finally {
                completion.cancel()
                superseded.cancel()
            }
        }
    }

    private suspend fun <T> withOwnedRefresh(
        id: String, bypassCache: Boolean, checkDependencies: Boolean, currentOwner: () -> Boolean,
        request: InputState? = null, synchronizeForm: Boolean = false, resetPage: Boolean = false,
        retainSelection: Boolean = false, awaitResult: suspend () -> T
    ): T {
        input.update { original -> (request ?: original).copy(fetch = true, refresh = !original.refresh,
            page = if (resetPage) 1 else (request ?: original).page, retainRefreshSelection = retainSelection,
            preparedDispatchId = id, requireCommandRecords = false, rawCommandReceipt = false, refreshOwner = currentOwner, refreshBypassCache = bypassCache, checkRefreshDependencies = checkDependencies, synchronizeForm = synchronizeForm) }
        try {
            return awaitResult()
        } finally {
            input.update { latest -> if (latest.preparedDispatchId != id) latest else latest.finishedRefresh() }
            control.update { status -> if (status.requestId == id && status.loading)
                status.copy(loading = false, resolved = false, requestId = null) else status }
        }
    }

    fun fetchCollectionAutomatically():Boolean {
        if(dataSource.autoFetch==false) return false
        fetchCollection();return true
    }

    internal fun selectionKey(row: Map<String, Any?>): List<String>? {
        val fields = dataSource.selectionKeyFields
        if (fields.isEmpty()) return null
        return try {
            fields.map { selectionIdentity(SelectorUtil.resolve(row, it)) }
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    internal suspend fun prepareDraftRow(row: Map<String, Any?>, rowIndex: Int) = selectionHook(row, rowIndex)

    suspend fun toggleSelection(row: Map<String, Any?>, rowIndex: Int, selectionModeOverride: String? = null, commitGuard: (() -> Boolean)? = null) {
        if (commitGuard?.invoke() == false) return
        val preparedRow = selectionHook(row, rowIndex)
        currentCoroutineContext().ensureActive()
        if (commitGuard?.invoke() == false) return
        val mode = selectionModeOverride?.takeIf { it.isNotBlank() } ?: dataSource.selectionMode ?: "single"
        if (mode == "multi") {
            val key = selectionKey(row) ?: selectionKey(preparedRow)
            selection.update { state ->
                val current = state.selection.toMutableList()
                val index = current.indexOfFirst { it == preparedRow || (key != null && selectionKey(it) == key) }
                if (index >= 0) current.removeAt(index) else current.add(preparedRow)
                state.copy(selected = current.lastOrNull(), selection = current)
            }
        } else {
            val current = selection.peek()
            if (current.rowIndex == rowIndex || current.selected == preparedRow) {
                resetSelection(selectionModeOverride)
                seedForm(emptyMap())
            } else {
                selection.set(SelectionState(selected = preparedRow, rowIndex = rowIndex))
                seedForm(preparedRow)
                trigger(
                    "onSelection",
                    mapOf(
                        "row" to preparedRow,
                        "rowIndex" to rowIndex,
                        "selected" to preparedRow,
                        "sourceRow" to row
                    )
                )
            }
        }
    }

    fun setFilter(filter: Map<String, Any?>) = setFilter(filter, resetPage = false, fetch = true)

    internal fun setFilter(filter: Map<String, Any?>, resetPage: Boolean, fetch: Boolean) {
        input.update { current ->
            current.copy(filter = filter, page = if (resetPage) 1 else current.page, fetch = fetch,
                preparedGuard = null, preparedWindowForm = null, preparedMetadata = null, preparedDispatchId = null,
                preparedReadPermit = null, refreshOwner = null, refreshBypassCache = false)
        }
    }

    internal fun captureRequest(snapshot: InputState): DataSourceContext = DataSourceContext(
        window.captureRequest(snapshot.preparedWindowForm ?: window.peekWindowForm(), snapshot.preparedMetadata ?: window.metadata.peek()),
        dataSourceRef, dataSource, collection, form, selection, Signal(snapshot), control, metrics, eventDispatcher, selectionHook, instanceRef, preparedAuthorization, preparedRegister, preparedAwait)

    internal fun snapshotCommandParameters(parameters: Map<String, Any?>): Map<String, Any?> =
        parameters.mapValues { snapshotInputValue(it.value) }

    internal fun dispatchCommand(parameters: Map<String, Any?>, requireRecords: Boolean,
        captured: Map<String, Any?>? = null, rawReceipt: Boolean = false, reviewed: ReviewedWriterDispatch? = null,
        installAtDispatch: Boolean = false): String =
        checkNotNull(setInputParametersValue(captured ?: parameters, fetch = true, captureResult = true,
            requireRecords = requireRecords, captured = captured, rawReceipt = rawReceipt, reviewed = reviewed,
            installAtDispatch = installAtDispatch))

    fun setPreparedInputParameters(parameters: Map<String, Any?>, permit: NativeReportReadPermit? = null, commitGuard: () -> Boolean): String? {
        if (!commitGuard()) return null
        return setInputParametersValue(parameters, fetch = true, commitGuard = commitGuard, permit = permit)
    }
    suspend fun awaitPreparedResult(dispatchId: String): PreparedReportFetchResult = preparedAwait(dispatchId)

    /** Hydrate only an already verified frozen dataset; this never schedules physical IO. */
    fun hydrateFrozenReportDataset(dataset:NativeReportDatasetAdmission,rows:JsonArray):Boolean {
        val windowForm=JsonUtil.anyToElement(window.peekWindowForm()) as? JsonObject ?: return false
        if(windowForm["executeOnOpen"]!=JsonPrimitive(false) || (windowForm["reportMaterialization"] as? JsonObject)?.get("status")!=JsonPrimitive("completed")) return false
        val expectedInstance=if(dataset.id=="primary") dataset.dataSourceRef else "reportDocument:${dataset.id}"
        if(instanceRef!=expectedInstance || dataSourceRef!=dataset.dataSourceRef) return false
        val matches=(windowForm["reportStaticDatasets"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().filter { it["id"]==JsonPrimitive(dataset.id) }
        val saved=matches.singleOrNull() ?: return false
        if(saved["dataSourceRef"]!=JsonPrimitive(dataset.dataSourceRef) || saved["request"]!=dataset.request || saved["rows"]!=rows) return false
        val parameters=JsonUtil.asStringMap(JsonUtil.elementToAny(dataset.request))
        val frozenInput=InputState(filter=JsonUtil.asStringMap(parameters["filters"]),parameters=parameters)
        if(input.peek()!=frozenInput) input.set(frozenInput)
        val values=rows.map { JsonUtil.asStringMap(JsonUtil.elementToAny(it)) }
        if(collection.peek()!=values) collection.set(values)
        val resolved=control.peek().copy(loading=false,error=null,resolved=true)
        if(control.peek()!=resolved) control.set(resolved)
        val frozenMetrics=mapOf("rowCount" to values.size,"frozen" to true)
        if(metrics.peek()!=frozenMetrics) metrics.set(frozenMetrics)
        return true
    }

    /** A report can preserve primary query identity without storing a primary dataset. */
    fun hydrateFrozenReportPrimaryIdentity(prepared:PreparedReportRequest):Boolean {
        val windowForm=JsonUtil.anyToElement(window.peekWindowForm()) as? JsonObject ?: return false
        if(instanceRef!=dataSourceRef || dataSourceRef!=prepared.dataSourceRef || windowForm["executeOnOpen"]!=JsonPrimitive(false) ||
            (windowForm["reportMaterialization"] as? JsonObject)?.get("status")!=JsonPrimitive("completed")) return false
        if((windowForm["reportStaticDatasets"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.get("id")==JsonPrimitive("primary") }) return false
        val parameters=JsonUtil.asStringMap(JsonUtil.elementToAny(prepared.primaryRequest))
        val frozenInput=InputState(filter=JsonUtil.asStringMap(parameters["filters"]),parameters=parameters)
        if(input.peek()!=frozenInput) input.set(frozenInput)
        if(collection.peek().isNotEmpty()) collection.set(emptyList())
        val unresolved=ControlState(resolved=false)
        if(control.peek()!=unresolved) control.set(unresolved)
        val frozenMetrics=mapOf("frozen" to true,"dataStored" to false)
        if(metrics.peek()!=frozenMetrics) metrics.set(frozenMetrics)
        return true
    }

    fun setInputParameters(parameters: Map<String, Any?>, fetch: Boolean = false) {
        setInputParametersValue(parameters, fetch)
    }

    internal fun setDialogInputParameters(parameters: Map<String, Any?>, fetch: Boolean) {
        setInputParametersValue(parameters, fetch = fetch, preservePendingFetch = false)
    }

    private fun setInputParametersValue(parameters: Map<String, Any?>, fetch: Boolean = false, commitGuard: (() -> Boolean)? = null, permit: NativeReportReadPermit? = null, captureResult: Boolean = false, requireRecords: Boolean = false, preservePendingFetch: Boolean = true, captured: Map<String, Any?>? = null, rawReceipt: Boolean = false, reviewed: ReviewedWriterDispatch? = null,
        installAtDispatch: Boolean = false): String? {
        val current = input.peek()
        val inputPayload = JsonUtil.asStringMap(parameters["input"])
        val query = JsonUtil.asStringMap(inputPayload["query"])
        val nextFilter = if (query.isNotEmpty()) {
            current.filter.toMutableMap().apply { putAll(query) }
        } else {
            current.filter
        }
        val next = current.copy(parameters = captured ?: snapshotCommandParameters(parameters), filter = nextFilter, fetch = fetch || (preservePendingFetch && current.fetch),
            refresh = if (!preservePendingFetch && fetch && current.fetch) !current.refresh else current.refresh,
            preparedGuard = commitGuard, requireCommandRecords = requireRecords, rawCommandReceipt = rawReceipt, reviewedWriter = reviewed, installReviewedInputAtDispatch = installAtDispatch, refreshOwner = null, refreshBypassCache = false,
            preparedWindowForm = if (commitGuard == null) null else window.peekWindowForm().mapValues { snapshotInputValue(it.value) },
            preparedMetadata = if (commitGuard == null) null else window.metadata.peek(),
            preparedDispatchId = if (commitGuard == null && !captureResult) null else java.util.UUID.randomUUID().toString(), preparedReadPermit = permit)
        if (commitGuard != null && !preparedAuthorization(next)) return null
        if (permit != null || captureResult) next.preparedDispatchId?.let(preparedRegister)
        if (reviewed == null) input.set(next) else {
            // A later parameter edit must never inherit this write's fetch intent. Use the same
            // fetch/receipt path with the immutable admitted input, independently of collectLatest.
            val enqueue = checkNotNull(enqueueReviewed)
            if (!installAtDispatch) installReviewedInput(next)
            enqueue(this, next)
        }
        return next.preparedDispatchId
    }

    internal fun installReviewedInput(request: InputState) {
        val visible = request.copy(fetch = false, refresh = false, preparedDispatchId = null, requireCommandRecords = false,
            rawCommandReceipt = false, reviewedWriter = null, installReviewedInputAtDispatch = false)
        input.set(visible)
        request.reviewedWriter?.takeIf { it.fileOwner != null }?.let {
            // StateFlow keeps the previous object when an identical value is installed.
            it.visibleFileInput = input.peek().takeIf { actual -> actual == visible }
        }
    }

    fun setMetrics(key: String, value: Any?) {
        val next = metrics.peek().toMutableMap()
        next[key] = value
        metrics.set(next)
    }

    fun setPage(page: Int?) {
        input.set(input.peek().copy(page = page, fetch = !dataSource.paginationMode.equals("client", true), preparedGuard = null, preparedWindowForm = null, preparedMetadata = null, preparedDispatchId = null, preparedReadPermit = null, refreshOwner = null, refreshBypassCache = false))
    }

    private fun trigger(event: String, args: Map<String, Any?> = emptyMap()) {
        dataSource.on
            .filter { it.event == event }
            .forEach { execution ->
                eventDispatcher(execution, args)
            }
    }
}

internal fun InputState.finishedRefresh() = copy(fetch = false, refresh = false, preparedDispatchId = null,
    refreshOwner = null, refreshBypassCache = false, checkRefreshDependencies = false, synchronizeForm = false,
    retainRefreshSelection = false)

internal fun requestMethod(source: DataSourceDef): String =
    (source.service?.method ?: source.method ?: "GET").trim().uppercase().ifBlank { "GET" }

// Detach mutable inputs while preserving the scalar types supplied by callers.
internal fun snapshotInputValue(value: Any?): Any? = when (value) {
    is JsonElement -> JsonUtil.elementToAny(value)
    is Map<*, *> -> value.entries.associate { it.key.toString() to snapshotInputValue(it.value) }
    is List<*> -> value.map(::snapshotInputValue)
    is Number, is Boolean, is String, null -> value
    else -> value.toString()
}
