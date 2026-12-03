package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.ItemDef
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.WindowMetadata
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class FormOptionPolicyTest {
    @get:Rule
    val compose = createComposeRule()

    private val scope = CoroutineScope(Dispatchers.Main)
    private val runtime = ForgeRuntime(emptyMap(), scope)

    @After
    fun cancelScope() = scope.cancel()

    @Test
    fun standardPickerEnforcesAuthoredOptionPolicy() = verifyPicker(ForgePresentationDensity.Standard)

    @Test
    fun compactPickerEnforcesAuthoredOptionPolicy() = verifyPicker(ForgePresentationDensity.Compact)

    private fun verifyPicker(density: ForgePresentationDensity) {
        val window = runtime.windowContext("option-policy")
        val metadata = WindowMetadata(dataSources = mapOf(
            "options" to DataSourceDef(autoFetch = false),
            "configuration" to DataSourceDef(autoFetch = false)
        ))
        fun setFeature(enabled: Boolean) {
            window.metadata.set(metadata.copy(authorizationSnapshot = mapOf(
                "principal" to buildJsonObject {
                    putJsonArray("features") { if (enabled) add("allow-choice") }
                }
            )))
        }
        setFeature(true)
        val context = window.context("options")
        val configuration = window.context("configuration").collection
        context.setForm(mapOf("choice" to 2))
        // A matching row in the form's own datasource must never unlock the choice.
        context.collection.set(listOf(mapOf("key" to "enable-choice", "value" to "true")))
        val item = JsonUtil.json.decodeFromString<ItemDef>(
            """
            {
              "id":"choice", "type":"select", "dataField":"choice", "label":"Choice",
              "options":[
                {"value":1,"label":"Standard"},
                {"value":2,"label":"Restricted","disabledWhen":{"not":{"all":[
                  {"source":"authorization","field":"principal.features","contains":"allow-choice"},
                  {"source":"collection","dataSourceRef":"configuration","field":"0.key","equals":"enable-choice"},
                  {"source":"collection","dataSourceRef":"configuration","field":"0.value","equals":"true"}
                ]}}},
                {"value":3,"label":"Hidden","visibleWhen":{"source":"form","field":"showHidden","equals":true}}
              ]
            }
            """.trimIndent()
        )

        val items = listOf(item, ItemDef(id = "other", type = "select", label = "Other choice"))
        compose.setContent {
            MaterialTheme {
                CompositionLocalProvider(LocalForgePresentationDensity provides density) {
                    FormRenderer(runtime, context, items)
                }
            }
        }

        val restricted = compose.onNode(hasText("Restricted") and hasAnyAncestor(isPopup()))
        val standard = compose.onNode(hasText("Standard") and hasAnyAncestor(isPopup()))
        compose.onNodeWithText("Restricted").assertIsEnabled().performClick()
        restricted.assertIsNotEnabled()
        compose.onNodeWithText("Hidden").assertDoesNotExist()
        standard.assertIsEnabled().performClick()
        compose.runOnIdle { assertEquals(1L, context.peekForm()["choice"]) }

        compose.onNodeWithText("Standard").performClick()
        restricted.assertIsNotEnabled().performTouchInput { click() }
        compose.runOnIdle { assertEquals(1L, context.peekForm()["choice"]) }

        compose.runOnIdle { configuration.set(listOf(mapOf("key" to "enable-choice", "value" to "true"))) }
        val staleClick = restricted.assertIsEnabled().fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        compose.runOnIdle {
            setFeature(false)
            staleClick()
            assertEquals(1L, context.peekForm()["choice"])
        }
        restricted.assertIsNotEnabled()
        compose.runOnIdle { setFeature(true) }
        restricted.assertIsEnabled()
        compose.runOnIdle { configuration.set(listOf(mapOf("key" to "enable-choice", "value" to "false"))) }
        restricted.assertIsNotEnabled()
        compose.runOnIdle { configuration.set(listOf(mapOf("key" to "enable-choice", "value" to "true"))) }

        restricted.assertIsEnabled().performClick()
        compose.runOnIdle { assertEquals(2L, context.peekForm()["choice"]) }
        compose.onNodeWithText("Restricted").assertIsEnabled()
    }
}
