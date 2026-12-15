package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.io.IOException
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

class MutationPrepareReadTest {
    private val command = JsonUtil.json.decodeFromString<MutationCommandDef>("""
        {"commandId":"save","dataSourceRef":"writer","prepare":"prepare",
         "prepareRead":{"dataSourceRef":"reader","parameters":[
           {"name":"identity","in":"form","location":"id","codec":"integer"},
           {"name":"kind","from":"draft:form","to":"reader:parameters","location":"kind"},
           {"name":"tenant","to":"reader","in":"windowForm","location":"tenant"},
           {"name":"subject","in":"metadata","location":"authorizationSnapshot.principal.subject"}
         ]}}
    """.trimIndent())
    private val response = listOf(mapOf("id" to 8, "label" to "Directory"))

    private class Fixture(scope: CoroutineScope, endpoint: EndpointConfig?, method: String, readerPath: String) {
        val runtime = ForgeRuntime(endpoint?.let { mapOf("local" to it) }.orEmpty(), scope)
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            authorizationSnapshot = mapOf("principal" to JsonObject(mapOf("subject" to JsonPrimitive("owner")))),
            actions = ActionsDef("""({prepare: ({parameters, extras}) => {
                if ('prepareRead' in parameters) throw new Error('rows leaked into writer inputs');
                const proof = extras.prepareRead;
                const records = proof.rows || proof.checks.records.rows;
                if (proof.checks && proof.checks.access.rows[0].id !== 9) throw new Error('Wrong access result');
                return {...parameters, selected: records.map(row => row.id)};
            }})"""),
            dataSources = mapOf(
                "draft" to DataSourceDef(autoFetch = false),
                "reader" to DataSourceDef(autoFetch = false,
                    service = ServiceDef(endpoint = "local", uri = readerPath, method = method),
                    params = mapOf("fixed" to "yes"),
                    parameters = listOf(ParameterDef(name = "unrelated", input = "const", location = "leak", to = "query"))),
                "writer" to DataSourceDef(autoFetch = false,
                    service = ServiceDef(endpoint = "local", uri = "/write", method = "POST"),
                    parameters = listOf(ParameterDef(name = "selected", input = "input", to = "body", location = "parameters.selected")))
            )
        )
        val window = runtime.windowContext(runtime.openWindowInline("prepared", metadata = metadata).windowId)
        val source = window.context("draft")
        val reader = window.context("reader")
        val writer = window.context("writer")

        init {
            source.setForm(mapOf("id" to "7", "kind" to "sample"))
            runtime.setWindowFormValues(window.windowId, mapOf("tenant" to "sandbox"))
        }

        suspend fun execute(command: MutationCommandDef, extras: Map<String, Any?> = emptyMap()) =
            runtime.mutationCommands.execute(runtime, window, source, command, extras)

        suspend fun assertRetryable(command: MutationCommandDef) {
            val state = runtime.mutationCommands.state(window.windowId, command)
            assertFalse(state.guarded)
            assertTrue(state.retryAllowed)
            assertEquals(MutationWriterStatus.NotInvoked, state.writerStatus)
        }
    }

    private suspend fun withFixture(endpoint: EndpointConfig? = null, method: String = "GET",
        readerPath: String = "/read", test: suspend Fixture.() -> Unit) {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        ActionHookRuntime.testScriptEvaluator = { script ->
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
        try {
            Fixture(scope, endpoint, method, readerPath).test()
        } finally {
            ActionHookRuntime.testScriptEvaluator = null
            scope.cancel()
        }
    }

    @Test fun privateLoaderPassesExactInputsAndKeepsReaderStateUnchanged() = runBlocking { withFixture {
        reader.input.set(InputState(parameters = mapOf("stale" to 2), page = 3))
        reader.collection.set(listOf(mapOf("id" to 1)))
        reader.selection.set(SelectionState(selected = mapOf("id" to 1)))
        val originalInput = reader.input.peek()
        val originalRows = reader.collection.peek()
        val originalSelection = reader.selection.peek()
        val originalControl = reader.control.peek()
        val calls = mutableListOf<ForgeRuntime.DataSourceFetchRequest>()
        runtime.registerDataSourceLoader {
            calls += it
            ForgeRuntime.DataSourceFetchResult(if (it.dataSourceRef == "reader") response else emptyList())
        }
        val result = execute(command, mapOf("extra" to true, "prepareRead" to mapOf("rows" to listOf(mapOf("id" to 99)))))
        assertEquals("succeeded", result.status, result.error)
        assertEquals(listOf("reader", "writer"), calls.map { it.dataSourceRef })
        val read = calls.first()
        assertTrue(read.bypassCache)
        assertNotNull(read.invocationId)
        assertEquals(mapOf("identity" to 7L, "kind" to "sample", "tenant" to "sandbox", "subject" to "owner"), read.resolvedInputs)
        assertEquals(JsonUtil.json.parseToJsonElement("""{"extra":true,"selected":[8]}"""), JsonUtil.anyToElement(calls.last().input.parameters))
        assertSame(originalInput, reader.input.peek())
        assertSame(originalRows, reader.collection.peek())
        assertSame(originalSelection, reader.selection.peek())
        assertSame(originalControl, reader.control.peek())
    } }

    @Test fun namedChecksKeepSeparateInputsAndAuthorizeOneWriter() = runBlocking { withFixture {
        val reads = checkNotNull(command.prepareRead)
        val named = command.copy(prepareRead = MutationPrepareReadDef(checks = listOf(
            MutationPrepareReadCheckDef("records", reads.dataSourceRef, reads.parameters),
            MutationPrepareReadCheckDef("access", reads.dataSourceRef,
                listOf(ParameterDef(name = "kind", input = "const", location = "access"))),
        )))
        val calls = mutableListOf<ForgeRuntime.DataSourceFetchRequest>()
        runtime.registerDataSourceLoader {
            calls += it
            if (it.dataSourceRef != "reader") ForgeRuntime.DataSourceFetchResult(emptyList())
            else ForgeRuntime.DataSourceFetchResult(if (it.resolvedInputs["kind"] == "access") listOf(mapOf("id" to 9)) else response)
        }
        assertEquals("succeeded", execute(named).status)
        assertEquals(listOf("reader", "reader", "writer"), calls.map { it.dataSourceRef })
        assertEquals("sample", calls[0].resolvedInputs["kind"])
        assertEquals(mapOf("kind" to "access"), calls[1].resolvedInputs)
        assertTrue(calls.take(2).all { it.bypassCache })
        assertEquals(JsonUtil.anyToElement(mapOf("selected" to listOf(8))), JsonUtil.anyToElement(calls.last().input.parameters))
    } }

    @Test fun changedDraftActorSelectionBindingsOrTransportSuppressWriteAndAllowRetry() = runBlocking {
        val changes: List<Fixture.() -> Unit> = listOf(
            { source.setFormField("unbound", true) },
            { window.metadata.set(metadata.copy(authorizationSnapshot = emptyMap())) },
            { source.selection.set(SelectionState(selected = mapOf("id" to 88))) },
            { runtime.setWindowFormValues(window.windowId, mapOf("tenant" to "different")) },
            { runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(response) } }
        )
        for (change in changes) withFixture {
            var writes = 0
            runtime.registerDataSourceLoader {
                if (it.dataSourceRef == "reader") change() else writes++
                ForgeRuntime.DataSourceFetchResult(response)
            }
            val stale = execute(command)
            assertEquals("superseded", stale.status, stale.error)
            assertEquals(MutationWriterStatus.NotInvoked, stale.writerStatus)
            assertEquals(0, writes)
            assertRetryable(command)
            runtime.registerDataSourceLoader {
                if (it.dataSourceRef == "writer") writes++
                ForgeRuntime.DataSourceFetchResult(response)
            }
            assertEquals("succeeded", execute(command).status)
            assertEquals(1, writes)
        }
    }

    @Test fun writerMayApplyItsOwnSelectionAfterDispatch() = runBlocking { withFixture {
        val sameSourceWriter = command.copy(dataSourceRef = "draft")
        val selected = mapOf("id" to 8)
        runtime.registerDataSourceLoader {
            if (it.dataSourceRef == "reader") ForgeRuntime.DataSourceFetchResult(response)
            else ForgeRuntime.DataSourceFetchResult(rows = response, selection = selected)
        }
        val result = execute(sameSourceWriter)
        assertEquals("succeeded", result.status, result.error)
        assertEquals(selected, source.selection.peek().selected)
    } }

    @Test fun namedCollectionEligibilityIsCheckedBeforeAndAfterRead() = runBlocking { withFixture {
        val eligible = command.copy(validateWhen = DashboardConditionDef(source = "collection",
            dataSourceRef = "reader", field = "0.canWrite", equals = JsonPrimitive(true)))
        var reads = 0
        var writes = 0
        runtime.registerDataSourceLoader {
            if (it.dataSourceRef == "reader") {
                reads++
                reader.collection.set(listOf(mapOf("canWrite" to false)))
            } else writes++
            ForgeRuntime.DataSourceFetchResult(response)
        }
        reader.collection.set(listOf(mapOf("canWrite" to false)))
        assertEquals(MutationWriterStatus.NotInvoked, execute(eligible).writerStatus)
        assertEquals(0, reads)
        reader.collection.set(listOf(mapOf("canWrite" to true)))
        assertEquals("superseded", execute(eligible).status)
        assertEquals(1, reads)
        assertEquals(0, writes)
        assertRetryable(eligible)
    } }

    @Test fun closedDialogAndChangedPreparedCallerStopTheWrite() = runBlocking {
        for (close in listOf(true, false)) withFixture {
            val owner = window.dialogSignal("editor")
            reader.selection.set(SelectionState(selected = mapOf("id" to 7)))
            val original = DialogState(open = true, verifiedSelection = VerifiedDialogSelection.capture(reader, "id", listOf("7")))
            owner.set(original)
            var writes = 0
            runtime.registerDataSourceLoader {
                if (it.dataSourceRef == "reader") {
                    if (close) owner.set(DialogState()) else reader.selection.set(SelectionState(selected = mapOf("id" to 9)))
                } else writes++
                ForgeRuntime.DataSourceFetchResult(response)
            }
            val result = runtime.mutationCommands.executePresented(runtime, window, source, command, emptyMap(),
                original, { owner.peek() === original }, null)
            assertEquals("superseded", result.status, result.error)
            assertEquals(0, writes)
            assertRetryable(command)
        }
    }

    @Test fun readerErrorTimeoutAndCancellationReleaseTheGuard() = runBlocking { withFixture {
        val problem = IOException("reader unavailable")
        val timed = command.copy(timeoutMs = 1_000)
        runtime.registerDataSourceLoader { throw problem }
        val failure = execute(command)
        assertTrue(generateSequence(failure.cause) { it.cause }.any { it === problem })
        assertEquals(MutationWriterStatus.NotInvoked, failure.writerStatus)
        assertRetryable(command)
        val cancellation = CancellationException("reader closed")
        runtime.registerDataSourceLoader { throw cancellation }
        val interrupted = execute(command)
        assertEquals("cancelled", interrupted.status)
        assertTrue(generateSequence(interrupted.cause) { it.cause }.any { it === cancellation })
        assertRetryable(command)
        runtime.registerDataSourceLoader { awaitCancellation() }
        val timedOut = execute(timed)
        assertEquals("timed_out", timedOut.status)
        assertEquals(MutationWriterStatus.NotInvoked, timedOut.writerStatus)
        assertRetryable(command)
        val entered = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader { entered.complete(Unit); awaitCancellation() }
        val cancelled = async { execute(command) }
        entered.await()
        cancelled.cancelAndJoin()
        assertTrue(cancelled.isCancelled)
        assertRetryable(command)
        runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(response) }
        assertEquals("succeeded", execute(command).status)
    } }

    @Test fun authenticatedRawGetRejectsForbiddenReadAndRetries() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(403))
            server.enqueue(MockResponse().setBody("""{"data":[{"id":8}]}"""))
            server.enqueue(MockResponse().setBody("""{"data":[]}"""))
            withFixture(EndpointConfig(server.url("/").toString(), authTokenProvider = { "test-token" })) {
                val rejected = execute(command)
                assertEquals(403, assertIs<HttpResponseException>(rejected.cause).status)
                assertEquals(MutationWriterStatus.NotInvoked, rejected.writerStatus)
                assertRetryable(command)
                assertEquals(1, server.requestCount)
                val result = execute(command)
                assertEquals("succeeded", result.status, result.error)
                repeat(2) {
                    val read = assertNotNull(server.takeRequest(2, TimeUnit.SECONDS))
                    assertEquals("GET", read.method)
                    assertEquals("Bearer test-token", read.getHeader("Authorization"))
                    assertEquals("no-cache", read.getHeader("Cache-Control"))
                    assertEquals(setOf("fixed", "identity", "tenant", "kind", "subject"), read.requestUrl?.queryParameterNames)
                    assertEquals("7", read.requestUrl?.queryParameter("identity"))
                }
                val writer = assertNotNull(server.takeRequest(2, TimeUnit.SECONDS))
                assertEquals("/write", writer.path)
                assertEquals("""{"selected":[8]}""", writer.body.readUtf8())
            }
        }
    }

    @Test fun rawReadDeadlineCancelsTheCallAndAllowsRetry() = runBlocking {
        MockWebServer().use { server ->
            server.start(InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"data":[]}""").setHeadersDelay(3, TimeUnit.SECONDS)
                .setHeader("Connection", "close"))
            server.enqueue(MockResponse().setBody("""{"data":[{"id":8}]}"""))
            server.enqueue(MockResponse().setBody("""{"data":[]}"""))
            withFixture(EndpointConfig(server.url("/").newBuilder().host("127.0.0.1").build().toString())) {
                val timed = command.copy(timeoutMs = 1_000)
                val result = execute(timed)
                assertEquals("timed_out", result.status, result.error)
                assertEquals(MutationWriterStatus.NotInvoked, result.writerStatus)
                assertRetryable(timed)
                assertEquals(1, server.requestCount)
                val retry = execute(command)
                assertEquals("succeeded", retry.status, retry.error)
                assertEquals(3, server.requestCount)
            }
        }
    }

    @Test fun staleRawWriterStopsAfterCredentialsBeforeOutboundRequest() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"data":[{"id":8}]}"""))
            lateinit var fixture: Fixture
            var credentials = 0
            val endpoint = EndpointConfig(server.url("/").toString(), authTokenProvider = {
                if (++credentials == 2) fixture.source.setFormField("id", "9")
                "test-token"
            })
            withFixture(endpoint, method = "POST", readerPath = "/v1/api/datasources/reader/fetch") {
                fixture = this
                val originalInput = writer.input.peek()
                val originalControl = writer.control.peek()
                val stale = execute(command)
                assertEquals("superseded", stale.status, stale.error)
                assertEquals(MutationWriterStatus.NotInvoked, stale.writerStatus)
                assertSame(originalInput, writer.input.peek())
                assertSame(originalControl, writer.control.peek())
                assertRetryable(command)
                assertEquals(1, server.requestCount)
                val read = assertNotNull(server.takeRequest(2, TimeUnit.SECONDS))
                assertEquals("POST", read.method)
                val sent = assertIs<JsonObject>(JsonUtil.json.parseToJsonElement(read.body.readUtf8()))
                assertEquals(JsonUtil.json.parseToJsonElement("""{"fixed":"yes","identity":7,"tenant":"sandbox","kind":"sample","subject":"owner"}"""), sent["inputs"])
                assertEquals(JsonUtil.json.parseToJsonElement("""{"bypassCache":true}"""), sent["cache"])
                assertNotNull(sent["invocationId"])
            }
        }
    }

    @Test fun plainMutationRemainsWriterOnlyAndBadPrepareReadIsRejected() = runBlocking { withFixture {
        val calls = mutableListOf<String>()
        runtime.registerDataSourceLoader {
            calls += it.dataSourceRef
            ForgeRuntime.DataSourceFetchResult()
        }
        assertEquals("invalid_payload", execute(command.copy(prepare = null)).status)
        assertEquals("invalid_payload", execute(command.copy(prepareRead = command.prepareRead?.copy(dataSourceRef = "writer"))).status)
        assertEquals("invalid_payload", execute(command.copy(before = listOf(MutationBeforeStepDef(command = command)))).status)
        assertEquals(emptyList(), calls)
        assertEquals("succeeded", execute(command.copy(prepareRead = null, prepare = null)).status)
        assertEquals(listOf("writer"), calls)
    } }
}
