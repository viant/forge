package com.viant.forgeandroid.ui

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import com.viant.forgeandroid.runtime.*
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

class OperationToolbarBindingTest {
    private val fixture = JsonUtil.json.decodeFromString<WindowMetadata>(
        File("../../testdata/table-source-binding/operations.json").readText())
    private val container = fixture.view!!.content!!.containers.single()
    private val spec = container.editableCollection!!
    private val toolbar = container.table!!.operationToolbar!!
    private val layout = OperationToolbarLayout(spec, toolbar, null)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val id = runtime.openWindowInline("shelf", metadata = fixture).windowId
    private val source = runtime.windowContext(id).context("books")
    private val window = source.window
    private val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
    private val old = ActionHookRuntime.testScriptEvaluator

    @BeforeTest fun prepare() {
        ActionHookRuntime.testScriptEvaluator = { script ->
            val engine = QuickJs.create(Dispatchers.Default)
            try { engine.evaluate<String>(script) } finally { engine.close() }
        }
        runtime.registerDataSourceLoader {
            calls.add(it)
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 4L)))
        }
    }

    @AfterTest fun close() {
        scope.cancel()
        ActionHookRuntime.testScriptEvaluator = old
    }

    private fun inputs() = EditableOperationInputs(
        source.metrics.peek(), source.form.peek(), window.peekWindowForm(), source.collection.peek(),
        window.metadata.peek()!!.authorizationSnapshot.mapValues { JsonUtil.elementToAny(it.value) },
        source.input.peek(), source.selection.peek(), source.dataSourceRef,
        layout.stores.predicateSignals(window, source.dataSourceRef).mapValues { it.value.value }
    )

    @Test fun groupingKeepsOnlyRecognizedReferencesAndRetainsOthersInline() {
        assertEquals("inspect", layout.primary?.id)
        assertEquals("mark", layout.grouped.single().id)
        assertEquals("Tools", layout.menu?.label)
        assertTrue(layout.inline.isEmpty())
        val changed = OperationToolbarLayout(spec, toolbar.copy(primary = "missing",
            menu = toolbar.menu!!.copy(operations = listOf("missing", "mark"))), null)
        assertNull(changed.primary)
        assertEquals("mark", changed.grouped.single().id)
        assertEquals("inspect", changed.inline.single().id)
        assertEquals(spec.operations, OperationToolbarLayout(spec, null, null).inline)
        assertNotNull(OperationToolbarLayout(spec.copy(operations = emptyList()), toolbar, null).menu)
    }

    @Test fun roleAndSelectionBoundGroupedActionsUseTheLiveSelectionEnvelope() = runBlocking {
        val op = layout.grouped.single()
        val rows = (1..3).map { mapOf("id" to it) }
        assertFalse(inputs().allows(op.visibleWhen))
        runtime.updatePreviewPrincipal(id, setOf("librarian"), emptySet())
        assertTrue(inputs().allows(op.visibleWhen))
        for (count in 0..3) {
            val selected = rows.take(count)
            source.setSelection(SelectionState(selection = selected))
            assertEquals(count !in 1..2, inputs().disabled(op, spec, selected))
        }
        source.setSelection(SelectionState(selection = rows.take(2)))
        invokeEditableOperation(runtime, source, op, source.selection.peek().selection, toolbar = true)!!.join()
        assertEquals(listOf(1L, 2L), window.peekWindowForm()["marked"])
        runtime.updatePreviewPrincipal(id, emptySet(), emptySet())
        assertFalse(inputs().allows(op.visibleWhen))
        invokeEditableOperation(runtime, source, layout.primary!!, emptyList(), toolbar = true)!!.join()
        assertEquals(true, window.peekWindowForm()["inspected"])
        assertTrue(calls.isEmpty())
    }

    @Test fun nestedSearchUsesOneScopedReadAndMenuSelectionGuards() = runBlocking {
        runtime.setWindowFormValues(id, mapOf("branchId" to 7L, "phrase" to "  dune  ", "locked" to true))
        source.input.set(InputState(page = 3))
        val branch = layout.menu!!.resolvedMenuItems(window.peekWindowForm()).single()
        assertTrue(branch.hasMenuItems)
        val leaf = branch.resolvedMenuItems(window.peekWindowForm()).single()
        assertTrue(leaf.toolbarDisabled(false) { inputs().allows(it) })
        assertTrue(activateToolbarEntry(runtime, source, branch).isEmpty())
        assertTrue(calls.isEmpty())
        runtime.setWindowFormValues(id, mapOf("locked" to false))
        assertTrue(leaf.toolbarVisible { inputs().allows(it) })
        assertFalse(leaf.toolbarDisabled(false) { inputs().allows(it) })
        for (item in listOf(leaf.copy(requiresSelection = true), leaf.copy(enableWhenSelection = true))) {
            assertTrue(item.toolbarDisabled(false) { inputs().allows(it) })
            assertFalse(item.toolbarDisabled(true) { inputs().allows(it) })
        }
        withTimeout(5000) { activateToolbarEntry(runtime, source, leaf).single().join() }
        val call = calls.single()
        assertEquals(mapOf<String, Any?>("branch" to 7L, "query" to "dune", "offset" to 0, "limit" to 25), call.resolvedInputs)
        assertTrue(call.bypassCache)
        assertEquals(1, call.input.page)
    }

    @Test fun missingAndFailedGuardsNeverGrantAccess() = runBlocking {
        suspend fun check(event: String, handler: String) =
            evaluateMenuGuard(runtime, source, ToolbarItemDef(on = listOf(ExecutionDef(event, handler))))
        runtime.registerHandler("unsupported") { null }
        runtime.registerHandler("throws") { error("unavailable") }
        runtime.registerHandler("cancel") { throw CancellationException("superseded") }
        for (handler in listOf("absent", "unsupported")) {
            assertEquals(MenuGuard.Hidden, check("onVisible", handler))
            assertEquals(MenuGuard.ReadOnly, check("onReadonly", handler))
        }
        assertEquals(MenuGuard.Hidden, check("onVisible", "throws"))
        assertEquals(MenuGuard.Hidden, check("onReadonly", "throws"))
        assertFailsWith<CancellationException> { check("onVisible", "cancel") }
        assertEquals(MenuGuard.ReadOnly, check("onReadonly", "dataSource.noSelection"))
        source.setSelection(SelectionState(selection = listOf(mapOf("id" to 1L))))
        assertEquals(MenuGuard.Enabled, check("onReadonly", "dataSource.noSelection"))
        assertTrue(calls.isEmpty())
    }
}
