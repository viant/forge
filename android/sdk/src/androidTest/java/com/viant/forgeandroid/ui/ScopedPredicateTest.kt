package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ScopedPredicateTest {
    @get:Rule val compose = createComposeRule()

    @Test fun formButtonsFollowReferencedControlWithoutMountingAReader() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val metadata = JsonUtil.json.decodeFromString<WindowMetadata>("""{
                "authorizationSnapshot":{"principal":{"roles":["editor"]}},
                "dataSource":{"draft":{},"membership":{"autoFetch":false}},
                "view":{"content":{"containers":[{"id":"form","dataSourceRef":"draft","fetchData":false,"items":[
                    {"id":"caption","type":"text","label":"Title"},
                    {"id":"send","type":"button","label":"Submit","on":[{"event":"onClick","handler":"submit"}],
                      "visibleWhen":{"all":[
                        {"source":"authorization","field":"principal.roles","contains":"editor"},
                        {"source":"control","dataSourceRef":"membership","field":"loaded","equals":true},
                        {"source":"collection","dataSourceRef":"membership","field":"0.active","equals":true}]},
                      "properties":{"disabledWhen":{"any":[
                        {"source":"control","dataSourceRef":"membership","field":"loading","equals":true},
                        {"source":"control","dataSourceRef":"membership","field":"error","notEmpty":true}]}}}
                ]}]}}}""")
            var clicks = 0
            var reads = 0
            runtime.registerDataSourceLoader { reads++; ForgeRuntime.DataSourceFetchResult() }
            runtime.registerHandler("submit") { clicks++; true }
            val id = runtime.openWindowInline("library", metadata = metadata).windowId
            val window = runtime.windowContext(id)
            val control = window.signals.control(window.identity.dataSourceId("membership"))
            val collection = window.signals.collection(window.identity.dataSourceId("membership"))
            val ready = ControlState(resolved = true)
            collection.set(listOf(mapOf("active" to true)))
            compose.setContent { MaterialTheme { WindowContentView(runtime, id, "library", showWindowHeader = false) } }
            val submit = compose.onNodeWithText("Submit")
            submit.assertDoesNotExist()
            compose.runOnIdle { control.set(ready) }
            val oldClick = submit.assertIsEnabled().fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
            compose.runOnIdle { control.set(ready.copy(loading = true)); oldClick() }
            submit.assertIsNotEnabled()
            compose.runOnIdle { control.set(ready.copy(error = "Not available")) }
            submit.assertIsNotEnabled()
            compose.runOnIdle { control.set(ready); collection.set(emptyList()) }
            submit.assertDoesNotExist()
            compose.runOnIdle { collection.set(listOf(mapOf("active" to true))) }
            submit.assertIsEnabled()
            compose.runOnIdle { runtime.updatePreviewPrincipal(id, emptySet(), emptySet()); oldClick() }
            submit.assertDoesNotExist()
            compose.runOnIdle {
                assertEquals(0, clicks)
                runtime.updatePreviewPrincipal(id, setOf("editor"), emptySet())
            }
            submit.assertIsEnabled().performClick()
            compose.runOnIdle {
                assertEquals(1, clicks)
                assertEquals(0, reads)
                assertEquals(false, "membership" in runtime.registeredWindowDataSources(id))
            }
        } finally { scope.cancel() }
    }
}
