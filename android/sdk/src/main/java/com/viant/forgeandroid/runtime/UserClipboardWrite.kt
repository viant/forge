package com.viant.forgeandroid.runtime

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/** One native click can authorize at most one write, including across an explicit read. */
internal class UserClipboardWrite(
    private val runtime: ForgeRuntime,
    private val source: DataSourceContext,
    private val dispatcher: CoroutineDispatcher,
    private val enabled: () -> Boolean,
    private val write: (String) -> Unit
) {
    private val used = AtomicBoolean()
    private val metadata = source.window.metadata.peek()
    private val windowForm = source.window.peekWindowForm()
    private val fields = source.form.peek()
    private val selection = source.selection.peek()
    private val input = source.input.peek()
    private val collection = source.collection.peek()

    fun liveSurface(): Boolean {
        val window = runtime.windowState(source.window.windowId) ?: return false
        return !runtime.targetContext.surface?.trim().equals("preview", true) &&
            !window.presentation?.trim().equals("preview", true)
    }

    suspend fun consume(caller: DataSourceContext, text: String, requireCurrent: () -> Unit) = withContext(dispatcher) {
        currentCoroutineContext().ensureActive()
        requireCurrent()
        if (caller.input !== source.input || !liveSurface() || !enabled() || metadata == null || source.window.metadata.peek() !== metadata ||
            source.window.peekWindowForm() !== windowForm || source.form.peek() !== fields ||
            source.input.peek() !== input || source.selection.peek() !== selection ||
            source.collection.peek() !== collection || !used.compareAndSet(false, true)) {
            throw DataSourceRuntime.HookSuperseded()
        }
        try {
            write(text)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            throw ClipboardWriteFailure(failure)
        }
    }
}

internal class ClipboardWriteFailure(cause: Exception) : IllegalStateException("Clipboard write failed.", cause)
