package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.test.platform.app.InstrumentationRegistry
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** Synthetic directory with a hidden writer and a mode picker inside the table. */
class MappedTableSourceTest {
    @get:Rule val compose = createComposeRule()

    @Test fun switchingRebindsRowsAndRefreshToOneActiveReader() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", "phone", "app"))
            val requests = CopyOnWriteArrayList<String>()
            runtime.registerDataSourceLoader { request ->
                requests.add(request.dataSourceRef)
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("name" to "Row from ${request.dataSourceRef}")))
            }
            val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
                {"dataSource":{"writer":{"autoFetch":false},"allRows":{},"savedRows":{}},
                 "view":{"content":{"dataSourceRef":"allRows","containers":[
                  {"id":"command","className":"forge-container-hidden","dataSourceRef":"writer","fetchData":false},
                  {"id":"directory","dataSourceRefSelector":"mode","dataSourceRefs":{"saved":"savedRows","all":"allRows"},
                   "table":{"columns":[{"id":"name","field":"name","name":"Name"}],
                    "toolbar":{"items":[{"type":"select","id":"mode","label":"View","scope":"windowForm",
                     "visibleWhen":{"source":"authorization","field":"principal.roles","contains":"viewer"},
                     "disabledWhen":{"source":"windowForm","field":"locked","equals":true},
                     "options":[{"label":"All","value":"all"},{"label":"Saved","value":"saved"}]},
                     {"id":"renew","label":"Reload","icon":"refresh","hideLabel":true,"on":[{"event":"onClick","handler":"dataSource.fetchCollection"}]}]}}}]}}}
            """.trimIndent())
            val id = runtime.openWindowInline("directory", metadata = metadata).windowId
            compose.setContent { MaterialTheme { WindowContentView(runtime, id, "directory", showWindowHeader = false) } }
            fun awaitRow(source: String) {
                compose.waitUntil(5000) {
                    compose.onAllNodesWithText("Row from $source", substring = true).fetchSemanticsNodes().isNotEmpty()
                }
                compose.waitForIdle()
            }
            awaitRow("allRows")
            assertEquals(listOf("allRows"), requests.toList())
            compose.onNodeWithContentDescription("View").assertDoesNotExist()
            compose.runOnIdle {
                runtime.updatePreviewPrincipal(id, setOf("viewer"), emptySet())
                runtime.setWindowFormValues(id, mapOf("locked" to true))
            }
            compose.onNodeWithContentDescription("View").assertIsNotEnabled()
            compose.runOnIdle { runtime.setWindowFormValues(id, mapOf("locked" to false)) }
            compose.onNodeWithContentDescription("View").assertIsEnabled().performClick()
            compose.onNodeWithText("Saved").performClick()
            awaitRow("savedRows")
            compose.onNodeWithText("Row from allRows").assertDoesNotExist()
            compose.onNodeWithContentDescription("Reload").performClick()
            compose.waitUntil(5000) { requests.size >= 3 }
            compose.onNodeWithContentDescription("View").performClick()
            compose.onNodeWithText("All").performClick()
            awaitRow("allRows")
            assertEquals(listOf("allRows", "savedRows", "savedRows", "allRows"), requests.toList())
        } finally { scope.cancel() }
    }

    @Test fun explicitButtonsUseTheAndroidEngineAndOnlyTheInjectedWriter() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        ActionHookRuntime.initialize(instrumentation.targetContext)
        val definition = instrumentation.context.assets.open("user-actions.json").bufferedReader().use { it.readText() }
        val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), definition)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        val reads = CopyOnWriteArrayList<String>()
        val writes = CopyOnWriteArrayList<String>()
        val clipboard = object : ClipboardManager {
            override fun getText(): AnnotatedString? = error("Unexpected clipboard read")
            override fun setText(annotatedString: AnnotatedString) { writes.add(annotatedString.text) }
        }
        try {
            val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", "phone", "app"))
            runtime.registerDataSourceLoader { request ->
                reads.add(request.dataSourceRef)
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("label" to "Longer")))
            }
            val id = runtime.openWindowInline("noteBoard", metadata = metadata).windowId
            runtime.setWindowFormValues(id, mapOf("label" to "Short", "key" to 7))
            lateinit var view: android.view.View
            compose.setContent {
                view = LocalView.current
                CompositionLocalProvider(LocalClipboardManager provides clipboard) {
                    MaterialTheme { WindowContentView(runtime, id, "noteBoard", showWindowHeader = false) }
                }
            }
            compose.waitForIdle()
            compose.waitUntil(10000) { view.hasWindowFocus() }
            assertEquals(emptyList<String>(), writes.toList())
            compose.onNodeWithText("Copy label").performClick()
            compose.waitUntil(15000) { writes.size == 1 }
            assertEquals(listOf("Short"), writes.toList())
            assertEquals(emptyList<String>(), reads.toList())
            compose.onNodeWithText("Copy detail").performClick()
            compose.waitUntil(15000) { writes.size == 2 }
            assertEquals(listOf("details"), reads.toList())
            assertEquals(listOf("Short", "Longer"), writes.toList())
        } finally { scope.cancel() }
    }
}
