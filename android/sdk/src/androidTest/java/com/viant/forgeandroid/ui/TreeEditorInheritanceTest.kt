package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.DialogDef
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

class TreeEditorInheritanceTest {
    @get:Rule
    val compose = createComposeRule()
    private val scope = CoroutineScope(Dispatchers.Main)
    private val runtime = ForgeRuntime(emptyMap(), scope)

    @After
    fun cancelScope() = scope.cancel()

    @Test
    fun dialogEditsItsLiveDraftAndRetiresOldControls() {
        val window = runtime.windowContext("tree-selection")
        val dialog = JsonUtil.json.decodeFromString<DialogDef>(
            """
            {
              "id":"selection", "title":"Selection", "dataSourceRef":"draft", "fetchOnOpen":false,
              "content":{"treeEditor":{
                "selectionMode":"includeExclude",
                "selectionPolicy":{
                  "bindDraft":true, "inheritSelection":true,
                  "includeWhen":{"source":"row","field":"include","equals":true},
                  "excludeWhen":{"source":"row","field":"exclude","equals":true}
                }
              }}
            }
            """.trimIndent(),
        )
        window.metadata.set(WindowMetadata(
            dataSources = mapOf("draft" to DataSourceDef(autoFetch = false)),
            dialogs = listOf(dialog),
        ))
        val draft = window.context("draft")
        draft.collection.set(listOf(mapOf(
            "id" to "parent", "name" to "Parent", "include" to true, "exclude" to true,
            "children" to listOf(mapOf("id" to "child", "name" to "Child", "include" to true, "exclude" to true)),
        )))
        draft.setForm(mapOf("selectedIds" to listOf("parent"), "title" to "Original"))
        runtime.openDialog(window.windowId, "selection", emptyMap())
        compose.setContent { MaterialTheme { DialogRenderer(runtime, window, listOf(dialog)) } }

        compose.onNodeWithContentDescription("Include Child").assertIsOn().assertIsNotEnabled()
        compose.onNodeWithContentDescription("Exclude Child").assertIsEnabled().performClick()
        compose.runOnIdle {
            assertEquals(listOf("parent"), draft.peekForm()["selectedIds"])
            assertEquals(listOf("child"), draft.peekForm()["excludedIds"])
            draft.setFormField("title", "Edited elsewhere")
        }
        compose.onNodeWithText("Search").performTextInput("Parent")
        compose.onNodeWithContentDescription("Exclude Child").assertDoesNotExist()
        val excludeParent = compose.onNodeWithContentDescription("Exclude Parent")
        excludeParent.performClick()
        compose.runOnIdle {
            assertEquals(mapOf("title" to "Edited elsewhere", "selectedIds" to emptyList<String>(),
                "excludedIds" to emptyList<String>()), draft.peekForm())
        }
        excludeParent.performClick()
        compose.runOnIdle {
            assertEquals(listOf("parent"), draft.peekForm()["excludedIds"])
        }
        val staleClick = excludeParent.fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        compose.runOnIdle {
            runtime.closeDialogPublic(window.windowId, "selection")
            staleClick()
            assertEquals(listOf("parent"), draft.peekForm()["excludedIds"])
        }
    }

    @Test
    fun leafCategoryWritesOnlyLeavesAndLocksOtherBranchesAcrossSearch() {
        val window = runtime.windowContext("leaf-selection")
        val dialog = JsonUtil.json.decodeFromString<DialogDef>(
            """
            {
              "id":"leaf", "title":"Selection", "dataSourceRef":"draft", "fetchOnOpen":false,
              "content":{"treeEditor":{
                "defaultExpandedDepth":2,
                "selectionPolicy":{
                  "bindDraft":true,
                  "includeWhen":{"source":"row","field":"eligible","equals":true},
                  "leafSelection":{"exclusiveGroupField":"group","exclusiveBranchField":"branch"}
                }
              }}
            }
            """.trimIndent(),
        )
        fun leaf(id: String, name: String, group: String, branch: String, eligible: Boolean = true) =
            mapOf("id" to id, "name" to name, "group" to group, "branch" to branch, "eligible" to eligible)
        window.metadata.set(WindowMetadata(
            dataSources = mapOf("draft" to DataSourceDef(autoFetch = false)),
            dialogs = listOf(dialog),
        ))
        val draft = window.context("draft")
        draft.collection.set(listOf(
            mapOf("id" to "root", "name" to "Root", "children" to listOf(
                leaf("category", "Category A", "g", "a") + ("children" to listOf(
                    leaf("a1", "First", "g", "a"), leaf("a2", "Second", "g", "a"),
                    leaf("disabled", "Unavailable", "g", "a", eligible = false),
                )),
                leaf("b1", "Sibling branch", "g", "b"),
            )),
            leaf("c1", "Independent", "h", "b"),
            mapOf("id" to "empty-tier", "name" to "Empty branch", "eligible" to true, "children" to emptyList<Any>()),
        ))
        draft.setForm(mapOf("title" to "Original"))
        runtime.openDialog(window.windowId, "leaf", emptyMap())
        compose.setContent { MaterialTheme { DialogRenderer(runtime, window, listOf(dialog)) } }

        val search = compose.onNodeWithText("Search")
        search.performTextInput("Empty")
        compose.onNodeWithContentDescription("Include Empty branch").assertIsNotEnabled()
        search.performTextReplacement("Category")
        compose.onNodeWithContentDescription("Include First").assertDoesNotExist()
        compose.onNodeWithContentDescription("Include Category A").assertIsEnabled().performClick()
        compose.runOnIdle {
            assertEquals(listOf("a1", "a2"), draft.peekForm()["selectedIds"])
            draft.setFormField("title", "Edited elsewhere")
        }
        search.performTextReplacement("Sibling")
        compose.onNodeWithContentDescription("Include Sibling branch").assertIsNotEnabled()
        search.performTextReplacement("Independent")
        compose.onNodeWithContentDescription("Include Independent").assertIsEnabled().performClick()
        search.performTextReplacement("Category")
        compose.onNodeWithContentDescription("Include Category A").performClick()
        search.performTextReplacement("Sibling")
        compose.onNodeWithContentDescription("Include Sibling branch").assertIsEnabled().performClick()
        compose.runOnIdle {
            assertEquals(mapOf("title" to "Edited elsewhere", "selectedIds" to listOf("b1", "c1"),
                "excludedIds" to emptyList<String>()), draft.peekForm())
        }
    }
}
