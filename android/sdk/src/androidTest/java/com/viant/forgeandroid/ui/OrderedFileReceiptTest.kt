package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.viant.forgeandroid.runtime.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

/** Exercise two real Save clicks on one mounted draft with synthetic picker results. */
class OrderedFileReceiptTest {
    @get:Rule val compose = createComposeRule()

    @Test fun retrySkipsTheAcknowledgedUploadOnlyWhileTheDraftIsMounted() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        ActionHookRuntime.initialize(instrumentation.targetContext)
        val command = instrumentation.context.assets.open("ordered-files.json").bufferedReader().use {
            JsonUtil.json.decodeFromString<MutationCommandDef>(it.readText())
        }
        val module = ActionsDef("""({
            prepareCover:({extras})=>({slot:"cover",file:extras.data.cover}),
            prepareInsert:({extras})=>({slot:"insert",file:extras.data.insert}),
            prepareSave:({extras:{steps}})=>({cover:steps.coverUpload.rows[0].token,insert:steps.insertUpload.rows[0].token})
        })""")
        val panel = ContainerDef(id="editor",dataSourceRef="draft",fetchData=false,
            draftForm=DraftFormSpec(saveLabel="Submit",submit=command),
            items=listOf(ItemDef(id="title",type="text",label="Title")))
        val metadata = WindowMetadata(namespace="Library", actions=module,
            view=ViewDef(content=ContentDef(containers=listOf(panel))),
            dataSources=listOf("draft","upload","save").associateWith { DataSourceDef(autoFetch=false,autoSelect=false) })
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(),scope)
            val calls = CopyOnWriteArrayList<String>()
            val saved = CompletableDeferred<Map<String,Any?>>()
            runtime.registerDataSourceLoader { request ->
                val step = request.input.parameters["slot"] as? String ?: request.dataSourceRef
                calls.add(step)
                if (step=="insert" && calls.size==2) throw HttpResponseException(403,"POST","/fixture","denied","writer")
                if (step=="save") saved.complete(request.input.parameters)
                ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("ok" to true,"token" to calls.size)))
            }
            val id = runtime.openWindowInline("library", metadata=metadata).windowId
            val draft = runtime.windowContext(id).context("draft")
            val phase = runtime.mutationCommands.stateUpdates(id,command)
            compose.setContent { MaterialTheme { WindowContentView(runtime,id,"library",showWindowHeader=false) } }
            val submit = compose.onNodeWithText("Submit")
            submit.assertIsNotEnabled()
            compose.runOnIdle {
                for (field in listOf("cover","insert")) {
                    val pick = draft.sourceForm()!!.beginSelection(field)
                    check(pick.settle(buildJsonObject { put("name",field);put("data","YWJj");put("size",3) }))
                }
            }
            submit.assertIsEnabled().performClick()
            compose.waitUntil(15000) { phase.value.phase==MutationCommandPhase.Failed }
            compose.runOnIdle {
                assertEquals(listOf("cover","insert"),calls.toList())
                assertNotNull(draft.peekForm()["cover"])
                assertNotNull(draft.peekForm()["insert"])
            }
            submit.assertIsEnabled().performClick()
            compose.waitUntil(15000) { phase.value.phase==MutationCommandPhase.Succeeded }
            compose.runOnIdle {
                assertEquals(listOf("cover","insert","insert","save"),calls.toList())
                assertNull(draft.peekForm()["cover"])
                assertNull(draft.peekForm()["insert"])
            }
            submit.assertIsNotEnabled()
            compose.onNodeWithText("Unsaved changes").assertDoesNotExist()
            assertEquals(mapOf("cover" to 1L, "insert" to 3L), runBlocking { withTimeout(1000) { saved.await() } })
        } finally { scope.cancel() }
    }
}
