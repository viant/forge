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

/** The library fixture also exercises Web and iOS. No app or producer is needed. */
class TableFiltersTest {
    @get:Rule val compose = createComposeRule()

    @Test fun choicesReadOncePerSourceAndKeepQuickSearchAcrossApplyAndClear() {
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        fun asset(name: String) = assets.open(name).bufferedReader().use { it.readText() }
        val metadata = JsonUtil.json.decodeFromString<WindowMetadata>(asset("filters.json"))
        val pages = JsonUtil.json.parseToJsonElement(asset("filter-pages.json")).jsonArray
        val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", "phone", "app"))
            runtime.registerDataSourceLoader { req ->
                calls.add(req)
                val rows = if (req.dataSourceRef == "books") emptyList() else
                    pages[req.input.page!! - 1].jsonObject.getValue("rows").jsonArray.map {
                        JsonUtil.asStringMap(JsonUtil.elementToAny(it))
                    }
                ForgeRuntime.DataSourceFetchResult(rows = rows)
            }
            val id = runtime.openWindowInline("library", metadata = metadata).windowId
            val source = runtime.windowContext(id).context("books")
            source.input.set(InputState(filter = mapOf("Name" to "kept"), page = 4))
            compose.setContent { MaterialTheme { WindowContentView(runtime, id, "library", showWindowHeader = false) } }
            fun open() = compose.onNodeWithContentDescription("Filter inventory").performClick()
            fun click(text: String) {
                compose.waitUntil(5000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText(text).performClick()
            }
            open()
            compose.runOnIdle { assertEquals(0, calls.size) }
            click("Book")
            click("Estuary")
            click("Marsh")
            click("Back")
            click("Branch")
            click("West")
            compose.onNodeWithText("Old West").assertDoesNotExist()
            click("Apply")
            compose.waitUntil(5000) { calls.size >= 3 && !source.input.peek().fetch }
            compose.runOnIdle {
                assertEquals(listOf("catalog_choices", "catalog_choices", "books"), calls.map { it.dataSourceRef })
                assertEquals(listOf(0, 2), calls.take(2).map { it.resolvedInputs["skip"] })
                assertEquals(mapOf("BookId" to listOf(13L, 14L), "BranchId" to listOf(8L), "Name" to "kept"), calls.last().input.filter)
                assertEquals(1, calls.last().input.page)
            }
            open()
            click("Clear")
            compose.waitUntil(5000) { calls.size >= 4 && !source.input.peek().fetch }
            compose.runOnIdle {
                assertEquals(4, calls.size)
                assertEquals(mapOf("Name" to "kept"), calls.last().input.filter)
                assertEquals(1, calls.last().input.page)
            }
        } finally { scope.cancel() }
    }

    @Test fun backKeepsTheReadButDismissalAndActorChangesCancelIt() {
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        val metadata = assets.open("filters.json").bufferedReader().use {
            JsonUtil.json.decodeFromString<WindowMetadata>(it.readText())
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        val started = CopyOnWriteArrayList<String>()
        val cancelled = CopyOnWriteArrayList<String>()
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            runtime.registerDataSourceLoader {
                started.add(it.dataSourceRef)
                try { awaitCancellation() } finally { cancelled.add(it.dataSourceRef) }
            }
            val id = runtime.openWindowInline("library", metadata = metadata).windowId
            compose.setContent { MaterialTheme { WindowContentView(runtime, id, "library", showWindowHeader = false) } }
            fun start() {
                compose.onNodeWithContentDescription("Filter inventory").performClick()
                compose.onNodeWithText("Book").performClick()
                compose.onNodeWithText("Apply").assertIsNotEnabled()
            }
            start()
            compose.waitUntil(5000) { started.isNotEmpty() }
            compose.onNodeWithText("Back").performClick()
            compose.onNodeWithText("Branch").performClick()
            compose.runOnIdle { assertEquals(1, started.size) }
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
            compose.waitUntil(5000) { cancelled.size == 1 }
            start()
            compose.waitUntil(5000) { started.size == 2 }
            compose.runOnIdle { runtime.updatePreviewPrincipal(id, setOf("viewer"), emptySet()) }
            compose.waitUntil(5000) { cancelled.size == 2 }
            compose.onNodeWithText("Apply").assertDoesNotExist()
            assertEquals(listOf("catalog_choices", "catalog_choices"), started.toList())
        } finally { scope.cancel() }
    }
}
