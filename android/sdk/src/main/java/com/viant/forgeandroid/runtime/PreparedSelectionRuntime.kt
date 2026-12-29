package com.viant.forgeandroid.runtime

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

internal data class EditablePredicateStore(val ref: String, val store: String)

private fun DashboardConditionDef.editableStore(caller: String? = null): EditablePredicateStore? {
    val kind = source?.lowercase()
    val ref = dataSourceRef?.takeIf { it.isNotBlank() } ?: if (kind == "control" || kind == "formstatus") caller.orEmpty() else return null
    val store = when (kind) {
        "filter", "filters", "input" -> "input"
        null, "form" -> "form"
        "collection", "metrics", "selection", "control", "formstatus" -> kind
        else -> return null
    }
    return EditablePredicateStore(ref, store)
}

private fun DashboardConditionDef.visitStores(visit: (EditablePredicateStore, DashboardConditionDef) -> Unit) {
    editableStore()?.let { visit(it, this) }
    all.forEach { it.visitStores(visit) }
    any.forEach { it.visitStores(visit) }
    not?.visitStores(visit)
}

internal fun MutableSet<EditablePredicateStore>.collectPredicateStores(node: DashboardConditionDef?) {
    node?.visitStores { store, _ -> add(store) }
}

internal fun buttonPredicateFields(item: ItemDef): Map<EditablePredicateStore, List<DashboardConditionDef>> {
    val result = mutableMapOf<EditablePredicateStore, MutableList<DashboardConditionDef>>()
    fun collect(store: EditablePredicateStore, field: DashboardConditionDef) {
        result.getOrPut(store) { mutableListOf() }.add(field)
    }
    item.visibleWhen?.visitStores(::collect)
    item.disablingConditions.forEach { it.visitStores(::collect) }
    return result
}

internal fun DashboardConditionDef.scopedValue(state: Any?): Any? {
    val value = when (state) {
        is ControlState -> state.bindingValues()
        is InputState -> if (source.equals("input", true)) state.bindingValues() else state.filter
        is SelectionState -> mapOf("selected" to state.selected, "selection" to state.selection, "rowIndex" to state.rowIndex)
        else -> state
    }
    return SelectorUtil.resolveParts(value, scopedPath, null)
}

internal fun editablePredicateStores(spec: EditableCollectionSpec): Set<EditablePredicateStore> = buildSet {
    fun bounds(value: PrimitiveSelectionSpec?) {
        if (value == null) return
        collectPredicateStores(value.disabledWhen)
        collectPredicateStores(value.every)
        collectPredicateStores(value.any)
        collectPredicateStores(value.none)
    }
    bounds(spec.selection)
    spec.operations.forEach {
        collectPredicateStores(it.visibleWhen)
        collectPredicateStores(it.disabledWhen)
        bounds(it.selection)
    }
}

internal fun EditableCollectionSpec.predicateSignals(window: WindowContext, caller: String?) =
    predicateStores.predicateSignals(window, caller)

internal fun Set<EditablePredicateStore>.predicateSignals(window: WindowContext, caller: String?): Map<EditablePredicateStore, kotlinx.coroutines.flow.StateFlow<Any?>> {
    if (isEmpty()) return emptyMap()
    val sources = window.metadata.peek()?.dataSources ?: return emptyMap()
    return buildMap {
        for (owner in this@predicateSignals) {
            val ref = if (owner.ref.isEmpty()) caller ?: continue else owner.ref
            if ((ref == caller && owner.store != "control" && owner.store != "formstatus") || ref !in sources) continue
            // An unqualified control and an explicit caller reference share one observation.
            val resolved = if (owner.ref.isEmpty()) owner.copy(ref = ref) else owner
            if (resolved in this) continue
            resolved.signal(window)?.let { put(resolved, it.flow) }
        }
    }
}

internal fun EditablePredicateStore.signal(window: WindowContext): Signal<*>? {
    val id = window.identity.dataSourceId(ref)
    return when (store) {
        "form" -> window.signals.form(id)
        "formstatus" -> window.signals.formStatus(id)
        "collection" -> window.signals.collection(id)
        "metrics" -> window.signals.metrics(id)
        "selection" -> window.signals.selection(id, SelectionState())
        "input" -> window.signals.input(id)
        "control" -> window.signals.control(id)
        else -> null
    }
}

/** Sample just the declared signals at action admission. Reading a predicate never mounts a reader. */
internal fun DataSourceContext.livePredicateInputs(
    stores: Set<EditablePredicateStore>, windowForm: Map<String, Any?> = window.peekWindowForm()
): EditableOperationInputs {
    val scoped = stores.predicateSignals(window, dataSourceRef).mapValues { it.value.value }
    return EditableOperationInputs(metrics.peek(), form.peek(), windowForm, collection.peek(),
        window.metadata.peek()?.authorizationSnapshot.orEmpty().mapValues { JsonUtil.elementToAny(it.value) },
        input.peek(), selection.peek(), dataSourceRef, scoped)
}

internal class EditableOperationInputs(
    private val metrics: Map<String, Any?>, private val form: Map<String, Any?>, private val windowForm: Map<String, Any?>,
    private val collection: List<Map<String, Any?>>, private val authorization: Map<String, Any?>, input: InputState?, selection: SelectionState?,
    private val caller: String? = null, private val scoped: Map<EditablePredicateStore, Any?> = emptyMap()
) {
    private val inputValues = input?.bindingValues().orEmpty()
    private val filter = input?.filter.orEmpty()
    private val selectionValues = mapOf("selected" to selection?.selected, "selection" to selection?.selection, "rowIndex" to selection?.rowIndex)

    fun allows(condition: DashboardConditionDef?, row: Map<String, Any?>? = null): Boolean =
        evaluateConditionTree(condition, record = null) { node, path ->
            val owner = node.editableStore(caller)
            when {
                owner != null && (owner.ref != caller || owner.store == "control" || owner.store == "formstatus") -> node.scopedValue(scoped[owner])
                row != null && node.source.equals("row", true) -> SelectorUtil.resolve(row, path)
                else -> resolveDashboardValue(node.source, path, metrics, filter, DashboardSelectionState(),
                    row ?: form, windowForm, collection, inputValues, selectionValues, authorization)
            }
        }

    fun disabled(operation: EditableCollectionOperationSpec, spec: EditableCollectionSpec, rows: List<Map<String, Any?>>): Boolean {
        val bounds = operation.selection ?: spec.selection
        val minimum = bounds?.min ?: if (operation.requiresSelection) 1 else 0
        val maximum = bounds?.max ?: 0
        if (rows.size < minimum || (maximum > 0 && rows.size > maximum)) return true
        if (operation.disabledWhen?.let { allows(it) } == true || bounds?.disabledWhen?.let { allows(it) } == true) return true
        bounds?.every?.let { predicate -> if (rows.isEmpty() || rows.any { !allows(predicate, it) }) return true }
        bounds?.any?.let { predicate -> if (rows.none { allows(predicate, it) }) return true }
        bounds?.none?.let { predicate -> if (rows.any { allows(predicate, it) }) return true }
        return false
    }
}

/** Owns in-flight prepared presentations. Selection records remain private to selection operations. */
internal class PreparedSelectionRuntime(private val dataSources: DataSourceRuntime) {
    private val active = ConcurrentHashMap<Pair<String, String>, String>()

    suspend fun openPreparedDialog(runtime: ForgeRuntime, source: DataSourceContext, execution: ExecutionDef): Result<Boolean> {
        val window = source.window
        val metadata = window.metadata.peek() ?: return Result.success(false)
        val spec = execution.prepareRead ?: return Result.success(false)
        val dialogId = execution.args.singleOrNull()?.takeIf(String::isNotBlank) ?: return Result.success(false)
        val destination = metadata.dialogIndex[dialogId] ?: return Result.success(false)
        val draft = destination.content?.dataSourceRef ?: destination.dataSourceRef ?: return Result.success(false)
        val owner = spec.owner
        val reader = metadata.dataSources[spec.dataSourceRef] ?: return Result.success(false)
        val fields = listOfNotNull(spec.pendingField, spec.errorField)
        val references = setOf(owner.dataSourceRef, spec.dataSourceRef, draft)
        if (references.size != 3 || references.any { it.isBlank() || it !in metadata.dataSources } ||
            owner.identityField.isBlank() || !safeFormField(owner.parameter) || spec.prepare.isBlank() ||
            fields.any { !safeFormField(it) || it == owner.parameter } || fields.distinct().size != fields.size ||
            (reader.cardinality != null && !reader.cardinality.equals("object", true)) ||
            requestMethod(reader) !in setOf("GET", "POST")) return Result.success(false)
        val parent = runtime.registeredSource(window.windowId, owner.dataSourceRef) ?: return Result.success(false)
        val state = parent.control.peek()
        if (state.inactive || !state.resolved || state.loading || state.error != null || parent.input.peek().fetch) return Result.success(false)
        val row = parent.collection.peek().singleOrNull() ?: return Result.success(false)
        val original = window.peekWindowForm()
        val binding = snapshotInputValue(original[owner.parameter])
        fun identity(value: Any?) = selectionIdentity(if (value is List<*>) value.singleOrNull() else value)
        val dialog = window.dialogSignal(dialogId)
        val prior = dialog.peek()
        val key = window.windowId to dialogId
        val invocation = UUID.randomUUID().toString()
        if (prior.open || active.putIfAbsent(key, invocation) != null) return Result.success(false)
        val started = System.nanoTime()
        val transport = runtime.selectionReadTransport
        val actor = JsonObject(metadata.authorizationSnapshot)
        val invalid = AtomicBoolean()
        val observers = mutableListOf<() -> Unit>()
        val operation = currentCoroutineContext()
        var pending = false
        var readerCurrent: (() -> Boolean)? = null
        fun ownsWindow() = window.signals.ownsMetadata(window.windowId, window.metadata) && window.metadata.peek() === metadata
        fun current(): Boolean {
            operation.ensureActive()
            return !invalid.get() && ownsWindow() && active[key] == invocation && dialog.peek() === prior &&
                runtime.selectionReadTransport === transport && parent.control.peek() === state && parent.collection.peek().singleOrNull() === row
        }
        fun <T> watch(signal: Signal<T>, expected: T) {
            observers += signal.observeChanges { if (it !== expected) invalid.set(true) }
        }
        try {
            val id = selectionIdentity(SelectorUtil.resolve(row, owner.identityField))
            if (identity(binding) != id) return Result.success(false)
            val code = metadata.actions?.code?.takeIf(String::isNotBlank) ?: error("Dialog preparation is unavailable.")
            val namespace = metadata.actionNamespace(spec.prepare)
            val props = JsonObject(mapOf("owner" to JsonUtil.anyToElement(row)))
            val authorization = actor.toString()
            watch(window.metadata, metadata)
            watch(dialog, prior)
            watch(parent.collection, parent.collection.peek())
            watch(parent.control, state)
            watch(parent.input, parent.input.peek())
            observers += window.windowFormSignal().observeChanges {
                if (it[owner.parameter] != binding) invalid.set(true)
            }
            suspend fun prepare(): JsonObject? {
                val form = window.peekWindowForm()
                val values = if (!pending || fields.isEmpty()) form else form.toMutableMap().apply {
                    for (field in fields) if (field in original) put(field, original[field]) else remove(field)
                }
                val projection = UIActionProjection.invoke(code, spec.prepare, namespace, source.dataSourceRef,
                    runtime.actionSnapshots(mapOf(source.dataSourceRef to source), includeCollection = false),
                    JsonUtil.anyToElement(values).jsonObject, props, actor, readOnly = true,
                    windowKey = metadata.windowKey, actionNamespaces = metadata.actionNamespaces)
                val result = projection.result ?: return null
                if (result == JsonPrimitive(false)) return null
                require(result is JsonObject && result["inputs"] is JsonObject && result["parameters"] is JsonObject) {
                    "Dialog preparation must return inputs and parameters."
                }
                val parameter = result.getValue("parameters").jsonObject[owner.parameter]
                require(parameter != null && identity(JsonUtil.elementToAny(parameter)) == id) { "Dialog owner identity changed." }
                return result
            }
            if (!current()) return Result.success(false)
            val prepared = prepare() ?: return Result.success(false)
            if (!current()) return Result.success(false)
            val inputs = JsonUtil.asStringMap(JsonUtil.elementToAny(prepared.getValue("inputs")))
            val parameters = JsonUtil.asStringMap(JsonUtil.elementToAny(prepared.getValue("parameters")))
            requireSafeParameterKeys(inputs)
            requireSafeParameterKeys(parameters)
            val target = window.contextOrNull(spec.dataSourceRef) ?: return Result.success(false)
            val oldInput = target.input.peek()
            val oldControl = target.control.peek()
            val oldRows = target.collection.peek()
            if (oldControl.loading || oldControl.inactive || oldInput.fetch) return Result.success(false)
            fun mayRead() = current() && target.input.peek() === oldInput && target.control.peek() === oldControl &&
                target.collection.peek() === oldRows
            readerCurrent = ::mayRead
            pending = true
            if (fields.isNotEmpty()) window.setWindowFormValue(buildMap {
                spec.errorField?.let { put(it, "") }
                spec.pendingField?.let { put(it, true) }
            }, bumpPrefillRevision = false)
            val rows = withContext(Dispatchers.IO) {
                dataSources.readSelectionRows(window, spec.dataSourceRef, inputs, invocation,
                    current = ::mayRead, allowObjectResult = true, mutationPreparation = true)
            }
            if (!mayRead()) return Result.success(false)
            require(rows.size == 1) { "The prepared reader must return exactly one object." }
            // The commit hook can suspend. A changed snapshot must not be admitted on return.
            watch(window.windowFormSignal(), window.peekWindowForm())
            watch(source.form, source.form.peek())
            watch(source.selection, source.selection.peek())
            if (prepare() != prepared || !mayRead() || actor.toString() != authorization ||
                JsonUtil.anyToElement(row) != props["owner"]) return Result.success(false)
            return synchronized(runtime) {
                if (!mayRead() || !dataSources.publishPreparedObject(target, inputs, rows, invocation, ::current))
                    return@synchronized Result.success(false)
                runtime.openDialog(window.windowId, dialogId, parameters, callerDataSourceRef = source.dataSourceRef)
                Result.success(dialog.peek().open)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (!current() || readerCurrent?.invoke() == false) return Result.success(false)
            val phase = if (pending) "read-or-open" else "prepare"
            val elapsed = (System.nanoTime() - started) / 1_000_000
            println("Forge window.openPreparedDialog phase=$phase invocation=$invocation elapsedMs=$elapsed cause=${error.javaClass.simpleName}")
            spec.errorField?.let { window.setWindowFormValue(mapOf(it to "Could not prepare the dialog. Please retry."), bumpPrefillRevision = false) }
            return Result.failure(error)
        } finally {
            observers.forEach { it() }
            if (pending && active[key] == invocation && window.signals.ownsMetadata(window.windowId, window.metadata)) spec.pendingField?.let {
                if (window.peekWindowForm()[it] == true) window.setWindowFormValue(mapOf(it to false), bumpPrefillRevision = false)
            }
            active.remove(key, invocation)
        }
    }

    suspend fun activate(runtime: ForgeRuntime, source: DataSourceContext, spec: EditableCollectionSpec,
        operation: EditableCollectionOperationSpec, permission: PermissionBoundarySpec? = null,
        presented: () -> Boolean = { true }): Result<Boolean> {
        val prepare = operation.prepareSelection ?: return Result.success(false)
        val window = source.window
        val metadata = window.metadata.peek() ?: return Result.success(false)
        val dialogId = operation.dialogId ?: return Result.failure(IllegalArgumentException("The selection operation requires a dialog."))
        val dialog = window.dialogSignal(dialogId)
        val priorDialog = dialog.peek()
        val key = window.windowId to dialogId
        val invocation = UUID.randomUUID().toString()
        if (priorDialog.open || active.putIfAbsent(key, invocation) != null) return Result.success(false)
        val selection = source.selection.peek()
        val parent = prepare.parentParameter
        val transport = runtime.selectionReadTransport
        val selected = selection.selection.ifEmpty { selection.selected?.let(::listOf).orEmpty() }
        val authorization = metadata.authorizationSnapshot.mapValues { JsonUtil.elementToAny(it.value) }
        val actor = JsonObject(metadata.authorizationSnapshot).toString()
        val original = window.peekWindowForm()
        val scoped = spec.predicateSignals(window, source.dataSourceRef)
        var pending = false
        var expectedBindings: JsonObject? = null
        var warmCurrent: (() -> Boolean)? = null
        var reviewedSelection: VerifiedDialogSelection? = null
        var transferredSelection = false
        fun currentPresentation() = presented() && window.signals.ownsMetadata(window.windowId, window.metadata) &&
            window.metadata.peek() === metadata && JsonObject(metadata.authorizationSnapshot).toString() == actor &&
            dialog.peek() === priorDialog && active[key] == invocation && (parent == null || runtime.selectionReadTransport === transport)
        fun bindings() = runtime.parameterResolver.resolveOperation(operation.parameters, source).inbound
        fun bindingKey(inbound: Map<String, Map<String, Any?>>): JsonObject =
            JsonUtil.anyToElement(if (parent == null) mutationTargetParameters(inbound[prepare.dataSourceRef] ?: inbound[""].orEmpty()) else inbound).jsonObject

        fun eligible(fresh: List<Map<String, Any?>>? = null): Boolean {
            val liveSelection = source.selection.peek()
            if (!currentPresentation() || (parent == null && liveSelection != selection) || warmCurrent?.invoke() == false ||
                reviewedSelection?.current() == false) return false
            val rows = if (parent == null) fresh ?: selected else liveSelection.selection.ifEmpty { liveSelection.selected?.let(::listOf).orEmpty() }
            val form = source.form.peek()
            val metrics = source.metrics.peek()
            val collection = source.collection.peek()
            val current = window.peekWindowForm()
            val flag = prepare.pendingField
            val state = if (pending && flag != null && current[flag] == true) current.toMutableMap().also {
                if (flag in original) it[flag] = original[flag] else it.remove(flag)
            } else current
            val facts = EditableOperationInputs(metrics, form, state, collection, authorization, source.input.peek(), liveSelection,
                source.dataSourceRef, scoped.mapValues { it.value.value })
            if (!facts.allows(operation.visibleWhen) || facts.disabled(operation, spec, rows)) return false
            if (permission != null) {
                if (!facts.allows(permission.visibleWhen)) return false
                val grants = permission.dataSourceRef?.let { runtime.registeredSource(window.windowId, it)?.collection?.peek() }.orEmpty()
                if (!WorkflowPrimitiveRuntime.permissionAllows(permission, authorization, rows, grants)) return false
            }
            return expectedBindings?.let { bindingKey(bindings()) == it } ?: true
        }
        try {
            if (!eligible()) return Result.success(false)
            val destination = metadata.dialogIndex[dialogId] ?: error("Selection dialog is unavailable: $dialogId")
            val draftRef = destination.content?.dataSourceRef ?: destination.dataSourceRef ?: error("The selection dialog requires a draft datasource.")
            val definition = metadata.dataSources[draftRef] ?: error("Selection draft is unavailable: $draftRef")
            require(prepare.mappingRef == null || prepare.mappingRef in metadata.resourceMappings) { "The selection mapping is unavailable." }
            if (prepare.commonFields) require(!metadata.resourceMappings[prepare.mappingRef]?.fieldOrder.isNullOrEmpty()) {
                "Common fields require a mapping with fieldOrder."
            }
            val names = operation.parameters.mapNotNull { it.name }
            require((parent == null) != (prepare.idsParameter == null)) { "Declare exactly one parent or selection ID parameter." }
            if (parent != null) require(parent.isNotBlank() && operation.parameters.count {
                it.name == parent && it.to != "$draftRef:parameters"
            } == 1) { "The parent parameter must name one declared reader parameter." }
            else require(!prepare.idsParameter.isNullOrBlank() && prepare.idsParameter !in names) { "The selection ID parameter is invalid or already declared." }
            require(destination.fetchOnOpen == false || (destination.fetchOnOpen == null && destination.content?.fetchData == false)) {
                "Prepared selection dialogs must disable their automatic opening read."
            }
            val bindsDraft = parent != null && operation.parameters.any { it.to == "$draftRef:parameters" }
            if (parent != null) {
                for (parameter in operation.parameters) {
                    val target = parameter.to ?: parameter.kind ?: continue
                    if (':' !in target) {
                        require(!bindsDraft || target.isEmpty() || target == prepare.dataSourceRef) {
                            "A prepared parent binding has an unknown reader destination."
                        }
                        continue
                    }
                    require(target == "${prepare.dataSourceRef}:parameters" || target == "$draftRef:parameters") {
                        "A prepared parent binding must target the reader or draft parameters."
                    }
                    if (target == "$draftRef:parameters") {
                        require(draftRef != prepare.dataSourceRef) { "Draft and reader parameter destinations must differ." }
                    }
                    val owner = parameter.from?.substringBefore(':').orEmpty()
                    require(owner.isEmpty() || owner in metadata.dataSources) { "The operation binding source is unavailable: $owner" }
                }
            }
            val inbound = bindings()
            val untargeted = inbound[""].orEmpty()
            val readerEnvelope = inbound[prepare.dataSourceRef].orEmpty()
            val resolved = if (parent == null) {
                mutationTargetParameters(inbound[prepare.dataSourceRef] ?: untargeted)
            } else {
                val scoped = JsonUtil.asStringMap(readerEnvelope["parameters"])
                val named = readerEnvelope - "parameters"
                require(scoped.keys.none { it in untargeted || it in named } && named.keys.none { it in untargeted }) {
                    "A reader parameter was bound twice."
                }
                untargeted + named + scoped
            }
            val snapshot = bindingKey(inbound)
            val draftParameters = if (bindsDraft) snapshot[draftRef]?.jsonObject?.get("parameters")?.jsonObject ?: JsonObject(emptyMap()) else null
            val ids = if (parent != null) {
                val value = resolved[parent]
                listOf(if (value is List<*>) value.singleOrNull() else value)
            } else {
                require(selected.isNotEmpty()) { "Select at least one record." }
                selected.map { SelectorUtil.resolve(it, prepare.identityField) }
            }
            val keys = ids.map(::selectionIdentity)
            require(keys.toSet().size == keys.size) { "The selection contains a duplicate identity." }
            val captured = JsonUtil.anyToElement(resolved).jsonObject
            expectedBindings = snapshot
            val request = JsonUtil.asStringMap(JsonUtil.elementToAny(captured)).let {
                if (parent != null) it else it + (checkNotNull(prepare.idsParameter) to ids)
            }
            val reviewArguments = buildMap {
                for (name in prepare.reviewParameters.orEmpty()) {
                    val readerValue = request[name]
                    val draftValue = draftParameters?.get(name)
                    require(safeFormField(name) && name !in this && !(name in request && draftValue != null)) {
                        "A review parameter must name one distinct bound value."
                    }
                    val value = if (name in request) readerValue else draftValue?.let(JsonUtil::elementToAny)
                    require(value != null && !(value is String && value.isBlank())) {
                        "A review parameter must name a bound value."
                    }
                    put(name, value)
                }
            }
            if (prepare.idsParameter?.let(reviewArguments::containsKey) == true) {
                reviewedSelection = VerifiedDialogSelection.capture(source, prepare.identityField, keys)
                if (!eligible()) return Result.success(false)
            }
            val scopes = prepare.scopeFields.mapValues { (_, name) ->
                val value = request[name]
                selectionIdentity(if (value is List<*>) value.singleOrNull() else value)
            }
            val status = buildMap<String, Any?> {
                prepare.errorField?.let { put(it, "") }
                prepare.pendingField?.let { put(it, true) }
            }
            if (status.isNotEmpty()) runtime.setWindowFormValues(window.windowId, status, bumpPrefillRevision = false)
            pending = true
            val warm = parent?.let {
                runtime.currentParentRows(window, prepare.dataSourceRef, request)?.takeIf { rows ->
                    runCatching { orderedSelection(rows, keys, prepare.identityField, scopes) }.isSuccess
                }
            }
            if (warm != null) warmCurrent = { runtime.currentParentRows(window, prepare.dataSourceRef, request) === warm }
            val fresh = warm ?: withContext(Dispatchers.IO) { runtime.readSelectedRows(window, prepare.dataSourceRef, request, invocation) }
            currentCoroutineContext().ensureActive()
            if (!eligible()) return Result.success(false)
            val ordered = orderedSelection(fresh, keys, prepare.identityField, scopes)
            require(eligible(ordered)) { "The refreshed records are not eligible for this operation." }
            val props = selectionProps(metadata, prepare, ordered, request, invocation, definition.resourceModelRef, draftParameters)
            val code = metadata.actions?.code?.takeIf(String::isNotBlank) ?: error("Selection preparation handler is unavailable.")
            val projection = UIActionProjection.invoke(code, prepare.prepare, metadata.actionNamespace(prepare.prepare), source.dataSourceRef,
                runtime.actionSnapshots(mapOf(source.dataSourceRef to source), includeCollection = false),
                JsonUtil.anyToElement(window.peekWindowForm()).jsonObject, props, JsonObject(metadata.authorizationSnapshot),
                readOnly = true, windowKey = metadata.windowKey, actionNamespaces = metadata.actionNamespaces)
            val seed = projection.result as? JsonObject ?: error("Selection preparation must return the complete draft object.")
            currentCoroutineContext().ensureActive()
            return synchronized(runtime) {
                if (!eligible(ordered)) Result.success(false) else {
                    val draft = window.contextOrNull(draftRef) ?: error("Selection draft is unavailable: $draftRef")
                    val previous = draft.form.peek()
                    val prepared = JsonUtil.asStringMap(JsonUtil.elementToAny(seed))
                    draft.setForm(prepared)
                    if (!eligible(ordered)) {
                        draft.form.update { if (it === prepared) previous else it }
                        Result.success(false)
                    } else {
                        runtime.openDialog(window.windowId, dialogId, emptyMap(), callerDataSourceRef = source.dataSourceRef,
                            reviewArguments = reviewArguments.takeIf { it.isNotEmpty() }, preparedSelection = reviewedSelection)
                        transferredSelection = dialog.peek().verifiedSelection === reviewedSelection
                        if (transferredSelection) draft.acceptIfCurrent(prepared)
                        Result.success(true)
                    }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (!currentPresentation() || (expectedBindings != null && !runCatching { eligible() }.getOrDefault(false))) return Result.success(false)
            prepare.errorField?.let { runtime.setWindowFormValues(window.windowId, mapOf(it to (error.message ?: "Could not prepare the selected records.")), bumpPrefillRevision = false) }
            return Result.failure(error)
        } finally {
            if (!transferredSelection) reviewedSelection?.dispose()
            if (pending && active[key] == invocation && window.signals.ownsMetadata(window.windowId, window.metadata)) prepare.pendingField?.let { field ->
                if (window.peekWindowForm()[field] == true) runtime.setWindowFormValues(window.windowId, mapOf(field to false), bumpPrefillRevision = false)
            }
            active.remove(key, invocation)
        }
    }
}

private val decimalIdentity = Regex("[+-]?[0-9]+")
private const val maxExactSelectionInteger = 9007199254740991L

internal fun selectionIdentity(value: Any?): String = when (value) {
    is String -> {
        require(value.isNotBlank()) { "A nonblank selection or scope identity is required." }
        if (decimalIdentity.matches(value)) value.toBigInteger().toString() else value
    }
    is Number -> {
        val number = value.toDouble()
        require(number.isFinite() && number % 1.0 == 0.0 && number >= -maxExactSelectionInteger && number <= maxExactSelectionInteger) {
            "A numeric selection or scope identity must be a safe integer."
        }
        number.toLong().toString()
    }
    else -> throw IllegalArgumentException("A selection or scope identity must be a number or nonblank string.")
}

private fun orderedSelection(rows: List<Map<String, Any?>>, keys: List<String>, identity: String,
    scopes: Map<String, String>): List<Map<String, Any?>> {
    require(rows.size == keys.size) { "The reader did not return exactly the selected records." }
    val byId = HashMap<String, Map<String, Any?>>(rows.size)
    for (row in rows) {
        require(scopes.all { (selector, expected) -> selectionIdentity(SelectorUtil.resolve(row, selector)) == expected }) {
            "The reader returned a record outside the selected scope."
        }
        require(byId.put(selectionIdentity(SelectorUtil.resolve(row, identity)), row) == null) { "The reader returned a duplicate record." }
    }
    return keys.map { byId[it] ?: error("The reader did not confirm every selected record.") }
}

private fun commonSelectionFields(order: List<String>, cases: List<Pair<ResourceModelDef, ResourceSchemaDef>>,
    indices: List<Int>, rows: JsonArray): JsonArray = buildJsonArray {
    nextField@ for (name in order) {
        val paths = ArrayList<List<String>>(cases.size)
        for ((model, schema) in cases) {
            val binding = model.fields[name]
            if (schema.properties[name]?.writeOnly != false || binding?.read == "-" ||
                binding?.associationDelta?.mode == "explicit") continue@nextField
            paths.add((binding?.read?.takeIf { it.isNotEmpty() } ?: name).split('.'))
        }
        fun read(index: Int) = SelectorUtil.resolveParts(rows[index], paths[indices[index]],
            SelectorUtil.Missing, strictArrayIndex = true) as? JsonElement
        val first = read(0)
        val mixed = (1 until rows.size).any { !sameMutationValue(first, read(it)) }
        addJsonObject {
            put("name", name)
            put("state", if (mixed) "mixed" else if (first == null) "absent" else "value")
            if (!mixed && first != null) put("value", first)
        }
    }
}

private fun selectionProps(metadata: WindowMetadata, prepare: PreparedSelectionDef, rows: List<Map<String, Any?>>,
    parameters: Map<String, Any?>, invocationId: String, draftModelRef: String?, draftParameters: JsonObject?): JsonObject {
    val mappingRef = prepare.mappingRef
    val models = if (prepare.commonFields) mutableListOf<Pair<ResourceModelDef, ResourceSchemaDef>>() else null
    val descriptors = mutableListOf<JsonObject>()
    val indexes = HashMap<ResourceMappingCase, Int>()
    val cases = mutableListOf<Int>()
    val mapping = mappingRef?.let { metadata.resourceMappings[it] ?: error("Unknown resource mapping: $it") }
    if (mappingRef != null) for (row in rows) {
        val selected = ResourceModelRuntime.mappedCase(mappingRef, row, metadata)
        cases += indexes.getOrPut(selected) {
            val model = metadata.resourceModels.getValue(selected.modelRef)
            val schema = metadata.schemas.getValue(model.schemaRef)
            models?.add(model to schema)
            descriptors += buildJsonObject {
                put("modelRef", selected.modelRef); put("model", JsonUtil.json.encodeToJsonElement(ResourceModelDef.serializer(), model))
                put("schema", JsonUtil.json.encodeToJsonElement(ResourceSchemaDef.serializer(), schema)); put("values", JsonObject(selected.values))
            }
            descriptors.lastIndex
        }
    }
    return buildJsonObject {
        draftParameters?.let { put("draftParameters", it) }
        val records = JsonUtil.anyToElement(rows).jsonArray
        put("rows", records); put("parameters", JsonUtil.anyToElement(parameters)); put("invocationId", invocationId)
        if (models != null) put("commonFields", commonSelectionFields(checkNotNull(mapping).fieldOrder, models, cases, records))
        put("mapping", mapping?.let { buildJsonObject {
            put("fieldOrder", JsonUtil.anyToElement(it.fieldOrder))
            put("uploads", JsonObject(it.uploads.mapValues { (_, upload) -> JsonUtil.json.encodeToJsonElement(ResourceMappingUploadDef.serializer(), upload) }))
        } } ?: JsonNull)
        put("descriptors", JsonArray(descriptors)); put("rowCases", JsonUtil.anyToElement(cases))
        put("draftModel", draftModelRef?.let { JsonUtil.json.encodeToJsonElement(ResourceModelDef.serializer(), metadata.resourceModels.getValue(it)) } ?: JsonNull)
    }
}
