package com.viant.forgeandroid.runtime

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

// Synthetic directory shared by successive presentations. No external service or app fixture.
class DialogOpeningReadTest {
    private val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
        {"view":{"content":{}},"dataSource":{"directory":{"autoFetch":false,"autoSelect":false}},
         "dialogs":[{"id":"choose","dataSourceRef":"directory","fetchOnOpen":true,
         "content":{"dataSourceRef":"directory"}}]}
    """.trimIndent())

    private fun exercise(test: suspend (ForgeRuntime, WindowContext, DataSourceContext) -> Unit) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val window = runtime.windowContext(runtime.openWindowInline("catalog", metadata = metadata).windowId)
            withTimeout(5000) { test(runtime, window, window.context("directory")) }
        } finally { scope.cancel() }
    }

    private fun ForgeRuntime.show(window: WindowContext, args: Map<String, Any?> = emptyMap()) =
        openDialog(window.windowId, "choose", args, selectionMode = "single")

    private fun rows(id: Int) = ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to id)))

    @Test fun cancelReopenDiscardsLateRowsAndIssuesOneFreshRead() = exercise { runtime, window, reader ->
        val calls = AtomicInteger()
        val started = CompletableDeferred<Unit>()
        val released = CompletableDeferred<Unit>()
        val finished = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader {
            if (calls.incrementAndGet() == 1) {
                started.complete(Unit)
                withContext(NonCancellable) { released.await() }
                finished.complete(Unit)
                rows(1)
            } else rows(2)
        }
        runtime.show(window)
        started.await()
        runtime.show(window)
        assertEquals(1, calls.get())
        runtime.closeDialog(window.windowId, "choose")
        runtime.updatePreviewPrincipal(window.windowId, setOf("viewer"), emptySet())
        runtime.show(window)
        assertTrue(reader.control.peek().loading)
        released.complete(Unit)
        finished.await()
        reader.control.flow.first { !it.loading && it.resolved }
        assertEquals(2, calls.get())
        assertEquals(2, reader.collection.peek().single()["id"])
        assertNull(reader.control.peek().error)
    }

    @Test fun completedRowsAndSelectionDoNotCrossIntoPendingOrDeniedPicker() = exercise { runtime, window, reader ->
        val calls = AtomicInteger()
        val started = CompletableDeferred<Unit>()
        val deny = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader {
            if (calls.incrementAndGet() == 1) rows(1) else {
                started.complete(Unit)
                deny.await()
                throw SecurityException("Access denied")
            }
        }
        runtime.show(window)
        val previous = reader.collection.flow.first { it.isNotEmpty() }.single()
        reader.setSelection(SelectionState(selected = previous, selection = listOf(previous)))
        runtime.closeDialog(window.windowId, "choose")
        runtime.show(window)
        started.await()
        assertTrue(reader.collection.peek().isEmpty())
        assertFalse(reader.hasSelection())
        deny.complete(Unit)
        reader.control.flow.first { !it.loading }
        assertEquals("Access denied", reader.control.peek().error)
        assertTrue(reader.collection.peek().isEmpty())
        assertEquals(2, calls.get())
    }

    @Test fun dismissalCancelsOnlyItsOwnRead() = exercise { runtime, window, reader ->
        val calls = AtomicInteger()
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        val other = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader {
            if (calls.incrementAndGet() == 1) {
                started.complete(Unit)
                try { awaitCancellation() } finally { cancelled.complete(Unit) }
            }
            other.complete(Unit)
            finish.await()
            rows(3)
        }
        runtime.show(window)
        started.await()
        runtime.closeDialog(window.windowId, "choose")
        cancelled.await()
        reader.control.flow.first { !it.loading }
        runtime.show(window)
        other.await()
        reader.fetchCollection()
        withTimeout(2000) { while (calls.get() != 3) yield() }
        runtime.closeDialog(window.windowId, "choose")
        finish.complete(Unit)
        assertEquals(3, reader.collection.flow.first { it.isNotEmpty() }.single()["id"])
        assertEquals(3, calls.get())
    }

    @Test fun argumentReplacementDoesNotPublishThePreviousFailure() = exercise { runtime, window, reader ->
        val ids = java.util.concurrent.CopyOnWriteArrayList<Int>()
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader { request ->
            val id = (request.input.parameters["section"] as Number).toInt()
            ids.add(id)
            if (id == 1) {
                started.complete(Unit)
                withContext(NonCancellable) { release.await() }
                throw IllegalStateException("obsolete")
            }
            rows(id)
        }
        runtime.show(window, mapOf("section" to 1))
        started.await()
        runtime.show(window, mapOf("section" to 2))
        release.complete(Unit)
        assertEquals(2, reader.collection.flow.first { it.isNotEmpty() }.single()["id"])
        reader.control.flow.first { !it.loading }
        assertNull(reader.control.peek().error)
        assertEquals(listOf(1, 2), ids.toList())
    }

    @Test fun changingAndRestoringMetadataRetiresTheOpeningRead() = exercise { runtime, window, reader ->
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        val calls = AtomicInteger()
        runtime.registerDataSourceLoader {
            calls.incrementAndGet()
            started.complete(Unit)
            try { awaitCancellation() } finally { cancelled.complete(Unit) }
        }
        val initial = window.metadata.peek()
        runtime.show(window)
        started.await()
        runtime.updatePreviewPrincipal(window.windowId, setOf("viewer"), emptySet())
        window.metadata.set(initial)
        cancelled.await()
        reader.control.flow.first { !it.loading }
        assertTrue(reader.collection.peek().isEmpty())
        assertNull(reader.control.peek().error)
        assertEquals(1, calls.get())
    }
}
