package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import androidx.test.platform.app.InstrumentationRegistry
import com.viant.forgeandroid.runtime.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** Synthetic role, membership, and row reads through the mounted table and real JavaScript sandbox. */
class DialogLinkTest {
    @get:Rule val compose = createComposeRule()

    @Test fun phoneDialog() = exercise("phone")
    @Test fun wideDialog() = exercise("tablet")
    @Test fun hiddenRoleMakesNoRequests() = exercise("phone", permitted = false)
    @Test fun wrongMemberStopsBeforeTableLoad() = exercise("tablet", member = 9)

    private fun exercise(form: String, permitted: Boolean = true, member: Int = 7) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        ActionHookRuntime.initialize(instrumentation.targetContext)
        val definition = instrumentation.context.assets.open("dialog-links.json").bufferedReader().use { it.readText() }
        val metadata = JsonUtil.json.decodeFromString<WindowMetadata>(definition)
        val roles = if (permitted) listOf("librarian") else emptyList()
        val actor = JsonUtil.anyToElement(mapOf("account" to mapOf("id" to 7), "principal" to mapOf("roles" to roles))).jsonObject
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext("android", form, "app"))
            val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
            runtime.registerDataSourceLoader { request ->
                calls.add(request)
                val row = when (request.dataSourceRef) {
                    "membership" -> mapOf("id" to member)
                    "books" -> mapOf("id" to 19, "title" to "Tides", "author" to "R.")
                    "detail" -> mapOf("id" to 19, "title" to "High tide")
                    else -> error("Unexpected writer or reader")
                }
                ForgeRuntime.DataSourceFetchResult(rows = listOf(row))
            }
            val id = runtime.openWindowInline("shelf", metadata = metadata.copy(authorizationSnapshot = actor)).windowId
            val window = runtime.windowContext(id)
            val density = if (form == "tablet") Density(1f) else Density(2f)
            compose.setContent {
                CompositionLocalProvider(LocalDensity provides density) {
                    MaterialTheme { WindowContentView(runtime, id, "shelf", showWindowHeader = false) }
                }
            }
            compose.waitUntil(15000) { window.peekWindowForm()["branch"] == 7L }
            if (!permitted) {
                compose.waitForIdle()
                assertEquals(0, calls.size)
                compose.onNodeWithText("Tides").assertDoesNotExist()
                return
            }
            val membership = window.context("membership")
            compose.waitUntil(15000) { membership.control.peek().resolved }
            compose.waitForIdle()
            assertEquals(mapOf("branch" to 7L), calls.first().resolvedInputs)
            if (member != 7) {
                compose.onNodeWithText("Tides").assertDoesNotExist()
                assertEquals(listOf("membership"), calls.map { it.dataSourceRef })
                return
            }
            compose.waitUntil(15000) { compose.onAllNodesWithText("Tides").fetchSemanticsNodes().isNotEmpty() }
            // The default selection policy may already have selected the first row.
            val before = compose.runOnIdle { window.context("books").peekSelection() }
            compose.onNodeWithText("Tides").assertIsDisplayed().assertHasClickAction().performClick()
            val draft = window.context("draft")
            val signal = window.dialogSignal("inspectBook")
            compose.waitUntil(15000) { signal.peek().open && !signal.peek().initializing }
            compose.onNodeWithText("Book details").assertExists()
            compose.runOnIdle {
                assertEquals("High tide", draft.peekForm()["message"])
                assertEquals(listOf("membership", "books", "detail"), calls.map { it.dataSourceRef })
                assertEquals(mapOf("book" to 19L), calls.last().resolvedInputs)
                assertEquals(true, calls.last().bypassCache)
                assertEquals(before, window.context("books").peekSelection())
            }
            compose.onNodeWithText("Close").performClick()
            compose.waitUntil(3000) { !signal.peek().open }
            compose.runOnIdle { assertEquals(3, calls.size) }
        } finally { scope.cancel() }
    }
}
