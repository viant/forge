package com.viant.forgeandroid.runtime

import java.io.File
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals

class TreeEditorAllActionsTest {
    @Test
    fun scopeUsesMatchingRowsAndClearsAllOfTheOppositeSide() {
        val raw = Json.parseToJsonElement(File("../../testdata/tree-editor/all-actions.json").readText())
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(raw))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(JsonUtil.anyToElement(fixture.getValue("spec")).toString())
        assertEquals(true, spec.selectionPolicy?.allActions)
        val tree = TreeSelectionHierarchy((fixture["rows"] as List<*>).map(JsonUtil::asStringMap), spec)
        fun expected(key: String): TreeSelection {
            val row = JsonUtil.asStringMap(fixture[key])
            fun ids(field: String) = (row[field] as List<*>).map { it.toString() }.toSet()
            return TreeSelection(ids("selected"), ids("excluded"))
        }
        val shown = tree.shownScope("")
        val targeted = tree.setAll(expected("initial"), shown, TreeSelectionSide.Include)
        assertEquals(expected("targetAll"), targeted)
        val excluded = tree.setAll(targeted, shown, TreeSelectionSide.Exclude)
        assertEquals(expected("excludeAll"), excluded)
        assertEquals(TreeSelection(), tree.setAll(excluded, shown, null))
    }
}
