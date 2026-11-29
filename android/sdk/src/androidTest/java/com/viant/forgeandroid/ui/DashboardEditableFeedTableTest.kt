package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.AnnotatedString
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.FeedPatchOperation
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.WindowMetadata
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class DashboardEditableFeedTableTest {
    @get:Rule
    val compose = createComposeRule()

    private val scope = CoroutineScope(Dispatchers.Main)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val window = runtime.windowContext("editable-table-test")
    private val operations = mutableListOf<FeedPatchOperation>()

    @After
    fun cancelScope() {
        scope.cancel()
    }

    @Test
    fun standardCardsHonorRemovalMetadataAndReactiveEditorConditions() {
        verifyEditableTable(ForgePresentationDensity.Standard)
    }

    @Test
    fun compactTableHonorsRemovalMetadataAndReactiveEditorConditions() {
        verifyEditableTable(ForgePresentationDensity.Compact)
    }

    private fun verifyEditableTable(density: ForgePresentationDensity) {
        val container = mutableStateOf(
            JsonUtil.json.decodeFromString<ContainerDef>(
                """
                {
                  "kind":"dashboard.editableTable", "dataSourceRef":"items",
                  "allowRemove":false, "removeRowLabel":"Remove item",
                  "columns":[
                    {"id":"name","label":"Name","editor":{"type":"text","disabledWhen":{"any":[
                      {"source":"row","field":"locked","equals":true},
                      {"source":"windowForm","field":"saving","equals":true}
                    ]}}},
                    {"id":"note","label":"Note","width":90}
                  ]
                }
                """.trimIndent()
            )
        )
        window.metadata.set(WindowMetadata(dataSources = mapOf("items" to DataSourceDef(autoFetch = false))))
        val collection = window.context("items").collection
        val first = mapOf("name" to "First", "note" to "Note one", "locked" to true)
        val second = mapOf("name" to "Second", "note" to "Note two", "locked" to false)
        collection.set(listOf(first, second))
        runtime.registerFeedPatchHandler { _, operation -> operations.add(operation) }

        compose.setContent {
            MaterialTheme {
                CompositionLocalProvider(LocalForgePresentationDensity provides density) {
                    DashboardRenderer(runtime, window, container.value)
                }
            }
        }

        val firstName = compose.onNode(editorWithValue("First"))
        val secondName = compose.onNode(editorWithValue("Second"))
        val firstNote = compose.onNode(editorWithValue("Note one"))
        val remove = if (density == ForgePresentationDensity.Compact) {
            compose.onNodeWithContentDescription("Remove item")
        } else {
            compose.onNodeWithText("Remove item")
        }
        remove.assertDoesNotExist()
        compose.onNodeWithText("Actions").assertDoesNotExist()
        firstName.assertIsNotEnabled()
        secondName.assertIsEnabled()
        firstNote.assertIsEnabled()

        val pendingEdit = secondName.fetchSemanticsNode().config[SemanticsActions.SetText].action!!
        compose.runOnIdle {
            window.windowFormSignal().set(mapOf("saving" to true))
            pendingEdit(AnnotatedString("Blocked"))
            assertEquals(emptyList<FeedPatchOperation>(), operations)
        }
        secondName.assertIsNotEnabled()
        firstNote.assertIsEnabled()

        compose.runOnIdle {
            window.windowFormSignal().set(emptyMap())
            collection.set(listOf(first, second + ("locked" to true)))
            pendingEdit(AnnotatedString("Still blocked"))
            assertEquals(emptyList<FeedPatchOperation>(), operations)
        }
        secondName.assertIsNotEnabled()

        compose.runOnIdle {
            window.windowFormSignal().set(emptyMap())
            collection.set(listOf(first + ("locked" to false)))
            container.value = container.value.copy(allowRemove = null)
        }
        firstName.assertIsEnabled().performTextReplacement("Updated")
        remove.assertIsEnabled().performClick()
        val pendingRemove = remove.fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        compose.runOnIdle { container.value = container.value.copy(allowRemove = false) }
        remove.assertDoesNotExist()
        compose.runOnIdle { pendingRemove() }
        compose.runOnIdle {
            assertEquals(
                listOf(
                    FeedPatchOperation("items", "replace", "/collection/0/name", "Updated"),
                    FeedPatchOperation("items", "remove", "/collection/0")
                ),
                operations
            )
        }
    }

    private fun editorWithValue(value: String): SemanticsMatcher =
        SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString(value))
}
