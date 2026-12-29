package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** Synthetic notes use the same permission source for a command and a user-initiated read. */
class ScopedPredicateTest {
    private val policy = JsonUtil.json.decodeFromString<DashboardConditionDef>("""{"all":[
        {"source":"authorization","field":"principal.roles","contains":"editor"},
        {"source":"authorization","field":"account.id","equals":7},
        {"source":"control","dataSourceRef":"membership","field":"loaded","equals":true},
        {"source":"control","dataSourceRef":"membership","field":"stale","notEquals":true},
        {"source":"control","dataSourceRef":"membership","field":"loading","notEquals":true},
        {"source":"control","dataSourceRef":"membership","field":"error","empty":true},
        {"source":"collection","dataSourceRef":"membership","field":"0.active","equals":true},
        {"source":"collection","dataSourceRef":"membership","field":"0.level","in":[1,2]}
    ]}""")
    private val fixture = JsonUtil.json.decodeFromString<WindowMetadata>(
        File("../../testdata/table-source-binding/user-actions.json").readText())
    private val metadata = fixture.copy(dataSources = fixture.dataSources + mapOf(
        "membership" to DataSourceDef(autoFetch = false), "save" to DataSourceDef(autoFetch = false)),
        authorizationSnapshot = JsonUtil.json.parseToJsonElement(
            """{"principal":{"roles":["editor"]},"account":{"id":7}}""").jsonObject)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val id = runtime.openWindowInline("notes", metadata = metadata).windowId
    private val window = runtime.windowContext(id)
    private val source = window.context("notes")
    private val member = window.context("membership")
    private val calls = CopyOnWriteArrayList<String>()
    private val ready = ControlState(resolved = true)
    private val invalid = listOf(ControlState(), ready.copy(loading = true), ready.copy(error = "Unavailable"))
    private val command = MutationCommandDef(commandId = "submit", dataSourceRef = "save", validateWhen = policy)

    @BeforeTest fun setup() {
        member.collection.set(listOf(mapOf("active" to true,"level" to 1)))
        source.control.set(ready)
        source.metrics.set(mapOf("loaded" to true))
        source.collection.set(listOf(mapOf("active" to true,"level" to 1)))
        runtime.registerDataSourceLoader {
            calls.add(it.dataSourceRef)
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1)))
        }
    }

    @AfterTest fun stop() { scope.cancel() }

    @Test fun commandChecksOnlyDeclaredSignalsAtEachAdmission() = runBlocking {
        window.metadata.set(metadata.copy(actions = null))
        suspend fun submit() = runtime.mutationCommands.execute(runtime, window, source, command)
        for (state in invalid) {
            member.control.set(state)
            assertFalse(submit().accepted)
        }
        member.control.set(ready)
        val actual = window.metadata.peek()!!
        window.metadata.set(actual.copy(dataSources = actual.dataSources - "membership"))
        assertFalse(submit().accepted)
        window.metadata.set(actual)
        member.collection.set(emptyList())
        assertFalse(submit().accepted)
        member.collection.set(listOf(mapOf("active" to true,"level" to 1)))
        runtime.updatePreviewPrincipal(id, emptySet(), emptySet())
        assertFalse(submit().accepted)
        window.metadata.set(actual.copy(authorizationSnapshot = actual.authorizationSnapshot +
            ("account" to buildJsonObject { put("id", 8) })))
        assertFalse(submit().accepted)
        assertTrue(calls.isEmpty())
        window.metadata.set(actual)
        submit().let { assertEquals("succeeded", it.status, it.error) }
        val late = runtime.mutationCommands.execute(runtime, window, source, command.copy(confirm = "Submit?")) {
            member.control.set(ready.copy(loading = true))
            true
        }
        assertFalse(late.accepted)
        assertEquals(listOf("save"), calls.toList())
        member.control.set(ready)
        submit().let { assertEquals("succeeded", it.status, it.error) }
        assertEquals(listOf("save","save"), calls.toList())
    }

    @Test fun liveButtonChecksTheGateBeforeReadAndBeforeSyntheticCopy() = runBlocking {
        val old = ActionHookRuntime.testScriptEvaluator
        val engine = QuickJs.create(Dispatchers.Default)
        ActionHookRuntime.testScriptEvaluator = { engine.evaluate<String>(it) }
        try {
            runtime.setWindowFormValues(id, mapOf("key" to 9))
            val button = metadata.view!!.content!!.containers.single().items.last().copy(visibleWhen = policy)
            var copied = 0
            var duringRead: () -> Unit = { member.control.set(ready.copy(error = "Unavailable")) }
            runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                duringRead()
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("label" to "fixture")))
            }
            suspend fun click() {
                val before = scope.coroutineContext[Job]!!.children.toSet()
                val grant = UserClipboardWrite(runtime, source, Dispatchers.Unconfined, { true }) { copied++ }
                runtime.activateItemButton(button, source, grant)
                withTimeout(5000) { (scope.coroutineContext[Job]!!.children.toSet() - before).joinAll() }
            }
            for (state in invalid) { member.control.set(state); click() }
            member.control.set(ready)
            runtime.updatePreviewPrincipal(id, emptySet(), emptySet())
            click()
            assertTrue(calls.isEmpty())
            runtime.updatePreviewPrincipal(id, setOf("editor"), emptySet())
            click()
            assertEquals(listOf("details"), calls.toList())
            assertEquals(0, copied)
            member.control.set(ready)
            val rows = member.collection.peek()
            duringRead = {
                member.control.set(ControlState(loading = true))
                member.control.set(ready)
            }
            click()
            duringRead = {
                member.collection.set(emptyList())
                member.collection.set(rows)
            }
            click()
            duringRead = { member.collection.set(listOf(rows.single() + ("level" to 2))) }
            click()
            assertEquals(0, copied)
            member.collection.set(rows)
            duringRead = {
                member.control.set(ready.copy())
                member.collection.set(listOf(rows.single().toMap()))
            }
            click()
            assertEquals(1, copied)
            duringRead = {
                member.control.set(ready.copy(requestId = "other"))
                member.collection.set(listOf(rows.single() + ("description" to "Unrelated edit")))
            }
            click()
            assertEquals(2, copied)
            assertEquals(List(6) { "details" }, calls.toList())
        } finally {
            ActionHookRuntime.testScriptEvaluator = old
            engine.close()
        }
    }
}
