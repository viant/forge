package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CancellationException

data class NativeDraftState(val baseline: Map<String, Any?>) {
    fun dirty(form: Map<String, Any?>) = form != baseline
    fun accepted(form: Map<String, Any?>) = copy(baseline = form.toMap())
    fun submitExtras(form: Map<String, Any?>) = mapOf("data" to form)
    fun resetExtras() = mapOf("values" to baseline)
}

internal fun draftSchemaFailure(
    validation: DraftFormValidationDef?,
    form: Map<*, *>,
    schemas: Map<String, ResourceSchemaDef>,
): Exception? {
    if (validation == null) return null
    val ref = validation.schemaRef?.trim().orEmpty()
    if (ref.isEmpty() || !schemas[ref]?.type.equals("object", ignoreCase = true)) {
        return IllegalArgumentException("Draft validation schema is unavailable: ${ref.ifEmpty { "(missing schemaRef)" }}.")
    }
    return try {
        ResourceModelRuntime.validate(form, ref, schemas)
        null
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        failure
    }
}

/** Only a draft's own successful refresh may replace its selected row and reset baseline. */
internal class DraftSubmission(private val source: DataSourceContext, private val command: MutationCommandDef) {
    private val metadata = source.window.metadata.peek()
    private val original = source.peekSelection()
    private val key = original.selected?.let(source::selectionKey)
    private val submitted = source.peekForm().mapValues { snapshotInputValue(it.value) }
    private val revisions = source.sourceForm()?.fileRevisions()
    private var refreshed: SelectionState? = null
    private var requestId: String? = null
    private var confirmedFiles: Set<String> = emptySet()

    fun owns(destination: DataSourceContext) = destination.form === source.form &&
        destination.selection === source.selection && key != null && source.dataSource.selectionMode == "single"

    fun submittedFiles(fields: Set<String>) {
        confirmedFiles = fields
    }

    suspend fun refreshed(id: String) {
        val index = source.collection.peek().withIndex().singleOrNull { source.selectionKey(it.value) == key }
            ?: error("The refreshed reader did not return the selected record exactly once.")
        val row = source.prepareDraftRow(index.value, index.index)
        requestId = id
        refreshed = SelectionState(selected = row, rowIndex = index.index)
    }

    fun settle(result: MutationCommandResult, current: () -> Boolean) {
        if (result.status != "succeeded" || !current() || source.window.metadata.peek() !== metadata ||
            !source.window.signals.ownsMetadata(source.window.windowId, source.window.metadata)) return
        val cleared = command.clearFormFields + confirmedFiles
        val saved = if (cleared.isEmpty()) submitted else submitted.mapValues { (field, value) ->
            if (field !in cleared || value == null) value else if (value is List<*>) emptyList<Any?>() else null
        }
        val next = refreshed
        if (next == null) {
            if (result.warnings.none { it.dataSourceRef == source.dataSourceRef && it.stage == "refresh" }) {
                source.sourceForm()?.accept(saved)
                result.acceptedDraft = saved
            }
            return
        }
        synchronized(source.form) {
            if (source.control.peek().requestId != requestId || source.peekSelection() !== original ||
                source.window.metadata.peek() !== metadata || !current()) return
            val baseline = checkNotNull(next.selected)
            // A concurrent edit is still dirty against the acknowledged reader version.
            source.form.update { live ->
                if (live == saved && revisions == source.sourceForm()?.fileRevisions()) baseline else live
            }
            if (source.peekSelection() === original) {
                source.setSelection(next)
                source.sourceForm()?.accept(baseline)
                result.acceptedDraft = baseline
            }
        }
    }
}
