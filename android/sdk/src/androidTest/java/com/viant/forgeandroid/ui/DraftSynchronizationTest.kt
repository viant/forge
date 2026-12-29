package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.viant.forgeandroid.runtime.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** Real Save and Reset controls with a synthetic reader returning a normalized record. */
class DraftSynchronizationTest {
    @get:Rule val compose = createComposeRule()

    @Test fun acceptedReadBecomesTheCleanBaseline() = exercise(false)
    @Test fun newerEditsAndReplacedFileRemainDirtyUntilReset() = exercise(true)

    private fun exercise(replace: Boolean) {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            val command = MutationCommandDef(commandId="submit",dataSourceRef="writer",
                refresh=listOf(RefreshSpec("books",bypassCache=true)),clearFormFields=listOf("file"))
            val panel = ContainerDef(id="book",dataSourceRef="books",fetchData=false,
                draftForm=DraftFormSpec(saveLabel="Submit",resetLabel="Reset",submit=command),
                items=listOf(ItemDef(id="title",type="text",label="Book title")))
            val metadata = WindowMetadata(view=ViewDef(content=ContentDef(containers=listOf(panel))),
                dataSources=mapOf("books" to DataSourceDef(selectionMode="single",uniqueKey=listOf(UniqueKeyDef(field="id"))),
                    "writer" to DataSourceDef(autoFetch=false,autoSelect=false)))
            val calls = CopyOnWriteArrayList<String>()
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val original = mapOf("id" to 2, "title" to "Before")
            val stored = mapOf("id" to 2, "title" to "Normalized")
            runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                if (request.dataSourceRef == "books") {
                    entered.complete(Unit)
                    release.await()
                    ForgeRuntime.DataSourceFetchResult(rows=listOf(stored))
                } else ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("id" to 2)))
            }
            val id = runtime.openWindowInline("library", metadata=metadata).windowId
            val source = runtime.windowContext(id).context("books")
            source.collection.set(listOf(original))
            source.setSelection(SelectionState(selected=original,rowIndex=0))
            source.setForm(original)
            fun selectFile(name: String) {
                check(source.sourceForm()!!.beginSelection("file").settle(buildJsonObject { put("name",name);put("data","YWJj") }))
            }
            val state = runtime.mutationCommands.stateUpdates(id,command)
            compose.setContent { MaterialTheme { WindowContentView(runtime,id,"library",showWindowHeader=false) } }
            val submit = compose.onNodeWithText("Submit")
            val reset = compose.onNodeWithText("Reset")
            submit.assertIsNotEnabled()
            compose.runOnIdle { source.setFormField("title","Edited");selectFile("original") }
            submit.assertIsEnabled().performClick()
            compose.waitUntil(5000) { entered.isCompleted }
            compose.runOnIdle {
                if (replace) {
                    source.setFormField("title","Later")
                    selectFile("replacement")
                }
                release.complete(Unit)
            }
            compose.waitUntil(5000) { state.value.phase == MutationCommandPhase.Succeeded }
            compose.runOnIdle {
                assertEquals(listOf("writer","books"),calls.toList())
                assertEquals(stored, source.peekSelection().selected)
            }
            if (replace) {
                compose.onNodeWithText("Unsaved changes").assertExists()
                compose.runOnIdle {
                    assertEquals("Later",source.peekForm()["title"])
                    assertEquals("replacement",SelectorUtil.resolve(source.peekForm(), "file.name"))
                }
                reset.assertIsEnabled().performClick()
            }
            submit.assertIsNotEnabled()
            reset.assertIsNotEnabled()
            compose.onNodeWithText("Unsaved changes").assertDoesNotExist()
            compose.runOnIdle { assertEquals(stored,source.peekForm()) }
        } finally { scope.cancel() }
    }
}
