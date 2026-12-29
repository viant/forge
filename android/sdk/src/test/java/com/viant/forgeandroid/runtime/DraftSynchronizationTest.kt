package com.viant.forgeandroid.runtime

import com.viant.forgeandroid.ui.startControlMutation
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.test.*

class DraftSynchronizationTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val reader = DataSourceDef(selectionMode = "single", uniqueKey = listOf(UniqueKeyDef(field = "id")))
    private val metadata = WindowMetadata(dataSources = mapOf("books" to reader, "other" to reader,
        "save" to DataSourceDef(autoFetch = false, autoSelect = false)))
    private val window = runtime.windowContext(runtime.openWindowInline("library", metadata = metadata).windowId)
    private val source = window.context("books")
    private val before = mapOf("id" to 2, "title" to "Before", "url" to "old")
    private val edited = before + ("title" to "New")
    private val accepted = edited + mapOf("title" to "NEW", "url" to "stored")
    private val different = before + ("id" to 9)
    private val command = MutationCommandDef(commandId = "save", dataSourceRef = "save",
        refresh = listOf(RefreshSpec("books", bypassCache = true)),
        receiptWhen = DashboardConditionDef(source = "collection", field = "0.ok", equals = JsonPrimitive(true)))
    private val calls = CopyOnWriteArrayList<String>()
    private var refresh: suspend () -> ForgeRuntime.DataSourceFetchResult = {
        ForgeRuntime.DataSourceFetchResult(rows = listOf(different, accepted))
    }

    @BeforeTest fun setup() {
        source.collection.set(listOf(before))
        source.setSelection(SelectionState(selected = before, rowIndex = 0))
        source.setForm(edited)
        runtime.registerDataSourceLoader {
            calls.add(it.dataSourceRef)
            if (it.dataSourceRef == "save") ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("ok" to true)))
            else refresh()
        }
    }
    @AfterTest fun stop() = scope.cancel()

    private suspend fun save(spec: MutationCommandDef = command): MutationCommandResult = withTimeout(5000) {
        startControlMutation(runtime, window, source, spec, mapOf("data" to source.peekForm()), scope, null,
            draftForm = DraftFormSpec(dataSourceRef = "books", submit = spec)) { true }.await()
    }

    @Test fun acceptedVersionReplacesTheFormAndResetBaseline() = runBlocking {
        val result = save()
        assertEquals("succeeded", result.status)
        assertTrue(result.warnings.isEmpty())
        assertEquals(accepted, source.peekForm())
        assertEquals(accepted, result.acceptedDraft)
        assertEquals(1, source.peekSelection().rowIndex)
        assertFalse(source.isFormDirty())
        val state = NativeDraftState(assertNotNull(result.acceptedDraft))
        assertFalse(state.dirty(source.peekForm()))
        source.setFormField("note", "second edit")
        assertEquals("stored", JsonUtil.asStringMap(state.submitExtras(source.peekForm())["data"])["url"])
        assertTrue(state.dirty(source.peekForm()))
        assertEquals(accepted, state.resetExtras()["values"])
        assertEquals(listOf("save","books"), calls.toList())
    }

    @Test fun textEditDuringRefreshRemainsDirtyAgainstTheConfirmedRow() = runBlocking {
        refresh = {
            source.setFormField("title","Later")
            ForgeRuntime.DataSourceFetchResult(rows=listOf(accepted), form=accepted, selection=accepted)
        }
        val result = save()
        assertEquals("Later", source.peekForm()["title"])
        assertEquals(accepted, result.acceptedDraft)
        assertEquals(accepted, source.peekSelection().selected)
        assertTrue(source.isFormDirty())
        assertTrue(NativeDraftState(accepted).dirty(source.peekForm()))
    }

    @Test fun sameByteReplacementAndPendingPickerSurviveRefresh() = runBlocking {
        val field = "file"
        val file = buildJsonObject { put("name","cover");put("data","YWJj") }
        val owner = source.sourceForm()!!
        assertTrue(owner.beginSelection(field).settle(file))
        refresh = {
            assertTrue(owner.beginSelection(field).settle(file))
            ForgeRuntime.DataSourceFetchResult(rows = listOf(accepted))
        }
        val result = save(command.copy(clearFormFields = listOf(field)))
        assertNotNull(source.peekForm()[field])
        assertEquals(accepted, result.acceptedDraft)
        assertTrue(source.isFormDirty())
        source.setForm(edited)
        refresh = {
            owner.beginSelection(field)
            ForgeRuntime.DataSourceFetchResult(rows = listOf(accepted))
        }
        save()
        assertEquals(edited, source.peekForm())
        assertTrue(owner.reading(field))
    }

    @Test fun emptyDuplicatedWrongAndFailedRefreshNeverAcceptTheDraft() = runBlocking {
        for (rows in listOf(emptyList(),listOf(accepted,accepted),listOf(different),null)) {
            refresh = { ForgeRuntime.DataSourceFetchResult(rows = rows ?: error("Unavailable")) }
            val result = save()
            assertEquals("succeeded",result.status)
            assertEquals("refresh",result.warnings.single().stage)
            assertNull(result.acceptedDraft)
            assertEquals(edited,source.peekForm())
            assertEquals(before,source.peekSelection().selected)
        }
    }

    @Test fun writerAndSiblingRefreshCannotHydrateThisDraft() = runBlocking {
        val other = save(command.copy(refresh=listOf(RefreshSpec("other"))))
        assertEquals(edited, other.acceptedDraft)
        assertEquals(before, source.peekSelection().selected)
        assertEquals(edited, source.peekForm())
        val result = runtime.mutationCommands.execute(runtime, window, source, command)
        assertNull(result.acceptedDraft)
        assertEquals(edited, source.peekForm())
        assertEquals(before, source.peekSelection().selected)
        assertEquals(listOf("save","other","save","books"), calls.toList())
    }

    @Test fun successfulFileClearingIsNotAnUnsavedEdit() = runBlocking {
        val field = "file"
        source.setFormField(field, mapOf("name" to "cover"))
        val result = save(command.copy(refresh=emptyList(),clearFormFields=listOf(field)))
        val state = NativeDraftState(assertNotNull(result.acceptedDraft))
        assertNull(source.peekForm()[field])
        assertFalse(state.dirty(source.peekForm()))
        assertNull(state.baseline[field])
    }
}
