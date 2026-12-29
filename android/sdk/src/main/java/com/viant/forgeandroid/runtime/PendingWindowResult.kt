package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/** Owned by one PendingWindow, never by the child metadata or its result payload. */
internal class PendingWindowResult(
    private val runtime: ForgeRuntime,
    private val source: DataSourceContext,
    private val metadata: WindowMetadata,
    private val handler: String,
    private val bindings: List<MutationReviewedScopeDef>,
    parameters: Map<String, Any?>,
    private val childId: String
) {
    private val window = source.window
    private val transport = runtime.selectionReadTransport
    private val selection = source.peekSelection()
    private val review = if (bindings.isEmpty()) null else
        ReviewedDialogScope.captureBindings(childId, bindings, parameters, metadata.authorizationSnapshot)
    private val stale = AtomicBoolean()
    private val observers = mutableListOf<() -> Unit>()

    fun current() = !stale.get() && runtime.ownsWindow(window) && window.metadata.peek() === metadata &&
        runtime.selectionReadTransport === transport && source.peekSelection() == selection &&
        (review == null || review.matches(childId, bindings, runtime, window))

    /** Observe transitions, including a change followed by restoration before commit. */
    fun observe(): Boolean {
        if (!current()) return false
        observers += window.metadata.observeChanges { if (it !== metadata) stale.set(true) }
        observers += source.selection.observeChanges { if (it != selection) stale.set(true) }
        if (review != null) {
            for ((signal, fields) in bindings.groupBy { it.signal(runtime, window) }) {
                if (signal == null) { stale.set(true); break }
                observers += signal.observeChanges { state ->
                    if (fields.any { !review.matchesValue(it, it.observedValue(state)) }) stale.set(true)
                }
            }
        }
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

    fun deliver(result: Map<String, Any?>) {
        if (!current()) return dispose()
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
        stale.set(true)
        observers.forEach { it() }
        observers.clear()
    }
}
