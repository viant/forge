package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import kotlin.test.*
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.MockResponse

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
    private fun source(meta: WindowMetadata = fixture, key: String = "tideBoard"): DataSourceContext {
        val window = runtime.windowContext(runtime.openWindowInline(key, metadata = meta).windowId)
        return window.context("stations")
    }
    private fun ui(body:String, key: String = "tideBoard") = source(fixture.copy(actions = ActionsDef("""({
        run:async ({context})=>{
            const api=context.Context('soundings').handlers.dataSource;
            $body
        }
    })""")), key)
    private val event = ExecutionDef(handler="Tides.run", event="onChange")

    @Test fun scopedHttpReadCarriesSelectedInfoWithoutOtherResponseFields() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            val host = ForgeRuntime(mapOf("test" to EndpointConfig(server.url("/").toString())), scope)
            val code = """({run:async({context})=>{
                const page=await context.Context('soundings').handlers.dataSource.fetchRecords();
                return [page.rows[0].level,page.dataInfo?.hasMore,page.metrics?.rowCount,
                    Object.keys(page).sort().join(',')];
            }})"""
            val definition = DataSourceDef(autoFetch=false, selectors=SelectorDef(data="items",dataInfo="summary"),
                service=ServiceDef(endpoint="test",uri="/records",method="GET"))
            val metadata = fixture.copy(actions=ActionsDef(code),dataSources=fixture.dataSources + ("soundings" to definition))
            val id = host.openWindowInline("site",metadata=metadata).windowId
            val src = host.windowContext(id).context("stations")
            suspend fun read() = host.evaluateMetadataExecution(event,src,emptyMap(),applyEffects=true)
            server.enqueue(MockResponse().setBody("""{"items":[{"level":1}],"summary":{"hasMore":true,"rowCount":2},"unrelated":"omit"}"""))
            assertEquals(listOf(1L,true,2L,"dataInfo,metrics,rows"),read())
            server.enqueue(MockResponse().setBody("""{"items":[{"level":2}],"summary":{"hasMore":true,"rowCount":2},"dataInfo":{},"metrics":{"rowCount":1}}"""))
            assertEquals(listOf(2L,null,1L,"dataInfo,metrics,rows"),read())
            val nested = definition.copy(selectors=SelectorDef(data="items",dataInfo="summary",metrics="stats"),
                paging=PagingDef(enabled=true, dataInfoSelectors=mapOf("hasMore" to "paging.next")))
            val second = host.openWindowInline("other",metadata=metadata.copy(
                dataSources=fixture.dataSources + ("soundings" to nested)))
            val other = host.windowContext(second.windowId).context("stations")
            server.enqueue(MockResponse().setBody("""{"items":[{"level":3}],"stats":{"rowCount":4},"summary":{"paging":{"next":false}}}"""))
            assertEquals(listOf(3L,false,4L,"dataInfo,metrics,rows"),
                host.evaluateMetadataExecution(event,other,emptyMap(),applyEffects=true))
            assertEquals(3,server.requestCount)
        }
    }

    @Test fun detachedReadPreservesIncompletePagesAndDoesNotReturnTheLoaderBody() = runBlocking {
        val src = ui("""
            const page=await api.fetchRecords();
            return [page.rows.length,page.dataInfo.hasMore,page.metrics.rowCount,Object.keys(page).sort().join(',')];
        """)
        reader = { ForgeRuntime.DataSourceFetchResult(rows=rows.take(1),
            dataInfo=mapOf("hasMore" to true), metrics=mapOf("rowCount" to 2),
            response=JsonUtil.json.parseToJsonElement("""{"private":"omit"}""")) }
        val result = runtime.evaluateMetadataExecution(event,src,emptyMap(),applyEffects=true)
        assertEquals(listOf(1L,true,2L,"dataInfo,metrics,rows"),result)
        assertEquals(listOf("soundings"),calls.map { it.dataSourceRef })
    }

    @Test fun successfulReadExposesOnlyItsOwnScopedSummaryAndMetrics() = runBlocking {
        val code = """({loaded:({context,payload,collection})=>{
            context.signals.form.value = {
                count:context.signals.metrics.peek().rowCount,
                receipt:payload.dataInfo.reviewed, fromSignal:context.handlers.dataSource.getCollectionInfo().reviewed,
                measured:payload.metrics.rowCount,
                rows:payload.rows.length,
                keys:Object.keys(payload).sort().join(',')
            };
        }})"""
        runtime.registerDataSourceLoader { req ->
            calls.add(req)
            ForgeRuntime.DataSourceFetchResult(rows=rows,metrics=mapOf("rowCount" to 2),
                dataInfo=mapOf("reviewed" to false), response=JsonUtil.json.parseToJsonElement("""{"private":"omit"}"""))
        }
        val src = source(fixture.copy(actions=ActionsDef(code)))
        withTimeout(5000) { src.fetchSelectedCollection() }
        assertEquals(listOf("stations"),calls.map { it.dataSourceRef })
        assertEquals(2L, src.peekForm()["count"])
        assertEquals(false, src.peekForm()["receipt"])
        assertEquals(false, src.peekForm()["fromSignal"])
        assertEquals(2L, src.peekForm()["measured"])
        assertEquals(2L, src.peekForm()["rows"])
        assertEquals("dataInfo,metrics,rows",src.peekForm()["keys"])
    }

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
        js.evaluate<String>("globalThis.probe={calls:0};'ready'")
        val src = ui("""
            globalThis.probe.calls++;
            const a=await api.fetchRecords({parameters:{n:1},filter:{enabled:true},page:2,pageSize:9});
            const b=await api.fetchRecords({parameters:{n:a.rows[0].level},cache:{bypassCache:true}});
            context.signals.collection.value=b.rows;
            return globalThis.probe.calls;
        """)
        val job = assertNotNull(runtime.execute(event, src))
        withTimeout(3000) { job.join() }
        assertFalse(job.isCancelled)
        assertEquals("1", js.evaluate<String>("String(globalThis.probe.calls)"))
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

    @Test fun draftBaselineSurvivesDetachedReadsAndSiblingSelection() = runBlocking {
        // Synthetic station editor. The sounding draft has no selected row.
        val code = """
            ({run: ({context, op}) => {
                const source = context.handlers.dataSource;
                const draft = context.Context('soundings').handlers.dataSource;
                const status = () => [source.isFormDirty(), draft.isFormDirty(), draft.isFormNotDirty()];
                switch (op) {
                    case 'seed': draft.setFormData({values: {code: 'b', level: 0}}); break;
                    case 'equal': draft.setEditedFormData({values: {level: 0, code: 'b'}}); break;
                    case 'edit': draft.setEditedFormData({values: {code: 'b', level: 9}}); break;
                    case 'reset': draft.resetFormDirty(); break;
                    case 'local': source.setEditedFormData({values: {code: 'changed'}}); break;
                    case 'read': return draft.fetchRecords({parameters: {Codes: ['a']}}).then(status);
                }
                return status();
            }})
        """
        val src = source(fixture.copy(actions = ActionsDef(code)))
        val draft = src.window.context("soundings")
        val condition = DashboardConditionDef(source = "formStatus", field = "dirty", dataSourceRef = "soundings", equals = JsonPrimitive(true))
        val stores = buildSet { collectPredicateStores(condition) }
        suspend fun checkState(op: String, dirty: Boolean, local: Boolean = false) {
            val result = runtime.evaluateMetadataExecution(event, src, mapOf("op" to op), applyEffects = true)
            assertEquals(listOf(local, dirty, !dirty), result, op)
            assertEquals(dirty, runtime.evaluate(ExecutionDef(handler = "dataSource.isFormDirty"), draft), op)
            assertEquals(!dirty, runtime.evaluate(ExecutionDef(handler = "dataSource.isFormNotDirty"), draft), op)
            assertEquals(dirty, src.livePredicateInputs(stores).allows(condition), op)
        }

        src.toggleSelection(rows[0], 0)
        checkState("seed", dirty = false)
        checkState("equal", dirty = false)
        checkState("edit", dirty = true)
        checkState("read", dirty = true)
        checkState("equal", dirty = false)
        checkState("edit", dirty = true)
        checkState("local", dirty = true, local = true)
        src.toggleSelection(rows[1], 1)
        checkState("inspect", dirty = true)
        checkState("reset", dirty = false)
        checkState("equal", dirty = true)
        checkState("edit", dirty = false)
        assertEquals(listOf("soundings"), calls.map { it.dataSourceRef })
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

    @Test fun realHttpConnectorPreservesRequestFieldsAndStructuredDenialOnly() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            val host = ForgeRuntime(mapOf("test" to EndpointConfig(server.url("/").toString())), scope)
            val code = """({run:async({context})=>{
                try {
                  const receipt=await context.Context('soundings').handlers.dataSource.fetchRecords({
                     parameters:{ids:[3,4]},page:2,pageSize:7,filter:{active:false},cache:{bypassCache:true}});
                  return receipt.rows[0].level;
                } catch(error) {return [error.status,error.code||'',error.scope||''];}
            }})"""
            val definition = DataSourceDef(autoFetch = false, selectors = SelectorDef(data="rows"),
                service=ServiceDef(endpoint="test",uri="/v1/api/datasources/soundings/fetch",method="POST"))
            val metadata = fixture.copy(actions=ActionsDef(code),dataSources=fixture.dataSources + ("soundings" to definition))
            val id = host.openWindowInline("sample",metadata=metadata).windowId
            val src = host.windowContext(id).context("stations")
            suspend fun read() = host.evaluateMetadataExecution(event,src,emptyMap(),applyEffects=true)
            server.enqueue(MockResponse().setResponseCode(403).setBody("Denied"))
            assertEquals(listOf(403L,"",""),read())
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"code":"datasource_denied","scope":"dataset"}"""))
            assertEquals(listOf(403L,"datasource_denied","dataset"),read())
            server.enqueue(MockResponse().setBody("""{"rows":[{"level":0}]}"""))
            assertEquals(0L,read())
            assertEquals(3,server.requestCount)
            val request = server.takeRequest()
            assertEquals("no-cache",request.getHeader("Cache-Control"))
            val body = JsonUtil.json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals(JsonUtil.json.parseToJsonElement("""{"ids":[3,4],"active":false,"page":2,"size":7}"""),body["inputs"])
            assertNull(host.registeredSource(id,"soundings"))
        }
    }

    @Test fun transformationsAndErrorHooksDoNotAcquireTheReadCapability() = runBlocking {
        val code = """({
            transform:({context,collection})=>collection.map(row=>({...row,canRead:
                typeof context.Context('soundings').handlers.dataSource.fetchRecords==='function'})),
            failed:({context})=>{context.signals.windowForm.value={canRead:
                typeof context.Context('soundings').handlers.dataSource.fetchRecords==='function'};}
        })"""
        val definition = DataSourceDef(on=listOf(ExecutionDef("onFetch","Tides.transform"),ExecutionDef("onError","Tides.failed")))
        val src = source(fixture.copy(actions=ActionsDef(code),dataSources=fixture.dataSources + ("stations" to definition)))
        withTimeout(3000){src.fetchSelectedCollection()}
        assertEquals(false,src.collection.peek().first()["canRead"])
        runtime.registerDataSourceLoader { req->calls.add(req);error("Unavailable") }
        withTimeout(3000){src.fetchSelectedCollection()}
        assertEquals(false,src.window.peekWindowForm()["canRead"])
        assertEquals(listOf("stations","stations"),calls.map{it.dataSourceRef})
    }

    @Test fun aSecondWindowCanReadDuringTheFirstAndAnAwayBackEditRetiresOnlyTheFirst() = runBlocking {
        val body = """
            const result=await api.fetchRecords({parameters:{key:context.signals.windowForm.value.key}});
            context.signals.collection.value=result.rows;
            return result.rows[0].level;
        """
        val first = ui(body)
        val second = ui(body, "otherBoard")
        assertNotEquals(first.window.windowId, second.window.windowId)
        runtime.setWindowFormValues(first.window.windowId,mapOf("key" to "first"))
        runtime.setWindowFormValues(second.window.windowId,mapOf("key" to "second"))
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        reader = { request ->
            if (request.windowId == first.window.windowId) {
                started.complete(Unit)
                release.await()
            }
            ready
        }
        val pending = async { runCatching { runtime.evaluateMetadataExecution(event, first, emptyMap(), applyEffects = true) } }
        withTimeout(3000) { started.await() }
        val other = QuickJs.create(Dispatchers.Default)
        val initial = ActionHookRuntime.testScriptEvaluator
        try {
            ActionHookRuntime.testScriptEvaluator = { script -> other.evaluate<String>(script) }
            val result = withTimeout(3000) {
                runtime.evaluateMetadataExecution(event, second, emptyMap(), applyEffects = true)
            }
            assertEquals(8L, result)
            assertEquals(8L, second.collection.peek().first()["level"])
            runtime.setWindowFormValues(first.window.windowId,mapOf("key" to "changed"))
            runtime.setWindowFormValues(first.window.windowId,mapOf("key" to "first"))
        } finally {
            ActionHookRuntime.testScriptEvaluator = initial
            other.close()
            release.complete(Unit)
        }
        assertIs<DataSourceRuntime.HookSuperseded>(pending.await().exceptionOrNull())
        assertTrue(first.collection.peek().isEmpty())
        assertEquals(listOf("first", "second"), calls.map { it.resolvedInputs["key"] })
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

    @Test fun abortSignalsExposeOneEventTheOriginalReasonAndReadOnlyState() = runBlocking {
        val code = """({test:()=>{
            const c=new AbortController(), s=c.signal, reason={code:7}, order=[];
            if(s.aborted || s.reason!==undefined || !(s instanceof AbortSignal) ||
               window.AbortSignal!==AbortSignal || globalThis.AbortController!==AbortController) return false;
            s.throwIfAborted();
            const removed=()=>order.push('removed');
            const listener=function(e){
              if(e.target===s && e.currentTarget===s && e.type==='abort' && this===s && s.aborted) order.push('called');
            };
            s.addEventListener('abort',listener,{once:true});
            s.addEventListener('abort',listener);
            s.addEventListener('abort',removed);
            s.removeEventListener('abort',removed);
            s.onabort=()=>order.push('property');
            c.abort(reason);
            c.abort('again');
            if(s.reason!==reason || AbortSignal.abort(null).reason!==null ||
               AbortSignal.abort().reason.name!=='AbortError') return false;
            try { s.throwIfAborted(); } catch (e) { return e===reason && order.join(',')==='called,property'; }
            return false;
        }})"""
        assertEquals(JsonPrimitive(true), ActionHookRuntime.invoke(code, "test"))
        assertEquals(true, runtime.evaluateMetadataExecution(event,source(fixture.copy(actions=ActionsDef(
            code.replace("test:", "run:")))),emptyMap(),true))
    }

    @Test fun cancellationBeforeAdmissionDiscardsQueuedEffectsAndStartsNoRead() = runBlocking {
        for ((i, abort) in listOf("c.abort();", "Promise.resolve().then(()=>c.abort());", "").withIndex()) {
            val src = ui("""
                const c = new AbortController();
                if ($i===2) c.abort('before');
                const task=api.fetchRecords({signal:c.signal});
                $abort
                try { await task; } catch (_) {}
                context.signals.windowForm.value={late:true};
            ""","test$i")
            assertIs<CancellationException>(assertFails { runtime.evaluateMetadataExecution(event,src,emptyMap(),true) })
            assertNull(src.window.peekWindowForm()["late"])
        }
        assertTrue(calls.isEmpty())
    }

    @Test fun editorOwnershipCancelsSuspendedReaderWithoutDispatchingFollowup() = runBlocking {
        val body = """
            const signal = new AbortController().signal;
            await api.fetchRecords({signal});
            await api.fetchRecords({signal});
            context.signals.form.value={late:true};
        """
        for (mode in listOf("close","replace","input","form","actor","dialog")) {
            val src = ui(body,mode)
            val id=src.window.windowId
            val entered=CompletableDeferred<Unit>()
            val cancelled=CompletableDeferred<Unit>()
            reader = {
                entered.complete(Unit)
                try { awaitCancellation() } finally { cancelled.complete(Unit) }
            }
            val args = if (mode=="dialog") {
                runtime.openDialog(id,"edit",emptyMap())
                mapOf("dialogId" to "edit")
            } else emptyMap()
            val job=runtime.execute(event,src,args)!!
            withTimeout(3000) { entered.await() }
            when(mode) {
                "close" -> runtime.closeWindow(id)
                "replace" -> runtime.openWindowInline(mode,metadata=fixture)
                "input" -> src.input.set(src.input.peek().copy(page=2))
                "form" -> src.setForm(mapOf("name" to "replacement"))
                "actor" -> runtime.updatePreviewPrincipal(id,setOf("new"),emptySet())
                "dialog" -> runtime.closeDialogPublic(id,"edit")
            }
            withTimeout(3000) { cancelled.await(); job.join() }
            assertTrue(job.isCancelled,mode)
            assertNull(src.peekForm()["late"])
        }
        assertEquals(6,calls.size)
    }

    @Test fun closingWindowCancelsTheActualHttpCallAndNeverReplaysIt() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.NO_RESPONSE))
            server.start()
            val cancelled = CompletableDeferred<Unit>()
            val client = okhttp3.OkHttpClient.Builder().eventListener(object: okhttp3.EventListener(){
                override fun canceled(call: okhttp3.Call) { cancelled.complete(Unit) }
            }).build()
            val host = ForgeRuntime(mapOf("test" to EndpointConfig(server.url("/").toString(),httpClient=client)), scope)
            val code = """({run:async({context})=>{
                await context.Context('soundings').handlers.dataSource.fetchRecords({signal:new AbortController().signal});
                context.signals.form.value={late:true};
            }})"""
            val definition = DataSourceDef(autoFetch=false,service=ServiceDef(endpoint="test",uri="/read",method="GET"))
            val metadata = fixture.copy(actions=ActionsDef(code),dataSources=fixture.dataSources + ("soundings" to definition))
            val id = host.openWindowInline("sample", metadata=metadata).windowId
            val src = host.windowContext(id).context("stations")
            val job = host.execute(event,src)!!
            assertNotNull(server.takeRequest(3, java.util.concurrent.TimeUnit.SECONDS))
            host.closeWindow(id)
            withTimeout(3000) { cancelled.await(); job.join() }
            assertTrue(job.isCancelled)
            assertEquals(1,server.requestCount)
            assertNull(src.peekForm()["late"])
        }
    }
}
