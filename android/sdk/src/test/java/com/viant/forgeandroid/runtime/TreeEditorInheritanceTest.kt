package com.viant.forgeandroid.runtime

import java.io.File
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame

class TreeEditorInheritanceTest {
    @Test
    fun usesTheSharedInheritedSelectionContract() {
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(Json.parseToJsonElement(
            File("../../testdata/tree-editor/inherited-selection.json").readText(),
        )))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(
            """
            {
              "selectionMode":"includeExclude",
              "selectionPolicy":{
                "inheritSelection":true,
                "includeWhen":{"source":"row","field":"include","equals":true},
                "excludeWhen":{"source":"row","field":"exclude","equals":true}
              }
            }
            """.trimIndent(),
        )
        fun records(key: String) = (fixture[key] as List<*>).map(JsonUtil::asStringMap)
        val hierarchy = TreeSelectionHierarchy(records("nodes"), spec)
        var selection = TreeSelection()
        for (step in records("steps")) {
            val id = step.getValue("id") as String
            val side = if (step["mode"] == "include") TreeSelectionSide.Include else TreeSelectionSide.Exclude
            selection = hierarchy.toggle(selection, id, side, step["checked"] == true)
            val states = hierarchy.states(selection)
            val family = states.getValue("family")
            val version = states.getValue("version")
            assertEquals((step["selected"] as List<*>).toSet(), selection.selected)
            assertEquals((step["excluded"] as List<*>).toSet(), selection.excluded)
            assertEquals(step["family"], family.effective?.name?.lowercase())
            assertEquals(step["version"], version.effective?.name?.lowercase())
            assertEquals(step["familyMixedInclude"], family.mixedInclude)
            assertEquals(step["familyMixedExclude"], family.mixedExclude)
            assertEquals(step["versionCanInclude"], version.canInclude)
            assertEquals(step["versionCanExclude"], version.canExclude)
            assertEquals(step["excludeOnly"], states.getValue("exclude-only").effective?.name?.lowercase())
            assertEquals(step["includeOnly"], states.getValue("include-only").effective?.name?.lowercase())
        }
    }

    @Test
    fun usesTheSharedLeafSelectionContractAndPreservesTheDraft() {
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(Json.parseToJsonElement(
            File("../../testdata/tree-editor/leaf-selection.json").readText(),
        )))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(
            """
            {
              "selectedField":"choice.include", "excludedField":"choice.exclude",
              "selectionPolicy":{
                "bindDraft":true,
                "includeWhen":{"source":"row","field":"eligible","equals":true},
                "leafSelection":{"exclusiveGroupField":"group","exclusiveBranchField":"branch"}
              }
            }
            """.trimIndent(),
        )
        fun records(key: String) = (fixture[key] as List<*>).map(JsonUtil::asStringMap)
        val hierarchy = TreeSelectionHierarchy(records("nodes"), spec)
        var form: Map<String, Any?> = mapOf("choice" to mapOf("title" to "Keep", "exclude" to listOf("obsolete")))
        for (step in records("steps")) {
            val id = step.getValue("id") as String
            val before = TreeSelection.readForm(form, spec)
            val after = hierarchy.toggle(before, id, TreeSelectionSide.Include, step["checked"] == true)
            form = after.writeForm(form, spec)

            assertEquals(after, TreeSelection.readForm(form, spec))
            assertEquals((step["selected"] as List<*>).toSet(), after.selected, id)
            assertEquals(if (id == "empty-tier") setOf("obsolete") else emptySet(), after.excluded, id)
            assertEquals("Keep", SelectorUtil.resolve(form, "choice.title"))
            val states = hierarchy.states(after)
            assertEquals(step["mediumMixed"], states.getValue("a-medium").mixedInclude, id)
            assertEquals(step["highEnabled"], states.getValue("a-high").canInclude, id)
        }
    }

    @Test
    fun appliesBothBoundSelectorsWhilePreservingSiblingValues() {
        val spec = TreeEditorSpec(selectedField = "selection.0.selected", excludedField = "selection.0.excluded")
        val form = mapOf("name" to "Original", "selection" to listOf(mapOf("label" to "Existing")))
        val selection = TreeSelection(setOf("included"), setOf("excluded"))
        val updated = selection.writeForm(form, spec)

        assertEquals(selection, TreeSelection.readForm(updated, spec))
        assertEquals("Original", updated["name"])
        assertEquals("Existing", SelectorUtil.resolve(updated, "selection.0.label"))
        assertSame(form, selection.writeForm(form, spec.copy(excludedField = "selection.4.excluded")))
    }
}
