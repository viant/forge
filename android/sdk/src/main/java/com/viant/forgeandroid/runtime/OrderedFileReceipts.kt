package com.viant.forgeandroid.runtime

import kotlinx.coroutines.Job
import kotlinx.serialization.json.JsonArray

/**
 * One form owns the acknowledged upload steps of its last definitive failure.
 * The next submission must prepare the command again before any receipt can match.
 */
internal class OrderedFileReceipts(
    private val owner: SourceForm,
    private val root: MutationCommandDef,
    private val presentation: DialogState?,
    private val source: DataSourceContext,
    private val runtime: ForgeRuntime,
    private val presenter: Job?
) {
    internal data class Receipt(val parameters: Map<String, Any?>, val invocationId: String, val rows: JsonArray)
    val fields get() = root.receiptFileFields
    private val metadata = source.window.metadata.peek()
    private val transport = runtime.selectionReadTransport
    private val draft = snapshotInputValue(source.peekForm())
    private val input = source.input.peek()
    private val selection = source.selection.peek()
    private val rows = source.collection.peek()
    @Volatile private var windowValues = source.window.peekWindowForm()
    private val observations = mutableListOf<() -> Unit>()
    private val receipts = mutableMapOf<String, Receipt>()
    private val confirmed = mutableSetOf<String>()
    private var retryable = false
    @Volatile private var disposed = false

    init {
        val previous = owner.fileReceipts.getAndSet(this)
        if (previous != null) {
            synchronized(previous) {
                if (!previous.disposed && previous.retryable && previous.root == root &&
                    previous.presenter === presenter && previous.presentation === presentation && previous.metadata === metadata &&
                    previous.transport === transport && previous.draft == draft && previous.input == input &&
                    previous.selection == selection && previous.rows == rows && previous.windowValues == windowValues) {
                    receipts.putAll(previous.receipts)
                }
            }
            previous.dispose()
        }
        // Observe every transition, including an edit followed immediately by undo.
        watch(source.form) { it == draft }
        watch(source.selection) { it == selection }
        watch(source.input) { it == input }
        watch(source.collection) { it == rows }
        watch(source.window.metadata) { it === metadata }
        watch(source.window.windowFormSignal()) { it == windowValues }
        if (presenter != null) {
            val handle = presenter.invokeOnCompletion { dispose() }
            observe(handle::dispose)
        }
    }

    private fun <T> watch(signal: Signal<T>, same: (T) -> Boolean) {
        observe(signal.observeChanges { if (!same(it)) dispose() })
    }

    @Synchronized private fun observe(remove: () -> Unit) {
        if (disposed) remove() else observations.add(remove)
    }

    // Only a transition applied by this submission can change its window state.
    fun applyPatch(patch: Map<String, Any?>) {
        if (!current() || source.window.peekWindowForm() != windowValues) return
        windowValues = mergeWindowFormValues(windowValues, patch)
        source.window.setWindowFormValue(patch, bumpPrefillRevision = false)
    }

    fun current() = !disposed && presenter?.isActive != false && owner.fileReceipts.get() === this &&
        runtime.selectionReadTransport === transport &&
        source.window.signals.ownsMetadata(source.window.windowId, source.window.metadata) &&
        source.window.metadata.peek() === metadata && source.form.peek() == draft

    @Synchronized fun matching(id: String, parameters: Map<String, Any?>): Receipt? {
        val receipt = receipts.remove(id) ?: return null
        return receipt.takeIf { current() && it.parameters == parameters }
    }

    @Synchronized fun confirm(id: String, receipt: Receipt?) {
        if (current()) {
            if (receipt != null) receipts[id] = receipt
            confirmed.add(id)
        }
    }

    @Synchronized fun confirmedFields(): Set<String> = root.before.mapNotNullTo(mutableSetOf()) { step ->
        step.reuseReceiptForFile.takeIf { step.command.commandId?.trim() in confirmed }
    }

    @Synchronized fun retainFailure() {
        receipts.keys.retainAll(confirmed)
        retryable = receipts.isNotEmpty() && current()
        if (!retryable) dispose()
    }

    fun dismiss(closed: DialogState) {
        if (presentation === closed) dispose()
    }

    @Synchronized fun dispose() {
        if (disposed) return
        disposed = true
        owner.fileReceipts.compareAndSet(this, null)
        receipts.clear()
        observations.forEach { it() }
        observations.clear()
    }
}
