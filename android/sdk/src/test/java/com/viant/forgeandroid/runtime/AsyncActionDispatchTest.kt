package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.*
import kotlinx.serialization.SerializationException
import kotlin.test.*

/** Independently authored synthetic actions. Both entry points use the same callback. */
class AsyncActionDispatchTest {
    private fun metadata(callback: String, arguments: String = "[]"): WindowMetadata {
        val event = """{"event":"onClick","handler":"Sample.apply","args":$arguments}"""
        val payload = """
            {
              "namespace":"Sample","actions":{"code":"({apply:$callback})"},
              "dataSource":{"draft":{"autoFetch":false}},
              "view":{"content":{"containers":[{"id":"panel","dataSourceRef":"draft",
                "toolbar":{"items":[{"id":"apply","type":"button","on":[$event]}]}}]}},
              "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,"actions":[
                {"id":"apply","label":"Apply","close":true,"on":[$event]}]}]
            }
        """
        return JsonUtil.json.decodeFromJsonElement(WindowMetadata.serializer(),
            normalizeWindowMetadataJson(JsonUtil.json.parseToJsonElement(payload)))
    }

    @Test fun invalidArgumentsFailDuringDecoding() {
        assertFailsWith<SerializationException> { metadata("() => true", arguments = "[{}]") }
    }

    @Test fun thenableResultsCannotApplyPartialEffects() = runBlocking {
        for (callback in listOf(
            "async ({context}) => {context.signals.windowForm.value={changed:true};return true;}",
            "({context}) => {context.signals.windowForm.value={changed:true};return Promise.resolve(true);}"
        )) dispatch(callback, rejected = true)
    }

    @Test fun synchronousActionDrainsZeroDelayTimer() = runBlocking {
        dispatch("({context}) => {setTimeout(()=>{context.signals.windowForm.value={changed:true};},0);return true;}")
    }

    private suspend fun dispatch(callback: String, rejected: Boolean = false) {
        val errors = mutableListOf<Throwable>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined +
            CoroutineExceptionHandler { _, failure -> errors.add(failure) })
        val previous = ActionHookRuntime.testScriptEvaluator
        ActionHookRuntime.testScriptEvaluator = { script ->
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val id = runtime.openWindowInline("sample", "Sample", metadata = metadata(callback)).windowId
            val window = runtime.windowContext(id)
            val source = window.context("draft")
            val resolved = assertNotNull(window.metadata.peek())
            val item = resolved.view!!.content!!.containers.single().toolbar!!.items.single()
            val toolbar = item.on.single()
            val footer = resolved.dialogs.single().actions.single()
            assertEquals("onClick", toolbar.event)
            assertEquals("Sample.apply", toolbar.handler)
            assertEquals(toolbar.handler, footer.on.single().handler)
            val job = assertNotNull(runtime.execute(toolbar, source, mapOf("item" to item)))
            job.join()
            assertEquals(rejected, job.isCancelled)
            if (rejected) assertContains(errors.single().message.orEmpty(), "Async UI actions are unsupported")
            else assertTrue(errors.isEmpty())
            assertEquals(if (rejected) null else true, window.peekWindowForm()["changed"])
            runtime.setWindowFormValues(id, mapOf("changed" to false))
            runtime.openDialog(id, "edit", emptyMap())
            assertTrue(window.dialogSignal("edit").peek().open)
            if (rejected) {
                val error = assertFails { runtime.activatePlainFooter(window, "edit", footer, source) }
                assertContains(error.message.orEmpty(), "Async UI actions are unsupported")
            } else {
                runtime.activatePlainFooter(window, "edit", footer, source)
            }
            assertEquals(!rejected, window.peekWindowForm()["changed"])
            assertEquals(rejected, window.dialogSignal("edit").peek().open)
        } finally {
            scope.cancel()
            ActionHookRuntime.testScriptEvaluator = previous
        }
    }
}
