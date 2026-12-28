package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/** Independently authored project editor. A single options object has no project or row identity. */
class PreparedDialogRuntimeTest {
    private val click = JsonUtil.json.decodeFromString(ExecutionDef.serializer(), """
        {"event":"onClick","handler":"window.openPreparedDialog","args":["editor"],
         "prepareRead":{"owner":{"dataSourceRef":"project","identityField":"id","parameter":"projectId"},
          "dataSourceRef":"options","prepare":"Demo Workspace.prepare","pendingField":"opening","errorField":"failure"}}
    """)
    private val module = """({
        prepare: ({context,owner}) => {
            const state = context.signals.windowForm.peek();
            if (!context.signals.authorization.peek().allowed || state.block || !owner.editable) return false;
            if (state.opening || context.Context('unused')) throw Error('Unexpected preparation state');
            return {inputs:{query:{region:owner.region, includeHidden:false, filter:null}},
                parameters:{projectId:owner.id, section:state.section}};
        },
        quiet: () => null,
        deferred: async () => ({}),
        effect: ({context}) => {context.signals.windowForm.value={bad:true};return {};},
        mismatch: () => ({inputs:{},parameters:{projectId:2}}),
        malformed: () => ({inputs:[],parameters:{projectId:7}})
    })"""
    private val answer = mapOf("choices" to emptyList<String>())
    private val expected = mapOf("query" to mapOf("region" to "east", "includeHidden" to false, "filter" to null))
    private val owner = mapOf("id" to 7L, "region" to "east", "editable" to true)
    private val evaluations = AtomicInteger()

    @BeforeTest fun install() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            evaluations.incrementAndGet()
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
    }
    @AfterTest fun clear() { ActionHookRuntime.testScriptEvaluator = null }

    private inner class Fixture(scope: CoroutineScope, server: MockWebServer?) {
        val runtime = ForgeRuntime(server?.let { mapOf("test" to EndpointConfig(it.url("/").toString())) }.orEmpty(), scope)
        val meta = WindowMetadata(
            namespace = "Demo Workspace", actions = ActionsDef(module), authorizationSnapshot = mapOf("allowed" to JsonPrimitive(true)),
            view = ViewDef(content = ContentDef()),
            dataSources = mapOf("project" to DataSourceDef(), "unused" to DataSourceDef(),
                "draft" to DataSourceDef(autoFetch = false), "options" to DataSourceDef(cardinality = "object",
                    autoFetch = false, selectionMode = "none", selectors = SelectorDef(data = "rows"),
                    service = ServiceDef(endpoint = "test", uri = "/v1/api/datasources/options/fetch", method = "POST"))),
            dialogs = listOf(DialogDef(id = "editor", dataSourceRef = "draft", fetchOnOpen = false,
                on = listOf(ExecutionDef(event = "onOpen", handler = "observe")))))
        val id = runtime.openWindowInline("workspace", metadata = meta).windowId
        val window = runtime.windowContext(id)
        val source = window.context("project")
        val draft = window.context("draft")
        val dialog = window.dialogSignal("editor")
        val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
        val published = CompletableDeferred<Boolean>()
        var response: suspend () -> ForgeRuntime.DataSourceFetchResult = { ForgeRuntime.DataSourceFetchResult(rows = listOf(answer)) }
        init {
            source.collection.set(listOf(owner))
            source.control.set(ControlState(resolved = true))
            draft.setForm(mapOf("saved" to true))
            runtime.setWindowFormValues(id, mapOf("projectId" to listOf(7L), "section" to "main"))
            runtime.registerHandler("observe") {
                val reader = window.context("options")
                published.complete(reader.control.peek().resolved && !reader.control.peek().loading &&
                    reader.input.peek().parameters == expected && reader.collection.peek() == listOf(answer))
                true
            }
            if (server == null) runtime.registerDataSourceLoader { request ->
                calls.add(request)
                response()
            }
        }
        suspend fun open(event: ExecutionDef = click) = runtime.evaluate(event, source)
        fun untouched() {
            assertFalse(dialog.peek().open)
            assertEquals(mapOf<String,Any?>("saved" to true), draft.form.peek())
            assertFalse(window.peekWindowForm()["opening"] == true)
        }
    }

    private suspend fun fixture(server: MockWebServer? = null, test: suspend Fixture.() -> Unit) {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try { Fixture(scope, server).test() } finally { scope.cancel() }
    }

    @Test fun singleObjectIsInstalledBeforeTheOrdinaryOpenAndNeverReread() = runBlocking {
        fixture {
            val job = assertNotNull(runtime.execute(click, source))
            job.join()
            assertFalse(job.isCancelled)
            assertTrue(withTimeout(2000) { published.await() })
            val request = calls.single()
            assertEquals("options", request.dataSourceRef)
            assertEquals(expected, request.resolvedInputs)
            assertEquals(expected, request.input.parameters)
            assertTrue(request.bypassCache)
            assertNotNull(request.invocationId)
            assertEquals(2, evaluations.get())
            assertEquals(mapOf<String,Any?>("projectId" to 7L, "section" to "main"), dialog.peek().args)
            assertEquals(dialog.peek().args, draft.input.peek().parameters)
            assertEquals(mapOf<String,Any?>("saved" to true), draft.form.peek())
            assertNull(runtime.registeredSource(id, "unused"))
            assertEquals(false, open())
            assertEquals(1, calls.size)
            assertEquals(false, window.peekWindowForm()["opening"])
        }
    }

    @Test fun suppressionMalformedHooksAndMissingScopeNeverIssueARead() = runBlocking {
        fixture {
            val spec = click.prepareRead!!
            for (name in listOf("quiet", "deferred", "effect", "mismatch", "malformed", "missing")) {
                assertEquals(false, open(click.copy(prepareRead = spec.copy(prepare = "Demo Workspace.$name"))))
            }
            assertNull(window.peekWindowForm()["bad"])
            assertEquals(false, open(click.copy(prepareRead = null)))
            assertEquals(false, open(click.copy(args = listOf("editor", "unexpected"))))
            assertEquals(false, open(click.copy(prepareRead = spec.copy(dataSourceRef = "draft"))))
            assertEquals(false, open(click.copy(prepareRead = spec.copy(pendingField = "projectId"))))
            for (control in listOf(ControlState(), ControlState(loading = true), ControlState(resolved = true, error = "denied"))) {
                source.control.set(control)
                assertEquals(false, open())
            }
            source.control.set(ControlState(resolved = true))
            runtime.setWindowFormValues(id, mapOf("projectId" to 9))
            assertEquals(false, open())
            runtime.setWindowFormValues(id, mapOf("projectId" to 7, "block" to true))
            assertEquals(false, open())
            assertTrue(calls.isEmpty())
            untouched()
        }
    }

    @Test fun unknownDialogDraftAndNonObjectReadersAreRejectedBeforeTheHook() = runBlocking {
        fixture {
            val dialog = meta.dialogs.single()
            val reader = meta.dataSources.getValue("options")
            for (invalid in listOf(
                meta.copy(dialogs = emptyList()),
                meta.copy(dialogs = listOf(dialog.copy(dataSourceRef = null))),
                meta.copy(dialogs = listOf(dialog.copy(content = ContainerDef(dataSourceRef = "project")))),
                meta.copy(dataSources = meta.dataSources - "draft"),
                meta.copy(dataSources = meta.dataSources - "options"),
                meta.copy(dataSources = meta.dataSources + ("options" to reader.copy(cardinality = "many"))),
                meta.copy(dataSources = meta.dataSources + ("options" to reader.copy(service = reader.service!!.copy(method = "PATCH"))))
            )) {
                window.metadata.set(invalid)
                assertEquals(false, open())
            }
            assertEquals(0, evaluations.get())
            assertTrue(calls.isEmpty())
            untouched()
        }
    }

    @Test fun failureKeepsCauseAndOldCollectionAndRetryAcceptsARealEnvelope() = runBlocking {
        fixture {
            val options = window.context("options")
            val previous = listOf(mapOf("choices" to listOf("old")))
            options.collection.set(previous)
            val failure = IllegalStateException("Reader denied")
            response = { throw failure }
            // Coroutine stack recovery may put a copy above the original exception.
            val cause = runtime.preparedSelections.openPreparedDialog(runtime, source, click).exceptionOrNull()
            assertTrue(generateSequence(cause) { it.cause }.any { it === failure })
            assertTrue(window.peekWindowForm()["failure"].toString().isNotBlank())
            for (rows in listOf(emptyList(), listOf(answer,answer))) {
                response = { ForgeRuntime.DataSourceFetchResult(rows = rows) }
                assertEquals(false, open())
                assertSame(previous, options.collection.peek())
                untouched()
            }
            response = { ForgeRuntime.DataSourceFetchResult(response = JsonUtil.json.parseToJsonElement("""{"rows":{"choices":[]}}""")) }
            assertEquals(true, open())
            assertEquals("", window.peekWindowForm()["failure"])
            assertEquals(4, calls.size)
            assertEquals(4, calls.map { it.invocationId }.distinct().size)
        }
    }

    @Test fun explicitlyEmptyObjectAndScalarOwnerAreAcceptedWithoutStatusFields() = runBlocking {
        fixture {
            runtime.setWindowFormValues(id, mapOf("projectId" to 7))
            response = { ForgeRuntime.DataSourceFetchResult(rows = listOf(emptyMap())) }
            val read = click.prepareRead!!.copy(pendingField = null, errorField = null)
            assertEquals(true, open(click.copy(prepareRead = read)))
            assertTrue(dialog.peek().open)
            assertEquals(listOf(emptyMap<String,Any?>()), window.context("options").collection.peek())
            assertFalse("opening" in window.peekWindowForm())
            assertEquals(1, calls.size)
        }
    }

    @Test fun cancellationReleasesTheLeaseAndRepeatedClicksJoinNoAdditionalReads() = runBlocking {
        fixture {
            val started = CompletableDeferred<Unit>()
            response = { started.complete(Unit); awaitCancellation() }
            val first = assertNotNull(runtime.execute(click,source))
            withTimeout(3000) { started.await() }
            assertEquals(true, window.peekWindowForm()["opening"])
            assertEquals(false, open())
            first.cancelAndJoin()
            assertTrue(first.isCancelled)
            assertEquals(1, calls.size)
            untouched()
            response = { ForgeRuntime.DataSourceFetchResult(rows = listOf(answer)) }
            assertEquals(true, open())
            assertEquals(2, calls.size)
        }
    }

    @Test fun replacedActorRowAndScopeDiscardLateReadsEvenAfterRestoration() = runBlocking {
        for (variation in listOf("actor", "owner", "scope", "inputs", "reader", "dialog")) fixture {
            response = {
                when (variation) {
                    "actor" -> { window.metadata.set(meta.copy(authorizationSnapshot = emptyMap())); window.metadata.set(meta) }
                    "owner" -> { source.collection.set(listOf(owner + ("region" to "west"))); source.collection.set(listOf(owner)) }
                    "scope" -> {
                        runtime.setWindowFormValues(id, mapOf("projectId" to 9))
                        runtime.setWindowFormValues(id, mapOf("projectId" to listOf(7L)))
                    }
                    "inputs" -> runtime.setWindowFormValues(id, mapOf("section" to "other"))
                    "reader" -> window.context("options").setInputParameters(mapOf("other" to true))
                    "dialog" -> { runtime.openDialog(id, "editor", emptyMap()); runtime.closeDialog(id, "editor") }
                }
                ForgeRuntime.DataSourceFetchResult(rows = listOf(answer))
            }
            assertEquals(false, open(), variation)
            assertTrue(window.context("options").collection.peek().isEmpty())
            assertEquals(1, calls.size)
            untouched()
        }
    }

    @Test fun publicationObserverCannotOpenAReplacementDraft() = runBlocking {
        fixture {
            val reader = window.context("options")
            val stop = reader.collection.observeChanges { rows ->
                if (rows.isNotEmpty()) source.control.set(ControlState(loading = true))
            }
            try {
                assertEquals(false, open())
                assertTrue(reader.collection.peek().isEmpty())
                assertFalse(reader.control.peek().loading)
                untouched()
            } finally { stop() }
        }
    }

    @Test fun httpObjectReaderKeepsTheExactBodyAndRejectsAnUnconfirmedResult() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            fixture(server) {
                for (body in listOf("""{}""", """{"rows":null}""", """{"rows":[]}""", """{"rows":[null]}""")) {
                    server.enqueue(MockResponse().setBody(body))
                    assertEquals(false, open())
                    untouched()
                }
                server.enqueue(MockResponse().setBody("""{"rows":{"choices":[]}}"""))
                assertEquals(true, open())
                assertTrue(withTimeout(2000) { published.await() })
                assertEquals(5, server.requestCount)
                val body = JsonUtil.json.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject
                assertEquals(JsonUtil.anyToElement(expected), body["inputs"])
                assertEquals(JsonPrimitive(true), body["cache"]?.jsonObject?.get("bypassCache"))
            }
        }
    }
}
