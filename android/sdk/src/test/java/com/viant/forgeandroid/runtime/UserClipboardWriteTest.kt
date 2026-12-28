package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** All tests use a fake, write-only receiver. They never access the system clipboard. */
class UserClipboardWriteTest {
    private val js = QuickJs.create(Dispatchers.Default)
    private val previous = ActionHookRuntime.testScriptEvaluator
    private val errors = CompletableDeferred<Throwable>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined +
        CoroutineExceptionHandler { _, error -> errors.complete(error) })
    private val metadata = JsonUtil.json.decodeFromString<WindowMetadata>(
        File("../../testdata/table-source-binding/user-actions.json").readText())
    private val items = metadata.view!!.content!!.containers.single().items
    private val direct = items.first().on.single()
    private val detail = items.last().on.single()
    private val writes = AtomicInteger()
    private val requests = AtomicInteger()
    private val written = CompletableDeferred<Unit>()

    @BeforeTest fun install() {
        ActionHookRuntime.testScriptEvaluator = { script -> js.evaluate<String>(script) }
    }
    @AfterTest fun stop() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = previous
        js.close()
    }

    private inner class Fixture(
        code: String? = null, surface: String = "app", presentation: String? = null, lifecycle: Boolean = false
    ) {
        val runtime = ForgeRuntime(emptyMap(),scope,ForgeTargetContext("android","phone",surface))
        val window: WindowContext
        val source: DataSourceContext
        val signal: Signal<DialogState>
        var visible = true
        var beforeRead: suspend () -> Unit = {}
        init {
            val dialog = DialogDef(id="editor",dataSourceRef="notes",fetchOnOpen=false,
                on = if (lifecycle) listOf(direct.copy(event="onOpen")) else emptyList())
            val meta = metadata.copy(actions=code?.let(::ActionsDef) ?: metadata.actions,dialogs=listOf(dialog))
            val id = runtime.openWindowInline("noteBoard",metadata=meta,presentation=presentation).windowId
            window = runtime.windowContext(id)
            runtime.setWindowFormValues(id,mapOf("label" to "fixture","key" to 9))
            source = window.context("notes")
            signal = window.dialogSignal("editor")
            runtime.registerDataSourceLoader { req ->
                assertEquals("details",req.dataSourceRef)
                assertEquals(9L,req.resolvedInputs["key"])
                requests.incrementAndGet()
                beforeRead()
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("label" to "fixture")))
            }
        }
        fun open() = runtime.openDialog(window.windowId,"editor",emptyMap())
        fun grant(sink: (String) -> Unit = { text ->
            check(text=="fixture")
            writes.incrementAndGet()
            written.complete(Unit)
        }): UserClipboardWrite {
            val current = signal.peek()
            return UserClipboardWrite(runtime,source,Dispatchers.Unconfined,{visible && signal.peek()===current},sink)
        }
        suspend fun dispatch(event:ExecutionDef, capability: UserClipboardWrite? = grant()) =
            runtime.evaluateMetadataExecution(event, source, emptyMap(), applyEffects=true, clipboard=capability)
        suspend fun footer(action: ActionDef, token:UserClipboardWrite? = grant()) =
            runtime.activatePlainFooter(window,"editor",action,source,token)
    }

    @Test fun itemAndPlainFooterConsumeOneNativeGrantEach() = runBlocking {
        val f = Fixture()
        val grant = f.grant()
        f.runtime.activateItemButton(items.first(), f.source, grant)
        withTimeout(3000){written.await()}
        assertEquals(1,writes.get())
        assertEquals(0,requests.get())
        assertEquals(false, f.dispatch(direct, grant))
        f.open()
        f.footer(ActionDef(id="copy",on=listOf(detail),close=true))
        assertFalse(f.signal.peek().open)
        assertEquals(2,writes.get())
        assertEquals(1,requests.get())
    }

    @Test fun ordinaryExecutionAndLifecycleCannotForgeActivation() = runBlocking {
        val f = Fixture(lifecycle=true)
        val job = assertNotNull(f.runtime.execute(direct,f.source,
            mapOf("item" to items.first(), "userActivation" to true, "event" to "onClick")))
        job.join()
        assertTrue(job.isCancelled)
        assertFails { f.runtime.evaluate(direct,f.source) }
        f.open()
        withTimeout(3000){while(f.signal.peek().initializing)delay(1)}
        assertNotNull(f.signal.peek().initializationError)
        assertFails { f.footer(ActionDef(on=listOf(direct)),null) }
        for (event in listOf("onOpen","onSuccess","onChange","onPress"))
            assertFails { f.dispatch(direct.copy(event=event)) }
        assertFails { f.dispatch(direct.copy(async=true)) }
        assertEquals(0,writes.get())
    }

    @Test fun previewDisabledAndSecondaryHandlersNeverWrite() = runBlocking {
        for (f in listOf(Fixture(surface="preview"), Fixture(presentation="preview"))) {
            assertFails { f.dispatch(direct) }
        }
        val f=Fixture()
        f.open()
        assertFails { f.footer(ActionDef(on=listOf(direct),disabled=true)) }
        f.runtime.registerHandler("first") { true }
        assertFails { f.footer(ActionDef(on=listOf(ExecutionDef("onClick","first"),direct))) }
        f.visible=false
        assertEquals(false, f.dispatch(direct))
        assertEquals(0,writes.get())
    }

    @Test fun cancellationCloseReplacementAndFormOrActorChangeCancelLateWrites() = runBlocking {
        for (mode in listOf("close","reopen","background","actor","form","cancel","window")) {
            val f=Fixture()
            f.open()
            f.beforeRead = {
                when(mode) {
                    "close" -> f.runtime.closeDialog(f.window.windowId,"editor")
                    "reopen" -> { f.runtime.closeDialog(f.window.windowId,"editor"); f.open() }
                    "background" -> f.visible=false
                    "actor" -> f.runtime.updatePreviewPrincipal(f.window.windowId,setOf("changed"), emptySet())
                    "form" -> f.source.setForm(mapOf("changed" to true))
                    "cancel" -> throw CancellationException("Cancelled")
                    "window" -> f.runtime.closeWindow(f.window.windowId)
                }
            }
            if (mode == "cancel") assertFailsWith<CancellationException> { f.dispatch(detail) }
            else assertEquals(false, f.dispatch(detail), mode)
            assertEquals(0,writes.get())
        }
        assertEquals(7, requests.get())
    }

    @Test fun detachedTimersAndMicrotasksDoNotInheritTheGesture() = runBlocking {
        val read = "await context.Context('details').handlers.dataSource.fetchRecords({parameters:{key:9}});"
        for (body in listOf(
            "setTimeout(()=>navigator.clipboard.writeText('fixture'),0);return true;",
            "Promise.resolve().then(()=>navigator.clipboard.writeText('fixture'));return true;",
            "$read Promise.resolve().then(()=>navigator.clipboard.writeText('fixture'));return true;",
            "$read setTimeout(()=>navigator.clipboard.writeText('fixture'),0);return true;"
        )) {
            val f=Fixture("({copy:async({context})=>{$body}})")
            runCatching { f.dispatch(direct) }
            assertEquals(0,writes.get())
        }
    }

    @Test fun repeatedWritesAndNonButtonItemsCannotReuseAClick() = runBlocking {
        val f = Fixture("""({copy:async()=>{
            await navigator.clipboard.writeText('fixture');
            try {await navigator.clipboard.writeText('fixture');return true;} catch {return false;}
        }})""")
        assertEquals(false,f.dispatch(direct))
        assertEquals(1,writes.get())
        f.runtime.activateItemButton(items.first().copy(disabled=true),f.source,f.grant())
        f.runtime.activateItemButton(items.first().copy(type="label"),f.source,f.grant())
        withTimeout(3000){errors.await()}
        assertEquals(1,writes.get())
    }

    @Test fun sinkErrorsExposeOnlyTheSafeMessage() = runBlocking {
        val f=Fixture()
        val original=IllegalStateException("not for display")
        val result = assertFailsWith<ClipboardWriteFailure> { f.dispatch(direct,f.grant { throw original }) }
        assertFalse(result.message.orEmpty().contains(original.message!!))
        assertTrue(generateSequence(result as Throwable){it.cause}.any{it===original})
        f.open()
        f.footer(ActionDef(on=listOf(direct),close=true),f.grant { throw original })
        assertTrue(f.signal.peek().open)
        assertEquals(0,writes.get())
    }
}
