package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.*

/** Synthetic editor. No data loader or host policy is needed to observe already published state. */
class DialogPredicateTest {
    private val metadata = JsonUtil.json.decodeFromString(WindowMetadata.serializer(), """
        {"dataSource":{"draft":{"autoFetch":false},"parent":{},"unused":{}},
         "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,
          "properties":{"closeDisabledWhen":{"source":"control","dataSourceRef":"parent","field":"loading","equals":true}},
          "actions":[{"id":"apply","close":true,"on":[{"event":"onClick","handler":"sample.apply"}],
           "visibleWhen":{"source":"authorization","field":"canEdit","equals":true},
           "disabledWhen":{"any":[
             {"source":"form","field":"busy","equals":true},
             {"not":{"all":[
               {"source":"control","dataSourceRef":"parent","field":"loaded","equals":true},
               {"source":"control","dataSourceRef":"parent","field":"loading","equals":false},
               {"source":"control","dataSourceRef":"parent","field":"stale","equals":false},
               {"source":"control","dataSourceRef":"parent","field":"error","empty":true},
               {"source":"collection","dataSourceRef":"parent","field":"0.editable","equals":true}]}}]}},
           {"id":"other","visibleWhen":{"source":"collection","dataSourceRef":"parent","field":"0.editable","exists":true}}
          ]}]}
    """.trimIndent())

    @Test fun footerTracksOnlyTheDeclaredStoresInItsOwnWindow() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val runtime = ForgeRuntime(emptyMap(), scope)
            var reads = 0
            runtime.registerDataSourceLoader { reads++; ForgeRuntime.DataSourceFetchResult() }
            val id = runtime.openWindowInline("editor", metadata = metadata).windowId
            val window = runtime.windowContext(id)
            val draft = window.context("draft")
            runtime.openDialog(id, "edit", emptyMap())
            val dialog = window.metadata.peek()!!.dialogs.single()
            val action = dialog.actions.first()
            val watched = dialog.predicateStores.predicateSignals(window, draft.dataSourceRef)
            assertSame(dialog.predicateStores, dialog.predicateStores)
            assertEquals(setOf(EditablePredicateStore("parent", "control"), EditablePredicateStore("parent", "collection")), watched.keys)
            val local = DashboardConditionDef(source = "control", field = "loading", equals = JsonPrimitive(false))
            val localDialog = DialogDef(closeDisabledWhen = local, actions = listOf(
                ActionDef(visibleWhen = local.copy(dataSourceRef = draft.dataSourceRef))
            ))
            val localSignals = localDialog.predicateStores.predicateSignals(window, draft.dataSourceRef)
            assertSame(draft.control.flow, localSignals.values.single())
            val localFacts = EditableOperationInputs(emptyMap(), emptyMap(), emptyMap(), emptyList(), emptyMap(),
                draft.input.peek(), draft.selection.peek(), draft.dataSourceRef, localSignals.mapValues { it.value.value })
            assertTrue(localFacts.allows(localDialog.closeCondition))
            assertTrue(localFacts.allows(localDialog.actions.single().visibleWhen))
            val parent = window.identity.dataSourceId("parent")
            val control = window.signals.control(parent)
            val records = window.signals.collection(parent)
            val allowed = listOf(mapOf("editable" to true))
            val ready = ControlState(resolved = true)
            // Neither matching draft data nor another open window grants access to this record.
            draft.metrics.set(mapOf("loaded" to true, "loading" to false, "stale" to false))
            draft.collection.set(allowed)
            val other = runtime.windowContext(runtime.openWindowInline("second", metadata = metadata).windowId)
            val otherParent = other.identity.dataSourceId("parent")
            other.signals.control(otherParent).set(ready)
            other.signals.collection(otherParent).set(allowed)
            fun facts(edit: Boolean = true) = EditableOperationInputs(
                draft.metrics.peek(), draft.form.peek(), window.peekWindowForm(), draft.collection.peek(),
                mapOf("canEdit" to edit), draft.input.peek(), draft.selection.peek(), draft.dataSourceRef,
                watched.mapValues { it.value.value }
            )
            fun disabled() = facts().allows(action.disabledWhen)
            assertFalse(facts(false).allows(action.visibleWhen))
            assertTrue(disabled())
            records.set(allowed)
            assertTrue(disabled())
            control.set(ready)
            assertFalse(disabled())
            control.set(ready.copy(loading = true))
            assertTrue(disabled())
            assertTrue(facts().allows(dialog.closeCondition))
            control.set(ready.copy(error = "Unavailable"))
            assertTrue(disabled())
            assertFalse(facts().allows(dialog.closeCondition))
            control.set(ControlState())
            assertTrue(disabled())
            control.set(ready)
            records.set(listOf(mapOf("editable" to false)))
            assertTrue(disabled())
            records.set(allowed)
            draft.setForm(mapOf("busy" to true))
            assertTrue(disabled())
            draft.setForm(emptyMap())
            assertFalse(disabled())
            assertTrue(facts().allows(action.visibleWhen))
            var calls = 0
            runtime.registerHandler("sample.apply") { calls++; true }
            runtime.activatePlainFooter(window, "edit", action, draft)
            assertFalse(window.dialogSignal("edit").peek().open)
            assertEquals(1, calls)
            assertNull(runtime.registeredSource(id, "parent"))
            assertEquals(0, reads)
        } finally { scope.cancel() }
    }

    @Test fun missingNamedControlIsNotFalseAndLocalDialogsKeepTheirInputs() {
        val missing = DashboardConditionDef(source = "control", dataSourceRef = "unknown", field = "loading", equals = JsonPrimitive(false))
        val facts = EditableOperationInputs(mapOf("loading" to false), mapOf("note" to "ready"), mapOf("active" to true),
            emptyList(), emptyMap(), InputState(parameters = mapOf("id" to 8)), SelectionState(rowIndex = 3), "draft")
        assertFalse(facts.allows(missing))
        assertFalse(facts.allows(missing.copy(equals = null, exists = true)))
        assertTrue(facts.allows(DashboardConditionDef(source = "form", field = "note", notEmpty = true)))
        assertTrue(facts.allows(DashboardConditionDef(source = "windowForm", field = "active", equals = JsonPrimitive(true))))
        assertTrue(facts.allows(DashboardConditionDef(source = "input", field = "parameters.id", equals = JsonPrimitive(8))))
        assertTrue(facts.allows(DashboardConditionDef(source = "selection", field = "rowIndex", equals = JsonPrimitive(3))))
        val unbound = EditableOperationInputs(emptyMap(), emptyMap(), emptyMap(), emptyList(), emptyMap(), null, null)
        assertFalse(unbound.allows(DashboardConditionDef(source = "selection", field = "rowIndex", exists = true)))
        assertTrue(DialogDef(actions = listOf(ActionDef(close = true))).predicateStores.isEmpty())
    }
}
