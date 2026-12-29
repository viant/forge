package com.viant.forgeandroid.ui

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.runtime.*
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import kotlin.test.*

/** Synthetic shelf, shared across the native SDKs and Web. */
class DialogLinkTest {
    private val fixture = JsonUtil.json.decodeFromString<WindowMetadata>(
        File("../../testdata/table-source-binding/dialog-links.json").readText())
    private val metadata = fixture.copy(authorizationSnapshot = JsonUtil.json.parseToJsonElement(
        """{"principal":{"roles":["librarian"]},"account":{"id":7}}""").jsonObject)
    private val panel = metadata.view!!.content!!.containers.single { it.table != null }
    private val column = panel.table!!.columns.first()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val window = runtime.windowContext(runtime.openWindowInline("shelf", metadata = metadata).windowId)
    private val draft = window.context("draft")
    private val signal = window.dialogSignal("inspectBook")
    private val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
    private val previous = ActionHookRuntime.testScriptEvaluator
    private val js = QuickJs.create(Dispatchers.Default)
    private var delayFirst = false
    private val started = CompletableDeferred<Unit>()
    private val release = CompletableDeferred<Unit>()

    @BeforeTest fun prepare() {
        runtime.registerDataSourceLoader { request ->
            calls.add(request)
            val rows = when (request.dataSourceRef) {
                "membership" -> listOf(mapOf("id" to 7))
                "books" -> listOf(mapOf("id" to 19, "title" to "Tides"))
                "detail" -> {
                    if (delayFirst && started.complete(Unit)) release.await()
                    listOf(mapOf("id" to request.resolvedInputs["book"], "title" to "High tide"))
                }
                else -> error("Unexpected request")
            }
            ForgeRuntime.DataSourceFetchResult(rows = rows)
        }
        ActionHookRuntime.testScriptEvaluator = { script -> js.evaluate<String>(script) }
    }

    @AfterTest fun stop() {
        release.complete(Unit)
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = previous
        js.close()
    }

    private fun link(id: Int = 19) = assertIs<DialogLinkTarget>(
        resolveColumnLinkTargetFromContext(column, LinkResolutionContext(row = mapOf("id" to id))))

    @Test fun scopedReaderThenAwaitedRowDialog() = runBlocking {
        val membership = window.context("membership")
        val books = window.context("books")
        val refs = buildSet<EditablePredicateStore> { collectPredicateStores(panel.visibleWhen) }
            .predicateSignals(window, books.dataSourceRef)
        fun visible() = EditableOperationInputs(emptyMap(), emptyMap(), window.peekWindowForm(), books.collection.peek(),
            metadata.authorizationSnapshot.mapValues { JsonUtil.elementToAny(it.value) }, books.input.peek(), books.selection.peek(),
            books.dataSourceRef, refs.mapValues { it.value.value }).allows(panel.visibleWhen)
        assertFalse(visible())
        membership.fetchBoundCollection(membership.input.peek())
        assertTrue(calls.isEmpty())
        runtime.execute(metadata.window!!.on.single(), membership)!!.join()
        membership.fetchBoundCollection(membership.input.peek())
        assertEquals(mapOf("branch" to 7L), calls.single().resolvedInputs)
        assertTrue(visible())
        books.fetchBoundCollection(books.input.peek())
        val target = link()
        assertTrue(target.awaitResult)
        assertEquals(mapOf("book" to 19), target.parameters)
        val waiting = async(start = CoroutineStart.UNDISPATCHED) { openResolvedDialogLink(runtime, window, target) }
        assertFalse(waiting.isCompleted)
        withTimeout(5000) { signal.flow.first { it.open && !it.initializing } }
        assertEquals("High tide", draft.peekForm()["message"])
        assertEquals(listOf("membership", "books", "detail"), calls.map { it.dataSourceRef })
        assertEquals(mapOf("book" to 19L), calls.last().resolvedInputs)
        assertTrue(calls.last().bypassCache)
        runtime.closeDialog(window.windowId, target.dialogId, result = mapOf("closed" to true))
        assertEquals(mapOf("closed" to true), waiting.await())
        membership.control.set(ControlState(loading = true))
        assertFalse(visible())
    }

    @Test fun missingDialogDoesNotFallThroughToAnotherTarget() = runBlocking {
        assertNull(resolveColumnLinkTargetFromContext(column.copy(link = LinkDef(kind = "dialog", windowKey = "other")), LinkResolutionContext()))
        assertNull(openResolvedDialogLink(runtime, window, link().copy(dialogId = "missing")))
        assertTrue(calls.isEmpty())
    }

    @Test fun closingAndReopeningDuringInitializationKeepsOnlyTheNewDraft() = runBlocking {
        delayFirst = true
        val original = scope.coroutineContext[Job]!!.children.toSet()
        val waiting = async(start = CoroutineStart.UNDISPATCHED) { openResolvedDialogLink(runtime, window, link()) }
        withTimeout(5000) { started.await() }
        assertTrue(signal.peek().initializing)
        val pending = scope.coroutineContext[Job]!!.children.filterNot { it in original }.toList()
        runtime.closeDialogPublic(window.windowId, "inspectBook")
        assertNull(waiting.await())
        openResolvedDialogLink(runtime, window, link(21).copy(awaitResult = false))
        withTimeout(5000) { signal.flow.first { it.open && !it.initializing } }
        assertEquals(21L, draft.peekForm()["book"])
        release.complete(Unit)
        withTimeout(5000) { pending.joinAll() }
        assertEquals(21L, draft.peekForm()["book"])
        assertEquals(listOf(19L, 21L), calls.map { it.resolvedInputs["book"] })
        assertTrue(signal.peek().open)
        assertNull(signal.peek().initializationError)
    }
}
