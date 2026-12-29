package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.ui.startControlMutation
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*

class DialogCloseTest {
    private val errors = CopyOnWriteArrayList<Throwable>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + CoroutineExceptionHandler { _, error -> errors += error })
    private val host = ForgeRuntime(emptyMap(), scope)
    private val calls = CopyOnWriteArrayList<String>()
    private val command = File("../../testdata/table-source-binding/failure-handler.json").readText()
    private val script = """({
        failed:()=>({refresh:true,close:true}),
        closed:({context,parameters,dialogId})=>{
            const reader=context.Context('books');
            if(typeof navigator !== 'undefined' && navigator?.clipboard) throw Error('Unexpected permission.');
            context.signals.windowForm.value={...context.signals.windowForm.peek(),
                original:parameters.OwnerId,dialog:dialogId,source:context.identity.dataSourceRef,
                warning:!!reader.signals.control.peek().error,
                rowCount:reader.handlers.dataSource.getCollection().length};
        }
    })"""
    private val meta = JsonUtil.json.decodeFromJsonElement(WindowMetadata.serializer(),
        normalizeWindowMetadataJson(JsonUtil.json.parseToJsonElement("""
            {"namespace":"Library","windowKey":"library","view":{"content":{}},
             "authorizationSnapshot":{"principal":{"subject":"reviewer"}},
             "dataSource":{"draft":{"autoFetch":false},"books":{"autoFetch":false},"save":{"autoFetch":false}},
             "actions":{"code":${JsonPrimitive(script)}},
             "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,
                "on":[{"event":"onClose","handler":"Library.closed"}],
                "actions":[{"id":"submit","close":true,"mutationCommand":$command},{"id":"cancel","close":true}]}]}
        """)))
    private val id = host.openWindowInline("library",metadata = meta).windowId
    private val window = host.windowContext(id)
    private val draft = window.context("draft")
    private val dialog = window.dialogSignal("edit")
    private var invoked = 0
    private var beforeScript: suspend () -> Unit = {}
    private var response: suspend (String) -> ForgeRuntime.DataSourceFetchResult = {
        ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("ok" to true)))
    }

    @BeforeTest fun start() {
        host.registerDataSourceLoader { req -> calls += req.dataSourceRef; response(req.dataSourceRef) }
        ActionHookRuntime.testScriptEvaluator = { script ->
            if ("""const __forge_props = {"name":"closed",""" in script) {
                assertFalse(dialog.peek().open)
                ++invoked
                beforeScript()
            }
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
        // The originating table is attached before a review dialog can open.
        window.context("books")
        host.setWindowFormValues(id,mapOf("OwnerId" to 7))
        open()
    }

    @AfterTest fun finish() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = null
    }

    private fun open(owner: Int = 7) = host.openDialog(id, "edit", mapOf("OwnerId" to owner))
    private fun close() = host.closeDialogPublic(id, "edit")
    private suspend fun result() = withTimeout(4000) { window.windowFormSignal().flow.first { "original" in it } }

    @Test fun commandClosureSeesCompletedRefreshAndUsesOriginalDialogSource() = runBlocking {
        val action = meta.dialogs.single().actions.first()
        val refreshStarted = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        response = { ref ->
            if (ref == "books") {
                refreshStarted.complete(Unit)
                release.await()
            }
            ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("ok" to true)))
        }
        val task = startControlMutation(host, window, draft, action.footerCommand()!!, emptyMap(),
            scope, "edit", closeOnSuccess = action.close) { true }
        withTimeout(3000) { refreshStarted.await() }
        assertTrue(dialog.peek().open)
        assertEquals(0, invoked)
        release.complete(Unit)
        assertEquals("succeeded", task.await().status)
        val after = result()
        assertEquals(1L,after["rowCount"])
        assertEquals(false,after["warning"])
        assertEquals("draft",after["source"])
        assertEquals("edit",after["dialog"])
        assertEquals(7L,after["original"])
        assertEquals(1,invoked)
        assertEquals(listOf("save","books"),calls)
        assertTrue(errors.isEmpty())
    }

    @Test fun failedRefreshIsVisibleAndTheWriterErrorRemainsPrimary() = runBlocking {
        val action = meta.dialogs.single().actions.first()
        val primary = HttpResponseException(409,"POST","/save","conflict")
        response = { ref -> if (ref=="save") throw primary else throw HttpResponseException(500,"GET","/books") }
        val outcome = startControlMutation(host, window, draft, action.footerCommand()!!, emptyMap(),
            scope, "edit", closeOnSuccess = action.close) { true }.await()
        assertEquals("failed",outcome.status)
        assertSame(primary,outcome.cause)
        assertEquals("refresh",outcome.warnings.single().stage)
        assertEquals(true,result()["warning"])
        assertEquals(1,invoked)
        assertEquals(listOf("save","books"),calls)
    }

    @Test fun cancelAndDuplicateDismissalsHaveExactlyOneCloseAction() = runBlocking {
        val shown = dialog.peek()
        host.activatePlainFooter(window,"edit",meta.dialogs.single().actions.last(),draft)
        host.closeDialog(id,"edit",shown)
        close()
        assertEquals(7L,result()["original"])
        assertEquals(1,invoked)
        assertTrue(calls.isEmpty())
    }

    @Test fun immediateReopenOwnsItsOwnCallback() = runBlocking {
        val initial = dialog.peek()
        val remove = dialog.observeChanges { if(!it.open) open(9) }
        close()
        remove()
        host.closeDialog(id,"edit",initial)
        assertTrue(dialog.peek().open)
        assertEquals(0,invoked)
        close()
        assertEquals(9L,result()["original"])
        assertEquals(1,invoked)
        assertTrue(calls.isEmpty())
    }

    @Test fun interveningMetadataChangeRetiresOnlyTheOriginalHook() = runBlocking {
        val owner = window.metadata.peek()!!
        window.metadata.set(owner.copy(authorizationSnapshot = emptyMap()))
        window.metadata.set(owner)
        close()
        assertEquals(0,invoked)
        open(8)
        close()
        assertEquals(8L,result()["original"])
        assertEquals(1,invoked)
    }

    @Test fun replacementDuringProjectionDiscardsAllLateEffects() = runBlocking {
        val pause = CompletableDeferred<Unit>()
        val start = CompletableDeferred<Job>()
        beforeScript = { start.complete(currentCoroutineContext().job); pause.await() }
        close()
        val pending = withTimeout(3000) { start.await() }
        open(8)
        pause.complete(Unit)
        pending.join()
        assertTrue(dialog.peek().open)
        assertNull(window.peekWindowForm()["original"])
        assertTrue(calls.isEmpty())
    }

    @Test fun hookFailureKeepsThePresentationClosedAndReportsOnlyOnce() = runBlocking {
        val failure = IllegalStateException("synthetic diagnostic")
        beforeScript = { throw failure }
        close()
        close()
        assertFalse(dialog.peek().open)
        assertSame(failure,errors.single())
        assertTrue(calls.isEmpty())
        assertNull(window.peekWindowForm()["original"])
        assertNull(dialog.peek().initializationError)
    }
}
