package com.viant.forgeandroid.ui

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.runtime.*
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

class TableDisplayBatchTest {
    private val evaluations = AtomicInteger()
    private val calls = AtomicInteger()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val previous = ActionHookRuntime.testScriptEvaluator

    @BeforeTest fun install() {
        runtime.registerDataSourceLoader { calls.incrementAndGet(); ForgeRuntime.DataSourceFetchResult() }
        ActionHookRuntime.testScriptEvaluator = { script ->
            evaluations.incrementAndGet()
            val js = QuickJs.create(Dispatchers.Default)
            try { js.evaluate<String>(script) } finally { js.close() }
        }
    }
    @AfterTest fun close() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = previous
        assertEquals(0, calls.get())
    }

    @Test fun sharedTideFixtureProjectsAnEntirePageInOneInvocation() = runBlocking {
        val raw = JsonUtil.json.parseToJsonElement(File("../../testdata/table-source-binding/hooks.json").readText())
        val meta = JsonUtil.json.decodeFromJsonElement<WindowMetadata>(normalizeWindowMetadataJson(raw))
        val window = runtime.windowContext(runtime.openWindowInline("tideBoard", metadata = meta).windowId)
        val container = window.metadata.peek()!!.view!!.content!!.containers.single()
        val source = window.context(container.dataSourceRef!!)
        val columns = tableDisplayColumns(container.table!!.columns)
        runtime.setWindowFormValues(window.windowId, mapOf("unit" to "m"))
        val rows = (0..99).map { mapOf("code" to it.toString(), "level" to it) }
        source.collection.set(rows)
        assertTrue(runtime.tableDisplayValues(source, columns, emptyList()).isEmpty())
        assertTrue(runtime.tableDisplayValues(source, tableDisplayColumns(emptyList()), rows).isEmpty())
        val first = runtime.tableDisplayValues(source, columns, rows)
        assertEquals("tideBoard/stations/0/m", first[0]?.get("level"))
        assertEquals("tideBoard/stations/99/m", first[99]?.get("level"))
        assertEquals(100, first.size)
        assertEquals(1, evaluations.get())
        runtime.setWindowFormValues(window.windowId, mapOf("unit" to "ft"))
        assertEquals("tideBoard/stations/0/ft", runtime.tableDisplayValues(source, columns, rows)[0]?.get("level"))
        assertEquals(2, evaluations.get())
        assertNull(runtime.registeredSource(window.windowId, "soundings"))
        assertSame(rows, source.collection.peek())
    }

    private fun column(id: String, handler: String) = ColumnDef(id = id, label = "Label $id",
        on = listOf(ExecutionDef(event = "onValue", handler = "Reading Board.$handler")))

    private fun source(code: String): DataSourceContext {
        val metadata = WindowMetadata(namespace = "Reading Board", actionAliases = listOf("Read Out"), windowKey = "sensors",
            actions = ActionsDef(code), dataSources = listOf("observed", "notes", "unused").associateWith { DataSourceDef() })
        val window = runtime.windowContext(runtime.openWindowInline("sensors", metadata = metadata).windowId)
        return window.context("observed")
    }

    @Test fun aliasesNestedLookupAndDeclaredContextsKeepTypedValues() = runBlocking {
        val src = source("""({
            format:({context,row,rowIndex,col,colIndex,value})=>{
              if(context.Context('missing') || !context.Context('unused') || context.Context('observed')!==context) throw Error('scope');
              if(!context.identity.windowId || context.identity.dataSourceId!==context.identity.windowId+'DSobserved') throw Error('identity');
              if(colIndex!==0 || col.label!=='Label depth' || rowIndex!==0 || row[col.id]!==value) throw Error('cell');
              return context.lookupHandler('Read Out.formatters.metric')({context,value});
            },
            formatters:{metric:({context,value})=>[value,context.Context('notes').signals.form.peek().label,
              context.signals.authorization.peek().principal.roles[0],context.signals.windowForm.value.unit].join('/')},
            zero:()=>0, negative:()=>false, blank:()=>'', none:()=>null, absent:()=>undefined
        })""")
        val row = mapOf("depth" to 0, "none" to "not shown")
        src.collection.set(listOf(row))
        src.window.context("notes").setForm(mapOf("label" to "near"))
        runtime.updatePreviewPrincipal(src.window.windowId, setOf("viewer"), emptySet())
        runtime.setWindowFormValues(src.window.windowId, mapOf("unit" to "cm"))
        val columns = tableDisplayColumns(listOf(column("depth","format")) +
            listOf("zero","negative","blank","none","absent").map { column(it, it) })
        val values = runtime.tableDisplayValues(src, columns, src.collection.peek()).getValue(0)
        assertEquals(mapOf<String,Any?>("depth" to "0/near/viewer/cm", "zero" to 0L,
            "negative" to false, "blank" to "", "none" to null), values)
        assertEquals(1, evaluations.get())
        assertEquals("not shown", row["none"])
        assertNull(runtime.registeredSource(src.window.windowId, "unused"))
        runtime.updatePreviewPrincipal(src.window.windowId, setOf("editor"), emptySet())
        assertEquals("0/near/editor/cm", runtime.tableDisplayValues(src, columns, src.collection.peek())[0]?.get("depth"))
    }

    @Test fun noDisplayCallbackCanStartTransportOrPublishEffects() = runBlocking {
        val src = source("""({
            write:({context})=>{context.signals.windowForm.value={bad:true};return true;},
            open:({context})=>context.handlers.window.openDialog({dialogId:'edit'}),
            fetch:({context})=>context.Context('unused').handlers.dataSource.fetchCollection(),
            records:({context})=>context.Context('unused').handlers.dataSource.fetchRecords({parameters:{}}),
            promise:async()=>true
        })""")
        val rows = listOf(mapOf("level" to 0))
        for (handler in listOf("write","open","fetch","records","promise")) {
            assertFails { runtime.tableDisplayValues(src, tableDisplayColumns(listOf(column("level", handler))), rows) }
        }
        assertNull(src.window.peekWindowForm()["bad"])
        assertFalse(src.window.dialogSignal("edit").peek().open)
        assertNull(runtime.registeredSource(src.window.windowId,"unused"))
    }

    @Test fun annotationsLastOnlyForOneBatchAndCannotReplaceSignalAccessors() = runBlocking {
        val src = source("""({
            annotate:({context})=>{
                const signal=context.signals.windowForm;
                if(!Object.hasOwn(signal,'count'))Object.defineProperty(signal,'count',{value:{n:0}});
                return ++signal.count.n;
            },
            peek:({context})=>{context.signals.windowForm.peek=()=>({});},
            value:({context})=>{Object.defineProperty(context.signals.windowForm,'value',{value:4});}
        })""")
        val rows = listOf(mapOf("n" to 3),mapOf("n" to 5))
        repeat(2) {
            val values = runtime.tableDisplayValues(src,tableDisplayColumns(listOf(column("n","annotate"))),rows)
            assertEquals(listOf(1L,2L),values.values.map{it["n"]})
        }
        for (name in listOf("peek","value")) {
            assertFails { runtime.tableDisplayValues(src,tableDisplayColumns(listOf(column("n",name))),rows) }
        }
        assertNull(src.window.peekWindowForm()["count"])
    }

    @Test fun changingTheActorDuringEvaluationDiscardsThePreviousBatch() = runBlocking {
        val src = source("""({text:({context})=>context.signals.authorization.peek().principal.roles[0]})""")
        runtime.updatePreviewPrincipal(src.window.windowId, setOf("original"), emptySet())
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val evaluator = checkNotNull(ActionHookRuntime.testScriptEvaluator)
        ActionHookRuntime.testScriptEvaluator = { script ->
            entered.complete(Unit)
            release.await()
            evaluator(script)
        }
        val job = async { runtime.tableDisplayValues(src,tableDisplayColumns(listOf(column("label","text"))),
            listOf(mapOf("label" to "original"))) }
        withTimeout(3000) { entered.await() }
        runtime.updatePreviewPrincipal(src.window.windowId, setOf("replacement"), emptySet())
        release.complete(Unit)
        assertTrue(job.await().isEmpty())
    }
}
