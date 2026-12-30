package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

private val emptyWindowMetadata = WindowMetadata()

class ForgeRuntime(
    endpoints: Map<String, EndpointConfig>,
    val scope: CoroutineScope,
    val targetContext: ForgeTargetContext = ForgeTargetContext(platform = "android"),
    private val windowMetadataBaseUri: String = "forge/window",
    val reportRequestInspectionOnly: Boolean = false,
    private val reportInspectionObserver: ((PreparedReportRequest) -> Unit)? = null,
    private val frozenReportInspectionObserver:((String,String)->Unit)?=null
) {
    data class FilePreviewContent(val current: String = "", val previous: String = "", val diff: String = "")
    data class DataSourceFetchRequest(
        val windowId: String,
        val conversationId: String? = null,
        val dataSourceRef: String,
        val dataSource: DataSourceDef,
        val input: InputState,
        val resolvedInputs: Map<String, Any?> = emptyMap(),
        val invocationId: String? = null,
        val bypassCache: Boolean = false
    )

    data class DataSourceFetchResult(
        val rows: List<Map<String, Any?>> = emptyList(),
        val metrics: Map<String, Any?> = emptyMap(),
        val form: Map<String, Any?>? = null,
        val selection: Map<String, Any?>? = null,
        val rowIndex: Int? = null,
        val response: kotlinx.serialization.json.JsonElement? = null,
        val dataInfo: Map<String, Any?> = emptyMap()
    )

    private val json = Json { ignoreUnknownKeys = true }
    private val endpointRegistry = EndpointRegistry(endpoints)
    private val restClient = RestClient(endpointRegistry)
    private val signals = SignalRegistry()
    val nativeReportLifecycle = NativeReportLifecycle()
    private val dataSourceRuntime = DataSourceRuntime(signals, restClient, scope, reportRequestInspectionOnly) { context, input ->
        nativeReportLifecycle.canRead(context, input) { reportPreparationIsCurrent(it) }
    }
    private val windowRuntime = WindowRuntime(signals, dataSourceRuntime)
    internal val parameterResolver = ParameterResolver()
    val mutationCommands = MutationCommandRuntime()

    private val handlers = HandlerRegistry()
    private val execEngine = ExecutionEngine(this, handlers, parameterResolver, scope)
    private val pendingDialogs = mutableMapOf<String, PendingDialog>()
    private class DialogResultWaiter(val owned: Boolean = false) {
        val result = CompletableDeferred<Map<String, Any?>?>()
        var closed: DialogState? = null
    }
    private val pendingDialogResults = mutableMapOf<String, DialogResultWaiter>()
    private val pendingWindows = mutableMapOf<String, PendingWindow>()
    private var windowMetadataLoader: (suspend (String) -> WindowMetadata?)? = null
    private var windowMetadataRequestLoader: (suspend (WindowMetadataRequest) -> WindowMetadata?)? = null
    private var fileTextLoader: (suspend (String) -> String)? = null
    private var filePreviewLoader: (suspend (String, String) -> FilePreviewContent)? = null
    private var feedPatchHandler: ((String, FeedPatchOperation) -> Boolean)? = null
    @Volatile private var interactionObserver: ((ForgeInteraction) -> Unit)? = null
    @Volatile private var externalURLHandler: ((String) -> Unit)? = null

    val windows = windowRuntime.windows()

    init {
        dataSourceRuntime.setExecutor { execution, context, args ->
            execEngine.execute(execution, context, args, current = context.input.peek().reviewedWriter?.current)
        }
    }

    fun registerDataSourceLoader(
        loader: suspend (DataSourceFetchRequest) -> DataSourceFetchResult?
    ) {
        dataSourceRuntime.setRequestLoader { context, detachedReadId, exactInputs, checkedInputs ->
            val input = context.input.peek()
            val resolved = checkedInputs ?: if (exactInputs) input.parameters else parameterResolver.resolveFlat(context.dataSource.parameters, context)
            val parentInputs = if (detachedReadId == null && context.window.metadata.peek()?.preparedParentReaders?.contains(context.dataSourceRef) == true)
                JsonUtil.anyToElement(resolved) else null
            loader(
                DataSourceFetchRequest(
                    windowId = context.window.windowId,
                    conversationId = windows.value.firstOrNull { it.windowId == context.window.windowId }?.conversationId,
                    dataSourceRef = context.dataSourceRef,
                    dataSource = context.dataSource,
                    input = input,
                    resolvedInputs = resolved,
                    invocationId = detachedReadId ?: input.preparedDispatchId.takeIf { input.refreshOwner != null },
                    bypassCache = detachedReadId != null || input.refreshBypassCache
                )
            )?.let {
                DataSourceRuntime.LoaderResult(
                    rows = it.rows,
                    metrics = it.metrics,
                    form = it.form,
                    selection = it.selection,
                    rowIndex = it.rowIndex,
                    response = it.response,
                    dataInfo = it.dataInfo
                ).also { result -> result.admittedParentInputs = parentInputs }
            }
        }
    }

    fun registerWindowMetadataLoader(
        loader: suspend (String) -> WindowMetadata?
    ) {
        windowMetadataLoader = loader
    }

    fun registerWindowMetadataRequestLoader(
        loader: suspend (WindowMetadataRequest) -> WindowMetadata?
    ) {
        windowMetadataRequestLoader = loader
    }

    fun registerHandler(name: String, handler: Handler) {
        handlers.register(name, handler)
    }

    fun registerExternalURLHandler(handler: ((String) -> Unit)?) {
        externalURLHandler = handler
    }

    fun registerFileTextLoader(loader: suspend (String) -> String) {
        fileTextLoader = loader
    }

    suspend fun loadFileText(uri: String): String = fileTextLoader?.invoke(uri).orEmpty()

    fun registerFilePreviewLoader(loader: suspend (String, String) -> FilePreviewContent) { filePreviewLoader = loader }
    suspend fun loadFilePreview(tool: String, uri: String): FilePreviewContent? = filePreviewLoader?.invoke(tool, uri)

    fun registerFeedPatchHandler(handler: (windowId: String, operation: FeedPatchOperation) -> Boolean) {
        feedPatchHandler = handler
    }

    fun dispatchFeedPatch(windowId: String, operation: FeedPatchOperation): Boolean =
        feedPatchHandler?.invoke(windowId, operation) == true

    fun registerInteractionObserver(observer: ((ForgeInteraction) -> Unit)?) {
        interactionObserver = observer
    }

    fun emitInteraction(
        kind: String,
        windowId: String,
        dataSourceRef: String? = null,
        detail: Map<String, Any?> = emptyMap()
    ) {
        interactionObserver?.invoke(
            ForgeInteraction(
                kind = kind,
                windowId = windowId,
                windowKey = windows.value.firstOrNull { it.windowId == windowId }?.windowKey,
                dataSourceRef = dataSourceRef,
                detail = detail
            )
        )
    }

    @Synchronized
    fun openWindow(
        windowKey: String,
        title: String = windowKey,
        inTab: Boolean = true,
        parameters: Map<String, Any?> = emptyMap(),
        windowIdOverride: String? = null,
        conversationId: String? = null,
        presentation: String? = null,
        region: String? = null,
        workspaceSharePct: Int? = null,
        workspaceMinHeight: Int? = null,
        parentKey: String? = null,
        isModal: Boolean = false
    ): WindowState {
        if (windowIdOverride != null && windowState(windowIdOverride) != null &&
            pendingWindows[windowIdOverride]?.result != null) clearPendingWindow(windowIdOverride)
        val state = windowRuntime.openWindow(
            windowKey = windowKey,
            title = title,
            inTab = inTab,
            parameters = parameters,
            windowIdOverride = windowIdOverride,
            conversationId = conversationId,
            presentation = presentation,
            region = region,
            workspaceSharePct = workspaceSharePct,
            workspaceMinHeight = workspaceMinHeight,
            parentKey = parentKey,
            isModal = isModal
        )
        retireWindowResults(state.windowId)
        loadWindowMetadata(state, forceReload = true)
        return state
    }

    @Synchronized
    fun openWindowInline(
        windowKey: String,
        title: String = windowKey,
        inTab: Boolean = true,
        metadata: WindowMetadata,
        conversationId: String? = null,
        presentation: String? = null
    ): WindowState {
        val state = windowRuntime.openWindow(
            windowKey,
            title,
            inTab,
            emptyMap(),
            conversationId = conversationId,
            presentation = presentation,
            inline = metadata
        )
        retireWindowResults(state.windowId)
        val resolved = resolveMetadata(metadata)
        signals.metadata(state.windowId).set(resolved)
        reconcileWindowForm(state.windowId, resolved, state.parameters)
        return state
    }

    private val visibleSourceLeases = java.util.concurrent.ConcurrentHashMap<String, Pair<String, String?>>()
    fun registerVisibleWindowDependency(windowId: String, dataSourceRef: String? = null): String {
        val token = java.util.UUID.randomUUID().toString()
        visibleSourceLeases[token] = windowId to dataSourceRef
        return token
    }
    fun removeVisibleWindowDependency(token: String) { visibleSourceLeases.remove(token) }
    fun visibleWindowDataSourceRefs(windowId: String): List<String>? {
        val leases = visibleSourceLeases.values.filter { it.first == windowId }
        if (leases.isEmpty()) return null
        return leases.mapNotNull { it.second }.distinct()
    }

    internal fun registeredSource(windowId: String, ref: String) = dataSourceRuntime.registeredSource(windowId, ref)
    internal fun currentParentRows(window: WindowContext, ref: String, parameters: Map<String, Any?>) =
        dataSourceRuntime.currentParentRows(window, ref, parameters)
    internal val selectionReadTransport: Any? get() = dataSourceRuntime.readTransport
    internal val preparedSelections = PreparedSelectionRuntime(dataSourceRuntime)
    internal suspend fun readFilterOptions(source: DataSourceContext, ref: String, bypassCache: Boolean = false): List<Map<String, Any?>> {
        val read = dataSourceRuntime.HookReads(source, checkNotNull(source.window.metadata.peek()))
        return try { read.filterOptions(ref, bypassCache) } finally { read.close() }
    }

    internal suspend fun readSelectedRows(window: WindowContext, ref: String, parameters: Map<String, Any?>, invocationId: String) =
        dataSourceRuntime.readSelectionRows(window, ref, parameters, invocationId)

    internal suspend fun readMutationVerificationRows(window: WindowContext, ref: String, parameters: Map<String, Any?>,
        current: () -> Boolean, allowObjectResult: Boolean = false) =
        dataSourceRuntime.readSelectionRows(window, ref, parameters, java.util.UUID.randomUUID().toString(), exact = true,
            current = current, allowObjectResult = allowObjectResult)

    internal suspend fun readMutationPreparationRows(window: WindowContext, ref: String, parameters: Map<String, Any?>,
        current: () -> Boolean) =
        dataSourceRuntime.readSelectionRows(window, ref, parameters, java.util.UUID.randomUUID().toString(),
            current = current, mutationPreparation = true)

    internal suspend fun readFieldVerification(window: WindowContext, ref: String, parameters: Map<String, Any?>,
        current: () -> Boolean) =
        dataSourceRuntime.readVerificationResponse(window, ref, parameters, java.util.UUID.randomUUID().toString(), current)

    internal suspend fun configuredField(operation: String, key: String?, source: DataSourceContext?): Boolean {
        if (source == null || key == null) return false
        val window = source.window
        if (!signals.ownsMetadata(window.windowId, window.metadata) ||
            window.metadata.peek()?.resourceModels?.get("fieldVerification")?.fields?.containsKey(key) != true) return false
        return signals.fieldVerification(window.windowId) { ConfiguredFieldVerification(this, window) }
            ?.execute(operation, key, source) ?: false
    }

    fun registeredWindowDataSources(windowId: String) = dataSourceRuntime.registeredWindowContexts(windowId)

    private data class ReportPrefillAcknowledgment(val key: String, val acknowledged: Boolean)
    private val reportPrefills = java.util.concurrent.ConcurrentHashMap<String, ReportPrefillAcknowledgment>()
    val frozenNativeReports = NativeReportFrozenAdmissions(frozenReportInspectionObserver)
    val completedDatasetProofs=NativeReportCompletedDatasetProofs { frozenNativeReports.accountBinding() }
    fun bindNativeReportAccount(accountKey:String?) {
        val previous=frozenNativeReports.accountBinding()
        frozenNativeReports.bindAccount(accountKey)
        if(previous!=frozenNativeReports.accountBinding()) {
            completedDatasetProofs.clear()
            reportPrefills.clear();reportPreparations.clear()
            windows.value.forEach { nativeReportLifecycle.closeWindow(it.windowId) }
        }
    }
    fun verifiedCompletedReportDatasets(windowId:String):JsonArray? {
        val form=JsonUtil.anyToElement(windowContext(windowId).peekWindowForm()) as? JsonObject ?: return null
        val metadata=metadataSignal(windowId).peek()
        val conversationId=windowState(windowId)?.conversationId.orEmpty()
        val mat=form["reportMaterialization"] as? JsonObject ?: return null
        if(mat["status"]!=JsonPrimitive("completed")) return null
        val requestId=(mat["requestId"] as? JsonPrimitive)?.content.orEmpty()
        val handle=nativeReportLifecycle.handle(requestId)
        val completed=nativeReportLifecycle.completed(requestId)
        val owned=nativeReportLifecycle.completedDatasets(requestId)
        if(handle!=null && completed!=null && owned!=null && handle.admission.conversationId==conversationId && mat["reportRunId"]==JsonPrimitive(completed.reportRunId) &&
            form["reportStaticDatasets"]==owned && reportPreparationFormRevision(JsonUtil.asStringMap(JsonUtil.elementToAny(form)),metadata)==handle.admission.preparation.identity.formRevision) return owned
        val builder=(form["reportBuilderRef"] as? JsonPrimitive)?.content.orEmpty()
        val selected=metadata?.let { nativeReportMetadataConfiguration(JsonUtil.json.encodeToJsonElement(WindowMetadata.serializer(),it),builder) }
        if(selected!=null && frozenNativeReports.containsWindow(windowId)) {
            val stateKey=frozenNativeReports.stateKey(windowId) ?: return null
            val doc=nativeReportSelectedDocument(form,stateKey) ?: return null
            frozenNativeReportAdmission(windowId,builder,stateKey,selected.first,doc)?.let { return it.savedDatasets }
        }
        return completedDatasetProofs.verified(windowId,conversationId,form,metadata)
    }
    fun frozenNativeReportAdmission(windowId:String,builderRef:String,stateKey:String,configuration:JsonObject,document:JsonObject):NativeReportFrozenAdmission? {
        val capturedForm=JsonUtil.anyToElement(windowContext(windowId).peekWindowForm()) as? JsonObject ?: return null
        val capturedMetadata=metadataSignal(windowId).peek()
        val currentConfig=capturedMetadata?.let { nativeReportMetadataConfiguration(JsonUtil.json.encodeToJsonElement(WindowMetadata.serializer(),it),builderRef) }
        if(currentConfig?.first!=configuration) { frozenReportInspectionObserver?.invoke(windowId,"frozen-current-metadata-configuration-mismatch");frozenNativeReports.closeWindow(windowId);return null }
        val value=frozenNativeReports.current(windowId,windowState(windowId)?.conversationId.orEmpty(),capturedForm,configuration,document)
            ?.takeIf { it.admission.preparation.identity.builderRef==builderRef && it.admission.stateKey==stateKey } ?: return null
        if(currentConfig?.second!=value.admission.preparation.dataSourceRef) { frozenReportInspectionObserver?.invoke(windowId,"frozen-current-metadata-source-mismatch");frozenNativeReports.closeWindow(windowId);return null }
        val identity=value.admission.preparation.identity.copy(
            formRevision=reportPreparationFormRevision(JsonUtil.asStringMap(JsonUtil.elementToAny(capturedForm)),capturedMetadata),
            stateRevision=reportPreparationFingerprint(JsonObject(mapOf("authorState" to value.admission.authorState,"policyState" to value.admission.preparation.state,"configuration" to configuration))))
        return value.copy(admission=value.admission.copy(preparation=value.admission.preparation.copy(identity=identity,capturedAuthorState=value.admission.authorState,capturedPrefillIdentity=value.admission.prefillIdentity)))
    }
    fun observeReportPrefill(windowId: String, key: String, formRevision: String): Boolean {
        if (reportPreparationFormRevision(windowContext(windowId).peekWindowForm(), metadataSignal(windowId).peek()) != formRevision) return false
        return reportPrefills.compute(windowId) { _, previous ->
            if (previous?.key == key) previous else ReportPrefillAcknowledgment(key, false)
        }?.acknowledged == true
    }
    fun reportPrefillAcknowledged(windowId: String, key: String): Boolean = reportPrefills[windowId]?.let { it.key == key && it.acknowledged } == true
    fun acknowledgeReportPrefill(windowId: String, key: String, prepared: PreparedReportRequest) {
        if (!reportPreparationIsCurrent(prepared)) return
        reportPrefills.computeIfPresent(windowId) { _, previous -> if (previous.key == key) previous.copy(acknowledged = true) else previous }
    }

    private val reportPreparations = java.util.concurrent.ConcurrentHashMap<String, PreparedReportRequest>()

    fun publishPreparedReportRequest(prepared: PreparedReportRequest):Boolean {
        fun currentInput():Boolean {
            if(windowState(prepared.identity.windowId)==null) return false
            val form=windowContext(prepared.identity.windowId).peekWindowForm()
            val ref=form["reportBuilderRef"]?.toString()?.trim().orEmpty()
            return prepared.identity.formRevision==reportPreparationFormRevision(form,metadataSignal(prepared.identity.windowId).peek()) && (ref.isEmpty() || ref==prepared.identity.builderRef)
        }
        if(!currentInput()) return false
        val previous = reportPreparations.put(prepared.identity.windowId, prepared)
        if(!currentInput()) { reportPreparations.remove(prepared.identity.windowId,prepared);return false }
        if (previous != prepared) reportInspectionObserver?.invoke(prepared)
        return true
    }
    fun preparedReportRequest(windowId: String): PreparedReportRequest? {
        val prepared = reportPreparations[windowId] ?: return null
        val metadata = metadataSignal(windowId).peek()
        val form = windowContext(windowId).peekWindowForm()
        val ref = form["reportBuilderRef"]?.toString()?.trim().orEmpty()
        if (prepared.identity.formRevision != reportPreparationFormRevision(form, metadata) || (ref.isNotEmpty() && ref != prepared.identity.builderRef)) {
            return prepared.copy(status = "pending", reason = "stale-preparation")
        }
        return prepared
    }
    fun reportPreparationIsCurrent(prepared: PreparedReportRequest): Boolean = preparedReportRequest(prepared.identity.windowId)?.let {
        it == prepared && it.status == "ready"
    } == true

    fun closeWindow(windowId: String) = finishWindow(windowId)

    internal fun ownsWindow(window: WindowContext) = windowRuntime.owns(window)

    internal fun finishWindow(windowId: String, caller: WindowContext? = null,
        payload: Map<String, Any?>? = null, reason: String = "window_closed") {
        val result = synchronized(this) {
            if (caller != null && (caller.windowId != windowId || !ownsWindow(caller))) return
            if (windowState(windowId) == null) return
            val pending = pendingWindows.remove(windowId)
            pending?.result?.cancelOpening()
            if (pending != null && pending.result == null && payload != null) {
                val parent = dataSourceContext(pending.callerWindowId, pending.callerDataSourceRef)
                execEngine.outboundApply(pending.outbound, payload, parent)
            }
            retireWindowResults(windowId)
            removeWindow(windowId)
            pending?.result
        }
        if (result != null) {
            result.deliver(if (payload == null) mapOf("status" to "canceled", "canceled" to true, "reason" to reason)
                else mapOf("status" to "committed", "payload" to payload))
        }
    }

    private fun removeWindow(windowId: String) {
        metadataSignal(windowId).peek()?.dialogs?.forEach { dialog ->
            val key = "${windowId}Dialog${dialog.id}"
            val open = signals.dialog(key).peek()
            open.verifiedSelection?.dispose()
            open.onDismiss?.invoke(null)
            synchronized(this) {
                if (pendingDialogResults[key]?.owned == true) pendingDialogResults.remove(key)?.result?.complete(null)
            }
        }
        completedDatasetProofs.closeWindow(windowId)
        frozenNativeReports.closeWindow(windowId)
        reportPrefills.remove(windowId)
        nativeReportLifecycle.closeWindow(windowId)
        reportPreparations.remove(windowId)
        visibleSourceLeases.entries.removeIf { it.value.first == windowId }
        windowRuntime.closeWindow(windowId)
        scope.launch { mutationCommands.retireReadbacks(windowId) }
    }

    fun metadataSignal(windowId: String): Signal<WindowMetadata?> = signals.metadata(windowId)

    fun windowContext(windowId: String): WindowContext = windowRuntime.context(windowId, metadataSignal(windowId))

    fun windowState(windowId: String): WindowState? = windows.value.firstOrNull { it.windowId == windowId }

    fun setWindowFormValues(
        windowId: String,
        values: Map<String, Any?>,
        replace: Boolean = false,
        bumpPrefillRevision: Boolean = true
    ) {
        setWindowFormValue(windowId, values, replace, bumpPrefillRevision)
    }

    /** Replaces only simulated principal access lists; resource capabilities remain authoritative. */
    fun updatePreviewPrincipal(windowId: String, roles: Set<String>, features: Set<String>) {
        val signal = metadataSignal(windowId)
        val current = signal.peek() ?: return
        val authorization = current.authorizationSnapshot.toMutableMap()
        val principal = (authorization["principal"] as? JsonObject)?.toMutableMap() ?: mutableMapOf()
        principal["roles"] = JsonArray(roles.sorted().map(::JsonPrimitive))
        principal["features"] = JsonArray(features.sorted().map(::JsonPrimitive))
        authorization["principal"] = JsonObject(principal)
        signal.set(current.copy(authorizationSnapshot = authorization))
    }

    fun refreshDataSourceCollection(windowID: String, dataSourceRef: String) {
        windowContext(windowID).contextOrNull(dataSourceRef)?.fetchCollection()
    }

    fun execute(execution: ExecutionDef, context: DataSourceContext?, args: Map<String, Any?> = emptyMap()): Job? {
        return execEngine.execute(execution, context, args)
    }

    internal fun activateItemButton(
        item: ItemDef, source: DataSourceContext, clipboard: UserClipboardWrite?,
        args: Map<String, Any?> = mapOf("item" to item)
    ) {
        if (NativeWidgetContract.disabled(item)) return
        val current: (() -> Boolean)? = if (item.visibleWhen == null && item.disablingConditions.isEmpty()) null else {
            val owner = source.window.metadata.peek()
            fun(): Boolean {
                val facts = source.livePredicateInputs(item.predicateStores)
                return source.window.signals.ownsMetadata(source.window.windowId, source.window.metadata) &&
                    source.window.metadata.peek() === owner && facts.allows(item.visibleWhen) &&
                    item.disablingConditions.none { facts.allows(it) }
            }
        }
        if (current?.invoke() == false) return
        var grant = clipboard?.takeIf { NativeWidgetContract.kind(item) == "button" }
        for (event in item.on) {
            if (event.event == "onClick" || event.event == "onPress") {
                execEngine.dispatch(event, source, args, current, grant, item)
                grant = null
            }
        }
    }

    internal suspend fun activatePlainFooter(
        window: WindowContext, dialogId: String, action: ActionDef, source: DataSourceContext?,
        clipboard: UserClipboardWrite? = null
    ) {
        require(action.mutationCommand == null) { "Command footers must use the mutation executor." }
        val presentation = window.dialogSignal(dialogId).peek()
        val args = mapOf("dialogId" to dialogId, "windowId" to window.windowId)
        var completed = true
        for ((index, event) in action.on.withIndex()) {
            val result = execEngine.evaluateAction(event, source, args, applyEffects = true,
                clipboard = clipboard?.takeIf { index == 0 && !action.disabled && presentation.open && window.dialogSignal(dialogId).peek() === presentation })
            if (result == false || result == null) completed = false
        }
        if (action.close && completed) closeDialog(window.windowId, dialogId, expected = presentation, footerAction = action.id)
    }

    suspend fun evaluate(
        execution: ExecutionDef,
        context: DataSourceContext?,
        args: Map<String, Any?> = emptyMap()
    ): Any? = execEngine.evaluate(execution, context, args)

    suspend fun evaluateMetadataAction(
        execution: ExecutionDef,
        context: DataSourceContext,
        args: Map<String, Any?> = emptyMap()
    ): Any? {
        val handler = execution.handler?.trim().orEmpty()
        val metadata = context.window.metadata.peek() ?: return null
        val code = metadata.actions?.code?.trim().orEmpty()
        if (handler.isBlank() || code.isBlank()) return null
        val localName = metadata.actionNamespace(handler)?.let { handler.removePrefix("$it.") }
        return ActionHookRuntime.invoke(code, handler, JsonUtil.anyToElement(args), fallbackName = localName)
            ?.let(JsonUtil::elementToAny)
    }

    /** Project the active page without attaching dormant readers or executing datasource effects. */
    internal suspend fun tableDisplayValues(
        context: DataSourceContext, columns: Map<String, TableValueColumn>, rows: List<Map<String, Any?>>
    ): Map<Int, Map<String, Any?>> {
        if (columns.isEmpty() || rows.isEmpty()) return emptyMap()
        val window = context.window
        val metadata = window.metadata.peek() ?: return emptyMap()
        val code = metadata.actions?.code?.takeIf { it.isNotBlank() } ?: return emptyMap()
        val form = window.peekWindowForm()
        val collection = context.collection.peek()
        fun current() = window.signals.ownsMetadata(window.windowId, window.metadata) &&
            window.metadata.peek() === metadata && window.peekWindowForm() === form &&
            context.collection.peek() === collection && metadata.dataSources[context.dataSourceRef] === context.dataSource
        if (!current()) return emptyMap()
        val result = withContext(Dispatchers.Default) {
            val bindings = JsonObject(columns.mapValues { (_, column) ->
                val hooks = JsonArray(column.events.mapIndexed { index, event ->
                    val parameters = if (event.parameters.isEmpty()) emptyMap() else {
                        val inbound = parameterResolver.resolveOperation(event.parameters, context).inbound
                        inbound[""].orEmpty() + (inbound - "")
                    }
                    JsonObject(mapOf(
                        "execution" to column.executions[index],
                        "parameters" to JsonUtil.anyToElement(parameters)))
                })
                JsonObject(column.descriptor + ("hooks" to hooks))
            })
            val active = dataSourceRuntime.actionContexts(context, metadata)
            try {
                UIActionProjection.displayValues(code, metadata, context, actionSnapshots(active), form, bindings, rows)
            } catch (failure: TableValueFailure) {
                if (current()) throw failure else emptyMap()
            }
        }
        currentCoroutineContext().ensureActive()
        return if (current()) result else emptyMap()
    }

    internal fun canProjectMetadataExecution(execution: ExecutionDef, context: DataSourceContext?): Boolean {
        val handler = execution.handler?.trim().orEmpty()
        val metadata = context?.window?.metadata?.peek() ?: return false
        return metadata.actionNamespace(handler) != null && !metadata.actions?.code.isNullOrBlank()
    }

    internal suspend fun evaluateMetadataExecution(
        execution: ExecutionDef,
        context: DataSourceContext,
        args: Map<String, Any?>,
        applyEffects: Boolean,
        current: () -> Boolean = { true },
        checkVerificationEdits: Boolean = true,
        sourceSnapshotOnly: Boolean = false,
        clipboard: UserClipboardWrite? = null,
        button: ItemDef? = null
    ): Any? {
        val metadata = context.window.metadata.peek() ?: return null
        val code = metadata.actions?.code?.trim().orEmpty()
        val handler = execution.handler?.trim().orEmpty()
        if (code.isBlank() || handler.isBlank()) return null
        val contexts = if (sourceSnapshotOnly) mapOf(context.dataSourceRef to context)
            else dataSourceRuntime.actionContexts(context, metadata)
        val snapshots = actionSnapshots(contexts, includeCollection = !sourceSnapshotOnly)
        val executionValue = mapOf(
            "handler" to execution.handler,
            "event" to execution.event,
            "args" to execution.args,
            "parameters" to execution.parameters
        )
        val reads = if (applyEffects && !sourceSnapshotOnly) dataSourceRuntime.HookReads(context, metadata, current,
            clipboard?.takeIf { execution.event == "onClick" && execution.async != true && it.liveSurface() }, button,
            windowRuntime, args["dialogId"] as? String) else null
        val projection = try {
            UIActionProjection.project(
                reads = reads,
                code = code,
                functionName = handler,
                namespace = metadata.actionNamespace(handler),
                source = context.dataSourceRef,
                snapshots = snapshots,
                windowForm = JsonUtil.anyToElement(context.window.peekWindowForm()) as JsonObject,
                props = JsonUtil.anyToElement(args + ("execution" to executionValue)) as JsonObject,
                authorization = JsonObject(metadata.authorizationSnapshot), windowKey = metadata.windowKey,
                actionNamespaces = metadata.actionNamespaces,
                verification = context.window.verificationProjection(checkVerificationEdits),
                hookMetadata = metadata.verificationHookMetadata
            )
        } catch (stale: DataSourceRuntime.HookSuperseded) {
            if (clipboard == null) throw stale
            return false
        }
        if (applyEffects && current()) applyUIActionEffects(context, projection.effects, metadata, reads,
            current.takeIf { execution.event == "onResult" || execution.event == "onClose" },
            requireRefresh = execution.event == "onResult")
        return projection.result?.let(JsonUtil::elementToAny)
    }

    internal fun actionSnapshots(contexts: Map<String, DataSourceContext>, includeCollection: Boolean = true,
        draftSnapshot: Boolean = false): JsonObject = JsonObject(contexts.mapValues { (_, target) ->
        val selection = target.selection.peek()
        val input = target.input.peek()
        JsonObject(buildMap {
            put("selection", JsonUtil.anyToElement(mapOf("selected" to selection.selected, "selection" to selection.selection, "rowIndex" to selection.rowIndex)))
            put("input", JsonUtil.anyToElement(mapOf("filter" to input.filter, "parameters" to input.parameters, "page" to input.page, "fetch" to input.fetch, "refresh" to input.refresh)))
            if (!draftSnapshot) {
                target.projectForm(this)
                put("collection", if (includeCollection) JsonUtil.anyToElement(target.collection.peek()) else JsonArray(emptyList()))
                put("metrics", JsonUtil.anyToElement(target.metrics.peek()))
                put("control", JsonUtil.anyToElement(target.control.peek().bindingValues()))
                put("pageSize", JsonUtil.anyToElement(target.dataSource.paging?.size ?: 0))
            }
        })
    })

    private suspend fun applyUIActionEffects(source: DataSourceContext, effects: List<UIActionEffect>,
        metadata: WindowMetadata, reads: DataSourceRuntime.HookReads?, current: (() -> Boolean)? = null,
        requireRefresh: Boolean = false) {
        effects.forEach { effect ->
            if (current?.invoke() == false) return
            val value = JsonUtil.elementToAny(effect.value)
            val target = effect.ref?.let { ref -> if (ref == source.dataSourceRef) source else source.window.contextOrNull(ref) }
            when (effect.kind) {
                "form", "seedForm", "resetFormDirty" -> if (value is Map<*, *>) {
                    target?.applyProjectedForm(effect.kind, JsonUtil.asStringMap(value))
                }
                "collection" -> (value as? List<*>)?.let { rows ->
                    target?.collection?.set(rows.mapNotNull { JsonUtil.asStringMap(it).takeIf { row -> row.isNotEmpty() } })
                }
                "selection" -> (value as? Map<*, *>)?.let { payload ->
                    target?.setSelection(projectedSelection(payload))
                }
                "windowForm" -> (value as? Map<*, *>)?.let { setWindowFormValues(source.window.windowId, it.entries.associate { entry -> entry.key.toString() to entry.value }, bumpPrefillRevision = false) }
                "windowFormPatch" -> (value as? Map<*, *>)?.let { setWindowFormValues(source.window.windowId, it.entries.associate { entry -> entry.key.toString() to entry.value }, bumpPrefillRevision = false) }
                "request" -> {
                    if (target == null) {
                        if (requireRefresh) return
                    } else {
                        val receipt = dataSourceRuntime.applyProjectedRequest(target, JsonUtil.asStringMap(value),
                            resultOwner = current.takeIf { requireRefresh })
                        if (receipt != null && (!receipt.recordsConfirmed || receipt.error != null || receipt.cause != null)) {
                            // The reader already reported this attempt's error. Later result effects depend on its success.
                            return
                        }
                    }
                }
                "resetSelection" -> target?.resetSelection()
                "configuredField" -> if (source.window.metadata.peek() === metadata) {
                    val request = JsonUtil.asStringMap(value)
                    configuredField(request["operation"]?.toString().orEmpty(), request["key"]?.toString(), target ?: source)
                }
                "openDialog" -> applyProjectedOpenDialog(source, value, metadata)
                "closeDialog" -> JsonUtil.asStringMap(value)["dialogId"]?.toString()?.let { closeDialog(source.window.windowId, it) }
                "openWindow" -> applyProjectedOpenWindow(source, value)
                "openTarget" -> applyProjectedOpenTarget(source, value, metadata, reads)
                "commitWindow", "closeWindow" -> {
                    val payload = if (effect.kind == "commitWindow") JsonUtil.asStringMap(JsonUtil.asStringMap(value)["payload"]) else null
                    finishWindow(source.window.windowId, source.window, payload)
                    return
                }
                "openURL" -> {
                    val href = JsonUtil.asStringMap(value)["href"]?.toString()?.trim().orEmpty()
                    val scheme = runCatching { java.net.URI(href).scheme?.lowercase() }.getOrNull()
                    if (scheme in setOf("http", "https", "mailto", "tel")) externalURLHandler?.invoke(href)
                }
            }
        }
    }

    private fun applyProjectedOpenDialog(source: DataSourceContext, value: Any?, metadata: WindowMetadata) {
        val payload = JsonUtil.asStringMap(value)
        val projectedExecution = JsonUtil.asStringMap(payload["execution"])
        val args = projectedExecution["args"] as? List<*>
        val dialogId = payload["dialogId"]?.toString() ?: args?.firstOrNull()?.toString() ?: return
        if (metadata.dialogs.none { it.id == dialogId }) return
        val parameters = JsonUtil.asStringMap(payload["parameters"])
        val options = JsonUtil.asStringMap(args?.getOrNull(1))
        openDialog(source.window.windowId, dialogId, parameters, options["selectionMode"]?.toString(), source.dataSourceRef)
    }

    private fun applyProjectedOpenWindow(source: DataSourceContext, value: Any?, metadata: WindowMetadata? = null,
        reads: DataSourceRuntime.HookReads? = null) {
        val payload = JsonUtil.asStringMap(value)
        val projectedExecution = JsonUtil.asStringMap(payload["execution"])
        val args = projectedExecution["args"] as? List<*>
        val windowKey = payload["windowKey"]?.toString() ?: args?.firstOrNull()?.toString() ?: return
        val title = payload["windowTitle"]?.toString() ?: payload["title"]?.toString() ?: args?.getOrNull(1)?.toString() ?: windowKey
        val parameters = JsonUtil.asStringMap(payload["parameters"])
        val inTab = payload["inTab"] as? Boolean ?: true
        // A named return keeps its existing ownership and dialog lifetime.
        val dialogId = if ("onResult" in payload) null else
            (payload["closeDialogOnOpen"] as? String)?.takeIf { it.isNotBlank() }
        if (metadata == null || ("onResult" !in payload && dialogId == null)) {
            openWindow(windowKey, title, inTab = inTab, parameters = parameters)
            return
        }
        if (windowKey.isBlank() || (dialogId != null && dialogId !in metadata.dialogIndex)) return
        val handler = payload["onResult"] as? String
        if ("onResult" in payload && handler == null) return
        if (handler != null && (metadata.actionNamespace(handler) == null || payload["awaitResult"] == true ||
            payload["outbound"] != null)) return
        val bindings = if (handler == null || "reviewedScope" !in payload) emptyList() else {
            val raw = payload["reviewedScope"] as? List<*> ?: return
            if (raw.isEmpty()) return
            val reviewed = try {
                json.decodeFromJsonElement<List<MutationReviewedScopeDef>>(JsonUtil.anyToElement(raw))
            } catch (_: IllegalArgumentException) { return }
            if (reviewed.any { !it.valid }) return
            reviewed
        }
        val id = java.util.UUID.randomUUID().toString()
        synchronized(this) {
            val owner = PendingWindowResult(this, source, metadata, handler, bindings, parameters, id, dialogId)
            if (!owner.observe(reads)) return
            val pending = PendingWindow(source.window.windowId, source.dataSourceRef, emptyList()).also { it.result = owner }
            registerPendingWindow(id, pending)
            try {
                openWindow(windowKey, title, inTab = inTab, parameters = parameters, windowIdOverride = id,
                    conversationId = dialogId?.let { windowState(source.window.windowId)?.conversationId })
            } catch (failure: Exception) {
                clearPendingWindow(id)
                throw failure
            }
        }
    }

    private fun applyProjectedOpenTarget(source: DataSourceContext, value: Any?, metadata: WindowMetadata,
        reads: DataSourceRuntime.HookReads?) {
        val payload = JsonUtil.asStringMap(value)
        val target = JsonUtil.asStringMap(payload["target"]).ifEmpty { payload }
        when (target["kind"]?.toString()?.lowercase()) {
            "dialog" -> applyProjectedOpenDialog(source, target, metadata)
            "window" -> applyProjectedOpenWindow(source, target, metadata, reads)
            "external", "url", "link" -> {
                val href = target["href"]?.toString() ?: target["url"]?.toString() ?: return
                val scheme = runCatching { java.net.URI(href).scheme?.lowercase() }.getOrNull()
                if (scheme in setOf("http", "https", "mailto", "tel")) externalURLHandler?.invoke(href)
            }
        }
    }

    private fun loadWindowMetadata(window: WindowState, forceReload: Boolean = false) {
        val destination = windowContext(window.windowId)
        val owner = pendingWindow(window.windowId)?.result
        owner?.observeChild(destination)
        val opening = owner?.takeIf { it.openingFromDialog }
        val load = scope.launch(Dispatchers.IO) {
            try {
                synchronized(this@ForgeRuntime) {
                    if (!ownsWindow(destination)) return@launch
                    if (opening?.current() == false) throw CancellationException("Dialog target superseded")
                    if (!forceReload && destination.metadata.peek() != null) return@launch
                    if (forceReload) destination.metadata.set(null)
                }
                // A scoped loader's empty reply must not fall through to an unrelated transport.
                fun supplied(value: WindowMetadata?) = if (opening == null) value else
                    checkNotNull(value) { "Window loader returned no metadata." }
                val loaded = window.inlineMetadata ?: windowMetadataRequestLoader?.let { loader ->
                    supplied(loader(WindowMetadataRequest(window.windowId, window.windowKey, window.parameters, window.conversationId)))
                } ?: windowMetadataLoader?.let { supplied(it(window.windowKey)) }
                val metadata = loaded ?: restClient.get("appAPI", "${windowMetadataBaseUri.trimEnd('/')}/${window.windowKey}") { body ->
                    val parsed = json.parseToJsonElement(body)
                    val resolved = MetadataResolver.resolve(parsed, targetContext) ?: parsed
                    json.decodeFromJsonElement<WindowMetadata>(normalizeWindowMetadataJson(resolved))
                }
                currentCoroutineContext().ensureActive()
                synchronized(this@ForgeRuntime) {
                    if (!ownsWindow(destination)) return@launch
                    if (opening?.current() == false) throw CancellationException("Dialog target superseded")
                    if (opening != null) check(metadata != emptyWindowMetadata) { "Window loader returned empty metadata." }
                    destination.metadata.set(metadata)
                    if (!ownsWindow(destination)) return@launch
                    reconcileWindowForm(window.windowId, metadata, window.parameters)
                    if (opening != null && ownsWindow(destination)) {
                        if (!opening.current()) throw CancellationException("Dialog target superseded")
                        opening.loaded()
                    }
                }
            } catch (cancelled: CancellationException) {
                if (opening != null || pendingWindow(window.windowId)?.result != null) finishWindow(window.windowId, destination)
                throw cancelled
            } catch (error: Exception) {
                synchronized(this@ForgeRuntime) {
                    if (!ownsWindow(destination)) return@launch
                    destination.metadata.set(null)
                    if (pendingWindows[window.windowId]?.result != null) {
                        finishWindow(window.windowId, destination, reason = "load_failed")
                    }
                }
                reportWindowFailure("load", window.windowId, error)
            }
        }
        if (opening != null) {
            opening.observeLoad(load)
            // A cancelled scope can skip the coroutine body entirely.
            load.invokeOnCompletion { cause ->
                if (cause is CancellationException && ownsWindow(destination)) finishWindow(window.windowId, destination)
            }
        }
    }

    internal fun reportWindowFailure(phase: String, id: String, error: Exception) {
        val context = scope.coroutineContext
        val handler = context[CoroutineExceptionHandler]
        if (handler != null) handler.handleException(context, error)
        else println("Forge window phase=$phase windowId=$id cause=${error.javaClass.simpleName}")
    }

    data class WindowMetadataRequest(
        val windowId: String,
        val windowKey: String,
        val parameters: Map<String, Any?> = emptyMap(),
        val conversationId: String? = null
    )

    private fun resolveMetadata(metadata: WindowMetadata): WindowMetadata {
        val parsed = json.parseToJsonElement(json.encodeToString(metadata))
        val resolved = MetadataResolver.resolve(parsed, targetContext) ?: parsed
        return json.decodeFromJsonElement(normalizeWindowMetadataJson(resolved))
    }

    @Synchronized
    internal fun openDialog(
        windowId: String,
        dialogId: String,
        args: Map<String, Any?>,
        selectionMode: String? = null,
        callerDataSourceRef: String? = null,
        reviewArguments: Map<String, Any?>? = null,
        preparedSelection: VerifiedDialogSelection? = null
    ) {
        val signal = signals.dialog("${windowId}Dialog$dialogId")
        val previous = signal.peek()
        val window = windowContext(windowId)
        val metadata = window.metadata.peek()
        val dialog = metadata?.dialogIndex?.get(dialogId)
        val sourceRef = dialog?.content?.dataSourceRef ?: dialog?.dataSourceRef ?: callerDataSourceRef
        if (previous.open && (previous.initializing || (previous.args == args &&
                previous.selectionMode == selectionMode && previous.sourceDataSourceRef == sourceRef))) return
        val source = sourceRef?.let(window::contextOrNull)
        val hooks = if (previous.open) emptyList() else dialog?.on.orEmpty().filter { it.event == "onOpen" }
        val caller = callerDataSourceRef?.takeIf { it != sourceRef }?.let(window::contextOrNull)
        val verifiedSelection = preparedSelection ?: if (caller != null && dialog?.actions?.any { it.mutationCommand?.reconcile?.verify != null } == true)
            VerifiedDialogSelection.capture(caller) else null
        val reviewedScope = ReviewedDialogScope.capture(dialog, sourceRef.takeIf { reviewArguments == null }, reviewArguments ?: args, metadata?.authorizationSnapshot.orEmpty())
        val explicitRead = dialog?.fetchOnOpen == true && source != null
        val closeAction = if (dialog == null || dialog.closeHooks.isEmpty()) null else
            dialogCloseAction(window, metadata, source, dialogId, signal, dialog.closeHooks)
        var openingRead: Job? = null
        val next = DialogState(open = true, selectionMode = selectionMode, props = args, args = args,
            initializing = hooks.isNotEmpty(), sourceDataSourceRef = sourceRef, verifiedSelection = verifiedSelection,
            reviewedScope = reviewedScope,
            onDismiss = if (!explicitRead) closeAction else { closed ->
                openingRead?.cancel()
                if (closeAction != null) closeAction(closed)
            })
        previous.onDismiss?.invoke(null)
        previous.sourceDataSourceRef?.let { registeredSource(windowId, it)?.sourceForm()?.fileReceipts?.get()?.dismiss(previous) }
        previous.reviewedScope?.settleBeforeClose()
        previous.verifiedSelection?.dispose()
        val key = "${windowId}Dialog$dialogId"
        if (previous.open && pendingDialogResults[key]?.owned == true) {
            pendingDialogResults.remove(key)?.result?.complete(null)
        }
        // A picker must not expose the last presentation's choices while its new read is pending.
        if (explicitRead && selectionMode != null && source != null) {
            source.resetSelection(selectionMode)
            source.collection.set(emptyList())
        }
        signal.set(next)
        if (previous.open) scope.launch { mutationCommands.retireReadbacks(windowId, previous) }
        val fetch = dialog?.fetchOnOpen ?: (dialog?.content?.fetchData != false)
        if (source != null) {
            if (args.isNotEmpty()) {
                val scoped = JsonUtil.asStringMap(args[source.dataSourceRef]).ifEmpty { args }
                source.setDialogInputParameters(scoped, fetch = fetch && !explicitRead)
            }
            if (explicitRead) {
                scope.launch(start = CoroutineStart.UNDISPATCHED) {
                    if (signal.peek() !== next) return@launch
                    val owner = checkNotNull(coroutineContext[Job])
                    openingRead = owner
                    val release = window.metadata.observeChanges { if (it !== metadata) owner.cancel() }
                    try {
                        source.fetchBoundCollection(source.input.peek(), openingDialog = true)
                    } finally {
                        release()
                    }
                }
            } else if (args.isEmpty() && fetch && !source.control.peek().loading && source.collection.peek().isEmpty()) {
                source.fetchCollection()
            }
        }
        if (hooks.isNotEmpty()) scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            try {
                for (hook in hooks) {
                    if (signal.peek() !== next) return@launch
                    execEngine.evaluate(hook, source, mapOf("dialogId" to dialogId, "windowId" to windowId),
                        applyEffects = true, current = { signal.peek() === next }, required = true)
                }
                signal.update { if (it === next) next.copy(initializing = false) else it }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                signal.update { if (it === next) next.copy(initializing = false, initializationError = error.message ?: "Dialog initialization failed.") else it }
            }
        }
    }

    /** A replacement retires its predecessor without running that presentation's close actions. */
    private fun dialogCloseAction(window: WindowContext, metadata: WindowMetadata, source: DataSourceContext?,
        dialogId: String, signal: Signal<DialogState>, hooks: List<ExecutionDef>): (DialogState?) -> Unit {
        val stale = java.util.concurrent.atomic.AtomicBoolean()
        val release = window.metadata.observeChanges { if (it !== metadata) stale.set(true) }
        return { closed ->
            if (closed == null) release()
            else scope.launch {
                fun current() = !stale.get() && signal.peek() === closed && ownsWindow(window) &&
                    window.metadata.peek() === metadata && (source == null ||
                    registeredSource(window.windowId, source.dataSourceRef)?.form === source.form)
                try {
                    val params = mapOf("dialogId" to dialogId, "windowId" to window.windowId, "parameters" to closed.args)
                    for (hook in hooks) {
                        currentCoroutineContext().ensureActive()
                        if (!current()) return@launch
                        execEngine.evaluate(hook, source, params, applyEffects = true, current = ::current, required = true)
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    if (current()) reportWindowFailure("dialog.onClose", window.windowId, error)
                }
            }.invokeOnCompletion { release() }
        }
    }

    @Synchronized
    internal fun closeDialog(windowId: String, dialogId: String, expected: DialogState? = null, result: Map<String, Any?>? = null,
        footerAction: String? = null) {
        val dialogKey = "${windowId}Dialog$dialogId"
        val sig = signals.dialog("${windowId}Dialog$dialogId")
        val current = sig.peek()
        if (expected != null && (!current.open || current !== expected)) return
        val waiter = pendingDialogResults.remove(dialogKey)
        pendingDialogs.remove(dialogKey)
        // Publishing the closed state can synchronously reopen this key and register a new waiter.
        current.sourceDataSourceRef?.let { registeredSource(windowId, it)?.sourceForm()?.fileReceipts?.get()?.dismiss(current) }
        current.reviewedScope?.settleBeforeClose()
        val refreshes = current.reviewedScope?.takeRefreshes(footerAction).orEmpty()
        current.verifiedSelection?.dispose()
        val closed = current.copy(open = false, verifiedSelection = null, reviewedScope = null, onDismiss = null)
        waiter?.closed = closed
        sig.set(closed)
        waiter?.result?.complete(result)
        if (current.open) current.onDismiss?.invoke(closed)
        if (current.open) scope.launch { mutationCommands.retireReadbacks(windowId, current) }
        if (refreshes.isNotEmpty()) scope.launch {
            for (refresh in refreshes) {
                if (sig.peek() !== closed) break
                refresh { sig.peek() === closed }
            }
        }
    }

    fun closeDialogPublic(windowId: String, dialogId: String) {
        closeDialog(windowId, dialogId)
    }

    internal fun dataSourceContext(windowId: String, dataSourceRef: String): DataSourceContext {
        return windowContext(windowId).context(dataSourceRef)
    }

    @Synchronized
    internal fun registerPendingDialog(dialogKey: String, pending: PendingDialog) {
        pendingDialogs[dialogKey] = pending
    }

    @Synchronized
    internal fun pendingDialog(dialogKey: String): PendingDialog? =
        pendingDialogs[dialogKey].takeUnless { pendingDialogResults[dialogKey]?.owned == true }

    @Synchronized internal fun registerPendingWindow(windowId: String, pending: PendingWindow) {
        pendingWindows.put(windowId, pending)?.result?.dispose()
    }

    @Synchronized internal fun pendingWindow(windowId: String): PendingWindow? = pendingWindows[windowId]

    @Synchronized internal fun clearPendingWindow(windowId: String) {
        pendingWindows.remove(windowId)?.result?.dispose()
    }

    private fun retireWindowResults(owner: String) {
        // A host can reuse a pending child's ID as the key of an inline replacement.
        // The initial open registers its return before starting the load.
        if (pendingWindows[owner]?.result?.loadInProgress == true) clearPendingWindow(owner)
        pendingWindows.entries.removeAll { (_, pending) ->
            if (pending.callerWindowId != owner || pending.result == null) false
            else { pending.result?.dispose(); true }
        }
    }

    suspend fun awaitDialogResult(windowId: String, dialogId: String): Map<String, Any?>? {
        val waiter = synchronized(this) {
            val key = "${windowId}Dialog$dialogId"
            if (pendingDialogResults[key]?.owned == true) return null
            pendingDialogResults.getOrPut(key) { DialogResultWaiter() }.result
        }
        return waiter.await()
    }

    fun presentDialog(
        windowId: String,
        dialogId: String,
        parameters: Map<String, Any?> = emptyMap(),
        selectionMode: String? = null
    ): Boolean {
        val metadata = metadataSignal(windowId).peek() ?: return false
        if (metadata.dialogs.none { it.id == dialogId }) {
            return false
        }
        openDialog(windowId, dialogId, parameters, selectionMode)
        return true
    }

    suspend fun openDialogAwaitResult(
        windowId: String,
        dialogId: String,
        parameters: Map<String, Any?> = emptyMap(),
        selectionMode: String? = null
    ): Map<String, Any?>? {
        val waiter = synchronized(this) {
            if (!presentDialog(windowId, dialogId, parameters, selectionMode) || !windowContext(windowId).dialogSignal(dialogId).peek().open) return null
            val key = "${windowId}Dialog$dialogId"
            if (pendingDialogResults[key]?.owned == true) return null
            pendingDialogResults.getOrPut(key) { DialogResultWaiter() }.result
        }
        return waiter.await()
    }

    // The selection-only path owns one picker result. Ordinary dialogs
    // keep their existing shared waiter and output-mapping behavior.
    internal suspend fun openDialogAwaitResult(window: WindowContext, dialogId: String, parameters: Map<String, Any?>,
        current: () -> Boolean, selectionMode: String? = "single", consume: suspend (Map<String, Any?>, () -> Boolean) -> Unit) {
        val key = "${window.windowId}Dialog$dialogId"
        val signal = window.dialogSignal(dialogId)
        val waiter = synchronized(this) {
            if (!current() || signal.peek().open || pendingDialogResults.containsKey(key) ||
                window.metadata.peek()?.dialogIndex?.containsKey(dialogId) != true) return
            DialogResultWaiter(owned = true).also {
                pendingDialogResults[key] = it
                openDialog(window.windowId, dialogId, parameters, selectionMode = selectionMode)
            }
        }
        try {
            val payload = waiter.result.await() ?: return
            val closed = waiter.closed ?: return
            val completed = { current() && signal.peek() === closed }
            if (completed()) consume(payload, completed)
        } finally {
            synchronized(this) {
                if (pendingDialogResults[key] === waiter) {
                    closeDialog(window.windowId, dialogId)
                }
            }
        }
    }

    @Synchronized
    internal fun ownsMultiLookup(dialogKey: String) =
        pendingDialogResults[dialogKey]?.owned == true && signals.dialog(dialogKey).peek().selectionMode == "multi"

    internal suspend fun openSelectionOnlyLookup(context: DataSourceContext, item: ItemDef, dialogId: String,
        parameters: List<ParameterDef>, callback: ExecutionDef, presentationCurrent: () -> Boolean, multiple: Boolean) {
        val window = context.window
        val metadata = window.metadata.peek() ?: return
        val dialog = metadata.dialogIndex[dialogId] ?: return
        if (NativeWidgetContract.disabled(item)) return
        if (item.visibleWhen != null || item.disablingConditions.isNotEmpty()) {
            val facts = context.livePredicateInputs(item.predicateStores)
            if (!facts.allows(item.visibleWhen) || item.disablingConditions.any { facts.allows(it) }) return
        }
        val job = kotlinx.coroutines.currentCoroutineContext()[kotlinx.coroutines.Job]
        val draft = if (multiple) context.form.peek() else null
        val input = if (multiple) context.input.peek() else null
        val parent = if (multiple) window.peekWindowForm() else null
        val selected = if (multiple) context.selection.peek() else null
        fun current() = job?.isActive != false && presentationCurrent() &&
            window.signals.ownsMetadata(window.windowId, window.metadata) && window.metadata.peek() === metadata &&
            (!multiple || (context.form.peek() === draft && context.input.peek() === input &&
                context.selection.peek() === selected && window.peekWindowForm() === parent))

        val bindings = parameterResolver.resolve(parameters, context)
        val destination = dialog.content?.dataSourceRef ?: dialog.dataSourceRef ?: context.dataSourceRef
        val inputs = mutationTargetParameters(bindings.inbound[destination] ?: bindings.inbound[""] ?: emptyMap())
        val mode = if (multiple) "multi" else "single"
        openDialogAwaitResult(window, dialogId, inputs, ::current, mode) { payload, stillCurrent ->
            val args = if (multiple) {
                val rows = payload["selection"] as? List<*> ?: return@openDialogAwaitResult
                if (rows.isEmpty() || rows.any { it !is Map<*, *> || it.isEmpty() }) return@openDialogAwaitResult
                if (payload["cancelled"] == true || payload["canceled"] == true) return@openDialogAwaitResult
                mapOf("item" to item, "records" to rows)
            } else {
                val record = when {
                    "selected" in payload || "selection" in payload -> {
                        val rows = payload["selection"] as? List<*>
                        if ((rows?.size ?: 0) > 1) null
                        else JsonUtil.asStringMap(payload["selected"] ?: rows?.singleOrNull()).takeIf { it.isNotEmpty() }
                    }
                    else -> payload.takeIf { it.isNotEmpty() }
                } ?: return@openDialogAwaitResult
                if (!stillCurrent()) return@openDialogAwaitResult
                val presentOutputs = bindings.outbound.filter { parameter ->
                    val path = parameter.location ?: parameter.name ?: return@filter false
                    SelectorUtil.resolveParts(record, path.split('.'), SelectorUtil.Missing) !== SelectorUtil.Missing
                }
                execEngine.outboundApply(presentOutputs, record, context)
                val value = SelectorUtil.resolve(context.form.peek(), item.dataField ?: item.id)
                mapOf("item" to item, "record" to record, "value" to value)
            }
            if (!stillCurrent()) return@openDialogAwaitResult
            try {
                execEngine.evaluate(callback, context, args,
                    applyEffects = true, current = stillCurrent, required = true)
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                println("Forge lookup action failed [${callback.handler}]: ${error.message}")
            }
        }
    }

    fun isReadOnly(execution: ExecutionDef, context: DataSourceContext?): Boolean {
        return execEngine.evaluateReadOnly(execution, context)
    }
}

data class PendingDialog(
    val callerWindowId: String,
    val callerDataSourceRef: String,
    val outbound: List<ParameterDef>
)

data class PendingWindow(
    val callerWindowId: String,
    val callerDataSourceRef: String,
    val outbound: List<ParameterDef>
) {
    internal var result: PendingWindowResult? = null
}

class HandlerRegistry {
    private val map = mutableMapOf<String, Handler>()
    fun register(name: String, handler: Handler) {
        map[name] = handler
    }
    fun resolve(name: String): Handler? = map[name]
}

typealias Handler = suspend (ExecutionArgs) -> Any?

data class ExecutionArgs(
    val execution: ExecutionDef,
    val context: DataSourceContext?,
    val parameters: Map<String, Map<String, Any?>>,
    val args: Map<String, Any?>
) {
    internal var outbound: List<ParameterDef> = emptyList()
        private set

    internal constructor(execution: ExecutionDef, context: DataSourceContext?, resolution: ParameterResolution, args: Map<String, Any?>)
        : this(execution, context, resolution.inbound, args) {
        outbound = resolution.outbound
    }
}

class ExecutionEngine(
    private val runtime: ForgeRuntime,
    private val handlers: HandlerRegistry,
    private val parameterResolver: ParameterResolver,
    private val scope: CoroutineScope
) {
    fun execute(execution: ExecutionDef, context: DataSourceContext?, args: Map<String, Any?> = emptyMap(),
        current: (() -> Boolean)? = null): Job? = dispatch(execution, context, args, current, null)

    internal fun dispatch(execution: ExecutionDef, context: DataSourceContext?, args: Map<String, Any?>,
        current: (() -> Boolean)?, clipboard: UserClipboardWrite?, button: ItemDef? = null): Job? {
        val handlerName = execution.handler ?: return null
        val handler = handlers.resolve(handlerName) ?: builtIn(handlerName)
        if (handler != null) {
            val start = if (handlerName == "window.invalidateConfiguredField") CoroutineStart.UNDISPATCHED else CoroutineStart.DEFAULT
            return scope.launch(start = start) {
                invokeHandler(execution, context, args, handler, applyState = true, current = current)
            }
        }
        if (context != null && runtime.canProjectMetadataExecution(execution, context)) {
            return scope.launch {
                projectAction(execution, context, args, true, current ?: { true }, clipboard, button)
            }
        }
        return null
    }

    suspend fun evaluate(
        execution: ExecutionDef,
        context: DataSourceContext?,
        args: Map<String, Any?> = emptyMap(),
        applyEffects: Boolean = false,
        current: () -> Boolean = { true },
        required: Boolean = false
    ): Any? = evaluateAction(execution, context, args, applyEffects, current, required, null)

    internal suspend fun evaluateAction(
        execution: ExecutionDef, context: DataSourceContext?, args: Map<String, Any?>,
        applyEffects: Boolean, current: () -> Boolean = { true }, required: Boolean = false,
        clipboard: UserClipboardWrite?
    ): Any? {
        val handlerName = execution.handler ?: return null
        val handler = handlers.resolve(handlerName) ?: builtIn(handlerName)
        if (handler != null) return invokeHandler(execution, context, args, handler, applyState = applyEffects,
            current = current.takeIf { execution.event == "onClose" })
        if (context != null && runtime.canProjectMetadataExecution(execution, context)) {
            return projectAction(execution, context, args, applyEffects, current, clipboard)
        }
        check(!required) { "Dialog lifecycle handler is unavailable: $handlerName" }
        return null
    }

    private suspend fun projectAction(
        execution: ExecutionDef, context: DataSourceContext, args: Map<String, Any?>, applyEffects: Boolean,
        current: () -> Boolean, clipboard: UserClipboardWrite?, button: ItemDef? = null
    ): Any? = try {
        runtime.evaluateMetadataExecution(execution, context, args, applyEffects = applyEffects, current = current,
            clipboard = clipboard, button = button)
    } catch (failure: ClipboardWriteFailure) {
        // A platform exception can include the submitted text. Keep the cause inside the runtime.
        println("Forge clipboard write failed: ${failure.cause?.javaClass?.simpleName}")
        false
    }

    private suspend fun invokeHandler(
        execution: ExecutionDef,
        context: DataSourceContext?,
        args: Map<String, Any?>,
        handler: Handler,
        applyState: Boolean,
        current: (() -> Boolean)? = null
    ): Any? {
        if (current?.invoke() == false) return false
        val params = if (context != null) {
            if (execution.handler == "dataSource.setWindowFormData" && execution.event == "onInit") {
                // A caller or a restored draft can supply a value, including explicit null.
                val present = context.window.peekWindowForm()
                val parameters = execution.parameters.filterNot { it.input == "const" && it.name in present }
                parameterResolver.resolveOperation(parameters, context)
            } else if (execution.handler == "dataSource.setFormData" || execution.handler == "dataSource.setWindowFormData") {
                parameterResolver.resolveOperation(execution.parameters, context)
            } else parameterResolver.resolve(execution.parameters, context)
        } else {
            ParameterResolution(emptyMap(), emptyList())
        }
        val result = handler.invoke(ExecutionArgs(execution, context, params, args))
        if (applyState && result != false && execution.state.isNotEmpty() && context != null && current?.invoke() != false) {
            runtime.setWindowFormValues(
                context.window.windowId,
                execution.state.mapValues { JsonUtil.elementToAny(it.value) }
            )
        }
        return result
    }

    fun evaluateReadOnly(execution: ExecutionDef, context: DataSourceContext?): Boolean {
        return when (execution.handler) {
            "dataSource.noSelection" -> !(context?.hasSelection() ?: false)
            "dataSource.isFormDirty" -> context?.isFormDirty() ?: false
            "dataSource.isFormNotDirty" -> !(context?.isFormDirty() ?: false)
            else -> false
        }
    }

    private fun builtIn(name: String): Handler? = when (name) {
        "window.verifyConfiguredField", "window.reviewConfiguredField",
        "window.invalidateConfiguredField", "window.loadConfiguredField" -> { args ->
            runtime.configuredField(name.removePrefix("window.").removeSuffix("ConfiguredField"),
                args.execution.args.firstOrNull(), args.context)
        }
        "window.openPreparedDialog" -> handler@{ args ->
            val source = args.context ?: return@handler false
            runtime.preparedSelections.openPreparedDialog(runtime, source, args.execution).getOrDefault(false)
        }
        "window.openDialog" -> handler@{ args ->
            val dialogId = args.execution.args.getOrNull(0) ?: return@handler null
            val windowId = (args.args["windowId"] as? String) ?: args.context?.window?.windowId ?: return@handler null
            val callerCtx = args.context
            val explicitSelectionMode = (args.args["selectionMode"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
            val selectionMode = explicitSelectionMode ?: when (args.args["multiple"] as? Boolean) {
                true -> "multi"
                false -> "single"
                null -> null
            }
            if (callerCtx != null) {
                val dialogKey = "${windowId}Dialog$dialogId"
                runtime.registerPendingDialog(
                    dialogKey,
                    PendingDialog(
                        callerWindowId = callerCtx.window.windowId,
                        callerDataSourceRef = callerCtx.dataSourceRef,
                        outbound = args.outbound
                    )
                )
                val explicit = JsonUtil.asStringMap(args.args["parameters"])
                // Untargeted parameters occupy the resolver's default group. The
                // dialog keeps the groups, while review compares the launch values.
                val defaultLaunch = if (explicit.isEmpty() && args.parameters.size == 1) args.parameters[""] else null
                runtime.openDialog(windowId, dialogId, explicit.ifEmpty { args.parameters }, selectionMode,
                    callerCtx.dataSourceRef, reviewArguments = defaultLaunch)
                return@handler null
            }
            runtime.openDialog(windowId, dialogId, emptyMap(), selectionMode)
            null
        }
        "window.openWindow" -> handler@{ args ->
            val windowKey = args.execution.args.getOrNull(0) ?: return@handler null
            val title = args.execution.args.getOrNull(1) ?: windowKey
            val callerCtx = args.context
            val state = runtime.openWindow(windowKey, title, inTab = true, parameters = args.parameters)
            if (callerCtx != null) {
                if (args.outbound.isNotEmpty()) {
                    runtime.registerPendingWindow(
                        state.windowId,
                        PendingWindow(
                            callerWindowId = callerCtx.window.windowId,
                            callerDataSourceRef = callerCtx.dataSourceRef,
                            outbound = args.outbound
                        )
                    )
                }
            }
            null
        }
        "window.closeWindow", "window.cancel" -> handler@{ args ->
            val owner = args.context?.window
            val windowId = owner?.windowId ?: args.args["windowId"] as? String ?: return@handler null
            runtime.finishWindow(windowId, owner)
            null
        }
        "window.commit", "window.commitWindow" -> handler@{ args ->
            val owner = args.context?.window
            val windowId = owner?.windowId ?: args.args["windowId"] as? String ?: return@handler null
            val payload = JsonUtil.asStringMap(args.args["payload"]).takeIf { it.isNotEmpty() } ?: run {
                val selection = args.context?.peekSelection()
                when {
                    selection == null -> emptyMap()
                    selection.selection.isNotEmpty() -> buildMap {
                        put("selection", selection.selection)
                        selection.selected?.let { put("selected", it) }
                    }
                    selection.selected != null -> selection.selected
                    else -> emptyMap()
                }
            }
            runtime.finishWindow(windowId, owner, payload)
            null
        }
        "dialog.commit" -> handler@{ args ->
            val dialogId = (args.args["dialogId"] as? String) ?: args.execution.args.getOrNull(0) ?: return@handler null
            val windowId = (args.args["windowId"] as? String) ?: args.context?.window?.windowId ?: return@handler null
            val dialogKey = "${windowId}Dialog$dialogId"
            // Explicit empty or malformed multi results must not fall back to a previous selection.
            val supplied = args.args["payload"]
            val payload = if (runtime.ownsMultiLookup(dialogKey)) {
                when {
                    "payload" !in args.args -> mapOf("selection" to args.context?.peekSelection()?.selection)
                    supplied is List<*> -> mapOf("selection" to supplied)
                    else -> JsonUtil.asStringMap(supplied)
                }
            } else JsonUtil.asStringMap(supplied).takeIf { it.isNotEmpty() } ?: run {
                val selection = args.context?.peekSelection()
                when {
                    selection == null -> emptyMap()
                    selection.selection.isNotEmpty() -> buildMap {
                        put("selection", selection.selection)
                        selection.selected?.let { put("selected", it) }
                    }
                    selection.selected != null -> selection.selected
                    else -> emptyMap()
                }
            }
            val pending = runtime.pendingDialog(dialogKey)
            if (pending != null) {
                val callerCtx = runtime.dataSourceContext(pending.callerWindowId, pending.callerDataSourceRef)
                outboundApply(pending.outbound, payload, callerCtx)
            }
            runtime.closeDialog(windowId, dialogId, result = payload)
            null
        }
        "dialog.close" -> handler@{ args ->
            val dialogId = (args.args["dialogId"] as? String) ?: args.execution.args.getOrNull(0) ?: return@handler null
            val windowId = (args.args["windowId"] as? String) ?: args.context?.window?.windowId ?: return@handler null
            runtime.closeDialog(windowId, dialogId)
            null
        }
        "dataSource.fetchCollection" -> { args ->
            args.context?.fetchCollection()
            null
        }
        "dataSource.setFormData" -> handler@{ args ->
            val context = args.context ?: return@handler null
            val explicit = JsonUtil.asStringMap(args.args["values"])
            val parameters = JsonUtil.asStringMap(args.args["parameters"]).ifEmpty {
                args.parameters[context.dataSourceRef] ?: args.parameters[""] ?: emptyMap()
            }
            context.seedForm(explicit.ifEmpty { parameters })
            null
        }
        "dataSource.setWindowFormData" -> handler@{ args ->
            val windowId = (args.args["windowId"] as? String) ?: args.context?.window?.windowId ?: return@handler null
            val payload = JsonUtil.asStringMap(args.args["payload"]).takeIf { it.isNotEmpty() }
                ?: args.context?.let { args.parameters[it.dataSourceRef] }
                ?: args.parameters[""].orEmpty()
            if (payload.isNotEmpty()) {
                runtime.setWindowFormValue(windowId, payload)
            }
            null
        }
        "dataSource.handleAddNew" -> handler@{ args ->
            val context = args.context ?: return@handler null
            context.resetSelection()
            context.seedForm(emptyMap())
            null
        }
        "dataSource.noSelection" -> handler@{ args ->
            val context = args.context ?: return@handler true
            !context.hasSelection()
        }
        "dataSource.isFormNotDirty" -> handler@{ args ->
            val context = args.context ?: return@handler true
            !context.isFormDirty()
        }
        "dataSource.isFormDirty" -> handler@{ args ->
            val context = args.context ?: return@handler false
            context.isFormDirty()
        }
        "dataSource.setFilter" -> handler@{ args ->
            val context = args.context ?: return@handler null
            val directFilter = JsonUtil.asStringMap(args.args["filter"]).takeIf { it.isNotEmpty() }
            if (directFilter != null) {
                context.setFilter(directFilter)
                return@handler null
            }
            val next = context.peekFilter().toMutableMap()
            args.args.forEach { (key, value) ->
                if (key != "row" && key != "rowIndex" && key != "windowId" && value != null) {
                    next[key] = value
                }
            }
            context.setFilter(next)
            null
        }
        "reportRuntime.executeAction" -> handler@{ args ->
            val execution = JsonUtil.asStringMap(args.args["execution"]).takeIf { it.isNotEmpty() } ?: args.args
            val kind = (execution["kind"] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: return@handler null
            val handlerName: String
            val forwardedArgs: Map<String, Any?>
            when (kind) {
                "keep", "exclude" -> {
                    val refinement = JsonUtil.asStringMap(execution["refinement"]).takeIf { it.isNotEmpty() } ?: return@handler null
                    handlerName = "reportRuntime.applyRefinement"
                    forwardedArgs = mapOf("refinement" to refinement)
                }
                "drill" -> {
                    val refinement = JsonUtil.asStringMap(execution["refinement"]).takeIf { it.isNotEmpty() } ?: return@handler null
                    handlerName = "reportRuntime.applyDrillTransition"
                    forwardedArgs = buildMap {
                        put("refinement", refinement)
                        putAll(JsonUtil.asStringMap(execution["transition"]))
                    }
                }
                "detail" -> {
                    val detailRequest = JsonUtil.asStringMap(execution["detailRequest"]).takeIf { it.isNotEmpty() } ?: return@handler null
                    handlerName = "reportRuntime.openDetailTarget"
                    forwardedArgs = mapOf("detailRequest" to detailRequest)
                }
                "removeRefinement" -> {
                    val refinementId = (execution["refinementId"] ?: execution["refinementID"])?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: return@handler null
                    handlerName = "reportRuntime.removeRefinement"
                    forwardedArgs = mapOf("refinementId" to refinementId)
                }
                "clearRefinements" -> {
                    handlerName = "reportRuntime.clearRefinements"
                    forwardedArgs = emptyMap()
                }
                "undoRefinements" -> {
                    handlerName = "reportRuntime.undoRefinements"
                    forwardedArgs = emptyMap()
                }
                "redoRefinements" -> {
                    handlerName = "reportRuntime.redoRefinements"
                    forwardedArgs = emptyMap()
                }
                "exportPdf" -> {
                    val exportRequest = JsonUtil.asStringMap(execution["exportRequest"])
                        .takeIf { it.isNotEmpty() }
                        ?: return@handler null
                    handlerName = "reportRuntime.exportPdf"
                    forwardedArgs = mapOf("exportRequest" to exportRequest)
                }
                else -> return@handler null
            }
            val handler = handlers.resolve(handlerName)
                ?: return@handler mapOf("executed" to false, "reason" to "unsupportedExecution")
            handler.invoke(ExecutionArgs(ExecutionDef(handler = handlerName), args.context, emptyMap(), forwardedArgs))
                ?: mapOf("executed" to true, "branch" to kind)
        }
        "dataSource.toggleSelection" -> handler@{ args ->
            val row = JsonUtil.asStringMap(args.args["row"]).takeIf { it.isNotEmpty() } ?: return@handler null
            val rowIndex = (args.args["rowIndex"] as? Int) ?: -1
            args.context?.toggleSelection(row, rowIndex)
            null
        }
        else -> null
    }

    internal fun outboundApply(outbound: List<ParameterDef>, payload: Map<String, Any?>, callerCtx: DataSourceContext) {
        outbound.forEach { p ->
            val srcPath = p.location ?: p.name ?: return@forEach
            val value = SelectorUtil.resolve(payload, srcPath)
            val to = p.to ?: return@forEach
            val parts = to.split(":", limit = 2)
            val dsRef = parts.getOrNull(0)?.ifBlank { callerCtx.dataSourceRef } ?: callerCtx.dataSourceRef
            val store = parts.getOrNull(1) ?: "form"
            val target = if (dsRef == callerCtx.dataSourceRef) callerCtx else runtime.dataSourceContext(callerCtx.window.windowId, dsRef)
            when (store) {
                "form" -> target.setFormField(p.name ?: srcPath, value)
                "filter" -> target.setFilterValue(p.name ?: srcPath, value)
                "selection" -> target.setSelection(SelectionState(selected = JsonUtil.asStringMap(value).takeIf { it.isNotEmpty() }))
                "metrics" -> target.setMetrics(p.name ?: srcPath, value)
                "input.query", "query" -> target.setFilterValue(p.name ?: srcPath, value)
                else -> target.setFormField(p.name ?: srcPath, value)
            }
        }
    }
}
