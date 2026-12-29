package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DataSourceHookRuntimeTest {
    private val server = MockWebServer()

    @Test
    fun fetchHooksReadBoundInputAndRestoreTheScopedSelection() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
            {"namespace":"Test",
             "actions":{"code":"({decorate:({context,collection})=>{const id=context.signals.input.peek().parameters.Id;const policy=context.Context('policy');return policy.signals.control.value.loaded?collection.map(row=>({...row,scoped:row.id===id})):collection;},restore:({context,collection})=>{const rows=collection.filter(row=>row.scoped);context.handlers.dataSource.setSelected({selection:rows,selected:rows[0]});context.handlers.dataSource.setFormData({values:{ready:context.handlers.dataSource.peekSelection().selection.length===1}});}})"},
             "dataSource":{"policy":{"autoSelect":false},"source":{"autoSelect":false,"selectionMode":"multi",
               "on":[{"event":"onFetch","handler":"Test.decorate"},{"event":"onSuccess","handler":"Test.restore"}]}}}
        """.trimIndent())
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val state = runtime.openWindowInline("scoped", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        runtime.registerDataSourceLoader { request ->
            if (request.dataSourceRef == "policy") ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("allowed" to true)))
            else {
                assertEquals(7, (request.input.parameters["Id"] as Number).toInt())
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 5), mapOf("id" to 7)))
            }
        }
        val policy = window.context("policy")
        policy.fetchCollection()
        withTimeout(5_000) { policy.control.flow.first { it.resolved } }
        val source = window.context("source")
        source.setInputParameters(mapOf("Id" to 7))
        source.fetchCollection()

        withTimeout(5_000) { source.form.flow.first { it["ready"] == true } }
        assertTrue(source.control.peek().resolved)
        assertEquals(listOf(false, true), source.collection.peek().map { it["scoped"] })
        assertEquals(listOf(7), source.selection.peek().selection.map { (it["id"] as Number).toInt() })
        assertEquals(true, source.peekForm()["ready"])
    }

    @Test
    fun fetchHookPublishesWindowFormToTheOriginatingWindow() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
            {
              "namespace":"Workspace",
              "authorizationSnapshot":{"principal":{"features":["ScopedEditor"]}},
              "actions":{"code":"({prepare:({context,collection})=>{const form=context.signals.windowForm; form.value={...form.peek(),recordId:collection[0].id}; context.handlers.dataSource.setFormData({values:{source:context.identity.dataSourceRef}}); return collection;}, ready:({context})=>{const form=context.signals.windowForm; form.value={...form.peek(),ready:form.peek().recordId===7&&context.signals.authorization.peek().principal.features.includes('ScopedEditor')};}})"},
              "dataSource":{"source":{"autoSelect":false,"on":[{"event":"onFetch","handler":"Workspace.prepare"},{"event":"onSuccess","handler":"Workspace.ready"}]}}
            }
        """.trimIndent())
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val origin = runtime.openWindowInline("origin", metadata = metadata)
        val other = runtime.openWindowInline("other", metadata = metadata)
        runtime.setWindowFormValue(origin.windowId, mapOf("draftNote" to "Keep"))
        runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 7))) }
        val window = runtime.windowContext(origin.windowId)
        val source = window.context("source")
        source.fetchCollection()
        val form = withTimeout(5_000) { window.windowFormSignal().flow.first { it["ready"] == true } }

        assertEquals(7, (form["recordId"] as Number).toInt())
        assertEquals("Keep", form["draftNote"])
        assertEquals("source", source.peekForm()["source"])
        val otherForm = runtime.windowContext(other.windowId).peekWindowForm()
        assertNull(otherForm["recordId"])
        assertNull(otherForm["ready"])
    }

    @Test
    fun declaredAliasRestoresScopedWindowState() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """{"namespace":"Records","actionAliases":["Shared"],"actions":{"code":"({restore: ({context, collection}) => collection.map(row => ({...row, title:context.signals.windowForm.peek().title}))})"},"dataSource":{"source":{"selectionMode":"single","on":[{"event":"onFetch","handler":"Shared.restore"}]}}}""")
        assertNull(metadata.actionNamespace("Other.restore"))
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val state = runtime.openWindowInline("draft", "Draft", metadata = metadata)
        runtime.setWindowFormValue(state.windowId, mapOf("title" to "Saved"))
        runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 2))) }
        val ctx = runtime.windowContext(state.windowId).context("source")
        ctx.fetchCollection()
        withTimeout(5_000) { ctx.collection.flow.first { it.firstOrNull()?.get("title") == "Saved" } }
        assertEquals(2, (ctx.collection.peek().single()["id"] as Number).toInt())
    }

    @Test
    fun configuredInstancesBackedBySameDatasourceKeepIndependentSignals() {
        val signals = SignalRegistry()
        val runtime = DataSourceRuntime(
            signals,
            RestClient(EndpointRegistry(emptyMap())),
            CoroutineScope(Dispatchers.Unconfined)
        )
        val metadataSignal = signals.metadata("W1").also {
            it.set(WindowMetadata(dataSources = mapOf("cube" to DataSourceDef())))
        }
        val window = WindowContext("W1", metadataSignal, signals, runtime)
        val summary = runtime.attachConfigured(window, "summary", "cube")
        val daily = runtime.attachConfigured(window, "daily", "cube")

        summary.setInputParameters(mapOf("limit" to 1))
        daily.setInputParameters(mapOf("limit" to 366))

        assertEquals(mapOf("limit" to 1), summary.input.peek().parameters)
        assertEquals(mapOf("limit" to 366), daily.input.peek().parameters)
        assertEquals("cube", summary.dataSourceRef)
        assertEquals("cube", daily.dataSourceRef)
    }

    @BeforeTest
    fun installJvmEvaluator() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            val quickJs = QuickJs.create(Dispatchers.Default)
            try {
                quickJs.evaluate<String>(script)
            } finally {
                quickJs.close()
            }
        }
    }

    @AfterTest
    fun tearDown() {
        ActionHookRuntime.testScriptEvaluator = null
        server.shutdown()
    }

    @Test
    fun lifecycleFailureExposesOnlyTransportStatus() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
            {"namespace":"Test","actions":{"code":"({failed:({context,error})=>{context.signals.form.value={status:error?.status??0,keys:Object.keys(error??{}).join(','),reads:typeof context.handlers.dataSource.fetchRecords}},ok:({context,error})=>{context.signals.form.value={clean:error===undefined}}})"},
             "dataSource":{"source":{"service":{"endpoint":"appAPI","uri":"/rejected","method":"GET"},"on":[{"event":"onError","handler":"Test.failed"},{"event":"onSuccess","handler":"Test.ok"}]}}}
        """.trimIndent())
        server.enqueue(MockResponse().setResponseCode(422).setBody("""{"status":503,"code":"detail","message":"synthetic detail"}"""))
        server.start()
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val runtime = ForgeRuntime(mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))), scope)
        val id = runtime.openWindowInline("rejection", metadata = metadata).windowId
        val source = runtime.windowContext(id).context("source")
        suspend fun refresh() {
            withTimeout(5000) { source.refreshAndAwait { true } }
        }
        refresh()
        assertEquals(422L, source.peekForm()["status"])
        assertEquals("status", source.peekForm()["keys"])
        assertEquals("undefined", source.peekForm()["reads"])
        assertEquals(1, server.requestCount)
        runtime.registerDataSourceLoader { throw java.net.SocketTimeoutException("HTTP 422") }
        refresh()
        assertEquals(0L, source.peekForm()["status"])
        assertEquals("", source.peekForm()["keys"])
        runtime.registerDataSourceLoader { throw HttpResponseException(409, "POST", "/synthetic", "private", "test") }
        refresh()
        assertEquals(409L, source.peekForm()["status"])
        assertEquals("status", source.peekForm()["keys"])
        runtime.registerDataSourceLoader { throw kotlinx.coroutines.CancellationException() }
        val cancelled = assertFailsWith<IllegalStateException> { refresh() }
        assertEquals("The prepared report query was cancelled.", cancelled.message)
        assertEquals(409L, source.peekForm()["status"])
        runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1))) }
        refresh()
        assertEquals(true, source.peekForm()["clean"])
        assertEquals(1, server.requestCount)
        runtime.closeWindow(id)
    }

    @Test
    fun fetchCollectionAppliesPrepareCollectionHook() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "data": [
                    { "apply_status": "approved", "id": 2 }
                  ]
                }
                """.trimIndent()
            )
        )
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            actions = ActionsDef(
                code = """
                    (() => ({
                      prepareCollection: (props = {}) => {
                        const collection = props.collection || [];
                        return collection.map((row) => ({
                          ...row,
                          applyStatus: String(row.apply_status ?? "").trim().toUpperCase()
                        }));
                      }
                    }))()
                """.trimIndent()
            ),
            dataSources = mapOf(
                "report" to DataSourceDef(
                    service = ServiceDef(
                        endpoint = "appAPI",
                        uri = "/report"
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        val row = ctx.collection.peek().first()
        assertEquals("APPROVED", row["applyStatus"])
        assertEquals(2L, row["id"])
    }

    @Test
    fun namespacedLifecycleHooksApplyOrderedCrossDatasourceEffectsAndRejectCycles() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(
            WindowMetadata.serializer(),
            """
            {
              "namespace":"Test",
              "actions":{"code":"({load: ({context}) => {const control=context.signals.control.peek(); if (!control.loaded || control.loading) return; const target=context.Context('labels'); target.handlers.dataSource.setInputParameters({Id:7}); target.handlers.dataSource.fetchCollection();}, apply: ({context,collection}) => {const source=context.Context('source'); if (!source.signals.control.peek().loaded || !context.signals.control.peek().loaded) return; source.signals.form.value={summary:collection[0].label}; source.handlers.dataSource.fetchCollection();}})"},
              "dataSource":{
                "source":{"on":[{"event":"onSuccess","handler":"Test.load"}]},
                "labels":{"on":[{"event":"onSuccess","handler":"Test.apply"}]}
              }
            }
            """.trimIndent()
        )
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        runtime.registerWindowMetadataLoader { metadata }
        val calls = mutableListOf<String>()
        runtime.registerDataSourceLoader { request ->
            calls += request.dataSourceRef
            if (request.dataSourceRef == "labels") {
                assertEquals(7L, request.input.parameters["Id"])
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("label" to "Resolved targeting")))
            } else {
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 7)))
            }
        }
        val window = runtime.openWindow("test")
        withTimeout(1_000) { runtime.metadataSignal(window.windowId).flow.filterNotNull().first() }

        runtime.refreshDataSourceCollection(window.windowId, "source")
        withTimeout(2_000) {
            while (runtime.windowContext(window.windowId).context("source").peekForm()["summary"] != "Resolved targeting") delay(10)
        }

        assertEquals(listOf("source", "labels"), calls)
    }

    @Test
    fun lifecycleProjectionRejectsDelayedTimers() = runBlocking {
        assertFailsWith<Exception> {
            DataSourceHookProjection.invoke(
                code = "({load: () => setTimeout(() => {}, 1000)})",
                functionName = "load",
                namespace = null,
                source = "source",
                snapshots = JsonObject(mapOf("source" to JsonObject(emptyMap()))),
                collection = emptyList()
            )
        }
        Unit
    }

    @Test
    fun registeredLoaderRunsProjectedSuccessAndFailureHooks() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(
            WindowMetadata.serializer(),
            """{"namespace":"Test","actions":{"code":"({success: ({context}) => {context.signals.form.value={status:'loaded'};}, failure: ({context}) => {context.signals.form.value={status:'failed'};}})"},"dataSource":{"source":{"on":[{"event":"onSuccess","handler":"Test.success"},{"event":"onError","handler":"Test.failure"}]}}}"""
        )
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        runtime.registerWindowMetadataLoader { metadata }
        var fail = false
        runtime.registerDataSourceLoader {
            if (fail) error("synthetic failure")
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1)))
        }
        val window = runtime.openWindow("test")
        withTimeout(1_000) { runtime.metadataSignal(window.windowId).flow.filterNotNull().first() }
        val source = runtime.windowContext(window.windowId).context("source")

        runtime.refreshDataSourceCollection(window.windowId, "source")
        withTimeout(1_000) { while (source.peekForm()["status"] != "loaded") delay(10) }
        fail = true
        runtime.refreshDataSourceCollection(window.windowId, "source")
        withTimeout(1_000) { while (source.peekForm()["status"] != "failed") delay(10) }

        assertEquals("failed", source.peekForm()["status"])
    }

    @Test
    fun onFetchTransformsRegisteredRowsBeforePublishingAndOnSuccess() = runBlocking {
        val metadata = JsonUtil.json.decodeFromString(
            WindowMetadata.serializer(),
            """{"namespace":"Test","actions":{"code":"({transform: ({collection}) => collection.map(row => ({...row,label:String(row.label).toUpperCase()})), success: ({context}) => {context.signals.form.value={seen:context.handlers.dataSource.getCollection()[0].label};}})"},"dataSource":{"source":{"on":[{"event":"onFetch","handler":"Test.transform"},{"event":"onSuccess","handler":"Test.success"}]}}}"""
        )
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        runtime.registerWindowMetadataLoader { metadata }
        runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1, "label" to "ready"))) }
        val window = runtime.openWindow("test")
        withTimeout(1_000) { runtime.metadataSignal(window.windowId).flow.filterNotNull().first() }
        val source = runtime.windowContext(window.windowId).context("source")

        runtime.refreshDataSourceCollection(window.windowId, "source")
        withTimeout(1_000) { while (source.peekForm()["seen"] != "READY") delay(10) }

        assertEquals("READY", source.collection.peek().single()["label"])
        assertEquals("READY", source.peekForm()["seen"])
    }

    @Test
    fun directOnFetchTransformsRowsAndLaterNilOrFailurePreservesThem() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"data":[{"id":1,"label":"raw"}]}"""))
        server.start()
        val metadata = JsonUtil.json.decodeFromString(
            WindowMetadata.serializer(),
            """{"namespace":"Test","actions":{"code":"({transform: ({collection}) => collection.map(row => ({...row,label:String(row.label).toUpperCase()})), noop: () => undefined, broken: () => {throw new Error('bad transform');}})"},"dataSource":{"source":{"service":{"endpoint":"appAPI","uri":"/source"},"on":[{"event":"onFetch","handler":"Test.transform"},{"event":"onFetch","handler":"Test.noop"},{"event":"onFetch","handler":"Test.broken"}]}}}"""
        )
        val runtime = ForgeRuntime(
            mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))),
            CoroutineScope(Dispatchers.Unconfined)
        )
        runtime.registerWindowMetadataLoader { metadata }
        val window = runtime.openWindow("test")
        withTimeout(1_000) { runtime.metadataSignal(window.windowId).flow.filterNotNull().first() }
        val source = runtime.windowContext(window.windowId).context("source")

        runtime.refreshDataSourceCollection(window.windowId, "source")
        withTimeout(1_000) { while (source.collection.peek().isEmpty()) delay(10) }

        assertEquals("RAW", source.collection.peek().single()["label"])
    }

    @Test
    fun supersededFetchCannotPublishStaleHookedRows() = runBlocking {
        val signals = SignalRegistry()
        val runtime = DataSourceRuntime(signals, RestClient(EndpointRegistry(emptyMap())), CoroutineScope(Dispatchers.Default))
        val metadataSignal = signals.metadata("W1").also {
            it.set(WindowMetadata(dataSources = mapOf("source" to DataSourceDef())))
        }
        val window = WindowContext("W1", metadataSignal, signals, runtime)
        var calls = 0
        runtime.setCollectionLoader {
            calls += 1
            val call = calls
            if (call == 1) delay(150)
            DataSourceRuntime.LoaderResult(rows = listOf(mapOf("label" to if (call == 1) "stale" else "fresh")))
        }
        val source = runtime.attach(window, "source")

        source.fetchCollection()
        delay(20)
        source.fetchCollection()
        withTimeout(1_000) { while (source.collection.peek().firstOrNull()?.get("label") != "fresh") delay(10) }

        assertEquals("fresh", source.collection.peek().single()["label"])
    }

    @Test
    fun fetchCollectionResolvesDatasourceInputAndFilterParametersIntoQuery() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"data": []}"""))
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "orders" to DataSourceDef(
                    service = ServiceDef(
                        endpoint = "appAPI",
                        uri = "/orders"
                    ),
                    parameters = listOf(
                        ParameterDef(name = "orderId", input = "dataSource", location = "orderId", to = ":query"),
                        ParameterDef(name = "status", input = "dataSource", location = "status", to = ":query"),
                        ParameterDef(name = "country", input = "filter", location = "country", to = ":query"),
                        ParameterDef(name = "pageSize", location = "parameters.pageSize", from = ":input", to = ":query")
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "orders")
        signals.selection(WindowIdentity("W1").dataSourceId("orders"), SelectionState()).set(
            SelectionState(selected = mapOf("orderId" to 201))
        )
        signals.form(WindowIdentity("W1").dataSourceId("orders")).set(
            mapOf("orderId" to 301, "status" to "active")
        )
        signals.input(WindowIdentity("W1").dataSourceId("orders")).set(
            InputState(
                filter = mapOf("country" to "US"),
                parameters = mapOf("pageSize" to 25)
            )
        )

        ctx.fetchCollection()
        delay(150)

        val request = server.takeRequest()
        assertEquals("201", request.requestUrl?.queryParameter("orderId"))
        assertEquals("active", request.requestUrl?.queryParameter("status"))
        assertEquals("US", request.requestUrl?.queryParameter("country"))
        assertEquals("25", request.requestUrl?.queryParameter("pageSize"))
    }

    @Test
    fun fetchCollectionUsesTopLevelDataSourceUriWithSingleEndpoint() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"data": [{"id": 1}]}"""))
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef(
                    uri = "/reports/search",
                    params = mapOf("static" to "yes"),
                    paging = PagingDef(
                        enabled = true,
                        size = 25,
                        parameters = mapOf("page" to "offset", "size" to "limit")
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")
        signals.input(WindowIdentity("W1").dataSourceId("report")).set(
            InputState(filter = mapOf("country" to "US"), page = 4)
        )

        ctx.fetchCollection()
        delay(150)

        val request = server.takeRequest()
        assertEquals("/reports/search", request.requestUrl?.encodedPath)
        assertEquals("yes", request.requestUrl?.queryParameter("static"))
        assertEquals("US", request.requestUrl?.queryParameter("country"))
        assertEquals("75", request.requestUrl?.queryParameter("offset"))
        assertEquals("25", request.requestUrl?.queryParameter("limit"))
        assertEquals(1L, ctx.collection.peek().firstOrNull()?.get("id"))
        assertEquals(false, ctx.control.peek().loading)
        assertEquals(true, ctx.control.peek().resolved)
    }

    @Test
    fun fetchCollectionPostsDatasourceFetchInputsForNonGetFetchRoute() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"data": [{"id": 2}]}"""))
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef(
                    service = ServiceDef(
                        endpoint = "appAPI",
                        uri = "/v1/api/datasources/report/fetch",
                        method = "POST"
                    ),
                    params = mapOf("advertiserId" to "17"),
                    paging = PagingDef(
                        enabled = true,
                        size = 25,
                        parameters = mapOf("page" to "offset", "size" to "limit")
                    ),
                    parameters = listOf(
                        ParameterDef(name = "status", location = "filter.status", from = ":input", to = ":query")
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")
        signals.input(WindowIdentity("W1").dataSourceId("report")).set(
            InputState(
                filter = mapOf("country" to "US", "status" to "active"),
                page = 4
            )
        )

        ctx.fetchCollection()
        delay(150)

        val request = server.takeRequest()
        val body = JsonUtil.parseObject(request.body.readUtf8())
        val inputs = JsonUtil.asStringMap(body["inputs"])
        assertEquals("POST", request.method)
        assertEquals("/v1/api/datasources/report/fetch", request.requestUrl?.encodedPath)
        assertEquals("17", inputs["advertiserId"])
        assertEquals(75L, inputs["offset"])
        assertEquals(25L, inputs["limit"])
        assertEquals("US", inputs["country"])
        assertEquals("active", inputs["status"])
        assertEquals(2L, ctx.collection.peek().firstOrNull()?.get("id"))
    }

    @Test
    fun fetchCollectionResolvesCompactInputBodyParameters() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"data": [{"id": 3}]}"""))
        server.start()

        val signals = SignalRegistry()
        val runtime = DataSourceRuntime(
            signals,
            RestClient(
                EndpointRegistry(
                    mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
                )
            ),
            CoroutineScope(Dispatchers.Unconfined)
        )
        val metadataSignal = signals.metadata("W1").also {
            it.set(
                WindowMetadata(
                    dataSources = mapOf(
                        "report" to DataSourceDef(
                            service = ServiceDef(endpoint = "appAPI", uri = "/reports", method = "POST"),
                            parameters = listOf(
                                ParameterDef(
                                    name = "pageSize",
                                    location = "parameters.pageSize",
                                    from = ":input",
                                    to = ":body"
                                )
                            )
                        )
                    )
                )
            )
        }
        val window = WindowContext("W1", metadataSignal, signals, runtime)
        val ctx = runtime.attach(window, "report")
        signals.input(WindowIdentity("W1").dataSourceId("report")).set(
            InputState(parameters = mapOf("pageSize" to 25))
        )

        ctx.fetchCollection()
        delay(150)

        val request = server.takeRequest()
        val body = JsonUtil.parseObject(request.body.readUtf8())
        assertEquals("POST", request.method)
        assertEquals(25L, body["pageSize"])
    }

    @Test
    fun fetchCollectionUsesResponseSelectorsForRowsAndMetrics() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "payload": {
                    "rows": [
                      { "id": 1, "name": "Alpha" },
                      { "id": 2, "name": "Beta" }
                    ]
                  },
                  "meta": {
                    "total": 2,
                    "hasMore": false
                  }
                }
                """.trimIndent()
            )
        )
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef(
                    service = ServiceDef(endpoint = "appAPI", uri = "/reports/search"),
                    selectors = SelectorDef(data = "payload.rows", dataInfo = "meta")
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        assertEquals(2, ctx.collection.peek().size)
        assertEquals("Alpha", ctx.collection.peek().firstOrNull()?.get("name"))
        assertEquals(2L, ctx.metrics.peek()["total"])
        assertEquals(false, ctx.metrics.peek()["hasMore"])
    }

    @Test
    fun fetchCollectionExtractsPagingMetricsWhenDataInfoSelectorMissing() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "data": [
                    { "id": 7 }
                  ],
                  "page": {
                    "total": 99,
                    "count": 4
                  },
                  "nextCursor": "cursor-2",
                  "hasMore": true
                }
                """.trimIndent()
            )
        )
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef(
                    service = ServiceDef(endpoint = "appAPI", uri = "/reports/search"),
                    paging = PagingDef(
                        size = 25,
                        dataInfoSelectors = mapOf(
                            "totalCount" to "page.total",
                            "pageCount" to "page.count"
                        )
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        assertEquals(7L, ctx.collection.peek().firstOrNull()?.get("id"))
        assertEquals(99L, ctx.metrics.peek()["totalCount"])
        assertEquals(4L, ctx.metrics.peek()["pageCount"])
        assertEquals("cursor-2", ctx.metrics.peek()["nextCursor"])
        assertEquals(true, ctx.metrics.peek()["hasMore"])
    }

    @Test
    fun fetchCollectionRequiresNamedServiceWhenMultipleEndpointsExist() = runBlocking {
        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf(
                    "appAPI" to EndpointConfig(baseUrl = "http://127.0.0.1/app"),
                    "auditAPI" to EndpointConfig(baseUrl = "http://127.0.0.1/audit")
                )
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef(uri = "/reports/search")
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        assertTrue(ctx.collection.peek().isEmpty())
        assertEquals(false, ctx.control.peek().loading)
        assertEquals(true, ctx.control.peek().resolved)
        assertEquals("Endpoint not found: null", ctx.control.peek().error)
    }

    @Test
    fun toggleSelectionAppliesPrepareSelectionHookAndSyncsForm() = runBlocking {
        val signals = SignalRegistry()
        val restClient = RestClient(EndpointRegistry(emptyMap()))
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            actions = ActionsDef(
                code = """
                    (() => ({
                      prepareSelection: ({ selected = {}, rowIndex = -1 }) => ({
                        ...selected,
                        normalizedId: String(selected.id ?? ""),
                        selectedRowIndex: rowIndex
                      })
                    }))()
                """.trimIndent()
            ),
            dataSources = mapOf(
                "report" to DataSourceDef()
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")
        val row = mapOf<String, Any?>("id" to 42L)

        ctx.toggleSelection(row, 3)

        assertEquals("42", ctx.peekSelection().selected?.get("normalizedId"))
        assertEquals(3L, ctx.peekSelection().selected?.get("selectedRowIndex"))
        assertEquals("42", ctx.peekForm()["normalizedId"])
        assertEquals(3L, ctx.peekForm()["selectedRowIndex"])

        ctx.toggleSelection(row, 3)

        assertNull(ctx.peekSelection().selected)
        assertEquals(emptyMap(), ctx.peekForm())
    }

    @Test
    fun fetchCollectionAutoSelectAppliesPrepareSelectionHook() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "data": [
                    { "id": 2, "apply_status": "approved" }
                  ]
                }
                """.trimIndent()
            )
        )
        server.start()

        val signals = SignalRegistry()
        val restClient = RestClient(
            EndpointRegistry(
                mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
            )
        )
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            actions = ActionsDef(
                code = """
                    (() => ({
                      prepareSelection: ({ selected = {}, rowIndex = -1 }) => ({
                        ...selected,
                        normalizedId: String(selected.id ?? ""),
                        selectedRowIndex: rowIndex
                      })
                    }))()
                """.trimIndent()
            ),
            dataSources = mapOf(
                "report" to DataSourceDef(
                    service = ServiceDef(
                        endpoint = "appAPI",
                        uri = "/report"
                    )
                )
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        withTimeout(5000) {
            ctx.selection.flow.first { it.selected != null }
        }

        assertEquals("2", ctx.peekSelection().selected?.get("normalizedId"))
        assertEquals(0L, ctx.peekSelection().selected?.get("selectedRowIndex"))
        assertEquals("2", ctx.peekForm()["normalizedId"])
        assertEquals(0L, ctx.peekForm()["selectedRowIndex"])
    }

    @Test
    fun initialSelectionParameterAppliesPrepareSelectionHookAndSyncsForm() = runBlocking {
        val signals = SignalRegistry()
        val restClient = RestClient(EndpointRegistry(emptyMap()))
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            actions = ActionsDef(
                code = """
                    (() => ({
                      prepareSelection: ({ selected = {}, rowIndex = -1 }) => ({
                        ...selected,
                        normalizedId: String(selected.id ?? ""),
                        selectedRowIndex: rowIndex
                      })
                    }))()
                """.trimIndent()
            ),
            dataSources = mapOf(
                "report" to DataSourceDef()
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime,
            parameters = mapOf(
                "selection" to mapOf<String, Any?>("id" to 99L),
                "rowIndex" to 5
            )
        )

        val ctx = runtime.attach(window, "report")
        withTimeout(5000) {
            ctx.selection.flow.first { it.selected != null }
        }

        assertEquals("99", ctx.peekSelection().selected?.get("normalizedId"))
        assertEquals(5L, ctx.peekSelection().selected?.get("selectedRowIndex"))
        assertEquals("99", ctx.peekForm()["normalizedId"])
        assertEquals(5L, ctx.peekForm()["selectedRowIndex"])
    }

    @Test
    fun fetchCollectionUsesRegisteredLoaderResult() = runBlocking {
        val signals = SignalRegistry()
        val restClient = RestClient(EndpointRegistry(emptyMap()))
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        var sawFetchStartControl = false
        runtime.setCollectionLoader { ctx ->
            if (ctx.dataSourceRef != "report") {
                return@setCollectionLoader null
            }
            assertEquals(true, ctx.control.peek().loading)
            assertEquals(false, ctx.control.peek().resolved)
            sawFetchStartControl = true
            DataSourceRuntime.LoaderResult(
                rows = listOf(mapOf("id" to 7L, "apply_status" to "approved")),
                metrics = mapOf("totalCount" to 1L),
                selection = mapOf("id" to 7L),
                rowIndex = 0
            )
        }
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef()
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        assertEquals(1, ctx.collection.peek().size)
        assertEquals(7L, ctx.collection.peek().first()["id"])
        assertEquals(1L, ctx.metrics.peek()["totalCount"])
        assertEquals(7L, ctx.peekSelection().selected?.get("id"))
        assertTrue(ctx.peekForm().isNotEmpty())
        assertEquals(true, sawFetchStartControl)
        assertEquals(false, ctx.control.peek().loading)
        assertEquals(true, ctx.control.peek().resolved)
    }

    @Test
    fun fetchCollectionWithoutLoaderOrServiceResolvesControlState() = runBlocking {
        val signals = SignalRegistry()
        val restClient = RestClient(EndpointRegistry(emptyMap()))
        val runtime = DataSourceRuntime(signals, restClient, CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "report" to DataSourceDef()
            )
        )
        val metadataSignal = signals.metadata("W1")
        metadataSignal.set(metadata)
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime
        )
        val ctx = runtime.attach(window, "report")

        ctx.fetchCollection()
        delay(150)

        assertTrue(ctx.collection.peek().isEmpty())
        assertEquals(false, ctx.control.peek().loading)
        assertEquals(true, ctx.control.peek().resolved)
        assertNull(ctx.control.peek().error)
        assertEquals(false, ctx.input.peek().fetch)
        assertEquals(false, ctx.input.peek().refresh)
    }

    @Test
    fun reattachingDatasourceDoesNotOverwriteActiveReportRequestWithWindowParameters() {
        val signals = SignalRegistry()
        val runtime = DataSourceRuntime(
            signals,
            RestClient(EndpointRegistry(emptyMap())),
            CoroutineScope(Dispatchers.Unconfined)
        )
        val metadataSignal = signals.metadata("W1").also {
            it.set(WindowMetadata(dataSources = mapOf("report" to DataSourceDef())))
        }
        val window = WindowContext(
            windowId = "W1",
            metadata = metadataSignal,
            signals = signals,
            dataSourceRuntime = runtime,
            parameters = mapOf("prefill" to mapOf("orderIds" to listOf(2672373)))
        )
        val context = runtime.attachOrNull(window, "report")!!
        val reportRequest = mapOf(
            "measures" to mapOf("totalSpend" to true),
            "dimensions" to mapOf("eventDate" to true),
            "filters" to mapOf("orderIds" to listOf(2672373))
        )
        context.setInputParameters(reportRequest)

        runtime.attachOrNull(window, "report")

        assertEquals(reportRequest, context.input.peek().parameters)
    }

    @Test
    fun supersededFetchCancellationDoesNotBecomeDatasourceError() = runBlocking {
        val signals = SignalRegistry()
        val runtime = DataSourceRuntime(
            signals,
            RestClient(EndpointRegistry(emptyMap())),
            CoroutineScope(Dispatchers.Unconfined)
        )
        runtime.setCollectionLoader { context ->
            val requestId = context.input.peek().parameters["requestId"] as Int
            if (requestId == 1) delay(200) else delay(20)
            DataSourceRuntime.LoaderResult(rows = listOf(mapOf("requestId" to requestId)))
        }
        val metadataSignal = signals.metadata("W1").also {
            it.set(WindowMetadata(dataSources = mapOf("report" to DataSourceDef())))
        }
        val context = runtime.attachOrNull(
            WindowContext(
                windowId = "W1",
                metadata = metadataSignal,
                signals = signals,
                dataSourceRuntime = runtime
            ),
            "report"
        )!!

        context.setInputParameters(mapOf("requestId" to 1), fetch = true)
        delay(30)
        context.setInputParameters(mapOf("requestId" to 2), fetch = true)
        delay(150)

        assertEquals(2, context.collection.peek().single()["requestId"])
        assertNull(context.control.peek().error)
    }
}
