package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import kotlin.test.*

/** Real engine turns against a synthetic window. No application or external service required. */
class DependentHookReadTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val js = QuickJs.create(Dispatchers.Default)
    private val previous = ActionHookRuntime.testScriptEvaluator
    private val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
    private val rows = listOf(mapOf("code" to "a"),mapOf("code" to "b"))
    private val reversed = listOf(mapOf("code" to "b","level" to 8), mapOf("code" to "a","level" to 0))
    private val fixture = JsonUtil.json.decodeFromString(WindowMetadata.serializer(),
        File("../../testdata/table-source-binding/hooks.json").readText())
    private val ready = ForgeRuntime.DataSourceFetchResult(rows = reversed)
    private var reader: suspend (ForgeRuntime.DataSourceFetchRequest) -> ForgeRuntime.DataSourceFetchResult = { ready }

    @BeforeTest fun start() {
        ActionHookRuntime.testScriptEvaluator = { js.evaluate<String>(it) }
        runtime.registerDataSourceLoader { req ->
            calls.add(req)
            if (req.dataSourceRef == "stations") ForgeRuntime.DataSourceFetchResult(rows = rows) else reader(req)
        }
    }
    @AfterTest fun stop() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = previous
        js.close()
    }
    private fun source(meta: WindowMetadata = fixture): DataSourceContext {
        val window = runtime.windowContext(runtime.openWindowInline("tideBoard",metadata = meta).windowId)
        return window.context("stations")
    }
    private fun ui(body:String) = source(fixture.copy(actions = ActionsDef("""({
        run:async ({context})=>{
            const api=context.Context('soundings').handlers.dataSource;
            $body
        }
    })""")))
    private val event = ExecutionDef(handler="Tides.run", event="onChange")

    @Test fun synchronousSuccessTracksVoidedLookupAndMergesReversedRowsByIdentity() = runBlocking {
        val src = source()
        withTimeout(5000) { src.fetchSelectedCollection() }
        assertEquals(listOf("stations","soundings"),calls.map { it.dataSourceRef })
        assertEquals(listOf("a","b"), calls.last().resolvedInputs["Codes"])
        assertEquals(listOf(0L,8L), src.collection.peek().map { it["level"] })
        assertEquals(listOf("a","b"),src.collection.peek().map { it["code"] })
        assertTrue(src.window.context("soundings").collection.peek().isEmpty())
        assertEquals("0", js.evaluate<String>("String(Object.keys(globalThis).filter(key=>key.includes('-')).length)"))
    }

    @Test fun emptyRowsAndPreReadDenialSettleVoidedLookupWithoutARequest() = runBlocking {
        for (eligible in listOf(false,true)) {
            val metadata = fixture.copy(actions = ActionsDef("""({
                loaded:({context})=>{void context.lookupHandler('Depth.update')({context});return true;},
                update:async({context})=>{
                    if(!context.signals.authorization.peek().allowed || !context.signals.collection.peek().length)return;
                    await context.Context('soundings').handlers.dataSource.fetchRecords();
                }
            })"""), authorizationSnapshot = mapOf("allowed" to JsonPrimitive(eligible)))
            val src = source(metadata)
            runtime.registerDataSourceLoader { req ->
                calls.add(req)
                ForgeRuntime.DataSourceFetchResult(rows = if(eligible) emptyList() else rows)
            }
            withTimeout(5000){src.fetchSelectedCollection()}
            assertTrue(src.control.peek().resolved)
            assertNull(src.control.peek().error)
        }
        assertEquals(listOf("stations","stations"), calls.map { it.dataSourceRef })
    }

    @Test fun uiCallbackKeepsOneClosureAcrossTwoReadsAndNeverPublishesReaderState() = runBlocking {
        val src = ui("""
            globalThis.calls=(globalThis.calls||0)+1;
            const a=await api.fetchRecords({parameters:{n:1},filter:{enabled:true},page:2,pageSize:9});
            const b=await api.fetchRecords({parameters:{n:a.rows[0].level},cache:{bypassCache:true}});
            context.signals.collection.value=b.rows;
            return globalThis.calls;
        """)
        val job = assertNotNull(runtime.execute(event, src))
        withTimeout(3000) { job.join() }
        assertFalse(job.isCancelled)
        assertEquals("1", js.evaluate<String>("String(globalThis.calls)"))
        assertEquals(8L, src.collection.peek().first()["level"])
        assertEquals(2,calls.size)
        assertEquals(mapOf<String,Any?>("n" to 1L),calls[0].resolvedInputs)
        assertEquals(2,calls[0].input.page)
        assertEquals(9,calls[0].dataSource.paging?.size)
        assertEquals(true,calls[0].input.filter["enabled"])
        assertFalse(calls[0].bypassCache)
        assertEquals(8L,calls[1].resolvedInputs["n"])
        assertTrue(calls[1].bypassCache)
        assertNull(runtime.registeredSource(src.window.windowId,"soundings"))
    }

    @Test fun failureIdentityBelongsToTheRejectedReadAfterAHandledDenial() = runBlocking {
        val src = ui("""
            try {await api.fetchRecords({parameters:{n:1}});}
            catch(e){if(e.status!==403 || e.code!=='datasource_denied' || e.scope!=='dataset') throw Error('missing denial');}
            await api.fetchRecords({parameters:{n:2}});
        """)
        val failure = IllegalStateException("Unavailable")
        reader = { request ->
            if(request.resolvedInputs["n"] == 1L) throw HttpResponseException(403,"POST","/reader","datasource_denied","dataset")
            throw failure
        }
        val thrown = assertFails { runtime.evaluateMetadataExecution(event, src, emptyMap(), applyEffects = true) }
        assertTrue(generateSequence(thrown){it.cause}.any { it === failure })
        assertEquals(2,calls.size)
        assertTrue(src.collection.peek().isEmpty())
    }

    @Test fun cancellationAndActorReplacementDropTheContinuationAndItsEffects() = runBlocking {
        for(cancel in listOf(true,false)) {
            val src = ui("""
                const a=await api.fetchRecords();
                context.signals.windowForm.value={late:true};
                return true;
            """)
            val start = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            reader = { start.complete(Unit); release.await(); ready }
            val job = async { runCatching { runtime.evaluateMetadataExecution(event, src, emptyMap(), applyEffects = true) } }
            withTimeout(3000){ start.await() }
            if(cancel) {
                job.cancelAndJoin()
                assertTrue(job.isCancelled)
            } else {
                runtime.updatePreviewPrincipal(src.window.windowId,setOf("new"),emptySet())
                release.complete(Unit)
                assertTrue(job.await().exceptionOrNull() is DataSourceRuntime.HookSuperseded)
            }
            assertNull(src.window.peekWindowForm()["late"])
            assertEquals("0",js.evaluate<String>("String(Object.keys(globalThis).filter(key=>key.includes('-')).length)"))
        }
        assertEquals(2,calls.size)
    }
}
