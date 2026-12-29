package com.viant.forgeandroid.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.viant.forgeandroid.runtime.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** Exercise the AndroidX host and the same lifecycle and reader as a mounted editor. */
class AbortSignalTest {
    @get:Rule val compose = createComposeRule()

    @Test fun loadsOnceWithTheStandardSignal() = mount(false)
    @Test fun closeCancelsThePendingEditorRead() = mount(true)

    private fun mount(close: Boolean) {
        ActionHookRuntime.initialize(InstrumentationRegistry.getInstrumentation().targetContext)
        val metadata = WindowMetadata(namespace="Library",
            window=WindowDef(on=listOf(ExecutionDef(handler="Library.load",event="onInit"))),
            actions=ActionsDef("""({load:async({context})=>{
                const c=new AbortController(), reason={dismissed:true};
                let events=0;
                c.signal.addEventListener('abort',()=>++events,{once:true});
                c.abort(reason); c.abort();
                if(events!==1 || c.signal.reason!==reason || !(c.signal instanceof window.AbortSignal)) throw Error('signal');
                const signal=new AbortController().signal;
                signal.throwIfAborted();
                const records=await context.Context('books').handlers.dataSource.fetchRecords({signal});
                context.signals.form.value={title:records.rows[0].title,hasIntl:typeof Intl!=='undefined'};
            }})"""),
            view=ViewDef(content=ContentDef(containers=listOf(ContainerDef(id="editor",dataSourceRef="draft",fetchData=false,
                items=listOf(ItemDef(id="title",type="text",label="Title")))))),
            dataSources=listOf("draft","books").associateWith { DataSourceDef(autoFetch=false,autoSelect=false) })
        val scope = CoroutineScope(SupervisorJob()+Dispatchers.Main)
        try {
            val runtime=ForgeRuntime(emptyMap(),scope)
            val calls=CopyOnWriteArrayList<String>()
            val cancelled=CompletableDeferred<Unit>()
            runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                if (close) try { awaitCancellation() } finally { cancelled.complete(Unit) }
                ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("title" to "Tides")))
            }
            val id=runtime.openWindowInline("editor",metadata=metadata).windowId
            val draft=runtime.windowContext(id).context("draft")
            compose.setContent { MaterialTheme { WindowContentView(runtime,id,"editor",showWindowHeader=false) } }
            if (close) {
                compose.waitUntil(15000) { calls.isNotEmpty() }
                compose.runOnIdle { runtime.closeWindow(id) }
                compose.waitUntil(5000) { cancelled.isCompleted }
                assertNull(draft.peekForm()["title"])
            } else {
                compose.waitUntil(15000) { draft.peekForm()["title"]=="Tides" }
                println("AndroidX Intl available: ${draft.peekForm()["hasIntl"]}")
            }
            assertEquals(listOf("books"),calls.toList())
        } finally { scope.cancel() }
    }
}
