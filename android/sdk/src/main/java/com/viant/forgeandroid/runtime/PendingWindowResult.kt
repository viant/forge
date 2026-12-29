package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/** Owned by one PendingWindow, never by the child metadata or its result payload. */
internal class PendingWindowResult(
    private val runtime: ForgeRuntime,
    private val source: DataSourceContext,
    private val metadata: WindowMetadata,
    private val handler: String?,
    private val bindings: List<MutationReviewedScopeDef>,
    parameters: Map<String, Any?>,
    private val childId: String,
    private val dialogId: String? = null
) {
    private val window = source.window
    private val transport = runtime.selectionReadTransport
    private val selection = source.peekSelection()
    private val review = if (bindings.isEmpty()) null else
        ReviewedDialogScope.captureBindings(childId, bindings, parameters, metadata.authorizationSnapshot)
    private val stale = AtomicBoolean()
    private val observers = mutableListOf<() -> Unit>()

    private var presentation: DialogState? = null
    private var openingObservers: List<() -> Unit> = emptyList()
    @Volatile private var loading: Job? = null

    private fun invalidate() {
        stale.set(true)
        loading?.cancel()
    }

    fun current() = !stale.get() && runtime.ownsWindow(window) && window.metadata.peek() === metadata &&
        runtime.selectionReadTransport === transport && source.peekSelection() == selection &&
        (review == null || review.matches(childId, bindings, runtime, window))

    /** Observe transitions, including a change followed by restoration before commit. */
    fun observe(reads: DataSourceRuntime.HookReads?): Boolean {
        if (!current()) return false
        if (dialogId != null) {
            val signal = window.dialogSignal(dialogId)
            val shown = signal.peek()
            if (!shown.open || shown.pendingTarget != null || reads?.ownsPresentation(dialogId, shown) != true) return false
            shown.pendingTarget = this
            presentation = shown
            fun <T> watch(value: Signal<T>, original: T = value.peek()) =
                value.observeChanges { if (it !== original) invalidate() }
            openingObservers = listOf(watch(signal, shown), watch(window.windowFormSignal()),
                watch(source.form), watch(source.input), watch(source.collection))
        }
        observers += window.metadata.observeChanges { if (it !== metadata) invalidate() }
        observers += source.selection.observeChanges { if (it != selection) invalidate() }
        review?.observeBindings(runtime, window, bindings, observers, ::invalidate)
        if (current()) return true
        dispose()
        return false
    }

    fun observeChild(child: WindowContext) {
        var loaded: WindowMetadata? = null
        observers += child.metadata.observeChanges { current ->
            if (loaded == null) loaded = current else if (current !== loaded) stale.set(true)
        }
    }

    val openingFromDialog get() = presentation != null
    val loadInProgress get() = loading != null

    fun observeLoad(job: Job) {
        loading = job
        if (stale.get()) job.cancel()
    }

    // Release the original presentation before dispatching any dialog close callbacks.
    fun cancelOpening() {
        val job = loading ?: return
        releaseOpening()
        job.cancel()
    }

    private fun releaseOpening() {
        openingObservers.forEach { it() }
        openingObservers = emptyList()
        presentation?.let { if (it.pendingTarget === this) it.pendingTarget = null }
        presentation = null
        loading = null
    }

    fun loaded() {
        val shown = presentation ?: return
        releaseOpening()
        runtime.clearPendingWindow(childId)
        runtime.closeDialog(window.windowId, checkNotNull(dialogId), expected = shown)
    }

    fun deliver(result: Map<String, Any?>) {
        if (handler == null || !current()) return dispose()
        // Project the parent's own action. Never look up a native built-in or grant a user gesture.
        runtime.scope.launch {
            if (!current()) return@launch
            try {
                runtime.evaluateMetadataExecution(ExecutionDef(event = "onResult", handler = handler), source,
                    mapOf("result" to result), applyEffects = true, current = ::current)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (stale: DataSourceRuntime.HookSuperseded) {
                // A reviewed value or the original parent changed during an awaited read.
            } catch (error: Exception) {
                runtime.reportWindowFailure("result", childId, error)
            }
        }.invokeOnCompletion { dispose() }
    }

    fun dispose() {
        invalidate()
        releaseOpening()
        observers.forEach { it() }
        observers.clear()
    }
}
