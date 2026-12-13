package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.viant.forgeandroid.runtime.ActionDef
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.ContentDef
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.DialogDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.ItemDef
import com.viant.forgeandroid.runtime.ViewDef
import com.viant.forgeandroid.runtime.WindowMetadata
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class DialogContentScrollTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    @After
    fun stop() = scope.cancel()

    @Test
    fun longBodyScrollsWhileFooterStaysVisible() {
        val runtime = ForgeRuntime(emptyMap(), scope)
        val dialog = DialogDef(
            id = "details",
            title = "Details",
            dataSourceRef = "draft",
            fetchOnOpen = false,
            content = ContainerDef(
                id = "long-body",
                dataSourceRef = "draft",
                items = (1..60).map { index ->
                    ItemDef(id = "line-$index", type = "label", label = "Detail $index", value = JsonPrimitive("Sample"))
                }
            ),
            actions = listOf(ActionDef(id = "close", label = "Done", close = true))
        )
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            dialogs = listOf(dialog),
            dataSources = mapOf("draft" to DataSourceDef(autoFetch = false))
        )
        val state = runtime.openWindowInline("sample", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        runtime.openDialog(state.windowId, "details", emptyMap())
        compose.setContent { MaterialTheme { DialogRenderer(runtime, window, metadata.dialogs) } }

        val footer = compose.onNodeWithText("Done")
        val last = compose.onNodeWithText("Detail 60", substring = true)
        footer.assertIsDisplayed()
        val body = compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange), useUnmergedTree = true)
        val range = body.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        assertTrue(range.maxValue() > 0f)
        body.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, range.maxValue()) }
        compose.waitUntil(5000) { range.value() > 0f }
        last.assertIsDisplayed()
        footer.assertIsDisplayed().performClick()
        compose.waitUntil(5000) { !window.dialogSignal("details").peek().open }
    }
}
