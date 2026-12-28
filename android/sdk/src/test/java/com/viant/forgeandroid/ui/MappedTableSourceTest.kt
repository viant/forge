package com.viant.forgeandroid.ui

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.*

/** Independently authored list with two readers and a hidden command before the table. */
class MappedTableSourceTest {
    private val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
        {"namespace":"Directory","dataSource":{"writer":{"autoFetch":false},"allRows":{},"savedRows":{}},
         "view":{"content":{"dataSourceRef":"allRows","containers":[
          {"id":"command","className":"forge-container-hidden","dataSourceRef":"writer","fetchData":false},
          {"id":"table","dataSourceRefSelector":"mode","dataSourceRefSource":"windowForm",
           "dataSourceRefs":{"all":"allRows","saved":"savedRows","bad":"missing"},
           "table":{"toolbar":{"items":[{"type":"select","id":"mode","scope":"windowForm",
             "visibleWhen":{"source":"authorization","field":"principal.roles","contains":"viewer"},
             "disabledWhen":{"source":"windowForm","field":"locked","equals":true},
             "options":[{"label":"All","value":"all"},{"label":"Saved","value":"saved"}],
             "on":[{"event":"onChange","handler":"Directory.changed"}]}]}}}
         ]}}}
    """.trimIndent())
    private val table = metadata.view!!.content!!.containers.last()

    @Test fun declaredDefaultsSurviveTargetResolutionAndNeverInferACommand() {
        val view = metadata.view!!
        val content = view.content!!
        assertEquals("allRows", windowDefaultDataSourceRef(metadata))
        assertEquals("savedRows", windowDefaultDataSourceRef(metadata.copy(view = view.copy(dataSourceRef = "savedRows"))))
        val noRoot = view.copy(content = content.copy(dataSourceRef = null))
        assertNull(windowDefaultDataSourceRef(metadata.copy(view = noRoot)))
        assertNull(windowDefaultDataSourceRef(metadata.copy(view = noRoot, dataSources = mapOf("writer" to DataSourceDef()))))
        val nested = noRoot.copy(content = ContentDef(containers = listOf(
            content.containers.first(), ContainerDef(id = "section", containers = listOf(table)))))
        assertNull(windowDefaultDataSourceRef(metadata.copy(view = nested)))
        fun resolve(mode: String?) = resolveTableDataSourceRef(table, "allRows", mapOf("mode" to mode), metadata.dataSources.keys)
        assertEquals("allRows", resolve(null))
        assertEquals("allRows", resolve("unknown"))
        assertEquals("savedRows", resolve("saved"))
        assertNull(resolve("bad"))
        assertNull(resolveTableDataSourceRef(table, "", emptyMap(), setOf("writer")))
        val alias = JsonUtil.json.decodeFromString(ContainerDef.serializer(),
            """{"table":{},"dataSourceSelector":"parameters.bucket","dataSourceRefs":{"0":" initial ","1":"next"}}""")
        val input = mapOf("parameters" to mapOf("bucket" to 0))
        val sources = setOf("initial", "fallback")
        assertEquals("initial", resolveTableDataSourceRef(alias, "fallback", input, sources))
        assertEquals("fallback", resolveTableDataSourceRef(alias.copy(table = null), "fallback", input, sources))
    }

    @Test fun unrelatedReferenceArraysAndStaticSiblingKeepTheirOriginalBehavior() {
        val unrelated = JsonUtil.json.decodeFromString(ContainerDef.serializer(),
            """{"id":"layout","dataSourceRefs":["east","west"]}""")
        assertNull(unrelated.tableSelector)
        val static = table.copy(dataSourceRefSelector = null)
        assertEquals("legacy", windowContainerDataSourceRef(unrelated, "declared", "legacy"))
        assertEquals("declared", windowContainerDataSourceRef(static, "declared", "legacy"))
        assertNull(windowContainerDataSourceRef(static, null, "legacy"))
        assertNull(resolveTableDataSourceRef(static, "", emptyMap(), setOf("command", "reader")))
        assertEquals("single", resolveTableDataSourceRef(static, "", emptyMap(), setOf("single")))
        assertEquals("direct", windowContainerDataSourceRef(static.copy(dataSourceRef = "direct"), "declared", "legacy"))
        assertEquals("declared", windowContainerDataSourceRef(table, "declared", "legacy"))
        assertNull(windowContainerDataSourceRef(table, null, "legacy"))
        assertEquals("direct", windowContainerDataSourceRef(table.copy(dataSourceRef = "direct"), "declared", "legacy"))
        val parent = ContainerDef(dataSourceRef = "parent", containers = listOf(table))
        assertEquals("parent", windowContainerDataSourceRef(parent, "declared", "legacy"))
        assertEquals("parent", resolveTableDataSourceRef(table, "parent", emptyMap(), setOf("parent","legacy")))
        for (field in listOf("dataSourceRef", "ref")) {
            val window = WindowDef(titleBinding = buildJsonObject { put(field, "titleRows") })
            assertEquals("titleRows", windowDefaultDataSourceRef(WindowMetadata(window = window)))
            assertEquals("allRows", windowDefaultDataSourceRef(metadata.copy(window = window)))
        }
    }

    @Test fun nestedStationSelectorUsesOnlyItsDeclaredReaders() = runBlocking {
        val raw = JsonUtil.json.parseToJsonElement(File("../../testdata/table-source-binding/window.json").readText())
        val weather = JsonUtil.json.decodeFromJsonElement<WindowMetadata>(normalizeWindowMetadataJson(raw))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val calls = CopyOnWriteArrayList<String>()
            runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("temperature" to 12)))
            }
            val window = runtime.windowContext(runtime.openWindowInline(weather.windowKey!!,metadata = weather).windowId)
            val selected = window.metadata.peek()!!
            val container = selected.view!!.content!!.containers.single { it.id == "readings" }
            val fallback = windowContainerDataSourceRef(container, windowDefaultDataSourceRef(selected), "dispatchAlert")!!
            for (interval in listOf("observed","predicted","unmapped")) {
                runtime.setWindowFormValues(window.windowId, mapOf("display" to mapOf("interval" to interval)))
                val ref = assertNotNull(resolveTableDataSourceRef(container, fallback, window.peekWindowForm(), selected.dataSources.keys))
                withTimeout(3000) { window.context(ref).fetchSelectedCollection() }
            }
            assertEquals(listOf("measurements","outlook","measurements"), calls.toList())
            assertNull(runtime.registeredSource(window.windowId, "dispatchAlert"))
        } finally { scope.cancel() }
    }

    @Test fun selectedReaderOwnsTheRequestAndWindowFormOnChangeObservesItsNewValue() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val previous = ActionHookRuntime.testScriptEvaluator
        val calls = CopyOnWriteArrayList<String>()
        try {
            ActionHookRuntime.testScriptEvaluator = { script ->
                val js = QuickJs.create(Dispatchers.Default)
                try { js.evaluate<String>(script) } finally { js.close() }
            }
            val code = """({changed: ({context,event,target,field,value}) => {
               const mode = event?.target?.value || 'all';
               const stored = context.signals.windowForm.peek();
               if (stored[field] !== mode || value !== mode || target.value !== mode) throw Error('change mismatch');
               context.signals.windowForm.value = {...stored, observed:mode}; return true;
            }})"""
            for (form in listOf("phone", "tablet")) {
                calls.clear()
                val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", form, "app"))
                runtime.registerDataSourceLoader { request ->
                    calls.add(request.dataSourceRef)
                    ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("name" to request.dataSourceRef)))
                }
                val window = runtime.windowContext(runtime.openWindowInline("items", metadata = metadata.copy(actions = ActionsDef(code))).windowId)
                val resolved = window.metadata.peek()!!
                val container = resolved.view!!.content!!.containers.last()
                val item = container.table!!.toolbar!!.items.single()
                fun selected(): DataSourceContext = window.context(resolveTableDataSourceRef(
                    container, windowDefaultDataSourceRef(resolved)!!, window.peekWindowForm(), resolved.dataSources.keys)!!)
                fun visible() = evaluateDashboardCondition(item.visibleWhen, authorization =
                    window.metadata.peek()!!.authorizationSnapshot.mapValues { JsonUtil.elementToAny(it.value) })
                fun disabled() = evaluateDashboardCondition(item.disabledWhen, windowForm = window.peekWindowForm())
                assertFalse(visible())
                runtime.updatePreviewPrincipal(window.windowId, setOf("viewer"), emptySet())
                assertTrue(visible())
                runtime.setWindowFormValues(window.windowId, mapOf("locked" to true))
                assertTrue(disabled())
                runtime.setWindowFormValues(window.windowId, mapOf("locked" to false))
                assertFalse(disabled())
                withTimeout(3000) { selected().fetchSelectedCollection() }
                for (next in listOf("saved","all")) {
                    commitToolbarSelect(runtime, selected(), item, toolbarBindingField(item), next)
                    withTimeout(3000) { window.windowFormSignal().flow.first { it["observed"] == next } }
                    withTimeout(3000) { selected().fetchSelectedCollection() }
                }
                runtime.updatePreviewPrincipal(window.windowId, emptySet(), emptySet())
                assertFalse(visible())
                val active = selected()
                active.fetchCollection()
                withTimeout(3000) { active.input.flow.first { !it.fetch } }
                assertEquals(listOf("allRows","savedRows","allRows","allRows"), calls.toList())
                assertEquals("allRows", active.collection.peek().single()["name"])
                // Script projection can attach the writer to expose its state. Never request it.
                runtime.registeredSource(window.windowId, "writer")?.let { writer ->
                    assertFalse(writer.input.peek().fetch)
                    assertFalse(writer.control.peek().resolved)
                    assertTrue(writer.collection.peek().isEmpty())
                }
            }
        } finally {
            ActionHookRuntime.testScriptEvaluator = previous
            scope.cancel()
        }
    }

    @Test fun switchCancelsOnlyTheSelectedReadAndAFailedReaderCanRetry() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val window = runtime.windowContext(runtime.openWindowInline("items", metadata = metadata).windowId)
            val old = window.context("allRows")
            val next = window.context("savedRows")
            val calls = CopyOnWriteArrayList<String>()
            val started = CompletableDeferred<Unit>()
            val released = CompletableDeferred<Unit>()
            val finished = CompletableDeferred<Unit>()
            runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                if (request.dataSourceRef == "allRows") {
                    started.complete(Unit)
                    withContext(NonCancellable) { released.await() }
                    finished.complete(Unit)
                } else if (calls.size == 2) error("Read denied")
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("name" to request.dataSourceRef)))
            }
            val pending = launch { old.fetchSelectedCollection() }
            withTimeout(3000) { started.await() }
            pending.cancelAndJoin()
            try {
                withTimeout(3000) { next.fetchSelectedCollection() }
                assertEquals("Read denied", next.control.peek().error)
                next.fetchCollection()
                withTimeout(3000) { next.input.flow.first { !it.fetch } }
                assertNull(next.control.peek().error)
                assertEquals("savedRows", next.collection.peek().single()["name"])
            } finally { released.complete(Unit) }
            withTimeout(3000) { finished.await() }
            assertFalse(old.control.peek().loading)
            assertTrue(old.collection.peek().isEmpty())
            assertEquals(listOf("allRows","savedRows","savedRows"), calls.toList())
        } finally { scope.cancel() }
    }

    @Test fun localAndSelectionPayloadsKeepTheirPreviousFields() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            runtime.registerDataSourceLoader { ForgeRuntime.DataSourceFetchResult() }
            val source = runtime.windowContext(runtime.openWindowInline("items", metadata = metadata).windowId).context("allRows")
            for ((binding, event) in listOf("form" to "onChange", "windowForm" to "onSelection")) {
                val received = CompletableDeferred<Map<String,Any?>>()
                runtime.registerHandler("capture") { received.complete(it.args) }
                val item = ToolbarItemDef(id = "kind", scope = binding, on = listOf(ExecutionDef(event, "capture")))
                commitToolbarSelect(runtime, source, item, "kind", 9)
                assertEquals(mapOf("item" to item, "field" to "kind", "value" to 9), withTimeout(2000) { received.await() })
            }
        } finally { scope.cancel() }
    }
}
