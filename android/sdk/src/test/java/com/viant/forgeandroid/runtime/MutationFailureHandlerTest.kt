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
              "actions":{"code":${JsonPrimitive("({failed:$handler})")}},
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
        fun submit() = startControlMutation(runtime, window, draft, command, emptyMap(), scope, "edit") { true }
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
}
