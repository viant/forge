package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.ui.startControlMutation
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class MutationFailureHandlerTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val json = JsonUtil.json
    private val shared = File("../../testdata/table-source-binding/failure-handler.json").readText()
    private val recorded = CopyOnWriteArrayList<String>()

    @BeforeTest fun scripts() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            if ("""const __forge_props = {"name":"failed",""" in script) recorded += "failed"
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
    }
    @AfterTest fun cleanup() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = null
    }

    private inner class Fixture(
        handler: String = """({context,form,result})=>({state:{mark:'handled',result,name:form.name,
            source:context.identity.dataSourceRef,restricted:Object.isFrozen(form)&&Object.isFrozen(result)&&!context.lookupHandler&&!context.handlers},refresh:true,close:true})""",
        commandJSON: String = shared, server: MockWebServer? = null
    ) {
        val runtime = ForgeRuntime(if (server == null) emptyMap() else mapOf("fixture" to EndpointConfig(server.url("/").toString())), scope)
        val metadata = json.decodeFromJsonElement(WindowMetadata.serializer(), normalizeWindowMetadataJson(json.parseToJsonElement("""
            {"windowKey":"books","namespace":"Library","view":{"content":{}},
              "actions":{"code":${JsonPrimitive("({failed:$handler,prepare:({extras})=>({Ids:extras.chosen,Items:extras.items})})")}},
              "authorizationSnapshot":{"principal":{"subject":"reader","roles":["editor"]}},
              "dataSource":{"draft":{"autoFetch":false},
                "save":{"autoFetch":false,"service":{"endpoint":"fixture","method":"POST","uri":"/save"}},
                "books":{"autoFetch":false,"service":{"endpoint":"fixture","method":"GET","uri":"/books"}}},
              "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,"actions":[{"id":"submit",
                 "mutationCommand":{"errorState":{"mark":"failed","static":1},"indeterminateState":{"mark":"unknown","static":2},
                    ${commandJSON.trim().removePrefix("{")}}]}]}
        """)))
        val id = runtime.openWindowInline("books", "Books", metadata = metadata).windowId
        val window = runtime.windowContext(id)
        val draft = window.context("draft")
        val command = metadata.dialogs.single().actions.single().footerCommand()!!
        val calls = CopyOnWriteArrayList<String>()
        val shown get() = window.dialogSignal("edit").peek().open
        val values get() = window.peekWindowForm()
        var respond: suspend (ForgeRuntime.DataSourceFetchRequest) -> ForgeRuntime.DataSourceFetchResult = {
            if (it.dataSourceRef == "save") throw HttpResponseException(409, "POST", "/save", "conflict")
            ForgeRuntime.DataSourceFetchResult(rows = emptyList())
        }
        init {
            if (server == null) runtime.registerDataSourceLoader {
                calls += it.dataSourceRef
                respond(it)
            }
            owner(7)
            open()
            draft.setForm(mapOf("name" to "Draft"))
        }
        fun open() = runtime.openDialog(id, "edit", mapOf("OwnerId" to 7))
        fun close() = runtime.closeDialogPublic(id, "edit")
        fun owner(value: Int) = runtime.setWindowFormValues(id, mapOf("OwnerId" to value))
        fun submit(extras: Map<String, Any?> = emptyMap(), close: Boolean = false) =
            startControlMutation(runtime, window, draft, command, extras, scope, "edit", closeOnSuccess = close) { true }
        suspend fun state() = runtime.mutationCommands.state(id, command)
    }

    @Test fun httpBoundaryUsesOnlyStructuredEvidenceAndRefreshesOnce() = runBlocking {
        for ((status, outcome) in listOf(409 to "failed", 503 to "indeterminate")) MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(status).setBody("""{"code":"conflict","message":"private","body":{"id":21}}"""))
            server.enqueue(MockResponse().setBody("""{"data":[]}"""))
            server.start()
            val fixture = Fixture(server = server)
            val result = withTimeout(5000) { fixture.submit().await() }
            assertEquals(outcome, result.status)
            assertEquals(status, assertIs<HttpResponseException>(result.cause).status)
            assertEquals(2, server.requestCount)
            assertEquals("/save", server.takeRequest().path)
            assertEquals("no-cache", server.takeRequest().getHeader("Cache-Control"))
            assertEquals(mapOf("commandId" to "save", "invocationId" to result.invocationId, "status" to outcome,
                "httpStatus" to status.toLong(), "code" to "conflict"), fixture.values["result"])
            assertEquals("handled", fixture.values["mark"])
            assertEquals(if (status == 409) 1L else 2L, fixture.values["static"])
            assertEquals("Draft", fixture.values["name"])
            assertEquals("draft", fixture.values["source"])
            assertEquals(true, fixture.values["restricted"])
            assertFalse(fixture.shown)
            if (status == 503) {
                assertTrue(fixture.state().guarded)
                fixture.open()
                assertEquals("suppressed", fixture.submit().await().status)
                assertEquals(2, server.requestCount)
                assertTrue(fixture.runtime.mutationCommands.resolveIndeterminate(fixture.id, fixture.command))
            }
        }
        assertEquals(2, recorded.size)
    }

    @Test fun receiptRejectionAndMissingProofAreDistinct() = runBlocking {
        for (reject in listOf(true, false)) {
            val fixture = Fixture(commandJSON = shared.replace("\"receiptWhen\"", """"rejectedWhen":{"source":"collection","field":"0.rejected","equals":true},"receiptWhen""""))
            fixture.respond = { request ->
                if (request.dataSourceRef == "save" && reject) ForgeRuntime.DataSourceFetchResult(rows = listOf(
                    mapOf("rejected" to true, "code" to "stale", "message" to "private")))
                else ForgeRuntime.DataSourceFetchResult(rows = emptyList())
            }
            val result = fixture.submit().await()
            assertEquals(if (reject) "failed" else "indeterminate", result.status)
            val receipt = assertIs<Map<*, *>>(fixture.values["result"])
            assertNull(receipt["httpStatus"])
            assertEquals(if (reject) "stale" else null, receipt["code"])
            assertEquals(listOf("save", "books"), fixture.calls)
        }
    }

    @Test fun admissionAndSuccessNeverInvokeTheFailureHandler() = runBlocking {
        val fixture = Fixture()
        fixture.owner(9)
        assertFalse(fixture.submit().await().accepted)
        assertTrue(fixture.calls.isEmpty())
        fixture.owner(7)
        fixture.respond = { ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true))) }
        assertEquals("succeeded", fixture.submit().await().status)
        assertEquals(listOf("save", "books"), fixture.calls)
        assertTrue(fixture.shown)
        assertTrue(recorded.isEmpty())
    }

    @Test fun malformedOrImpermissibleHandlersCannotReplaceTheFailure() = runBlocking {
        for (script in listOf("()=>null", "()=>{throw Error('private')}", "async()=>({close:true})",
            "()=>({state:new Date(),close:true})", "()=>({state:{'a.b':2},close:true})", "()=>({refresh:'true',close:true})", "()=>({other:1,close:true})",
            "({context})=>context.handlers.window.closeWindow({})")) {
            val fixture = Fixture(script)
            val result = fixture.submit().await()
            assertEquals("failed", result.status)
            assertEquals(409, assertIs<HttpResponseException>(result.cause).status)
            assertEquals("failed", fixture.values["mark"])
            assertEquals(listOf("save"), fixture.calls)
            assertTrue(fixture.shown)
            assertEquals(script != "()=>null", result.warnings.isNotEmpty(), script)
        }
    }

    @Test fun scopeOrDraftChangeDismissalAndCancellationPreventAllLateActions() = runBlocking {
        for (mode in listOf("owner", "selection", "actor", "draft", "replace", "close", "cancel")) {
            val fixture = Fixture()
            fixture.respond = {
                when (mode) {
                    "owner" -> { fixture.owner(99); fixture.owner(7) }
                    "actor" -> {
                        val meta = fixture.window.metadata.peek()!!
                        fixture.window.metadata.set(meta.copy(authorizationSnapshot = emptyMap()))
                        fixture.window.metadata.set(meta)
                    }
                    "selection" -> { fixture.draft.setSelection(SelectionState(selected = mapOf("id" to 5))); fixture.draft.resetSelection() }
                    "draft" -> { fixture.draft.setForm(mapOf("name" to "Changed")); fixture.draft.setForm(mapOf("name" to "Draft")) }
                    "replace" -> { fixture.close(); fixture.open() }
                    "close" -> fixture.close()
                    "cancel" -> throw CancellationException("fixture")
                }
                throw HttpResponseException(409, "POST", "/save")
            }
            withTimeout(5000) { fixture.submit().await() }
            assertEquals(listOf("save"), fixture.calls, mode)
            assertTrue(recorded.isEmpty(), mode)
            assertEquals(mode != "close", fixture.shown, mode)
            assertNull(fixture.values["result"])
        }
    }

    @Test fun excludesUnreviewedNestedOrWriterRefreshConfigurationsBeforeTransport() = runBlocking {
        val raw = json.parseToJsonElement(shared).jsonObject
        val entries = listOf(
            raw - "reviewedScope", raw - "receiptWhen", raw + ("group" to JsonArray(emptyList())),
            raw + ("failureHandler" to JsonPrimitive("Library.")),
            raw + ("before" to json.parseToJsonElement("""[{"command":{"commandId":"first","dataSourceRef":"save"}}]""")),
            raw + ("recovery" to json.parseToJsonElement("""{"dataSourceRef":"books","parameter":"id"}""")),
            raw + ("refresh" to json.parseToJsonElement("""[{"dataSourceRef":"save"}]""")),
            raw + ("refresh" to json.parseToJsonElement("""[{"dataSourceRef":"books","afterDialogAction":"done"}]"""))
        )
        for (spec in entries) {
            val fixture = Fixture(commandJSON = JsonObject(spec).toString())
            assertFalse(fixture.submit().await().accepted)
            assertTrue(fixture.calls.isEmpty())
        }
        val fixture = Fixture()
        assertFalse(fixture.runtime.mutationCommands.execute(fixture.runtime, fixture.window, fixture.draft, fixture.command).accepted)
        assertTrue(fixture.calls.isEmpty())
        assertTrue(recorded.isEmpty())
    }

    @Test fun preservesWriterAndGuardAcrossRefreshFailureAndPresentationReplacement() = runBlocking {
        for (replace in listOf(false, true)) {
            val fixture = Fixture()
            val primary = HttpResponseException(409, "POST", "/save", "conflict")
            val refresh = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            fixture.respond = {
                if (it.dataSourceRef == "save") throw primary
                refresh.complete(Unit)
                release.await()
                throw HttpResponseException(500, "GET", "/books")
            }
            val saving = fixture.submit()
            withTimeout(3000) { refresh.await() }
            assertTrue(fixture.shown)
            assertEquals("suppressed", fixture.submit().await().status)
            if (replace) { fixture.close(); fixture.open() }
            release.complete(Unit)
            val result = saving.await()
            assertEquals("failed", result.status)
            assertSame(primary, result.cause)
            assertEquals(replace, fixture.shown)
            if (!replace) assertEquals("refresh", result.warnings.single().stage)
            assertEquals(listOf("save", "books"), fixture.calls)
        }
    }

    @Test fun optOutKeepsStaticStateWithoutRefreshOrClose() = runBlocking {
        val fixture = Fixture(commandJSON = JsonObject(json.parseToJsonElement(shared).jsonObject - "failureHandler").toString())
        assertEquals("failed", fixture.submit().await().status)
        assertEquals("failed", fixture.values["mark"])
        assertTrue(fixture.shown)
        assertEquals(listOf("save"), fixture.calls)
        assertTrue(recorded.isEmpty())
    }

    @Test fun cancellingARequestedRefreshRetainsTheWritersTerminalState() = runBlocking {
        for (status in listOf(409, 503)) {
            val fixture = Fixture()
            val refresh = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            fixture.respond = {
                if (it.dataSourceRef == "save") throw HttpResponseException(status, "POST", "/save")
                refresh.complete(Unit)
                release.await()
                ForgeRuntime.DataSourceFetchResult(rows = emptyList())
            }
            val saving = fixture.submit()
            withTimeout(3000) { refresh.await() }
            withTimeout(3000) { saving.cancelAndJoin() }
            release.complete(Unit)
            assertTrue(fixture.shown)
            assertEquals(status == 503, fixture.state().guarded)
            assertEquals(if (status == 409) MutationCommandPhase.Failed else MutationCommandPhase.Indeterminate, fixture.state().phase)
            assertEquals(listOf("save", "books"), fixture.calls)
        }
    }

    @Test fun staleRequestAndIoTimeoutRemainDistinct() = runBlocking {
        for (timeout in listOf(false, true)) {
            val fixture = Fixture("({result})=>({state:{result},refresh:false,close:false})")
            fixture.respond = {
                if (timeout) throw java.net.SocketTimeoutException("deadline")
                else throw HttpResponseException(409, "POST", "/save", "request_superseded")
            }
            val result = fixture.submit().await()
            assertEquals(if (timeout) "indeterminate" else "failed", result.status)
            assertEquals(timeout, fixture.values.containsKey("result"))
            assertEquals(listOf("save"), fixture.calls)
            assertTrue(fixture.shown)
        }
        assertEquals(1, recorded.size)
    }

    private val sharedRefresh = File("../../testdata/table-source-binding/selection-refresh.json").readText()
    private val clearIds = """{"field":"id","submittedValues":"Ids"}"""
    private fun refreshSpec(selector: String = clearIds, additional: String = ""): String {
        return shared.replace("\"refresh\"", """"prepare":"Library.prepare","refresh"""")
            .replace("\"bypassCache\": true", """"bypassCache":true,"resetPageOnSuccess":true,
                "clearSubmittedSelection":$selector$additional""")
    }

    private fun Fixture.reviewBooks(): DataSourceContext {
        close()
        val books = window.context("books")
        books.input.set(books.input.peek().copy(page = 6, filter = mapOf("search" to "Tides")))
        val row = mapOf("id" to 7L)
        books.setSelection(SelectionState(row, listOf(row)))
        runtime.openDialog(id,"edit",mapOf("OwnerId" to 7),callerDataSourceRef = "books",
            preparedSelection = VerifiedDialogSelection.capture(books, "id", listOf("7")))
        return books
    }

    @Test fun reviewedRefreshUsesOnlyFinalPreparedIdsAndOneReaderOnSuccessAndFailure() = runBlocking {
        for (outcome in listOf(200, 409, 503)) {
            val fixture = Fixture(commandJSON = refreshSpec())
            val books = fixture.reviewBooks()
            val old = mapOf("id" to 7L)
            val added = listOf(mapOf("id" to "7"), mapOf("id" to 9L))
            val other = fixture.window.context("save")
            other.setSelection(SelectionState(selected = old))
            val held = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val reads = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
            fixture.respond = { request ->
                if (request.dataSourceRef == "save") {
                    held.complete(Unit)
                    release.await()
                    if (outcome != 200) throw HttpResponseException(outcome, "POST", "/save", "conflict")
                    ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
                } else {
                    reads += request
                    ForgeRuntime.DataSourceFetchResult(rows = listOf(old), selection = old)
                }
            }
            val saving = fixture.submit(mapOf("Ids" to listOf(9L), "chosen" to listOf(7L)), close = true)
            withTimeout(3000) { held.await() }
            assertEquals(6, books.input.peek().page)
            assertEquals(listOf("save"), fixture.calls)
            books.setSelection(SelectionState(added.last(), listOf(old) + added, 5))
            release.complete(Unit)
            val result = saving.await()
            assertEquals(when (outcome) { 200 -> "succeeded"; 409 -> "failed"; else -> "indeterminate" }, result.status)
            assertTrue(result.warnings.isEmpty(), result.warnings.toString())
            assertEquals(listOf("save", "books"), fixture.calls)
            assertEquals(if (outcome == 200) 1 else 6, reads.single().input.page)
            assertEquals(reads.single().input.page, books.input.peek().page)
            assertTrue(reads.single().bypassCache)
            assertEquals("Tides", reads.single().input.filter["search"])
            assertEquals(SelectionState(added.last(), added, 5), books.peekSelection())
            assertEquals(old, other.peekSelection().selected)
            assertFalse(fixture.shown)
            assertEquals(outcome == 503, fixture.state().guarded)
        }
    }

    @Test fun submittedRowsFromPreparedPayloadDoNotReselectOnRefresh() = runBlocking {
        val selector = """{"field":"id","submittedRows":"Items","submittedField":"book.key"}"""
        val fixture = Fixture(commandJSON = refreshSpec(selector))
        val books = fixture.reviewBooks()
        fixture.respond = {
            if (it.dataSourceRef == "save") ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
            else ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 7L)))
        }
        val submitted = listOf(mapOf("book" to mapOf("key" to 7)))
        val result = fixture.submit(mapOf("items" to submitted), close = true).await()
        assertEquals("succeeded", result.status)
        assertEquals(SelectionState(), books.peekSelection())
        assertEquals(listOf("save","books"), fixture.calls)
        assertFalse(fixture.shown)
    }

    @Test fun invalidRefreshAndUnprovenIdsCannotStartWriter() = runBlocking {
        for (spec in listOf(
            refreshSpec("""{"field":"id","generated":true}"""),
            refreshSpec("""{"field":"id","submittedValues":"Ids","envelopeField":"items"}"""),
            refreshSpec(additional = ""","clearSelection":true"""),
            refreshSpec().replace("\"books\"", "\"save\""),
            refreshSpec().replace("\"refresh\"", """"reconcile":{"mode":"refetch","dataSourceRef":"books"},"refresh""""),
            refreshSpec().replace("\"refresh\": [", """"refresh": [{"dataSourceRef":"books"},"""),
            refreshSpec().replace("\"source\": \"windowForm\"", """"source":"selection","dataSourceRef":"books"""")
        )) {
            val fixture = Fixture(commandJSON = spec)
            assertEquals("invalid_payload", fixture.submit(mapOf("chosen" to listOf(7L))).await().status)
            assertTrue(fixture.calls.isEmpty())
        }
        for (ids in listOf(emptyList(),listOf(7,7),listOf(""),listOf(1.5))) {
            val fixture = Fixture(commandJSON = refreshSpec())
            assertEquals("invalid_payload", fixture.submit(mapOf("chosen" to ids)).await().status)
            assertTrue(fixture.calls.isEmpty())
        }
    }

    @Test fun interveningOwnerOrPreAdmissionSelectionChangeBlocksRefresh() = runBlocking {
        for (mode in listOf("before", "owner", "replaced", "cancel")) {
            val fixture = Fixture(commandJSON = refreshSpec())
            val books = fixture.reviewBooks()
            val old = books.peekSelection()
            if (mode == "before") books.resetSelection()
            val held = CompletableDeferred<Unit>()
            fixture.respond = {
                if (mode == "cancel") { held.complete(Unit); awaitCancellation() }
                if (mode == "owner") { fixture.owner(8); fixture.owner(7) }
                if (mode == "replaced") { fixture.close(); fixture.open() }
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
            }
            val task = fixture.submit(mapOf("chosen" to listOf(7L)))
            if (mode == "cancel") {
                withTimeout(3000) { held.await(); task.cancelAndJoin() }
            } else task.await()
            assertEquals(if (mode == "before") emptyList() else listOf("save"), fixture.calls)
            assertEquals(6, books.input.peek().page)
            if (mode != "before") assertEquals(old, books.peekSelection())
            assertTrue(fixture.shown)
        }
    }

    @Test fun sharedSelectionRefreshRetainsInterveningSelectionsWithNoFailureAction() = runBlocking {
        val command = JsonObject(json.parseToJsonElement(sharedRefresh).jsonObject - "failureHandler")
        val fixture = Fixture(commandJSON = command.toString())
        val books = fixture.reviewBooks()
        val later = mapOf("id" to 8L)
        fixture.respond = { request ->
            if (request.dataSourceRef == "save") books.setSelection(SelectionState(later, listOf(later)))
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
        }
        val result = fixture.submit(mapOf("Ids" to listOf(7L)), close = true).await()
        assertEquals("succeeded", result.status)
        assertEquals(1, books.input.peek().page)
        assertEquals(SelectionState(later, listOf(later)), books.peekSelection())
        assertEquals(listOf("save", "books"), fixture.calls)
        assertFalse(fixture.shown)
        assertTrue(recorded.isEmpty())
    }

    @Test fun resetPageAloneSupportsLegacyClearSelectionAndPreservesFilter() = runBlocking {
        val fixture = Fixture(commandJSON = shared.replace("\"bypassCache\": true",
            """"bypassCache":true,"resetPageOnSuccess":true,"clearSelection":true"""))
        val books = fixture.window.context("books")
        books.input.set(books.input.peek().copy(page = 8, filter = mapOf("title" to "Blue")))
        books.setSelection(SelectionState(selected = mapOf("id" to 8L)))
        fixture.respond = {
            if (it.dataSourceRef == "save") ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
            else ForgeRuntime.DataSourceFetchResult()
        }
        assertEquals("succeeded", fixture.submit().await().status)
        assertEquals(1, books.input.peek().page)
        assertEquals("Blue", books.peekFilter()["title"])
        assertEquals(SelectionState(), books.peekSelection())
        assertEquals(listOf("save", "books"), fixture.calls)
    }

    @Test fun directCallerDraftRetainsNewRowsAtItsOwnRefresh() = runBlocking {
        val fixture = Fixture(commandJSON = sharedRefresh.replace("\"books\"", "\"draft\""))
        val old = mapOf("id" to 7L)
        val new = mapOf("id" to 9L)
        fixture.draft.setSelection(SelectionState(old, listOf(old)))
        fixture.respond = { request ->
            if (request.dataSourceRef == "save") fixture.draft.setSelection(SelectionState(new, listOf(old,new)))
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
        }
        val result = fixture.submit(mapOf("Ids" to listOf(7L)), close = true).await()
        assertEquals("succeeded", result.status)
        assertTrue(result.warnings.isEmpty(), result.warnings.toString())
        assertEquals(listOf("save", "draft"), fixture.calls)
        assertEquals(SelectionState(new,listOf(new)), fixture.draft.peekSelection())
        assertFalse(fixture.shown)
    }
}
