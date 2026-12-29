package com.viant.forgeandroid.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.DataSourceContext
import com.viant.forgeandroid.runtime.DraftFormSpec
import com.viant.forgeandroid.runtime.draftSchemaFailure
import com.viant.forgeandroid.runtime.ExecutionDef
import com.viant.forgeandroid.runtime.MutationWriterStatus
import com.viant.forgeandroid.runtime.DetailViewFieldSpec
import com.viant.forgeandroid.runtime.DetailViewSectionSpec
import com.viant.forgeandroid.runtime.DetailViewSpec
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.MetricSummaryItemSpec
import com.viant.forgeandroid.runtime.MetricSummarySpec
import com.viant.forgeandroid.runtime.MutationCommandDef
import com.viant.forgeandroid.runtime.MutationCommandPhase
import com.viant.forgeandroid.runtime.MutationCommandState
import com.viant.forgeandroid.runtime.EditableCollectionOperationSpec
import com.viant.forgeandroid.runtime.EditableCollectionSpec
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.SelectorUtil
import com.viant.forgeandroid.runtime.WindowContext
import com.viant.forgeandroid.runtime.EditableOperationInputs
import com.viant.forgeandroid.runtime.predicateSignals
import com.viant.forgeandroid.runtime.InputState
import com.viant.forgeandroid.runtime.WorkflowPrimitiveRuntime
import com.viant.forgeandroid.runtime.evaluateDashboardCondition
import com.viant.forgeandroid.runtime.formatDashboardValue
import kotlin.math.absoluteValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import kotlinx.coroutines.yield
import com.viant.forgeandroid.runtime.MutationCommandResult

@Composable
internal fun WorkflowPresentationPrimitives(
    runtime: ForgeRuntime,
    window: WindowContext,
    container: ContainerDef,
    context: DataSourceContext?,
    windowForm: Map<String, Any?>,
    scoped: Boolean = false,
    ownedReaders: Set<String> = emptySet()
) {
    if (!scoped) {
        remember(container) { com.viant.forgeandroid.runtime.PrimitivePairing.scopedContainers(container) }.forEach { part ->
            androidx.compose.runtime.key(part.id) {
                WorkflowPresentationPrimitives(runtime, window, part, part.dataSourceRef?.let(window::contextOrNull) ?: context ?: part.mutationCommand?.dataSourceRef?.let(window::contextOrNull), windowForm, scoped = true, ownedReaders = ownedReaders)
            }
        }
        return
    }
    val form by context?.form?.flow?.collectAsState(initial = context.form.peek())
        ?: androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(emptyMap()) }
    val collection by context?.collection?.flow?.collectAsState(initial = context.collection.peek())
        ?: androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(emptyList()) }
    val metrics by context?.metrics?.flow?.collectAsState(initial = context.metrics.peek())
        ?: androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(emptyMap()) }
    val selection by context?.selection?.flow?.collectAsState(initial = context.selection.peek())
        ?: androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(com.viant.forgeandroid.runtime.SelectionState()) }
    val metadata by window.metadata.flow.collectAsState(initial = window.metadata.peek())
    val authorization = metadata?.authorizationSnapshot?.mapValues { JsonUtil.elementToAny(it.value) }.orEmpty()
    androidx.compose.runtime.LaunchedEffect(context?.dataSourceRef, ownedReaders) {
        if (container.fetchData != false && container.mutationCommand == null && context != null &&
            context.dataSourceRef !in ownedReaders && context.dataSource.autoFetch != false &&
            !context.control.peek().resolved) context.fetchCollection()
    }
    val record = WorkflowPrimitiveRuntime.presentationRecord(form, collection, metrics)
    val detailRecord = when (container.detailView?.source?.lowercase()) {
        "selection" -> selection.selected ?: selection.selection.lastOrNull().orEmpty()
        "collection" -> collection.firstOrNull().orEmpty()
        "metrics" -> metrics
        else -> form.ifEmpty { collection.firstOrNull() ?: metrics }
    }
    val selectedRows = selection.selection.ifEmpty { selection.selected?.let(::listOf).orEmpty() }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (container.derivedDataSource != null) DerivedDataSourceRenderer(window, container)
        if (container.queryToolbar != null && context != null && container.queryToolbar.items.isNotEmpty()) {
            FormRenderer(runtime, context, container.queryToolbar.items)
        }
        container.resourceHeader?.let { spec ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.weight(1f)) {
                        spec.titleField?.let { field ->
                            Text(
                                formatDashboardValue(SelectorUtil.resolve(record, field), null),
                                style = MaterialTheme.typography.headlineSmall
                            )
                        }
                        spec.subtitleField?.let { field ->
                            Text(
                                formatDashboardValue(SelectorUtil.resolve(record, field), null),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    spec.actions.filter { evaluateDashboardCondition(it.visibleWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }
                        .forEach { action ->
                            if (action.mutation != null && context != null) {
                                MutationCommandButton(
                                    runtime, window, context, action.mutation,
                                    labelOverride = action.label,
                                    extras = mapOf("record" to record),
                                    externallyDisabled = action.disabledWhen != null && evaluateDashboardCondition(action.disabledWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization)
                                )
                            } else if (!action.handler.isNullOrBlank() && context != null) {
                                Button(
                                    enabled = action.disabledWhen == null || !evaluateDashboardCondition(action.disabledWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization),
                                    onClick = { runtime.execute(com.viant.forgeandroid.runtime.ExecutionDef(handler = action.handler), context, mapOf("record" to record, "action" to com.viant.forgeandroid.runtime.JsonUtil.elementToAny(com.viant.forgeandroid.runtime.JsonUtil.json.encodeToJsonElement(com.viant.forgeandroid.runtime.ResourceHeaderActionSpec.serializer(), action)))) }
                                ) { Text(action.label ?: action.id) }
                            }
                        }
                }
                if (spec.fields.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        spec.fields.forEach { field ->
                            Column {
                                Text(field.label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text(formatDashboardValue(SelectorUtil.resolve(record, field.field), field.format).ifBlank { "—" })
                            }
                        }
                    }
                }
            }
        }

        container.notificationRules?.rules
            ?.filter { evaluateDashboardCondition(it.visibleWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }
            ?.forEach { rule ->
                val color = notificationColor(rule.intent)
                Column(modifier = Modifier.fillMaxWidth().background(color.copy(alpha = 0.1f), RoundedCornerShape(10.dp)).padding(10.dp).semantics { contentDescription = rule.message }) {
                    Text(text = rule.message, color = color, style = MaterialTheme.typography.bodyMedium)
                    rule.action?.takeIf { it.visibleWhen == null || evaluateDashboardCondition(it.visibleWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }?.let { action ->
                        if (action.mutation != null && context != null) {
                            MutationCommandButton(runtime, window, context, action.mutation, labelOverride = action.label, externallyDisabled = action.disabledWhen != null && evaluateDashboardCondition(action.disabledWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization))
                        } else if (!action.handler.isNullOrBlank() && context != null) {
                            Button(
                                enabled = action.disabledWhen == null || !evaluateDashboardCondition(action.disabledWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization),
                                onClick = { runtime.execute(com.viant.forgeandroid.runtime.ExecutionDef(handler = action.handler), context) }
                            ) { Text(action.label ?: action.id) }
                        }
                    }
                }
            }

        container.editableCollection?.takeIf { it.operations.isNotEmpty() || container.table?.operationToolbar != null }?.let { spec ->
            val input = context?.input?.flow?.collectAsState()?.value ?: InputState()
            val boundary = container.permissionBoundary
            val toolbar = container.table?.operationToolbar
            val layout = remember(spec, toolbar, boundary) { OperationToolbarLayout(spec, toolbar, boundary) }
            val references = remember(layout, window, context?.dataSourceRef, metadata) {
                layout.stores.predicateSignals(window, context?.dataSourceRef)
            }
            val externalValues = references.mapValues { (_, signal) -> signal.collectAsState().value }
            val facts = EditableOperationInputs(metrics, form, windowForm, collection, authorization, input, selection,
                context?.dataSourceRef, externalValues)
            val permitted = boundary == null || (facts.allows(boundary.visibleWhen) && WorkflowPrimitiveRuntime.permissionAllows(
                boundary, authorization, selectedRows, boundary.dataSourceRef?.let { ref ->
                    window.signals.collection(window.identity.dataSourceId(ref)).peek()
                }.orEmpty()
            ))
            val actor = metadata
            val currentSelection = selection
            EditableActions(runtime, window, context, container, spec, layout, facts, windowForm, selectedRows, permitted) {
                context != null && window.signals.ownsMetadata(window.windowId, window.metadata) &&
                    window.metadata.peek() === actor && window.peekWindowForm() == windowForm &&
                    context.selection.peek() == currentSelection && context.form.peek() == form && context.metrics.peek() == metrics &&
                    context.input.peek() == input && context.collection.peek() == collection &&
                    references.all { (key, signal) -> externalValues[key] == signal.value }
            }
            if (spec.selectionStatus) {
                Text(
                    if (selectedRows.isEmpty()) spec.selectionPrompt ?: "Select a row to enable row actions."
                    else "${selectedRows.size} ${if (selectedRows.size == 1) "row" else "rows"} selected",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        container.statusWorkflow?.let { workflow ->
            val current = SelectorUtil.resolve(record, workflow.stateField)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                workflow.transitions.filter { transition ->
                    (transition.from.isEmpty() || transition.from.any { JsonUtil.elementToAny(it) == current }) &&
                        evaluateDashboardCondition(transition.availableWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization)
                }.forEach { transition ->
                    if (context != null) {
                        MutationCommandButton(
                            runtime, window, context, transition.command,
                            labelOverride = transition.label,
                            confirmationOverride = transition.confirm,
                            extras = mapOf("transitionId" to transition.id, "from" to current, "to" to JsonUtil.elementToAny(transition.to))
                        )
                    }
                }
            }
        }

        if (container.draftForm != null && context != null) {
            val spec = container.draftForm
            val baseline = selection.selected.orEmpty()
            val valid = spec.validWhen == null || evaluateDashboardCondition(spec.validWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization)
            val dirty = spec.dirtyWhen?.let { evaluateDashboardCondition(it, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }
                ?: (form != baseline)
            val showSubmit = evaluateDashboardCondition(spec.submitWhen, metrics = metrics, form = form, windowForm = windowForm,
                collection = collection, selectionValues = draftSelectionValues(selection), authorization = authorization)
            DraftFormActions(runtime, window, context, spec, form, baseline, valid, dirty, showSubmit)
        }

        container.metricSummary?.takeIf { it.metrics.isNotEmpty() }?.let { spec ->
            MetricSummary(spec, record)
        }

        container.relationDrill?.let { spec ->
            val rawCount = SelectorUtil.resolve(record, spec.countField ?: "count")
            val count = (rawCount as? Number)?.toInt() ?: rawCount?.toString()?.toIntOrNull() ?: 0
            Button(
                enabled = count > 0 && spec.link != null,
                onClick = {
                    val link = spec.link ?: return@Button
                    val key = link.windowKey?.trim().orEmpty()
                    if (key.isEmpty()) return@Button
                    val linkContext = LinkResolutionContext(record, rawCount, form, metrics, windowForm)
                    openResolvedWindowLink(
                        runtime,
                        window,
                        WindowLinkTarget(
                            windowKey = key,
                            title = resolveLinkWindowTitleFromContext(link, linkContext, link.title ?: key),
                            parameters = resolveLinkParametersFromContext(link, linkContext),
                            inTab = link.inTab != false,
                            modal = link.modal == true,
                            newInstance = link.newInstance == true
                        )
                    )
                }
            ) {
                Text(WorkflowPrimitiveRuntime.relationLabel(count, spec))
            }
        }

        container.detailView?.let { spec ->
            DetailView(spec, detailRecord, metrics, form, windowForm, collection, authorization)
        }

        container.historyDiff?.let { spec ->
            val entries = WorkflowPrimitiveRuntime.historyDiffEntries(
                SelectorUtil.resolve(record, spec.beforeField ?: "before"),
                SelectorUtil.resolve(record, spec.afterField ?: "after"),
                spec
            )
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                entries.forEach { entry ->
                    Column(
                        modifier = Modifier.fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f), RoundedCornerShape(8.dp))
                            .padding(8.dp)
                    ) {
                        Text(entry.label, style = MaterialTheme.typography.labelMedium)
                        Text("${entry.before} → ${entry.after}", style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (entries.isEmpty()) Text("No changes", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        if (container.mutationCommand != null && context != null) {
            val command = container.mutationCommand
            val dialog = LocalDialogPresentation.current.takeIf { command.settlesFromReceipt }
            MutationCommandButton(runtime, window, context, command,
                externallyDisabled = command.settlesFromReceipt && dialog?.isCurrent() != true, dialogId = dialog?.id)
        }
    }
}

@Composable
private fun DraftFormActions(
    runtime: ForgeRuntime,
    window: WindowContext,
    context: DataSourceContext,
    spec: com.viant.forgeandroid.runtime.DraftFormSpec,
    form: Map<String, Any?>,
    baseline: Map<String, Any?>,
    valid: Boolean,
    dirty: Boolean,
    showSubmit: Boolean
) {
    var draftState by remember(context.dataSourceRef, baseline) { mutableStateOf(com.viant.forgeandroid.runtime.NativeDraftState(form.toMap())) }
    val control by context.control.flow.collectAsState(initial = context.control.peek())
    var wasLoading by remember(context.dataSourceRef) { mutableStateOf(control.loading) }
    androidx.compose.runtime.LaunchedEffect(control.loading, control.error) {
        if (wasLoading && !control.loading && control.error.isNullOrBlank()) draftState = draftState.accepted(context.form.peek())
        wasLoading = control.loading
    }
    val isDirty = if (spec.dirtyWhen == null) draftState.dirty(form) else dirty
    val schemas = window.metadata.peek()?.schemas.orEmpty()
    val schemaFailure = remember(spec.validation, form, schemas) {
        draftSchemaFailure(spec.validation, form, schemas)
    }
    var confirmationVisible by remember { mutableStateOf(false) }
    fun reset() {
        context.sourceForm()?.fileReceipts?.get()?.dispose()
        context.setForm(draftState.baseline)
        spec.onReset?.takeIf(String::isNotBlank)?.let { handler ->
            runtime.execute(com.viant.forgeandroid.runtime.ExecutionDef(handler = handler), context, draftState.resetExtras())
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(enabled = isDirty && !control.loading, onClick = {
            if (!spec.confirmDiscard.isNullOrBlank()) confirmationVisible = true else reset()
        }) { Text(spec.resetLabel ?: "Reset") }
        spec.submit?.takeIf { showSubmit }?.let { submit ->
            MutationCommandButton(
                runtime, window, context, submit,
                labelOverride = spec.saveLabel ?: submit.label,
                extras = draftState.submitExtras(form),
                externallyDisabled = !valid || !isDirty || control.loading || schemaFailure != null,
                draftForm = spec,
                onSettled = { result -> if (result.status == "succeeded") draftState = draftState.accepted(form) }
            )
        }
        if (isDirty) Text("Unsaved changes", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (isDirty && schemaFailure != null) {
        Text(schemaFailure.message ?: "Draft schema validation failed.", color = MaterialTheme.colorScheme.error)
    }
    if (confirmationVisible) {
        AlertDialog(
            onDismissRequest = { confirmationVisible = false },
            text = { Text(spec.confirmDiscard ?: "Discard changes?") },
            confirmButton = {
                TextButton(onClick = { confirmationVisible = false; reset() }) { Text("Discard") }
            },
            dismissButton = {
                TextButton(onClick = { confirmationVisible = false }) { Text("Cancel") }
            }
        )
    }
}

/** Keep an admitted composed write alive if its pending metadata removes the composing control. */
internal fun startControlMutation(runtime: ForgeRuntime, window: WindowContext, source: DataSourceContext,
    command: MutationCommandDef, extras: Map<String, Any?>, controlScope: CoroutineScope, dialogId: String?,
    closeOnSuccess: Boolean = false, retryVerificationInvocationId: String? = null, draftForm: DraftFormSpec? = null,
    confirm: suspend (String) -> Boolean): kotlinx.coroutines.Deferred<MutationCommandResult> {
    val composed = command.before.isNotEmpty() || command.group != null || command.reconcile?.verify != null || command.prepareRead != null
    if (dialogId == null && !composed && command.clearFormFields.isEmpty() && !closeOnSuccess) return controlScope.async {
        draftForm?.let { validateDraftSubmission(runtime, source, it, extras) } ?:
            runtime.mutationCommands.execute(runtime, window, source, command, extras, confirm)
    }
    val dialog = dialogId?.let(window::dialogSignal)
    val presented = dialog?.peek()
    val plainFooter = dialogId != null && command.before.isEmpty() && command.clearFormFields.isEmpty() && !closeOnSuccess
    val owner = if (!composed && !closeOnSuccess && !plainFooter) controlScope else runtime.scope
    return owner.async(controlScope.coroutineContext.minusKey(Job)) {
        draftForm?.let { validateDraftSubmission(runtime, source, it, extras) } ?: runtime.mutationCommands.executePresented(runtime, window, source, command, extras, presented,
            { dialog == null || (presented?.open == true && dialog.peek() === presented) }, confirm, dialogId.takeIf { closeOnSuccess },
            retryVerificationInvocationId, controlScope.coroutineContext[Job])
    }
}

private fun draftSelectionValues(selection: com.viant.forgeandroid.runtime.SelectionState): Map<String, Any?> =
    mapOf("selected" to selection.selected, "selection" to selection.selection, "rowIndex" to selection.rowIndex)

private suspend fun validateDraftSubmission(runtime: ForgeRuntime, source: DataSourceContext, spec: DraftFormSpec,
    extras: Map<String, Any?>): MutationCommandResult? {
    val window = source.window
    val metadata = window.metadata.peek()
    val form = source.form.peek()
    val submitted = extras["data"] as? Map<*, *> ?: form
    fun rejected(message: String, cause: Throwable? = null) = MutationCommandResult(false, "invalid", error = message,
        cause = cause, writerStatus = MutationWriterStatus.NotInvoked)
    if (!evaluateDashboardCondition(spec.submitWhen, metrics = source.metrics.peek(), form = form, windowForm = window.peekWindowForm(),
            collection = source.collection.peek(), selectionValues = draftSelectionValues(source.selection.peek()),
            authorization = metadata?.authorizationSnapshot?.mapValues { JsonUtil.elementToAny(it.value) }.orEmpty())) {
        return rejected("The form cannot be submitted in its current state.")
    }
    draftSchemaFailure(spec.validation, submitted, metadata?.schemas.orEmpty())?.let {
        return rejected(it.message ?: "Draft schema validation failed.", it)
    }
    val handler = spec.validate?.takeIf(String::isNotBlank)
    if (handler == null) {
        if (spec.validation != null && (metadata !== window.metadata.peek() || submitted != source.form.peek())) {
            return rejected("The form changed. Review it before saving.")
        }
        return null
    }
    val execution = ExecutionDef(handler = handler)
    if (!runtime.canProjectMetadataExecution(execution, source)) return rejected("Form validation is unavailable.")
    val result = try {
        runtime.evaluate(execution, source, mapOf("form" to submitted))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        return rejected("Form validation failed.", failure)
    }
    if (metadata !== window.metadata.peek() || submitted != source.form.peek()) return rejected("The form changed. Review it before saving.")
    if (result == false) return rejected("Review the highlighted fields before saving.")
    return (result as? String)?.takeIf { it.isNotEmpty() }?.let { rejected(it) }
}


@Composable
internal fun MutationCommandButton(
    runtime: ForgeRuntime,
    window: WindowContext,
    source: DataSourceContext,
    command: MutationCommandDef,
    labelOverride: String? = null,
    confirmationOverride: String? = null,
    extras: Map<String, Any?> = emptyMap(),
    externallyDisabled: Boolean = false,
    onSettled: ((MutationCommandResult) -> Unit)? = null,
    accessibilityDescriptionOverride: String? = null,
    dialogId: String? = null,
    closeOnSuccess: Boolean = false,
    draftForm: DraftFormSpec? = null,
    menuOnly: Boolean = false
): OperationMenuControl? {
    val scope = rememberCoroutineScope()
    var standaloneState by remember(command.commandId, command.dataSourceRef) { mutableStateOf(MutationCommandState()) }
    var confirmation by remember(command.commandId, command.dataSourceRef) {
        mutableStateOf<Pair<String, kotlinx.coroutines.CompletableDeferred<Boolean>>?>(null)
    }

    var draftError by remember(extras) { mutableStateOf<String?>(null) }
    var activatedHere by remember(command.commandId, command.dataSourceRef) { mutableStateOf(false) }
    val plainFooter = dialogId != null && command.before.isEmpty() && command.clearFormFields.isEmpty() && !closeOnSuccess
    val verified = command.reconcile?.verify != null
    val canRecover = command.recovery != null
    val observeRuntime = command.before.isNotEmpty() || command.group != null || plainFooter || verified || canRecover || command.prepareRead != null
    val observed = if (!observeRuntime) standaloneState
        else remember(runtime, window.windowId, command.commandId, command.dataSourceRef) {
            runtime.mutationCommands.stateUpdates(window.windowId, command)
        }.collectAsState().value
    val samePresentation = dialogId != null && observed.presentation?.get() === window.dialogSignal(dialogId).peek()
    val sameAuthorization = observed.authorization == null || observed.authorization == window.metadata.peek()?.authorizationSnapshot.orEmpty()
    val state = when {
        !sameAuthorization || ((plainFooter || ((verified || canRecover) && dialogId != null)) && !samePresentation) -> if (observed.guarded) MutationCommandState(
            phase = observed.phase, guarded = true, retryAllowed = false,
            message = when (observed.phase) {
                MutationCommandPhase.Indeterminate -> "A previous submission needs verification before retrying."
                MutationCommandPhase.VerificationFailed -> "The original saved submission needs verification."
                MutationCommandPhase.PartialFailure -> "A previous submission partially completed. Review its outcome before proceeding."
                else -> "Another submission is in progress."
            }
        ) else MutationCommandState()
        observed.guarded || activatedHere || samePresentation -> observed
        else -> MutationCommandState()
    }
    DisposableEffect(scope) {
        onDispose { confirmation?.second?.complete(false) }
    }

    val checkOutcome = state.phase == MutationCommandPhase.Indeterminate && state.recoveryAvailable
    fun execute() {
        val retry = state.invocationId.takeIf { state.phase == MutationCommandPhase.VerificationFailed }
        activatedHere = true
        val origin = dialogId?.let { window.dialogSignal(it).peek() }
        val actor = window.metadata.peek()?.authorizationSnapshot.orEmpty()
        scope.launch {
            val request = if (confirmationOverride == null) command else command.copy(confirm = confirmationOverride)
            draftError = null
            if (checkOutcome) {
                val result = runtime.mutationCommands.checkOutcome(runtime, window, source, request, state.invocationId, origin)
                if (dialogId != null && window.dialogSignal(dialogId).peek() === origin &&
                    actor == window.metadata.peek()?.authorizationSnapshot.orEmpty()) onSettled?.invoke(result)
                return@launch
            }
            val control = if (request.receiptFileFields.isEmpty()) this else scope
            val execution = startControlMutation(runtime, window, source, request, extras, control, dialogId, closeOnSuccess, retry, draftForm) { text ->
                if (scope.coroutineContext[Job]?.isActive != true) false else {
                    val decision = kotlinx.coroutines.CompletableDeferred<Boolean>()
                    confirmation = text to decision
                    try { decision.await() } finally { confirmation = null }
                }
            }
            if (!observeRuntime) {
                yield()
                standaloneState = runtime.mutationCommands.state(window.windowId, request)
            }
            val result = execution.await()
            if (draftForm != null && result.status == "invalid") draftError = result.error
            if (!observeRuntime) standaloneState = runtime.mutationCommands.state(window.windowId, request)
            val sameActor = (command.group == null && !verified) || actor == window.metadata.peek()?.authorizationSnapshot.orEmpty()
            val originalDialog = dialogId == null || window.dialogSignal(dialogId).peek() === origin
            if (sameActor && (originalDialog || (closeOnSuccess && command.group == null && !verified))) {
                onSettled?.invoke(result)
            }
        }
    }

    val verificationFailed = state.phase == MutationCommandPhase.VerificationFailed
    val retryVerification = verificationFailed && state.retryAllowed
    val enabled = if (checkOutcome) !state.pending && !externallyDisabled
        else if (verificationFailed) retryVerification else !state.guarded && !externallyDisabled
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!menuOnly) Button(
            enabled = enabled,
            onClick = { execute() },
            colors = if (command.intent.isNullOrBlank()) androidx.compose.material3.ButtonDefaults.buttonColors()
                else androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = notificationColor(command.intent)),
            modifier = Modifier.semantics {
                contentDescription = if (checkOutcome) "Check outcome" else if (retryVerification) "Retry verification"
                    else accessibilityDescriptionOverride ?: command.label ?: "Save"
            }
        ) {
            val icon = toolbarIcon(command.icon)
            if (icon != null) androidx.compose.material3.Icon(icon, contentDescription = null)
            if (checkOutcome) Text("Check outcome")
            else if (retryVerification) Text("Retry verification")
            else if (!command.hideLabel || icon == null) Text(if (state.pending) state.message.takeIf { verified } ?: "Saving…" else labelOverride ?: command.label ?: "Save")
        }
        draftError?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        if (state.message.isNotBlank()) {
            Text(
                state.message,
                style = MaterialTheme.typography.bodySmall,
                color = if (state.phase == MutationCommandPhase.Failed || state.phase == MutationCommandPhase.PartialFailure) Color(0xFFB42318) else MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
    confirmation?.let { (message, decision) ->
        AlertDialog(
            onDismissRequest = { decision.complete(false) },
            title = { Text(labelOverride ?: command.label ?: "Confirm") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = { decision.complete(true) }) { Text(labelOverride ?: command.label ?: "Confirm") } },
            dismissButton = { TextButton(onClick = { decision.complete(false) }) { Text("Cancel") } }
        )
    }
    if (!menuOnly) return null
    val label = if (checkOutcome) "Check outcome" else if (retryVerification) "Retry verification"
        else labelOverride ?: command.label ?: "Save"
    return OperationMenuControl(label, if (enabled && !externallyDisabled) ({ execute() }) else null)
}

internal fun invokeEditableOperation(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    operation: EditableCollectionOperationSpec,
    selectedRows: List<Map<String, Any?>>,
    toolbar: Boolean = false
): Job? {
    val args = mapOf("operationId" to operation.id, "selectedRows" to selectedRows)
    if (!toolbar && !operation.handler.isNullOrBlank()) {
        return runtime.execute(ExecutionDef(handler = operation.handler), context, args)
    }
    val bindings = runtime.parameterResolver.resolveOperation(operation.parameters, context).inbound
    val envelope = bindings[context.dataSourceRef] ?: bindings[""] ?: emptyMap()
    val parameters = com.viant.forgeandroid.runtime.mutationTargetParameters(envelope) + args
    if (!operation.handler.isNullOrBlank()) {
        val definition = JsonUtil.json.encodeToJsonElement(EditableCollectionOperationSpec.serializer(), operation)
        return runtime.execute(ExecutionDef(handler = operation.handler), context,
            args + mapOf("parameters" to parameters, "operation" to definition))
    }
    val dialogId = operation.dialogId?.takeIf(String::isNotBlank) ?: return null
    return runtime.execute(com.viant.forgeandroid.runtime.ExecutionDef(handler = "window.openDialog", args = listOf(dialogId)),
        context, args + ("parameters" to parameters))
}

@Composable
private fun MetricSummary(spec: MetricSummarySpec, record: Map<String, Any?>) {
    val columns = spec.columns?.coerceIn(1, 4) ?: 2
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        spec.metrics.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                row.forEach { item -> MetricCard(item, record, Modifier.weight(1f)) }
                repeat(columns - row.size) { Column(modifier = Modifier.weight(1f)) {} }
            }
        }
    }
}

@Composable
private fun MetricCard(item: MetricSummaryItemSpec, record: Map<String, Any?>, modifier: Modifier) {
    val value = SelectorUtil.resolve(record, item.field)
    val comparison = item.comparisonField?.let { SelectorUtil.resolve(record, it) }
    Column(
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = modifier
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
            .padding(12.dp)
            .semantics { contentDescription = item.label }
    ) {
        Text(item.label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            value?.let { formatDashboardValue(it, item.format) }?.takeIf(String::isNotBlank) ?: item.emptyText ?: "—",
            style = MaterialTheme.typography.titleMedium
        )
        val comparisonNumber = (comparison as? Number)?.toDouble() ?: comparison?.toString()?.toDoubleOrNull()
        if (comparisonNumber != null) {
            val prefix = if (comparisonNumber >= 0) "↗ " else "↘ "
            Text(
                prefix + formatDashboardValue(comparisonNumber.absoluteValue, item.comparisonFormat),
                style = MaterialTheme.typography.labelSmall,
                color = comparisonColor(comparisonNumber, item.betterWhen)
            )
        }
    }
}

@Composable
private fun DetailView(
    spec: DetailViewSpec,
    record: Map<String, Any?>,
    metrics: Map<String, Any?>,
    form: Map<String, Any?>,
    windowForm: Map<String, Any?>,
    collection: List<Map<String, Any?>>,
    authorization: Map<String, Any?>
) {
    val sections = spec.sections.ifEmpty { listOf(DetailViewSectionSpec(id = "details", fields = spec.fields)) }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        sections.filter { evaluateDashboardCondition(it.visibleWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }
            .forEach { section ->
                section.label?.takeIf(String::isNotBlank)?.let {
                    Text(it, style = MaterialTheme.typography.titleMedium)
                }
                section.description?.takeIf(String::isNotBlank)?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                DetailFields(spec, section.fields, record, metrics, form, windowForm, collection, authorization)
            }
    }
}

@Composable
private fun DetailFields(
    spec: DetailViewSpec,
    fields: List<DetailViewFieldSpec>,
    record: Map<String, Any?>,
    metrics: Map<String, Any?>,
    form: Map<String, Any?>,
    windowForm: Map<String, Any?>,
    collection: List<Map<String, Any?>>,
    authorization: Map<String, Any?>
) {
    val visible = fields.filter { evaluateDashboardCondition(it.visibleWhen, metrics = metrics, form = form, windowForm = windowForm, collection = collection, authorization = authorization) }
    val columns = (spec.responsiveColumns["phone"] ?: spec.columns ?: 2).coerceIn(1, 2)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        visible.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                row.forEach { field ->
                    val value = SelectorUtil.resolve(record, field.field)
                    Column(modifier = Modifier.weight(1f).semantics { contentDescription = field.label }) {
                        Text(field.label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(value?.let { formatDashboardValue(it, field.format) }?.takeIf(String::isNotBlank) ?: field.emptyText ?: spec.emptyText ?: "—")
                    }
                }
                repeat(columns - row.size) { Column(modifier = Modifier.weight(1f)) {} }
            }
        }
    }
}

private fun notificationColor(intent: String?): Color = when (intent?.lowercase()) {
    "danger", "error" -> Color(0xFFB42318)
    "warning" -> Color(0xFFB54708)
    "success" -> Color(0xFF067647)
    else -> Color(0xFF175CD3)
}

private fun comparisonColor(value: Double, betterWhen: String?): Color = when (betterWhen?.lowercase()) {
    "lower" -> if (value <= 0) Color(0xFF067647) else Color(0xFFB42318)
    "neutral" -> Color.Gray
    else -> if (value >= 0) Color(0xFF067647) else Color(0xFFB42318)
}
