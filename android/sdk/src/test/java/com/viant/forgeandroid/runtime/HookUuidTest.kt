package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** The same guest program runs on the shared JVM evaluator and the AndroidX host. */
class HookUuidTest {
    private val js = QuickJs.create(Dispatchers.Default)
    private val previous = ActionHookRuntime.testScriptEvaluator
    private var turns = 0
    private val fixture = JsonUtil.json.decodeFromString(WindowMetadata.serializer(),
        File("../../testdata/table-source-binding/user-actions.json").readText())

    @BeforeTest fun start() {
        ActionHookRuntime.testScriptEvaluator = { script -> turns++; js.evaluate<String>(script) }
    }
    @AfterTest fun stop() {
        ActionHookRuntime.testScriptEvaluator = previous
        js.close()
    }

    private fun verify(ids: List<String>) {
        assertEquals(ids.size, ids.toSet().size)
        ids.forEach { value ->
            val parsed = UUID.fromString(value)
            assertEquals(4, parsed.version())
            assertEquals(2, parsed.variant())
            assertEquals(value, parsed.toString())
        }
    }

    private suspend fun invoke(body: String) =
        ActionHookRuntime.invoke("({generate:()=>{$body}})", "generate")

    @Test fun multipleCallsNeverRecycleAndUnusedHooksKeepOneEvaluation() = runBlocking {
        val initial = ActionHookRuntime.invoke(fixture.actions!!.code!!, "generate")!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(2, initial.size)
        val ids = initial.toMutableList()
        repeat(2) {
            val batch = invoke("""
                const calls=[crypto,window.crypto,globalThis.crypto];
                return Array.from({length:64},(_,i)=>calls[i%3].randomUUID());
            """)!!.jsonArray
            assertEquals(64, batch.size)
            ids.addAll(batch.map { it.jsonPrimitive.content })
        }
        verify(ids)
        repeat(5) { assertEquals(JsonPrimitive(0), invoke("return 0;")) }
        assertEquals(8, turns)
        assertEquals("undefined", js.evaluate<String>("typeof globalThis.crypto"))
    }

    @Test fun fallbackFailsClosedAfterExhaustionOrRetainingAReference() = runBlocking {
        js.evaluate<String>("globalThis.saved={};'ready'")
        assertFails { invoke("for(let i=0;i<65;i++)crypto.randomUUID();") }
        val original = invoke("globalThis.saved.next=crypto.randomUUID;return crypto.randomUUID();")!!.jsonPrimitive.content
        assertFails { js.evaluate<String>("globalThis.saved.next()") }
        assertFails { invoke("globalThis.saved.next=crypto.randomUUID;throw Error('stop');") }
        assertFails { js.evaluate<String>("globalThis.saved.next()") }
        val next = invoke("return crypto.randomUUID();")!!.jsonPrimitive.content
        verify(listOf(original, next))
    }

    @Test fun existingStandardGeneratorIsPreservedAndUnboundedByTheFallbackLimit() = runBlocking {
        val ids = List(80) { UUID.randomUUID().toString() }
        val supply = JsonUtil.anyToElement(ids)
        js.evaluate<String>("globalThis.crypto=(()=>{const ids=$supply;return {randomUUID:()=>ids.shift()}})();'ready'")
        assertEquals("null", uuidReserve(nativeUuid = true))
        val result = invoke("return Array.from({length:80},()=>crypto.randomUUID());")!!.jsonArray
        assertEquals(ids, result.map { it.jsonPrimitive.content })
    }

    @Test fun onOpenKeepsOneReservationAcrossAReadAndRegeneratesOnReopen() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(),scope)
            val code = """({open:async({context})=>{
                const a=window.crypto.randomUUID();
                const b=crypto.randomUUID();
                await context.Context('details').handlers.dataSource.fetchRecords({parameters:{}});
                context.signals.form.value={ids:[a,b,globalThis.crypto.randomUUID(),window.crypto.randomUUID()]};
            }})"""
            val dialog = DialogDef(id="draft",dataSourceRef="notes",fetchOnOpen=false,
                on=listOf(ExecutionDef("onOpen","Notes.open")))
            val meta = fixture.copy(actions=ActionsDef(code),dialogs=listOf(dialog))
            val id = runtime.openWindowInline("notes",metadata=meta).windowId
            val window = runtime.windowContext(id)
            var calls = 0
            runtime.registerDataSourceLoader { request ->
                assertEquals("details",request.dataSourceRef)
                calls++
                ForgeRuntime.DataSourceFetchResult(rows=listOf(emptyMap()))
            }
            val ids = mutableListOf<String>()
            repeat(2) {
                runtime.openDialog(id,"draft",emptyMap())
                val signal = window.dialogSignal("draft")
                withTimeout(5000){while (signal.peek().initializing)delay(1)}
                assertNull(signal.peek().initializationError)
                val values = window.context("notes").peekForm()["ids"] as List<*>
                assertEquals(4,values.size)
                ids.addAll(values.map { value -> value as String })
                runtime.closeDialog(id,"draft")
            }
            assertEquals(2,calls)
            verify(ids)
        } finally { scope.cancel() }
    }
}
