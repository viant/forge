package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.ui.setScopedItemValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class ConfiguredFieldVerificationTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @BeforeTest fun installEvaluator() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
    }

    @AfterTest fun restoreEvaluator() {
        ActionHookRuntime.testScriptEvaluator = null
        scope.cancel()
    }

    @Test fun registeredFormsGateWriterAndPreserveScalarPresence() = runBlocking {
        withTimeout(15_000) {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val window = open(runtime)
            val calls = java.util.Collections.synchronizedList(mutableListOf<ForgeRuntime.DataSourceFetchRequest>())
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            runtime.registerDataSourceLoader { request ->
                calls += request
                val parameters = request.input.parameters["request"] as? Map<*, *>
                when (parameters?.get("value")) {
                    "warning" -> {
                        entered.complete(Unit)
                        release.await()
                        val first = synchronized(calls) { calls.count { it.dataSourceRef == "reader" } } == 1
                        ForgeRuntime.DataSourceFetchResult(response = raw(if (first) """{"accept":false,"status":"error"}"""
                            else """{"accept":true,"status":"warning","confirmationRequired":true,"warnings":["Review"],"fieldValue":false}"""))
                    }
                    "clear" -> ForgeRuntime.DataSourceFetchResult(response = raw("""{"accept":true,"status":"verified","fieldValue":null}"""))
                    else -> ForgeRuntime.DataSourceFetchResult(response = raw("""{"accept":true,"status":"verified"}"""))
                }
            }
            val create = window.context("create")
            create.setForm(mapOf("id" to "12", "value" to "warning", "fallback" to "original"))
            val command = MutationCommandDef(dataSourceRef = "writer", prepare = "Fixture.writer")
            assertEquals("Review first", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), create))
            assertFalse(runtime.mutationCommands.execute(runtime, window, create, command).accepted)
            assertEquals(0, calls.size)
            val first = assertNotNull(runtime.execute(verify("create"), create))
            entered.await()
            val second = assertNotNull(runtime.execute(verify("create"), create))
            assertEquals("Still checking", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), create))
            release.complete(Unit)
            first.join()
            second.join()
            assertEquals(2, calls.count { it.dataSourceRef == "reader" })
            assertTrue(calls.filter { it.dataSourceRef == "reader" }.all { it.bypassCache && it.invocationId != null })
            assertEquals(false, create.form.peek()["fallback"])
            assertEquals("Acknowledge first", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), create))
            assertFalse(runtime.mutationCommands.execute(runtime, window, create, command).accepted)
            window.dialogSignal("warning").flow.first { it.open }
            val warning = window.context("warningRows")
            warning.setSelection(SelectionState(selected = mapOf("acknowledged" to true), selection = listOf(mapOf("acknowledged" to true))))
            runtime.activatePlainFooter(window, "warning", ActionDef(on = listOf(ExecutionDef(handler = "dialog.commit"))), warning)
            window.windowFormSignal().flow.first { it["createStateNeedsConfirmation"] == false }
            assertEquals("succeeded", runtime.mutationCommands.execute(runtime, window, create, command).status)
            assertEquals(false, calls.last { it.dataSourceRef == "writer" }.input.parameters["fallback"])

            val edit = window.context("edit")
            edit.setForm(mapOf("id" to 15L, "value" to "clear", "fallback" to "existing"))
            assertNotNull(runtime.execute(verify("edit"), edit)).join()
            assertTrue(edit.form.peek().containsKey("fallback"))
            assertEquals(null, edit.form.peek()["fallback"])
            assertEquals("succeeded", runtime.mutationCommands.execute(runtime, window, edit, command).status)
            val written = calls.last { it.dataSourceRef == "writer" }.input.parameters
            assertTrue(written.containsKey("fallback"))
            assertEquals(null, written["fallback"])

            val item = ItemDef(id = "value", dataField = "value", type = "text",
                on = listOf(ExecutionDef(event = "onChange", handler = "window.invalidateConfiguredField", args = listOf("edit"))))
            setScopedItemValue(runtime, edit, item, "value", "unchanged")
            window.windowFormSignal().flow.first { it["editStateStatus"] == "required" }
            edit.setFormField("fallback", "retain")
            assertNotNull(runtime.execute(verify("edit"), edit)).join()
            assertEquals("retain", edit.form.peek()["fallback"])
            assertEquals("succeeded", runtime.mutationCommands.execute(runtime, window, edit, command).status)
            assertEquals("absent", calls.last { it.dataSourceRef == "writer" }.input.parameters["fallback"])
        }
    }

    @Test fun scopeAndAwayBackEditsCannotResurrectPendingOrCompletedReceipts() = runBlocking {
        withTimeout(12_000) {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val window = open(runtime)
            val editor = window.context("edit")
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            runtime.registerDataSourceLoader {
                entered.complete(Unit)
                release.await()
                ForgeRuntime.DataSourceFetchResult(response = raw("""{"accept":true,"status":"verified","fieldValue":false}"""))
            }
            editor.setForm(mapOf("id" to 15L, "value" to "same", "fallback" to "prior"))
            val pending = assertNotNull(runtime.execute(verify("edit"), editor))
            entered.await()
            editor.setFormField("value", "away")
            editor.setFormField("value", "same")
            release.complete(Unit)
            pending.join()
            assertEquals("prior", editor.form.peek()["fallback"])
            assertEquals("Review first", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), editor))

            assertNotNull(runtime.execute(verify("edit"), editor)).join()
            assertEquals("", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), editor))
            runtime.updatePreviewPrincipal(window.windowId, setOf("other"), emptySet())
            assertEquals("Review first", runtime.evaluate(ExecutionDef(handler = "Fixture.validate"), editor))
        }
    }

    @Test fun detachedPhysicalReadKeepsV1EnvelopeAndObjectResult() = runBlocking {
        withTimeout(10_000) {
            MockWebServer().use { server ->
                server.enqueue(MockResponse().setBody("""{"data":{"accept":true,"status":"verified","fieldValue":false}}"""))
                val runtime = ForgeRuntime(mapOf("fixture" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))), scope)
                val window = open(runtime, ServiceDef(endpoint = "fixture", uri = "/v1/api/datasources/reader/fetch", method = "POST"))
                val form = window.context("edit")
                form.setForm(mapOf("id" to 7L, "value" to "source", "fallback" to "prior"))
                assertNotNull(runtime.execute(verify("edit"), form)).join()
                val sent = assertNotNull(server.takeRequest(1, TimeUnit.SECONDS))
                val request = JsonUtil.parseObject(sent.body.readUtf8())
                assertEquals("POST", sent.method)
                assertEquals(mapOf("request" to mapOf("value" to "source")), request["inputs"])
                assertEquals(mapOf("bypassCache" to true), request["cache"])
                assertNotNull(request["invocationId"])
                assertEquals(1, server.requestCount)
                assertEquals(false, form.peekForm()["fallback"])
                assertEquals("verified", window.peekWindowForm()["editStateStatus"])
                assertTrue(window.context("reader").collection.peek().isEmpty())
            }
        }
    }

    private fun raw(source: String) = JsonObject(mapOf("data" to JsonUtil.json.parseToJsonElement(source)))
    private fun verify(key: String) = ExecutionDef(event = "onBlur", handler = "window.verifyConfiguredField", args = listOf(key))

    private fun open(runtime: ForgeRuntime, reader: ServiceDef? = null): WindowContext {
        fun descriptor(form: String) = ResourceFieldBindingDef(defaultValue = JsonUtil.json.parseToJsonElement("""
          {"form":"$form","reader":"reader","request":"Fixture.request","result":"Fixture.result",
           "state":"${form}State","dialog":"warning","parameter":"request","record":"id","identity":["value"],
           "resultField":"fallback","outputSource":"value","retryBy":"value","retries":{"warning":2},"delay":200,
           "messages":{"failed":"Check failed","pending":"Still checking","confirm":"Acknowledge first","required":"Review first"}}
        """.trimIndent()))
        val metadata = WindowMetadata(namespace = "Fixture",
            actions = ActionsDef("""
                (() => {
                  const api = context => context.handlers.window;
                  const request = ({form}) => form.value ? {value:form.value.trim()} : null;
                  const result = ({response}) => response.data;
                  const validate = ({context}) => api(context).validateConfiguredField({context,key:context.identity.dataSourceRef});
                  const writer = ({context}) => {
                    const error=validate({context}); if(error) throw Error(error);
                    const draft=context.signals.form.peek();
                    const result=api(context).outputConfiguredField({context,key:context.identity.dataSourceRef,record:Number(draft.id),source:draft.value});
                    return {id:draft.id,fallback:result===undefined?'absent':result};
                  };
                  return {request,result,validate,writer};
                })()
            """.trimIndent()),
            dialogs = listOf(DialogDef(id = "warning", dataSourceRef = "warningRows", fetchOnOpen = false)),
            dataSources = listOf("create", "edit", "reader", "warningRows", "writer")
                .associateWith { ref -> DataSourceDef(autoFetch = false, service = reader.takeIf { ref == "reader" }) },
            resourceModels = mapOf("fieldVerification" to ResourceModelDef("fieldVerification",
                fields = mapOf("create" to descriptor("create"), "edit" to descriptor("edit")))))
        return runtime.windowContext(runtime.openWindowInline("fixture", metadata = metadata).windowId)
    }
}
