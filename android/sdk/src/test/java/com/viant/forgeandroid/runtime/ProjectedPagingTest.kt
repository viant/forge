package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.ui.commitToolbarQuickSearch
import com.viant.forgeandroid.ui.toolbarQuickSearchField
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** Synthetic shelf. The display query and the bound reader parameter have different names. */
class ProjectedPagingTest {
    private val fixture = JsonUtil.json.decodeFromString<WindowMetadata>(
        File("../../testdata/table-source-binding/operations.json").readText())
    private val definition = fixture.dataSources.getValue("books")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
    private val previous = ActionHookRuntime.testScriptEvaluator
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val expected = mapOf<String,Any?>("branch" to 7L,"query" to "dune","offset" to 0,"limit" to 25)

    @BeforeTest fun setup() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            val js = QuickJs.create(Dispatchers.Default)
            try { js.evaluate<String>(script) } finally { js.close() }
        }
        runtime.registerDataSourceLoader { request ->
            calls.add(request)
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1)))
        }
    }

    @AfterTest fun stop() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = previous
    }

    private fun books(host: ForgeRuntime = runtime, source: DataSourceDef = definition,
                      code: ActionsDef? = fixture.actions, branch: Long? = 7): DataSourceContext {
        val metadata = fixture.copy(actions = code, dataSources = mapOf("books" to source))
        val id = host.openWindowInline("shelf", metadata = metadata).windowId
        if (branch != null) host.setWindowFormValues(id, mapOf("branchId" to branch))
        return host.windowContext(id).context("books")
    }

    private suspend fun search(source: DataSourceContext, host: ForgeRuntime = runtime) {
        val item = source.window.metadata.peek()!!.view!!.content!!.containers.single().table!!.toolbar!!.items.single()
        val field = toolbarQuickSearchField(item, null)
        withTimeout(4000) { commitToolbarQuickSearch(host, source, item, field, "  dune  ", "") }
    }

    @Test fun authoredSearchStagesOneOwnedReadAndDoesNotLeakTheCacheHint() = runBlocking {
        val source = books()
        source.input.set(InputState(page = 3))
        search(source)
        val call = calls.single()
        assertEquals(expected, call.resolvedInputs)
        assertEquals(1, call.input.page)
        assertTrue(call.bypassCache)
        assertEquals("  dune  ",source.window.peekWindowForm()["phrase"])
        assertEquals("dune",source.input.peek().parameters["query"])
        assertFalse(source.input.peek().fetch)
        assertFalse(source.input.peek().refreshBypassCache)
        source.fetchCollection()
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertEquals(2, calls.size)
        assertFalse(calls.last().bypassCache)
    }

    @Test fun initialAndCustomPagingNamesUseTheDeclaredMode() = runBlocking {
        val paging = PagingDef(size=10, enabled=true, mode="offset",
            parameters=mapOf("page" to "start","size" to "amount"))
        val source = books(source=definition.copy(paging = paging))
        source.fetchCollection()
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertEquals(mapOf<String,Any?>("branch" to 7L,"start" to 0,"amount" to 10),calls.single().resolvedInputs)
        source.setPage(3)
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertEquals(mapOf<String,Any?>("branch" to 7L,"start" to 20,"amount" to 10),calls.last().resolvedInputs)
        assertEquals(2,calls.size)
    }

    @Test fun missingRequiredParentSuppressesAGuardlessHookAndDirectRefresh() = runBlocking {
        val source = books(code = ActionsDef("""({search:({context})=>{
            const h=context.handlers.dataSource;
            h.setInputParameters({branch:91,query:'stale'});h.setPage(1);h.fetchCollection();
        }})"""), branch=null)
        search(source)
        assertTrue(calls.isEmpty())
        assertFalse(source.input.peek().fetch)
        source.fetchCollection()
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertTrue(calls.isEmpty())
        runtime.setWindowFormValues(source.window.windowId,mapOf("branchId" to 7L))
        search(source)
        assertEquals(7L,calls.single().resolvedInputs["branch"])
    }

    @Test fun clientPagingDoesNotReadUntilAnExplicitFetch() = runBlocking {
        val source = books(source=definition.copy(paginationMode="client"),code=ActionsDef("""({
            search:({context})=>context.handlers.dataSource.setPage(2),
            reload:({context})=>context.handlers.dataSource.fetchCollection({cache:{bypassCache:true}})
        })"""))
        search(source)
        assertEquals(2,source.input.peek().page)
        assertFalse(source.input.peek().fetch)
        assertTrue(calls.isEmpty())
        runtime.execute(ExecutionDef("onClick","Shelf.reload"),source)!!.join()
        assertEquals(mapOf<String,Any?>("branch" to 7L),calls.single().resolvedInputs)
        assertTrue(calls.single().bypassCache)
    }

    @Test fun realHttpEnvelopePreservesOneScopeAndCacheRequest() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            server.enqueue(MockResponse().setBody("""{"rows":[{"id":1}]}"""))
            val host = ForgeRuntime(mapOf("local" to EndpointConfig(server.url("/").toString())),scope)
            val source = books(host,definition.copy(service=ServiceDef(endpoint="local",uri="/v1/api/datasources/books/fetch",method="POST")))
            source.input.set(InputState(page=3))
            search(source,host)
            assertEquals(1,server.requestCount)
            val request=server.takeRequest()
            val body=JsonUtil.json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals(JsonUtil.anyToElement(expected),body["inputs"])
            assertEquals(JsonPrimitive(true),body["cache"]?.jsonObject?.get("bypassCache"))
            assertEquals("no-cache",request.getHeader("Cache-Control"))
        }
    }

    @Test fun aRevokedReaderCannotPublishLateRowsAndRetryIsIndependent() = runBlocking {
        val source = books()
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader { request ->
            calls.add(request)
            when (calls.size) {
                1 -> { started.complete(Unit); release.await() }
                2 -> throw HttpResponseException(403, "POST","/reader")
            }
            ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("id" to calls.size)))
        }
        val job = launch { search(source) }
        withTimeout(3000){started.await()}
        runtime.updatePreviewPrincipal(source.window.windowId,setOf("other"),emptySet())
        release.complete(Unit)
        job.join()
        assertTrue(source.collection.peek().isEmpty())
        assertFalse(source.control.peek().loading)
        search(source)
        assertContains(source.control.peek().error.orEmpty(),"403")
        assertTrue(source.collection.peek().isEmpty())
        search(source)
        assertNull(source.control.peek().error)
        assertEquals(3,source.collection.peek().single()["id"])
        assertEquals(3,calls.size)
    }
}
