package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class DialogPredicateTest {
    @get:Rule val compose = createComposeRule()

    /** Synthetic editor with two already registered datasources and no automatic reads. */
    @Test fun footerReactsToParentChangesWhileTheDraftRemainsOpen() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
                {"dataSource":{"parent":{"autoFetch":false},"draft":{"autoFetch":false}},
                 "dialogs":[{"id":"editor","dataSourceRef":"draft","fetchOnOpen":false,
                  "actions":[{"id":"apply","label":"Apply","close":true,
                    "on":[{"event":"onClick","handler":"sample.apply"}],
                    "disabledWhen":{"not":{"all":[
                      {"source":"control","dataSourceRef":"parent","field":"loaded","equals":true},
                      {"source":"control","dataSourceRef":"parent","field":"loading","equals":false},
                      {"source":"collection","dataSourceRef":"parent","field":"0.editable","equals":true}]}}}]}]}
            """.trimIndent())
            val runtime = ForgeRuntime(emptyMap(), scope)
            val window = runtime.windowContext(runtime.openWindowInline("sample", metadata = metadata).windowId)
            val parent = window.context("parent")
            val ready = ControlState(resolved = true)
            var attempts = 0
            runtime.registerHandler("sample.apply") { attempts++; true }
            parent.collection.set(listOf(mapOf("editable" to true)))
            runtime.openDialog(window.windowId, "editor", emptyMap())
            compose.setContent { MaterialTheme { DialogRenderer(runtime, window, metadata.dialogs) } }
            val apply = compose.onNodeWithText("Apply")
            apply.assertIsNotEnabled()
            compose.runOnIdle { parent.control.set(ready) }
            apply.assertIsEnabled()
            compose.runOnIdle { parent.control.set(ready.copy(loading = true)) }
            apply.assertIsNotEnabled()
            compose.runOnIdle {
                parent.collection.set(listOf(mapOf("editable" to false)))
                parent.control.set(ready)
            }
            apply.assertIsNotEnabled()
            compose.runOnIdle { parent.collection.set(listOf(mapOf("editable" to true))) }
            apply.assertIsEnabled().performClick()
            compose.waitUntil(5000) { !window.dialogSignal("editor").peek().open }
            assertEquals(1, attempts)
        } finally { scope.cancel() }
    }
}
