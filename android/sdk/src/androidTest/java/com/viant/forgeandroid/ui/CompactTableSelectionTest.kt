package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.ForgeTargetContext
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.MetadataResolver
import com.viant.forgeandroid.runtime.TableDef
import com.viant.forgeandroid.runtime.UniqueKeyDef
import com.viant.forgeandroid.runtime.WindowMetadata
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class CompactTableSelectionTest {
    @get:Rule
    val compose = createComposeRule()

    private val scope = CoroutineScope(Dispatchers.Main)
    private val runtime = ForgeRuntime(emptyMap(), scope, ForgeTargetContext(platform = "android", formFactor = "phone"))
    private val window = runtime.windowContext("compact-selection-test")

    @After
    fun cancelScope() {
        scope.cancel()
    }

    @Test
    fun authoredPhoneCheckboxSharesSelectionAndHonorsLiveEligibility() {
        val metadata = WindowMetadata(
            dataSources = mapOf(
                "items" to DataSourceDef(autoFetch = false, selectionMode = "multi", uniqueKey = listOf(UniqueKeyDef(field = "id"))),
                "scope" to DataSourceDef(autoFetch = false)
            ),
            authorizationSnapshot = mapOf("canEdit" to JsonPrimitive(true))
        )
        window.metadata.set(metadata)
        val items = window.context("items")
        val scopes = window.context("scope").collection
        val first = mapOf("id" to 1, "name" to "First", "locked" to false)
        val second = mapOf("id" to 2, "name" to "Second", "locked" to true)
        items.collection.set(listOf(first, second))
        scopes.set(listOf(mapOf("active" to true)))
        val tableJson = Json.parseToJsonElement(
            """
            {
              "selectionVisibleWhen":{"all":[
                {"source":"authorization","field":"canEdit","equals":true},
                {"source":"collection","dataSourceRef":"scope","field":"0.active","equals":true}
              ]},
              "columns":[{"id":"name","name":"Item"}],
              "targetOverrides":{"phone":{"columns":[
                {"id":"select","type":"checkbox","multiSelect":true,"width":42,
                 "selectionDisabledWhen":{"source":"row","field":"locked","equals":true}},
                {"id":"name","name":"Item"}
              ]}}
            }
            """.trimIndent()
        )
        val table = JsonUtil.json.decodeFromJsonElement(TableDef.serializer(), requireNotNull(MetadataResolver.resolve(tableJson, runtime.targetContext)))
        compose.setContent { MaterialTheme { TableRenderer(runtime, items, table) } }

        val checkbox = compose.onNodeWithContentDescription("Select row: Item First")
        val locked = compose.onNodeWithContentDescription("Select row: Item Second")
        checkbox.assertIsOff()
        locked.assertIsOff().assertIsNotEnabled()
        compose.onNodeWithContentDescription("Item Second").assertHasNoClickAction()
        checkbox.performTouchInput { click() }.assertIsOn()
        compose.runOnIdle { assertEquals(listOf(first), items.selection.peek().selection) }

        val updated = first + ("name" to "Updated")
        compose.runOnIdle { items.collection.set(listOf(second, updated)) }
        compose.onNodeWithContentDescription("Select row: Item Updated").assertIsOn()
        compose.onNodeWithContentDescription("Item Updated").performTouchInput { click() }
        compose.onNodeWithContentDescription("Select row: Item Updated").assertIsOff()
        compose.runOnIdle { assertEquals(emptyList<Map<String, Any?>>(), items.selection.peek().selection) }

        val staleClick = compose.onNodeWithContentDescription("Select row: Item Updated")
            .fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        compose.runOnIdle {
            scopes.set(listOf(mapOf("active" to false)))
            staleClick()
        }
        compose.runOnIdle { assertEquals(emptyList<Map<String, Any?>>(), items.selection.peek().selection) }
        compose.onNodeWithContentDescription("Select row: Item Updated").assertDoesNotExist()
        compose.runOnIdle {
            scopes.set(listOf(mapOf("active" to true)))
            window.metadata.set(metadata.copy(authorizationSnapshot = mapOf("canEdit" to JsonPrimitive(false))))
        }
        compose.onNodeWithContentDescription("Select row: Item Updated").assertDoesNotExist()
        compose.runOnIdle { assertEquals(emptyList<Map<String, Any?>>(), items.selection.peek().selection) }
    }
}
