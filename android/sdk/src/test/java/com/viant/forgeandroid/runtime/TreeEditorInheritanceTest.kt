package com.viant.forgeandroid.runtime

import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertSame
import kotlin.test.assertTrue

class TreeEditorInheritanceTest {
    @Test
    fun leafCycleMovesRestoredBranchThroughExcludeAndClear() {
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(Json.parseToJsonElement(
            File("../../testdata/tree-editor/leaf-selection.json").readText(),
        )))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(
            """{"selectionMode":"includeExclude","selectionPolicy":{"allActions":true,"leafSelection":{"cycleIncludeExclude":true},
              "includeWhen":{"source":"row","field":"eligible","equals":true},
              "excludeWhen":{"source":"row","field":"eligible","equals":true}}}""",
        )
        val hierarchy = TreeSelectionHierarchy((fixture.getValue("nodes") as List<*>).map(JsonUtil::asStringMap), spec)
        val initial = TreeSelection(setOf("a-1", "a-2", "b-1"))
        assertEquals(TreeSelectionSide.Include, hierarchy.states(initial).getValue("a-medium").effective)
        val excluded = hierarchy.toggle(initial, "a-medium", TreeSelectionSide.Include, checked = false)
        assertEquals(TreeSelection(setOf("b-1"), setOf("a-1", "a-2")), excluded)
        val cleared = hierarchy.toggle(excluded, "a-medium", TreeSelectionSide.Include, checked = true)
        assertEquals(TreeSelection(setOf("b-1")), cleared)
        val bulk = hierarchy.setAll(cleared, hierarchy.shownScope("High leaf"), TreeSelectionSide.Include)
        assertEquals(TreeSelection(setOf("b-1", "a-4")), bulk)
    }

    @Test
    fun disabledIDsProtectCurrentDraftRowsAcrossLazyBranchesAndBulkEdits() {
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(
            """{"selectionMode":"includeExclude","lazyChildren":{"dataSourceRef":"children","parentParameter":"parent","hasChildrenField":"branch"},
               "selectionPolicy":{"bindDraft":true,"disabledIdsField":"rules.locked","allActions":true,"shownActions":true,
                 "includeWhen":{"source":"row","field":"available","equals":true},"excludeWhen":{"source":"row","field":"available","equals":true}}}""",
        )
        val parent = mapOf("id" to "parent", "available" to true, "branch" to true)
        val children = listOf(mapOf("id" to 7, "available" to true), mapOf("id" to "007", "available" to true),
            mapOf("id" to "unavailable", "available" to false))
        val before = TreeSelectionHierarchy(listOf(parent), spec)
        val loaded = TreeSelectionHierarchy(listOf(parent + ("children" to children)), spec)
        val draft = mapOf("rules" to mapOf("locked" to listOf(7.0, "parent", "offscreen")))
        val disabled = spec.disabledTreeIds(draft)
        assertEquals(setOf("7", "parent", "offscreen"), disabled)
        val initial = TreeSelection(setOf("parent"), setOf("offscreen"))
        assertFalse(before.canSelectShown(before.shownScope(""), disabled))
        val states = loaded.states(initial, disabled)
        assertEquals(TreeSelectionSide.Include, states.getValue("parent").effective)
        assertFalse(states.getValue("parent").canInclude)
        assertFalse(states.getValue("7").canExclude)
        assertTrue(states.getValue("007").canInclude)
        assertFalse(states.getValue("unavailable").canInclude)
        assertEquals(initial, loaded.toggle(initial, "7", TreeSelectionSide.Include, true, disabled))
        assertEquals(initial, loaded.toggle(initial, "parent", TreeSelectionSide.Include, false, disabled))
        val scope = loaded.shownScope("")
        val selected = loaded.editShown(initial, scope, true, disabled)
        assertEquals(TreeSelection(setOf("parent", "007"), setOf("offscreen")), selected)
        val excluded = loaded.setAll(initial, scope, TreeSelectionSide.Exclude, disabled)
        assertEquals(TreeSelection(setOf("parent"), setOf("offscreen", "007")), excluded)
        assertEquals(initial, loaded.editShown(selected, scope, false, disabled))
        assertEquals(initial, loaded.setAll(excluded, scope, null, disabled))
        val unlocked = spec.disabledTreeIds(mapOf("rules" to mapOf("locked" to emptyList<String>())))
        assertTrue("7" in loaded.toggle(initial, "7", TreeSelectionSide.Include, true, unlocked).selected)
    }

    @Test
    fun prefetchedChoicesOnlyParticipateAfterTheirBranchIsOpened() {
        val raw = Json.parseToJsonElement(File("../../testdata/tree-editor/opened-branches.json").readText())
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(raw))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(JsonUtil.anyToElement(fixture.getValue("spec")).toString())
        assertTrue(spec.selectionPolicy!!.openedBranchesOnly)
        val rows = (fixture.getValue("nodes") as List<*>).map(JsonUtil::asStringMap)
        val initial = rows.filter { spec.isTreeRowInitiallyExpanded(it, 0, 1) }.map { it["id"] as String }.toSet()
        val visited = TreeSelectionHierarchy(rows, spec, initial)
        val other = TreeSelection(setOf("outside-in"), setOf("outside-ex"))
        assertEquals(setOf("parent", "immediate", "branch"), visited.shownScope("").visible)
        for (side in listOf(TreeSelectionSide.Include, TreeSelectionSide.Exclude)) {
            val included = side == TreeSelectionSide.Include
            val expected = if (included) other.copy(selected = other.selected + "parent", excluded = other.excluded + "immediate") else other.copy(excluded = other.excluded + "parent")
            assertEquals(expected, visited.toggle(other, "parent", side, true))
            val opened = TreeSelectionHierarchy(rows, spec, initial + "branch")
            val withException = if (included) expected.copy(excluded = expected.excluded + "deep")
                else expected.copy(selected = expected.selected + "deep-include")
            assertEquals(withException, opened.toggle(other, "parent", side, true))
            assertEquals(other, opened.toggle(withException, "parent", side, false))
            if (included) {
                assertEquals(expected, visited.editShown(other, visited.shownScope(""), true))
                assertEquals(withException, opened.editShown(other, opened.shownScope(""), true))
                assertEquals(other, opened.editShown(withException, opened.shownScope(""), false))
                // A new result resets its opened set. Previously stored IDs outside it survive Clear All Shown.
                assertEquals(other.copy(excluded = other.excluded + "deep"),
                    visited.editShown(withException, visited.shownScope(""), false))
            }
        }
    }

    @Test
    fun shownActionsKeepTheSharedOffscreenChoicesAndOneWayExceptions() {
        val raw = Json.parseToJsonElement(File("../../testdata/tree-editor/shown-selection.json").readText())
        val fixture = JsonUtil.asStringMap(JsonUtil.elementToAny(raw))
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(JsonUtil.anyToElement(fixture.getValue("spec")).toString())
        assertEquals("Search", spec.selectionPolicy?.searchFilterField)
        val tree = TreeSelectionHierarchy((fixture["nodes"] as List<*>).map(JsonUtil::asStringMap), spec)
        fun expected(key: String): TreeSelection {
            val row = JsonUtil.asStringMap(fixture[key])
            fun ids(field: String) = (row[field] as List<*>).map { it.toString() }.toSet()
            return TreeSelection(ids("selected"), ids("excluded"))
        }
        for ((side, key) in listOf(TreeSelectionSide.Include to "includeParent", TreeSelectionSide.Exclude to "excludeParent")) {
            val choice = tree.toggle(expected("initial"), "whole", side, true)
            assertEquals(expected(key), choice)
            assertEquals(expected("initial"), tree.toggle(choice, "whole", side, false))
        }
        val results = tree.shownScope("")
        assertTrue(tree.canSelectShown(results))
        val selected = tree.editShown(expected("initial"), results, select = true)
        assertEquals(expected("selectShown"), selected)
        assertEquals(expected("clearShown"), tree.editShown(selected, results, select = false))
        val localMatch = tree.shownScope("Preferred choice")
        assertEquals(TreeSelection(setOf("earlier", "allowed")), tree.editShown(expected("initial"), localMatch, select = true))
    }

    @Test
    fun configuredTreePresentationExpandsMarkedRowsAndFindsCodes() {
        val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>(
            """{"defaultExpandedDepth":2,"initialExpandedField":"detail.open","searchFields":["detail.code"]}""",
        )
        val preset = mapOf("detail" to mapOf("open" to true, "code" to "AB-713"))
        val other = mapOf("detail" to mapOf("open" to "true", "code" to 439))
        assertTrue(spec.isTreeRowInitiallyExpanded(preset, 0, 0))
        assertFalse(spec.isTreeRowInitiallyExpanded(other, 0, 0))
        assertTrue(spec.matchesTreeSearch(preset, "First item", "ab-713"))
        assertTrue(spec.matchesTreeSearch(other, "Second item", "439"))
        assertFalse(spec.matchesTreeSearch(other, "Second item", "713"))
        assertTrue(TreeEditorSpec(defaultExpandedDepth = 1).isTreeRowInitiallyExpanded(other, 0, 0))
        assertFalse(TreeEditorSpec().matchesTreeSearch(preset, "First item", "713"))
    }
    @Test
    fun readsTheScopedBranchAndKeepsParentAndChildChoicesIndependent() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(403))
            server.enqueue(MockResponse().setHeader("Content-Type", "application/json")
                .setBody("""{"data":{"nodes":[{"id":{"id":"child:8"},"eligible":true,"detail":{"values":["10","11"]},"other":"omit"}]}}"""))
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val runtime = ForgeRuntime(mapOf("local" to EndpointConfig(server.url("/").toString())), scope)
                val metadata = WindowMetadata(view = ViewDef(content = ContentDef()), dataSources = mapOf(
                    "roots" to DataSourceDef(autoFetch = false),
                    "children" to DataSourceDef(autoFetch = false,
                        service = ServiceDef(endpoint = "local", uri = "/v1/api/datasources/tree/fetch", method = "POST"),
                        selectors = SelectorDef(data = "data.nodes")),
                ))
                val window = runtime.windowContext(runtime.openWindowInline("tree", metadata = metadata).windowId)
                val source = window.context("roots")
                source.setInputParameters(mapOf("Field" to "example", "Namespace" to "group", "Revision" to 10,
                    "Body" to mapOf("treeModelParam" to mapOf("scope" to "stable", "kinds" to listOf("a")))))
                val spec = JsonUtil.json.decodeFromString<TreeEditorSpec>("""
                    {"identityField":"id.id","selectionPolicy":{"includeWhen":{"source":"row","field":"eligible","equals":true},
                    "bindDraft":true,"draftRows":{"field":"choice.rows","projection":["detail.values","name"]}},
                    "lazyChildren":{"dataSourceRef":"children","parentParameter":"ParentID","hasChildrenField":"branch","parameters":[
                      {"from":"roots:input","to":"children:parameters","location":"parameters.Field","name":"Field","required":true},
                      {"from":"roots:input","to":"children:parameters","location":"parameters.Body.treeModelParam","name":"Model","required":true},
                      {"from":"roots:input","to":"children:parameters","location":"parameters.Namespace","name":"Namespace","required":true}
                    ]}}
                """.trimIndent())
                val binding = checkNotNull(spec.lazyChildren)
                val denied = assertFailsWith<HttpResponseException> {
                    runtime.readTreeEditorChildren(source, binding, "root:7") { true }
                }
                assertEquals(403, denied.status)
                val rows = runtime.readTreeEditorChildren(source, binding, "root:7") { true }
                assertEquals(listOf("child:8"), rows.map { treeSelectionIdentity(it, spec) })
                repeat(2) {
                    val request = checkNotNull(server.takeRequest(2, TimeUnit.SECONDS))
                    val envelope = JsonUtil.asStringMap(JsonUtil.elementToAny(Json.parseToJsonElement(request.body.readUtf8())))
                    assertEquals(mapOf("Field" to "example", "Namespace" to "group", "ParentID" to "root:7",
                        "Model" to mapOf("scope" to "stable", "kinds" to listOf("a"))), envelope["inputs"])
                }
                assertEquals(emptyList(), window.context("children").collection.peek())
                val tree = TreeSelectionHierarchy(listOf(mapOf("id" to mapOf("id" to "root:7"), "eligible" to true, "children" to rows)), spec)
                val child = TreeSelection(setOf("child:8"))
                val both = tree.toggle(child, "root:7", TreeSelectionSide.Include, true)
                assertEquals(setOf("root:7", "child:8"), both.selected)
                assertEquals(child, tree.toggle(both, "root:7", TreeSelectionSide.Include, false))
                val childRow = mapOf("id" to "child:8", "values" to mapOf("detail.values" to listOf("10", "11"), "name" to null))
                val rootRow = mapOf("id" to "root:7", "values" to mapOf("detail.values" to null, "name" to null))
                val draft = tree.writeForm(both, mapOf("unrelated" to true))
                assertEquals(listOf(childRow, rootRow), SelectorUtil.resolve(draft, "choice.rows"))
                val filtered = TreeSelectionHierarchy(emptyList(), spec)
                val retained = filtered.writeForm(child, draft)
                assertEquals(listOf(childRow), SelectorUtil.resolve(retained, "choice.rows"))
                assertEquals(true, retained["unrelated"])
            } finally {
                scope.cancel()
            }
        }
    }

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
