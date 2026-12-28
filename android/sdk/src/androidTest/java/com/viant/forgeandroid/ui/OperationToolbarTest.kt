package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.viant.forgeandroid.runtime.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** Exercise the actual container, popup, native JS engine and registered loader. */
class OperationToolbarTest {
    @get:Rule val compose = createComposeRule()

    @Test fun groupedActionsFollowRoleSelectionAndNestedGuards() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        ActionHookRuntime.initialize(instrumentation.targetContext)
        val definition = instrumentation.context.assets.open("operations.json").bufferedReader().use { it.readText() }
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), definition)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", "phone", "app"))
            val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
            val rows = (1L..3L).map { mapOf("id" to it, "name" to "Book $it") }
            runtime.registerDataSourceLoader {
                calls.add(it)
                ForgeRuntime.DataSourceFetchResult(rows = rows)
            }
            val id = runtime.openWindowInline("shelf", metadata = metadata).windowId
            val window = runtime.windowContext(id)
            val source = window.context("books")
            runtime.setWindowFormValues(id, mapOf("branchId" to 7L, "phrase" to "  dune  ", "locked" to true))
            source.collection.set(rows)
            source.input.set(InputState(page = 3))
            compose.setContent { MaterialTheme { WindowContentView(runtime, id, "shelf", showWindowHeader = false) } }
            compose.onNodeWithText("Inspect").performClick()
            compose.waitUntil(10000) { window.peekWindowForm()["inspected"] == true }
            compose.onNodeWithText("Tools").performClick()
            compose.onNodeWithText("Mark books").assertDoesNotExist()
            compose.runOnIdle { runtime.updatePreviewPrincipal(id, setOf("librarian"), emptySet()) }
            compose.onNodeWithText("Mark books").assertIsNotEnabled()
            compose.runOnIdle { source.setSelection(SelectionState(selection = rows)) }
            compose.onNodeWithText("Mark books").assertIsNotEnabled()
            compose.runOnIdle { source.setSelection(SelectionState(selection = rows.take(2))) }
            compose.onNodeWithText("Mark books").assertIsEnabled().performClick()
            compose.waitUntil(10000) { window.peekWindowForm()["marked"] == listOf(1L, 2L) }
            compose.onNodeWithText("Tools").performClick()
            compose.onNodeWithText("Browse").performClick()
            compose.onNodeWithText("Search again").assertIsNotEnabled()
            compose.runOnIdle {
                assertEquals(0, calls.size)
                runtime.setWindowFormValues(id, mapOf("locked" to false))
            }
            compose.onNodeWithText("Search again").assertIsEnabled().performClick()
            compose.waitUntil(10000) { calls.isNotEmpty() && !source.input.peek().fetch }
            compose.runOnIdle {
                val request = calls.single()
                assertEquals("books", request.dataSourceRef)
                assertEquals(true, request.bypassCache)
                assertEquals(1, request.input.page)
                assertEquals(mapOf("branch" to 7L, "query" to "dune", "offset" to 0, "limit" to 25), request.resolvedInputs)
            }
        } finally {
            scope.cancel()
        }
    }

    @Test fun guardEventsReevaluateWhileTheSubmenuIsOpen() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val leaf = ToolbarItemDef(id = "copy", label = "Duplicate", on = listOf(
                ExecutionDef("onReadonly", "dataSource.noSelection"), ExecutionDef("onClick", "duplicate")))
            val branch = ToolbarItemDef(id = "tools", label = "Edit", menuItems = listOf(leaf),
                on = listOf(ExecutionDef("onVisible", "canEdit")))
            val menu = OperationMenuDef(label = "More", menuItems = listOf(branch))
            val container = ContainerDef(id = "items", dataSourceRef = "records", fetchData = false,
                table = TableDef(operationToolbar = OperationToolbarDef(menu = menu)),
                editableCollection = EditableCollectionSpec(dataSourceRef = "records"))
            val metadata = WindowMetadata(dataSources = mapOf("records" to DataSourceDef(autoFetch = false)))
            val id = runtime.openWindowInline("inventory", metadata = metadata).windowId
            val window = runtime.windowContext(id)
            val source = window.context("records")
            var commands = 0
            var guardCalls = 0
            runtime.registerHandler("duplicate") { commands++; true }
            runtime.registerHandler("canEdit") {
                guardCalls++
                val principal = window.metadata.peek()!!.authorizationSnapshot["principal"]?.jsonObject
                principal?.get("roles")?.jsonArray?.contains(JsonPrimitive("editor")) == true
            }
            compose.setContent { MaterialTheme { ContainerRenderer(runtime, window, container) } }
            compose.onNodeWithText("More").performClick()
            compose.onNodeWithText("Edit").assertDoesNotExist()
            compose.runOnIdle { runtime.updatePreviewPrincipal(id, setOf("editor"), emptySet()) }
            compose.onNodeWithText("Edit").performClick()
            compose.onNodeWithText("Duplicate").assertIsNotEnabled()
            compose.runOnIdle { source.setSelection(SelectionState(selected = mapOf("id" to 1))) }
            compose.onNodeWithText("Duplicate").assertIsEnabled()
            val settled = compose.runOnIdle { guardCalls }
            compose.runOnIdle { source.setSelection(SelectionState(selected = mapOf("id" to 1))) }
            compose.runOnIdle {
                assertEquals(settled, guardCalls)
                runtime.updatePreviewPrincipal(id, emptySet(), emptySet())
            }
            compose.onNodeWithText("Duplicate").assertDoesNotExist()
            compose.runOnIdle { assertEquals(0, commands) }
        } finally {
            scope.cancel()
        }
    }
}
