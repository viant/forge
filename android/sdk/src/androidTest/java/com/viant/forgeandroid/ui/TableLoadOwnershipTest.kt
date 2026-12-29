package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class TableLoadOwnershipTest {
    @get:Rule
    val compose = createComposeRule()
    private val scope = CoroutineScope(Dispatchers.Main)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val window = runtime.windowContext("table-load-test")
    private val calls = AtomicInteger()
    private val rows = listOf(mapOf<String, Any?>("name" to "Loaded row"))
    private val table = TableDef(columns = listOf(ColumnDef(id = "name", name = "Name")))
    private fun setup() {
        window.metadata.set(WindowMetadata(dataSources = mapOf("items" to DataSourceDef())))
        runtime.registerDataSourceLoader { calls.incrementAndGet(); ForgeRuntime.DataSourceFetchResult(rows = rows) }
    }
    private fun waitForCount(n: Int) {
        compose.waitUntil(5000) { calls.get() >= n }
        compose.waitForIdle()
    }
    @After
    fun cleanup() {
        scope.cancel()
    }

    @Test fun containerOwnsColdEntryAndExplicitRefresh() {
        setup()
        compose.setContent {
            MaterialTheme {
                ContainerRenderer(runtime, window, ContainerDef(id = "table", dataSourceRef = "items", table = table))
            }
        }
        waitForCount(1)
        compose.onNodeWithText("Loaded row").assertExists()
        compose.runOnIdle {
            assertEquals(1, calls.get())
            window.context("items").fetchCollection()
        }
        waitForCount(2)
        compose.runOnIdle { assertEquals(2, calls.get()) }
    }

    @Test fun scrollContainerOwnsColdEntry() {
        setup()
        compose.setContent {
            MaterialTheme {
                ContainerRenderer(runtime, window, ContainerDef(id = "table", dataSourceRef = "items", table = table, scrollMode = "self"))
            }
        }
        waitForCount(1)
        compose.onNodeWithText("Loaded row").assertExists()
        compose.runOnIdle { assertEquals(1, calls.get()) }
    }

    @Test fun boundaryOwnsFetchWhenChildIsPassive() {
        setup()
        val child = ContainerDef(id = "child", dataSourceRef = "items", table = table, fetchData = false)
        val parent = ContainerDef(id = "parent", dataStateBoundary = DataStateBoundarySpec(dataSourceRefs = listOf("items")), containers = listOf(child))
        compose.setContent {
            MaterialTheme { ContainerRenderer(runtime, window, parent) }
        }
        waitForCount(1)
        compose.onNodeWithText("Loaded row").assertExists()
        compose.runOnIdle { assertEquals(1, calls.get()) }
    }

    @Test fun standaloneFetchesOnColdEntry() {
        setup()
        val context = window.context("items")
        compose.setContent {
            MaterialTheme { TableRenderer(runtime, context, table) }
        }
        waitForCount(1)
        compose.onNodeWithText("Loaded row").assertExists()
        compose.runOnIdle { assertEquals(1, calls.get()) }
    }

    @Test fun suppliedRowsAvoidAutomaticFetch() {
        setup()
        compose.setContent {
            MaterialTheme { TableRenderer(runtime, window.context("items"), table, rowsOverride = rows) }
        }
        compose.onNodeWithText("Loaded row").assertExists()
        compose.runOnIdle { assertEquals(0, calls.get()) }
    }
}
