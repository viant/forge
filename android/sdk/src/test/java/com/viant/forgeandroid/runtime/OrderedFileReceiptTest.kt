package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.ui.startControlMutation
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import kotlin.test.*

/** Synthetic two-file submission, using real preparation, receipt correlation and command execution. */
class OrderedFileReceiptTest {
    private val root = JsonUtil.json.decodeFromString<MutationCommandDef>(
        File("../../testdata/table-source-binding/ordered-files.json").readText())
    private val module = ActionsDef("""({
        prepareCover:({extras})=>({slot:'cover',file:extras.data.cover,edition:extras.edition}),
        prepareInsert:({extras})=>({slot:'insert',file:extras.data.insert}),
        prepareSave:({extras:{steps}})=>({cover:steps.coverUpload, insert:steps.insertUpload})
    })""")
    private val metadata = WindowMetadata(namespace="Library", actions=module,
        dialogs=listOf(DialogDef(id="editor",dataSourceRef="draft",fetchOnOpen=false)),
        dataSources=listOf("draft","upload","save").associateWith { DataSourceDef(autoFetch=false,autoSelect=false) })
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(),scope)
    private val id = runtime.openWindowInline("library",metadata=metadata).windowId
    private val window = runtime.windowContext(id)
    private val draft = window.context("draft")
    private val js = QuickJs.create(Dispatchers.Default)
    private val prior = ActionHookRuntime.testScriptEvaluator
    private val calls = CopyOnWriteArrayList<String>()
    private val saves = CopyOnWriteArrayList<Map<String,Any?>>()
    private var during: suspend (String) -> Unit = {}
    private var fail: String? = "insert"
    private var unknown: String? = null
    private var edition = 1

    @BeforeTest fun install() {
        ActionHookRuntime.testScriptEvaluator = { js.evaluate<String>(it) }
        runtime.registerDataSourceLoader { req ->
            val step = req.input.parameters["slot"] as? String ?: req.dataSourceRef
            calls.add(step)
            if (step == "save") saves.add(req.input.parameters)
            during(step)
            if (step == fail) throw HttpResponseException(403,"POST","/fixture","denied","writer")
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to (step != unknown),"token" to calls.size)))
        }
        pick("cover")
        pick("insert")
    }

    @AfterTest fun cleanup() {
        scope.cancel()
        js.close()
        ActionHookRuntime.testScriptEvaluator = prior
    }

    private fun pick(field: String, name: String = field) {
        val file = buildJsonObject { put("name",name);put("data","YWJj");put("size",3) }
        assertTrue(draft.sourceForm()!!.beginSelection(field).settle(file))
    }

    private suspend fun submit(command: MutationCommandDef = root, dialog: String? = null): MutationCommandResult =
        withTimeout(7000) {
            startControlMutation(runtime,window,draft,command,
                mapOf("data" to draft.peekForm(),"edition" to edition),scope,dialog) { true }.await()
        }

    @Test fun partialFailurePreservesFilesAndReusesOriginalInvocationOnRetry() = runBlocking {
        val failed = submit()
        assertEquals("failed",failed.status, failed.error)
        assertEquals("insertUpload",failed.failedStepId)
        assertIs<HttpResponseException>(failed.cause)
        assertEquals(listOf("cover","insert"),calls.toList())
        assertNotNull(draft.peekForm()["cover"])
        assertNotNull(draft.peekForm()["insert"])
        fail = null
        val result = submit()
        assertEquals("succeeded",result.status,result.error)
        assertEquals(listOf("cover","insert","insert","save"),calls.toList())
        val cover = JsonUtil.asStringMap(saves.single()["cover"])
        assertEquals(failed.acknowledgedSteps["coverUpload"],cover["invocationId"])
        assertEquals(1L,SelectorUtil.resolve(cover,"rows.0.token"))
        assertNull(draft.peekForm()["cover"])
        assertNull(draft.peekForm()["insert"])
        assertNull(draft.sourceForm()!!.fileReceipts.get())
        pick("cover")
        pick("insert")
        assertEquals("succeeded",submit().status)
        assertEquals(listOf("cover","insert","save"),calls.takeLast(3))
    }

    @Test fun definitiveRootRejectionRetainsBothStepsAndChecksPreparedParameters() = runBlocking {
        fail = "save"
        assertEquals("failed",submit().status)
        assertEquals("failed",submit().status)
        assertEquals(listOf("cover","insert","save","save"),calls.toList())
        assertEquals(saves.first(),saves.last())
        edition++
        fail = null
        assertEquals("succeeded",submit().status)
        assertEquals(listOf("cover","save"),calls.takeLast(2))
        assertNotEquals(saves.first()["cover"],saves.last()["cover"])
    }

    @Test fun awayAndBackChangesAndPickerReselectionRetirePriorProof() = runBlocking {
        for (cause in listOf("draft","parent","actor","input","selection","picker","dialog")) {
            val dialog = if (cause=="dialog") "editor" else null
            if (dialog!=null) runtime.presentDialog(id,dialog)
            assertEquals("failed",submit(dialog=dialog).status)
            val old = draft.peekForm()
            when (cause) {
                "draft" -> { draft.setFormField("title","other"); draft.setForm(old) }
                "parent" -> { runtime.setWindowFormValues(id,mapOf("parent" to 44));runtime.setWindowFormValues(id,emptyMap(),replace=true) }
                "actor" -> { runtime.updatePreviewPrincipal(id,setOf("guest"),emptySet()); window.metadata.set(metadata) }
                "input" -> { draft.input.set(InputState(page=2)); draft.input.set(InputState()) }
                "selection" -> { draft.setSelection(SelectionState(selected=mapOf("id" to 2)));draft.resetSelection() }
                "picker" -> pick("cover")
                "dialog" -> { runtime.closeDialogPublic(id,"editor"); runtime.presentDialog(id,"editor") }
            }
            assertNull(draft.sourceForm()!!.fileReceipts.get(),cause)
            fail = null
            assertEquals("succeeded",submit(dialog=dialog).status,cause)
            assertEquals(listOf("cover","insert","save"),calls.takeLast(3),cause)
            pick("cover");pick("insert");fail="insert"
        }
    }

    @Test fun noReuseWithoutAPickerOrDefinitiveFailure() = runBlocking {
        val source = window.context("draft")
        source.setForm(mapOf("cover" to mapOf("data" to "other"), "insert" to mapOf("data" to "other")))
        fail = null
        unknown = "insert"
        assertEquals("indeterminate",submit().status)
        assertEquals("suppressed",submit().status)
        assertNull(source.sourceForm()!!.fileReceipts.get())
        assertTrue(runtime.mutationCommands.resolveIndeterminate(id,root))
        unknown=null
        assertEquals("succeeded",submit().status)
        assertEquals(listOf("cover","insert","cover","insert","save"),calls.toList())
    }

    @Test fun invalidDeclarationsAndPendingFileFailBeforeAnyRequest() = runBlocking {
        val step = root.before.first()
        for (bad in listOf(step.copy(reuseReceiptForFile="a.b"),step.copy(cleanup=step.command.copy(commandId="cleanup")),
            step.copy(command=step.command.copy(receiptWhen=null)))) {
            assertEquals("invalid",submit(root.copy(before=listOf(bad))).status)
        }
        assertEquals("invalid",submit(root.copy(clearFormFields=listOf("cover"))).status)
        assertEquals("invalid",submit(root.copy(before = listOf(step.copy(reuseReceiptForFile="insert"), root.before.last()))).status)
        draft.sourceForm()!!.beginSelection("cover")
        assertFalse(submit().accepted)
        assertTrue(calls.isEmpty())
    }

    @Test fun replacingAnInFlightFileBlocksEverySubsequentWriter() = runBlocking {
        fail = null
        during = { if (it=="cover") pick("insert","replacement") }
        val outcome=submit()
        assertEquals("superseded",outcome.status)
        assertEquals(listOf("cover"),calls.toList())
        assertEquals("replacement",SelectorUtil.resolve(draft.peekForm(),"insert.name"))
        assertNull(draft.sourceForm()!!.fileReceipts.get())
        assertTrue(window.context("upload").collection.peek().isEmpty())
    }

    @Test fun preloadedFilesSubmitFreshOnEveryRetry() = runBlocking {
        val file = mapOf("name" to "from draft","data" to "YWJj")
        draft.setForm(mapOf("cover" to file, "insert" to file))
        assertEquals("failed", submit().status)
        assertNull(draft.sourceForm()!!.fileReceipts.get())
        fail = null
        assertEquals("succeeded", submit().status)
        assertEquals(listOf("cover","insert","cover","insert","save"), calls.toList())
        assertNull(draft.peekForm()["cover"])
    }

    @Test fun commandStatePatchesDoNotInvalidateTheDraftAndFailedAttemptsCannotEscapeTheirWindow() = runBlocking {
        val command = root.copy(
            pendingState = buildJsonObject { put("busy", true) },
            errorState = buildJsonObject { put("busy", false) },
            successState = buildJsonObject { put("busy", false) })
        assertEquals("failed", submit(command).status)
        assertEquals("failed", submit(command).status)
        assertEquals(listOf("cover","insert","insert"), calls.toList())
        val owner = draft.sourceForm()!!
        assertNotNull(owner.fileReceipts.get())
        runtime.closeWindow(id)
        assertNull(owner.fileReceipts.get())
    }

    @Test fun commandCancellationBlocksLatePublicationAndSubsequentRequests() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val completed = CompletableDeferred<Unit>()
        during = {
            started.complete(Unit)
            release.await()
            completed.complete(Unit)
        }
        val job = startControlMutation(runtime, window, draft, root, mapOf("data" to draft.peekForm()), scope, null) { true }
        withTimeout(5000) { started.await() }
        job.cancelAndJoin()
        assertTrue(job.isCancelled)
        assertNull(draft.sourceForm()!!.fileReceipts.get())
        release.complete(Unit)
        withTimeout(5000) {
            completed.await()
            window.context("upload").input.flow.first { !it.fetch }
        }
        assertTrue(window.context("upload").collection.peek().isEmpty())
        assertEquals(listOf("cover"), calls.toList())
        assertEquals(MutationCommandPhase.Indeterminate, runtime.mutationCommands.state(id,root).phase)
    }

    @Test fun replacementAtTheRootRetainsTheNewFileAndCannotSeedAnotherSubmission() = runBlocking {
        fail = null
        during = { if (it=="save") pick("cover","new") }
        val result = submit()
        assertEquals("succeeded", result.status)
        assertEquals("new", SelectorUtil.resolve(draft.peekForm(), "cover.name"))
        assertNull(draft.sourceForm()!!.fileReceipts.get())
    }

    @Test fun simultaneousClickIsSuppressedAndPresenterCancellationRetiresProof() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        during = { if (it=="cover") { started.complete(Unit); release.await() } }
        val first = async { submit() }
        withTimeout(5000) { started.await() }
        assertEquals("suppressed", submit().status)
        release.complete(Unit)
        assertEquals("failed", first.await().status)
        assertEquals(listOf("cover","insert"), calls.toList())
        val owner = draft.sourceForm()!!
        assertNotNull(owner.fileReceipts.get())
        scope.coroutineContext[Job]!!.cancelAndJoin()
        assertNull(owner.fileReceipts.get())
    }

    @Test fun successfulWriterRetainsItsAuthoredEffectsAndRefreshes() = runBlocking {
        fail = null
        val spec = metadata.copy(
            actions = ActionsDef(module.code!!.removeSuffix("})") + """,
                saved: ({context}) => {
                    context.signals.windowForm.value = {...context.signals.windowForm.value, done:true};
                    context.Context('summary').handlers.dataSource.fetchCollection();
                }})"""),
            dataSources = metadata.dataSources + mapOf(
                "save" to DataSourceDef(autoFetch=false,autoSelect=false,on=listOf(ExecutionDef(event="onSuccess", handler="Library.saved"))),
                "summary" to DataSourceDef(autoFetch=false,autoSelect=false)))
        window.metadata.set(spec)
        assertEquals("succeeded", submit().status)
        assertEquals(true, window.peekWindowForm()["done"])
        assertEquals(listOf("cover","insert","save","summary"), calls.toList())
        assertNull(draft.peekForm()["cover"])
    }
}
