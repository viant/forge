package com.viant.forgeandroid.runtime

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import kotlin.test.*

/** Shared synthetic library target. No external service, Android device or clipboard. */
class PendingWindowTest {
    private val errors = CopyOnWriteArrayList<Throwable>()
    private val calls = CopyOnWriteArrayList<String>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + CoroutineExceptionHandler { _, error -> errors.add(error) })
    private val js = QuickJs.create(Dispatchers.Default)
    private val turns = Mutex()
    private val previous = ActionHookRuntime.testScriptEvaluator
    private val target = JsonUtil.json.parseToJsonElement(
        File("../../testdata/table-source-binding/window-result.json").readText()).jsonObject
    private val reader = DataSourceDef(autoFetch = false)
    private val parentMetadata = WindowMetadata(namespace = "Library", actions = ActionsDef("""({
        launch: ({context, target}) => context.handlers.window.openTarget({target}),
        refreshThenOpen: ({context}) => {
            context.handlers.dataSource.setPage(2);
            context.handlers.dataSource.fetchCollection({cache:{bypassCache:true}});
            context.handlers.window.openTarget({target:{kind:'window',windowKey:'notes',inTab:true}});
        },
        delayed: async ({context}) => {
            await context.Context('other').handlers.dataSource.fetchRecords({});
            context.handlers.dataSource.setFormData({values:{leaked:true}});
        },
        returned: ({context, result}) => {
            const form = context.handlers.dataSource;
            const results = form.getFormData().results || [];
            form.setFormData({values:{results:[...results,result],source:context.identity.dataSourceRef}});
        }
    })"""), authorizationSnapshot = JsonUtil.json.parseToJsonElement("""{"principal":{"subject":"member"}}""").jsonObject,
        dialogs = listOf(DialogDef(id="contents", dataSourceRef="books", fetchOnOpen=false)),
        dataSources = mapOf("books" to reader,"other" to reader))
    private val childMetadata = WindowMetadata(namespace = "Chapter", actions = ActionsDef("""({
        finish: ({context, payload}) => context.handlers.window.commit({payload}),
        dismiss: ({context}) => context.handlers.window.closeWindow({}),
        spoof: ({context}) => {
            context.handlers.window.commit({windowId:"shelf",payload:{number:13}});
            context.handlers.window.closeWindow({windowID:"shelf"});
        }
    })"""), dataSources = mapOf("chapter" to reader))
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val parent = runtime.windowContext(runtime.openWindowInline("shelf",metadata=parentMetadata, conversationId="reading").windowId)
    private val books = parent.context("books")
    private val children get() = runtime.windows.value.filter { it.windowKey == "chapter" }
    private val results get() = (books.peekForm()["results"] as? List<*>).orEmpty()

    @BeforeTest fun setup() {
        ActionHookRuntime.testScriptEvaluator = { text -> turns.withLock { js.evaluate<String>(text) } }
        runtime.setWindowFormValues(parent.windowId,mapOf("OwnerId" to 7L))
        runtime.registerDataSourceLoader { error("Unexpected request") }
        runtime.registerWindowMetadataLoader { calls.add(it); childMetadata }
    }

    @AfterTest fun stop() = runBlocking {
        scope.coroutineContext.job.cancelAndJoin()
        ActionHookRuntime.testScriptEvaluator = previous
        js.close()
    }

    private suspend fun launchTarget(spec: JsonObject = target) {
        runtime.execute(ExecutionDef(handler="Library.launch",event="onClick"),books,mapOf("target" to spec))!!.join()
    }

    private suspend fun open(spec: JsonObject = target): DataSourceContext {
        launchTarget(spec)
        val state = children.last()
        val child = runtime.windowContext(state.windowId)
        withTimeout(4000) { child.metadata.flow.first { it != null } }
        return child.context("chapter")
    }

    private suspend fun awaitResult(count: Int = 1) {
        withTimeout(4000) { books.form.flow.first { results.size >= count } }
    }

    @Test fun reviewedDirtyMatchesOnlyDeclaredFormAndRejectsEditThenReset() = runBlocking {
        val spec = spec("parameters" to JsonUtil.json.parseToJsonElement("""{"OwnerId":7,"edited":false}"""),
            "reviewedScope" to JsonUtil.json.parseToJsonElement(
                """[{"parameter":"edited","source":"formStatus","dataSourceRef":"other","field":"dirty"}]"""))
        val first = open(spec)
        // A different editor and a clean preload are not edits to the watched field.
        books.setFormField("unrelated", 1)
        val other = parent.context("other")
        other.seedForm(mapOf("name" to "one"))
        end(first, "Chapter.finish")
        awaitResult()
        val second = open(spec)
        other.setFormField("name", "edited")
        other.seedForm(mapOf("name" to "one"))
        assertFalse(other.isFormDirty())
        end(second, "Chapter.finish")
        other.setFormField("name", "again")
        launchTarget(spec)
        assertEquals(2, calls.size)
        assertEquals(1, results.size)
        assertTrue(children.isEmpty())
        assertTrue(errors.isEmpty())
    }

    @Test fun requiredRefreshRejectsDirtyRestoreDuringTransportWithoutReadingOtherEditors() = runBlocking {
        val target = spec("onResult" to JsonPrimitive("Library.refreshThenOpen"),
            "parameters" to JsonUtil.json.parseToJsonElement("""{"OwnerId":7,"edited":false}"""),
            "reviewedScope" to JsonUtil.json.parseToJsonElement(
                """[{"parameter":"edited","source":"formStatus","dataSourceRef":"other","field":"dirty"}]"""))
        val requests = CopyOnWriteArrayList<String>()
        val other = parent.context("other")
        runtime.registerDataSourceLoader { request ->
            requests.add(request.dataSourceRef)
            other.setFormField("name", "late")
            other.seedForm(emptyMap())
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 41)))
        }
        end(open(target), "Chapter.finish")
        withTimeout(4000) {
            while (requests.isEmpty()) delay(5)
            books.input.flow.first { !it.fetch && it.preparedDispatchId == null }
        }
        assertTrue(books.collection.peek().isEmpty())
        assertEquals(listOf("books"), requests.toList())
        assertEquals(listOf("chapter"), calls.toList())
    }

    @Test fun reviewRejectsUnknownEditorsAndUnsupportedStatusFields() = runBlocking {
        for ((ref,field) in listOf("missing" to "dirty","other" to "version")) {
            val invalid = spec("parameters" to JsonUtil.json.parseToJsonElement("""{"clean":false}"""),
                "reviewedScope" to JsonUtil.json.parseToJsonElement(
                    """[{"parameter":"clean","source":"formStatus","dataSourceRef":"$ref","field":"$field"}]"""))
            launchTarget(invalid)
        }
        assertTrue(calls.isEmpty())
        assertTrue(children.isEmpty())
    }

    private suspend fun finishWithRefresh() {
        val child = open(spec("onResult" to JsonPrimitive("Library.refreshThenOpen")))
        end(child, "Chapter.finish")
    }

    @Test fun namedReturnWaitsForItsOwnRefreshBeforeOpeningAnotherWindow() = runBlocking {
        val requests = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader { request ->
            requests.add(request)
            started.complete(Unit)
            release.await()
            ForgeRuntime.DataSourceFetchResult(rows=emptyList())
        }
        finishWithRefresh()
        withTimeout(4000) { started.await() }
        assertEquals(listOf("chapter"), calls.toList())
        assertTrue(requests.single().bypassCache)
        assertEquals("books", requests.single().dataSourceRef)
        assertEquals(2, requests.single().input.page)
        release.complete(Unit)
        withTimeout(4000) { runtime.windows.first { windows -> windows.any { it.windowKey == "notes" } } }
        assertEquals(listOf("chapter", "notes"), callsAfterLoad())
        assertEquals(1, requests.size)
        assertTrue(errors.isEmpty())
    }

    private suspend fun callsAfterLoad(): List<String> {
        withTimeout(4000) { while ("notes" !in calls) delay(5) }
        return calls.toList()
    }

    @Test fun failedOrCancelledReturnRefreshNeverOpensTheTarget() = runBlocking {
        for (failure in listOf(HttpResponseException(403,"GET","/items","denied","a"),
                HttpResponseException(503,"GET","/items","unavailable","b"), CancellationException("cancelled"))) {
            val requested = CompletableDeferred<Unit>()
            val requests = CopyOnWriteArrayList<String>()
            runtime.registerDataSourceLoader { request ->
                requests.add(request.dataSourceRef)
                requested.complete(Unit)
                throw failure
            }
            finishWithRefresh()
            withTimeout(4000) {
                requested.await()
                books.input.flow.first { !it.fetch && it.preparedDispatchId == null }
            }
            delay(100)
            assertEquals(listOf("books"), requests.toList())
            assertFalse(books.control.peek().loading)
            assertFalse(runtime.windows.value.any { it.windowKey == "notes" })
            assertTrue("notes" !in calls)
        }
    }

    @Test fun replacedParentDoesNotNavigateWhenRefreshCompletesLate() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val requests = CopyOnWriteArrayList<String>()
        runtime.registerDataSourceLoader { request ->
            requests.add(request.dataSourceRef)
            started.complete(Unit)
            withContext(NonCancellable) { release.await() }
            ForgeRuntime.DataSourceFetchResult(rows=listOf(mapOf("id" to 8)))
        }
        finishWithRefresh()
        withTimeout(4000) { started.await() }
        runtime.setWindowFormValues(parent.windowId, mapOf("OwnerId" to 8L))
        release.complete(Unit)
        withTimeout(4000) { books.input.flow.first { !it.fetch && it.preparedDispatchId == null } }
        assertEquals(listOf("books"), requests.toList())
        assertTrue(books.collection.peek().isEmpty())
        assertEquals(listOf("chapter"), calls.toList())
    }

    @Test fun projectedCommitUsesTheOpeningDatasourceExactlyOnce() = runBlocking {
        val child = open()
        assertNotNull(runtime.pendingWindow(child.window.windowId))
        assertEquals(mapOf("OwnerId" to 7L),runtime.windowState(child.window.windowId)!!.parameters)
        val payload = mapOf("chapter" to 3L, "enabled" to false, "extra" to null)
        runtime.execute(ExecutionDef(handler="Chapter.finish"),child,mapOf("payload" to payload))!!.join()
        awaitResult()
        assertEquals(listOf(mapOf("status" to "committed","payload" to payload)),results)
        assertEquals("books",books.peekForm()["source"])
        assertTrue(children.isEmpty())
        assertEquals(1,runtime.windows.value.size)
        assertEquals(listOf("chapter"),calls.toList())
        assertTrue(errors.isEmpty())
    }

    private fun spec(vararg pairs: Pair<String, JsonElement>) = JsonObject(target + pairs.toMap())

    private val link = JsonObject(target - "onResult" - "reviewedScope" +
        ("closeDialogOnOpen" to JsonPrimitive("contents")))
    private val dialog get() = parent.dialogSignal("contents")
    private fun showContents(): DialogState {
        assertTrue(runtime.presentDialog(parent.windowId, "contents"))
        return dialog.peek()
    }

    private val sourceJobs = scope.coroutineContext.job.children.toSet()
    private suspend fun settle() = withTimeout(4000) { (scope.coroutineContext.job.children.toSet() - sourceJobs).joinAll() }

    @Test fun pendingLinkKeepsItsPresentationAndLoadsOnceWithParentIdentity() = runBlocking {
        val shown = showContents()
        val started = CompletableDeferred<ForgeRuntime.WindowMetadataRequest>()
        val release = CompletableDeferred<Unit>()
        runtime.registerWindowMetadataRequestLoader { request ->
            calls += request.windowKey
            started.complete(request)
            release.await()
            childMetadata
        }
        val jobs = List(2) { runtime.execute(ExecutionDef(handler="Library.launch"), books, mapOf("target" to link))!! }
        withTimeout(4000) { jobs.joinAll(); started.await() }
        launchTarget(link)
        assertSame(shown, dialog.peek())
        assertEquals(1, children.size)
        release.complete(Unit)
        settle()
        assertEquals(listOf("chapter"), calls.toList())
        assertEquals("reading", started.await().conversationId)
        assertEquals(mapOf("OwnerId" to 7L), started.await().parameters)
        val id = children.single().windowId
        assertSame(childMetadata, runtime.metadataSignal(id).peek())
        assertNull(runtime.pendingWindow(id))
        assertFalse(dialog.peek().open)
        launchTarget(link)
        settle()
        assertEquals(1, calls.size)
        assertTrue(errors.isEmpty())
    }

    @Test fun failedAndCanceledLinksCanRetryWithoutDisturbingAnExistingChild() = runBlocking {
        launchTarget(JsonObject(target - "onResult" - "reviewedScope"))
        settle()
        val existing = runtime.windowContext(children.single().windowId)
        val shown = showContents()
        val denial = SecurityException("Synthetic denial")
        runtime.registerWindowMetadataRequestLoader { request ->
            calls += request.windowKey
            when(calls.size) {
                2 -> throw denial
                3 -> null
                4 -> WindowMetadata()
                5 -> throw CancellationException("Synthetic cancellation")
                else -> childMetadata
            }
        }
        repeat(4) {
            launchTarget(link)
            settle()
            assertSame(shown, dialog.peek())
            assertTrue(runtime.ownsWindow(existing))
            assertEquals(existing.windowId, children.single().windowId)
        }
        assertSame(denial, errors.first())
        assertEquals(3, errors.size)
        launchTarget(link)
        settle()
        assertEquals(6, calls.size)
        assertFalse(dialog.peek().open)
        assertTrue(runtime.ownsWindow(existing))
        assertEquals(2, children.size)
    }

    @Test fun linkRejectsLateMetadataAfterParentOrDialogChanges() = runBlocking {
        for (change in listOf("form", "actor", "selection", "sourceForm", "input", "rows",
            "reopen", "child", "replaceChild", "inlineChild", "replaceParent")) {
            val shown = showContents()
            val original = parent.metadata.peek()!!
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            runtime.registerWindowMetadataLoader {
                started.complete(Unit)
                withContext(NonCancellable) { release.await() }
                childMetadata
            }
            launchTarget(link)
            withTimeout(4000) { started.await() }
            val child = runtime.windowContext(children.single().windowId)
            when (change) {
                "form" -> {
                    runtime.setWindowFormValues(parent.windowId, mapOf("OwnerId" to 8L))
                    runtime.setWindowFormValues(parent.windowId, mapOf("OwnerId" to 7L))
                }
                "actor" -> {
                    runtime.updatePreviewPrincipal(parent.windowId, setOf("other"), emptySet())
                    parent.metadata.set(original)
                }
                "selection" -> {
                    books.setSelection(SelectionState(selected=mapOf("id" to 3)))
                    books.resetSelection()
                }
                "sourceForm" -> books.setFormField("draft", true)
                "input" -> books.input.update { it.copy(page = 2) }
                "rows" -> books.collection.set(listOf(mapOf("number" to 5)))
                "reopen" -> {
                    runtime.closeDialogPublic(parent.windowId, "contents")
                    assertNotSame(shown, showContents())
                }
                "child" -> runtime.closeWindow(child.windowId)
                "replaceChild" -> {
                    runtime.registerWindowMetadataLoader { WindowMetadata(namespace="Replacement") }
                    runtime.openWindow("replacement", windowIdOverride=child.windowId)
                }
                "inlineChild" -> runtime.openWindowInline(child.windowId, metadata=WindowMetadata(namespace="Replacement"))
                "replaceParent" -> runtime.openWindowInline("shelf",metadata=parentMetadata, conversationId="reading")
            }
            release.complete(Unit)
            settle()
            assertNull(child.metadata.peek(), change)
            assertTrue(children.isEmpty(), change)
            assertTrue(dialog.peek().open, change)
            if (change == "replaceChild" || change == "inlineChild") {
                assertNull(runtime.pendingWindow(child.windowId))
                assertEquals("Replacement", runtime.metadataSignal(child.windowId).peek()?.namespace)
                runtime.closeWindow(child.windowId)
            }
        }
        assertTrue(errors.isEmpty())
    }

    @Test fun onlyTheOriginatingDialogCanOwnAnOpenTarget() = runBlocking {
        val shown = showContents()
        val unrelated = parent.context("other")
        val action = ExecutionDef(handler="Library.launch", event="onClick")
        runtime.execute(action, unrelated, mapOf("target" to link))!!.join()
        runtime.execute(action, books, mapOf("target" to link, "dialogId" to "different"))!!.join()
        assertSame(shown, dialog.peek())
        assertTrue(children.isEmpty())
        assertTrue(calls.isEmpty())
        assertTrue(errors.isEmpty())
    }

    @Test fun cellCannotAdoptTheReplacementDialogWhileItsScriptIsRunning() = runBlocking {
        val shown = showContents()
        val evaluate = checkNotNull(ActionHookRuntime.testScriptEvaluator)
        ActionHookRuntime.testScriptEvaluator = { code ->
            runtime.closeDialogPublic(parent.windowId, "contents")
            assertNotSame(shown, showContents())
            evaluate(code)
        }
        launchTarget(link)
        settle()
        assertTrue(dialog.peek().open)
        assertTrue(calls.isEmpty())
        assertTrue(children.isEmpty())
        assertTrue(errors.isEmpty())
    }

    @Test fun closingParentCancelsItsPendingLink() = runBlocking {
        showContents()
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        runtime.registerWindowMetadataLoader {
            started.complete(Unit)
            try { awaitCancellation() } finally { cancelled.complete(Unit) }
        }
        launchTarget(link)
        withTimeout(4000) { started.await() }
        runtime.closeWindow(parent.windowId)
        withTimeout(4000) { cancelled.await(); runtime.windows.first { it.isEmpty() } }
        assertTrue(errors.isEmpty())
    }

    @Test fun namedResultOwnsTheLinkAndKeepsTheDialog() = runBlocking {
        val shown = showContents()
        val child = open(spec("closeDialogOnOpen" to JsonPrimitive("contents")))
        end(child, "Chapter.finish", 11)
        awaitResult()
        assertSame(shown, dialog.peek())
        assertEquals(11L, SelectorUtil.resolve(results.single(), "payload.number"))
    }

    private suspend fun end(child: DataSourceContext, handler: String, value: Int = 3) {
        runtime.execute(ExecutionDef(handler=handler,event="onClick"), child,
            mapOf("payload" to mapOf("number" to value),"windowId" to "shelf"))!!.join()
    }

    @Test fun projectedCloseAndBuiltInCommitOrCancelDeliverOneTerminalResult() = runBlocking {
        val first = open()
        val second = open()
        assertNotEquals(first.window.windowId,second.window.windowId)
        end(second,"window.commitWindow",2)
        awaitResult()
        end(first,"Chapter.dismiss")
        awaitResult(2)
        end(first,"window.commit")
        runtime.closeWindow(second.window.windowId)
        assertEquals(2L, SelectorUtil.resolve(results,"0.payload.number"))
        assertEquals("canceled",SelectorUtil.resolve(results,"1.status"))
        assertEquals("window_closed",SelectorUtil.resolve(results,"1.reason"))
        assertEquals(true,SelectorUtil.resolve(results,"1.canceled"))
        assertEquals(2,results.size)
        for ((i,handler) in listOf("window.cancel","window.closeWindow","window.commit").withIndex()) {
            val child = open()
            end(child,handler)
            awaitResult(3+i)
        }
        assertEquals("committed",SelectorUtil.resolve(results,"4.status"))
        assertEquals(listOf("shelf"), runtime.windows.value.map { it.windowId })
        assertTrue(errors.isEmpty())
    }

    @Test fun parentChangesInvalidateEvenWhenRestoredAndUnrelatedEditsDoNot() = runBlocking {
        val original = parent.metadata.peek()!!
        for (change in listOf("actor","metadata","owner")) {
            val child = open()
            when(change) {
                "actor" -> runtime.updatePreviewPrincipal(parent.windowId, setOf("other"),emptySet())
                "metadata" -> parent.metadata.set(original.copy(namespace="Replacement"))
                "owner" -> runtime.setWindowFormValues(parent.windowId,mapOf("OwnerId" to 9))
            }
            parent.metadata.set(original)
            runtime.setWindowFormValues(parent.windowId,mapOf("OwnerId" to 7L))
            end(child,"window.commit")
            assertNull(runtime.pendingWindow(child.window.windowId))
        }
        val child = open()
        runtime.setWindowFormValues(parent.windowId,mapOf("filter" to "changed"))
        books.setFormField("other",1)
        end(child,"window.commit",5)
        awaitResult()
        assertEquals(1,results.size)
        assertEquals(5L, SelectorUtil.resolve(results,"0.payload.number"))
    }

    @Test fun namedSourceReviewObservesOnlyTheDeclaredField() = runBlocking {
        val membership = parent.context("other")
        val original = listOf(mapOf("id" to 7,"label" to "before"))
        membership.collection.set(original)
        val scope = JsonUtil.json.parseToJsonElement(
            """[{"source":"collection","dataSourceRef":"other","parameter":"OwnerId","field":"0.id"}]""")
        val target = spec("reviewedScope" to scope)
        val stale = open(target)
        membership.collection.set(emptyList())
        membership.collection.set(original)
        end(stale,"window.commit",4)
        val current = open(target)
        membership.collection.set(listOf(mapOf("id" to 7,"label" to "after")))
        end(current,"window.commit",6)
        awaitResult()
        assertEquals(1,results.size)
        assertEquals(6L,SelectorUtil.resolve(results,"0.payload.number"))
        assertTrue(membership.peekForm().isEmpty())
    }

    @Test fun publicTargetsDoNotRequireAnActorButReviewedTargetsDo() = runBlocking {
        parent.metadata.set(parentMetadata.copy(authorizationSnapshot=emptyMap()))
        launchTarget()
        assertTrue(children.isEmpty())
        val child = open(JsonObject(target - "reviewedScope"))
        runtime.closeWindow(child.window.windowId)
        awaitResult()
        assertEquals("window_closed",SelectorUtil.resolve(results,"0.reason"))
    }

    @Test fun rejectConflictingOrUnownedActionsBeforeOpening() = runBlocking {
        for (bad in listOf(
            spec("onResult" to JsonPrimitive("window.closeWindow")),
            spec("onResult" to JsonPrimitive("Library.toString")),
            spec("onResult" to JsonPrimitive("Library.unknown")),
            spec("onResult" to JsonPrimitive("")),
            spec("awaitResult" to JsonPrimitive(true)),
            spec("outbound" to JsonArray(listOf(JsonObject(emptyMap())))),
            spec("reviewedScope" to JsonArray(emptyList())),
            spec("reviewedScope" to JsonArray(listOf(JsonObject(emptyMap())))),
            spec("parameters" to buildJsonObject { put("OwnerId",8) })
        )) launchTarget(bad)
        assertTrue(children.isEmpty())
        assertTrue(calls.isEmpty())
        assertTrue(errors.isEmpty())
        val legacy = open(JsonObject(target - "onResult" - "reviewedScope"))
        assertNull(runtime.pendingWindow(legacy.window.windowId))
        end(legacy,"window.commit")
        assertTrue(results.isEmpty())
    }

    @Test fun loadFailureKeepsTheCauseAndSettlesBeforeTheChildCanCommit() = runBlocking {
        val problem = IllegalStateException("fixture load failed")
        val registered = CompletableDeferred<Boolean>()
        runtime.registerWindowMetadataRequestLoader { request ->
            registered.complete(runtime.pendingWindow(request.windowId) != null)
            throw problem
        }
        launchTarget()
        assertTrue(withTimeout(4000){registered.await()})
        awaitResult()
        withTimeout(4000) { while (errors.isEmpty()) yield() }
        assertSame(problem,errors.single())
        assertEquals("load_failed",SelectorUtil.resolve(results,"0.reason"))
        assertTrue(children.isEmpty())
        assertEquals(1,results.size)
    }

    @Test fun closingAnUnloadedChildDoesNotResurrectItsMetadata() = runBlocking {
        val start = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        runtime.registerWindowMetadataLoader {
            start.complete(Unit)
            release.await()
            childMetadata
        }
        val before = scope.coroutineContext.job.children.toSet()
        launchTarget()
        withTimeout(4000){start.await()}
        val child = runtime.windowContext(children.single().windowId)
        val pending = scope.coroutineContext.job.children.toSet() - before
        runtime.closeWindow(child.windowId)
        release.complete(Unit)
        withTimeout(4000){pending.joinAll()}
        awaitResult()
        assertNull(child.metadata.peek())
        assertFalse(runtime.ownsWindow(child))
        assertEquals(1,results.size)
    }

    @Test fun closedOrReplacedParentCannotReceiveAPreviousResult() = runBlocking {
        val first = open()
        runtime.openWindowInline("shelf",metadata=parentMetadata)
        end(first,"Chapter.finish")
        assertTrue(results.isEmpty())
        val replacement = runtime.windowContext("shelf").context("books")
        runtime.execute(ExecutionDef(handler="Library.launch"),replacement,mapOf("target" to target))!!.join()
        val child = runtime.windowContext(children.single().windowId)
        withTimeout(4000){child.metadata.flow.first{it!=null}}
        runtime.closeWindow("shelf")
        end(child.context("chapter"),"window.commit")
        assertTrue(runtime.windows.value.isEmpty())
        assertTrue(results.isEmpty())
        assertTrue(errors.isEmpty())
    }

    @Test fun staleAsyncResultCannotPublishAfterAReviewedFieldChanges() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        runtime.registerDataSourceLoader {
            entered.complete(Unit)
            release.await()
            ForgeRuntime.DataSourceFetchResult()
        }
        val child = open(spec("onResult" to JsonPrimitive("Library.delayed")))
        val before = scope.coroutineContext.job.children.toSet()
        end(child,"window.commit")
        withTimeout(4000){entered.await()}
        val pending = scope.coroutineContext.job.children.toSet() - before
        runtime.setWindowFormValues(parent.windowId,mapOf("OwnerId" to 9))
        runtime.setWindowFormValues(parent.windowId,mapOf("OwnerId" to 7L))
        release.complete(Unit)
        withTimeout(4000){pending.joinAll()}
        assertTrue(books.peekForm().isEmpty())
        assertTrue(errors.isEmpty())
    }
    @Test fun childCannotChooseAnyWindowToCommitOrClose() = runBlocking {
        val child = open()
        end(child,"Chapter.spoof")
        assertTrue(results.isEmpty())
        assertEquals(2,runtime.windows.value.size)
        assertNotNull(runtime.pendingWindow(child.window.windowId))
        end(child,"Chapter.finish", 9)
        awaitResult()
        assertEquals(9L,SelectorUtil.resolve(results.single(),"payload.number"))
    }

    @Test fun openingSelectionAndTransportFenceOnlyTheOwningSource() = runBlocking {
        val selection = SelectionState(selected=mapOf("id" to 7))
        books.setSelection(selection)
        val first = open()
        books.resetSelection()
        books.setSelection(selection)
        end(first,"window.commit")
        val second = open()
        runtime.registerDataSourceLoader { error("Unexpected read") }
        end(second,"window.commit")
        val third = open()
        books.setSelection(selection.copy())
        parent.context("other").setSelection(SelectionState(selected=mapOf("id" to 99)))
        end(third,"window.commit",8)
        awaitResult()
        assertEquals(8L,SelectorUtil.resolve(results.single(),"payload.number"))
        assertTrue(errors.isEmpty())
    }

    @Test fun replacingChildMetadataOrReusingItsIdRetiresItsReturn() = runBlocking {
        val child = open()
        val metadata = child.window.metadata.peek()!!
        child.window.metadata.set(metadata.copy(namespace="Replaced"))
        child.window.metadata.set(metadata)
        end(child,"window.commit")
        val previous = open()
        val reopened = runtime.openWindow("replacement",windowIdOverride=previous.window.windowId)
        val replacement = runtime.windowContext(reopened.windowId)
        withTimeout(4000) { replacement.metadata.flow.first { it != null } }
        end(previous,"window.commit")
        assertNotNull(runtime.windowState(reopened.windowId))
        end(replacement.context("chapter"),"window.commit")
        assertTrue(results.isEmpty())
        assertEquals(1,runtime.windows.value.size)
    }

    @Test fun legacyOutboundMappingsRemainAvailable() = runBlocking {
        val action = ExecutionDef(handler="window.openWindow",args=listOf("chapter"),parameters=listOf(
            ParameterDef(name="selectedNumber",location="number",direction="out",to="books:form")))
        runtime.execute(action,books)!!.join()
        val child = runtime.windowContext(children.single().windowId)
        withTimeout(4000) { child.metadata.flow.first { it != null } }
        end(child.context("chapter"),"window.commitWindow",16)
        assertEquals(16,books.peekForm()["selectedNumber"])
        assertTrue(results.isEmpty())
    }
}
