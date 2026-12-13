import XCTest
@testable import ForgeIOSRuntime

final class TreeEditorInheritanceTests: XCTestCase {
    func testLeafCycleMovesRestoredBranchThroughExcludeAndClear() throws {
        struct Fixture: Decodable { let nodes: [[String: JSONValue]] }
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: root.appendingPathComponent("testdata/tree-editor/leaf-selection.json")))
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(#"""
        {"selectionMode":"includeExclude","selectionPolicy":{"allActions":true,"leafSelection":{"cycleIncludeExclude":true},
          "includeWhen":{"source":"row","field":"eligible","equals":true},
          "excludeWhen":{"source":"row","field":"eligible","equals":true}}}
        """#.utf8))
        let hierarchy = TreeSelectionHierarchy(fixture.nodes, spec: spec)
        var selected: Set<String> = ["a-1", "a-2", "b-1"]
        var excluded: Set<String> = []
        XCTAssertEqual(hierarchy.states(selected: selected, excluded: excluded)["a-medium"]?.effective, .include)
        hierarchy.toggle("a-medium", side: .include, checked: false, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["b-1"])
        XCTAssertEqual(excluded, ["a-1", "a-2"])
        hierarchy.toggle("a-medium", side: .include, checked: true, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["b-1"])
        XCTAssertTrue(excluded.isEmpty)
        hierarchy.setAll(hierarchy.shownScope(search: "High leaf"), side: .include, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["b-1", "a-4"])
    }

    func testDisabledIDsFollowTheBoundDraftAcrossLazyBranchesAndBulkEdits() async throws {
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(#"""
        {"selectionMode":"includeExclude","lazyChildren":{"dataSourceRef":"children","parentParameter":"parent","hasChildrenField":"branch"},
         "selectionPolicy":{"bindDraft":true,"disabledIdsField":"rules.locked","allActions":true,"shownActions":true,
            "includeWhen":{"source":"row","field":"available","equals":true},"excludeWhen":{"source":"row","field":"available","equals":true}}}
        """#.utf8))
        let roots: [[String: JSONValue]] = [["id": .string("parent"), "available": .bool(true), "branch": .bool(true)]]
        let children: [JSONValue] = [
            .object(["id": .number(7), "available": .bool(true)]),
            .object(["id": .string("007"), "available": .bool(true)]),
            .object(["id": .string("unavailable"), "available": .bool(false)])
        ]
        let loaded = [roots[0].merging(["children": .array(children)]) { _, value in value }]
        let before = TreeSelectionHierarchy(roots, spec: spec)
        let after = TreeSelectionHierarchy(loaded, spec: spec)
        let runtime = DataSourceRuntime()
        let draft: [String: JSONValue] = [
            "rules": .object(["locked": .array([.number(7), .string("parent"), .string("offscreen")])]),
            "selectedIds": .array([.string("parent")]), "excludedIds": .array([.string("offscreen")])
        ]
        let disabled = TreeEditorSpec.disabledTreeIDs(spec.disabledTreeValues(in: draft))
        XCTAssertEqual(disabled, ["7", "parent", "offscreen"])
        XCTAssertFalse(before.canSelectShown(before.shownScope(search: ""), disabled: disabled))
        let states = after.states(selected: ["parent"], excluded: ["offscreen"], disabled: disabled)
        XCTAssertEqual(states["parent"]?.effective, .include)
        XCTAssertEqual(states["parent"]?.canInclude, false)
        XCTAssertEqual(states["7"]?.canExclude, false)
        XCTAssertEqual(states["007"]?.canInclude, true)
        XCTAssertEqual(states["unavailable"]?.canInclude, false)

        await runtime.setForm(dataSourceID: "draft", values: draft)
        let blocked = await runtime.editTreeSelection("draft", spec: spec, hierarchy: after, key: "7", side: .include, checked: true, lifetime: nil)
        XCTAssertNil(blocked)
        let scope = after.shownScope(search: "")
        for edit: TreeSelectionEdit in [.shown(scope, select: true, expectedInput: nil), .all(scope, .exclude, expectedInput: nil)] {
            await runtime.setForm(dataSourceID: "draft", values: draft)
            let result = await runtime.editTreeSelection("draft", spec: spec, hierarchy: after, edit: edit, lifetime: nil)
            let form = try XCTUnwrap(result)
            XCTAssertTrue(spec.treeIDs(in: form, side: .include).contains("parent"))
            XCTAssertTrue(spec.treeIDs(in: form, side: .exclude).contains("offscreen"))
            let all = spec.treeIDs(in: form, side: .include).union(spec.treeIDs(in: form, side: .exclude))
            XCTAssertEqual(all, ["007", "parent", "offscreen"])
            let clear = await runtime.editTreeSelection("draft", spec: spec, hierarchy: after, edit: .all(scope, nil, expectedInput: nil), lifetime: nil)
            let cleared = try XCTUnwrap(clear)
            XCTAssertEqual(spec.treeIDs(in: cleared, side: .include), ["parent"])
            XCTAssertEqual(spec.treeIDs(in: cleared, side: .exclude), ["offscreen"])
        }
        var unlocked = draft
        unlocked["rules"] = .object(["locked": .array([])])
        await runtime.setForm(dataSourceID: "draft", values: unlocked)
        let allowed = await runtime.editTreeSelection("draft", spec: spec, hierarchy: after, key: "7", side: .include, checked: true, lifetime: nil)
        XCTAssertNotNil(allowed)
    }

    func testPrefetchedChoicesFollowOpenedBranchesForParentAndShownActions() throws {
        struct Fixture: Decodable { let spec: TreeEditorSpec; let nodes: [[String: JSONValue]] }
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: root.appendingPathComponent("testdata/tree-editor/opened-branches.json")))
        XCTAssertEqual(fixture.spec.selectionPolicy?.openedBranchesOnly, true)
        let initial = TreeSelectionHierarchy(fixture.nodes, spec: fixture.spec, openedBranches: ["parent"])
        var selected: Set<String> = ["offscreen"], excluded: Set<String> = []
        initial.toggle("parent", side: .include, checked: true, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["offscreen", "parent"])
        XCTAssertEqual(excluded, ["immediate"])
        initial.editShown(initial.shownScope(search: ""), select: false, selected: &selected, excluded: &excluded)
        let visited = TreeSelectionHierarchy(fixture.nodes, spec: fixture.spec, openedBranches: ["parent", "branch"])
        visited.toggle("parent", side: .exclude, checked: true, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["offscreen", "deep-include"])
        XCTAssertEqual(excluded, ["parent"])
        visited.toggle("parent", side: .exclude, checked: false, selected: &selected, excluded: &excluded)
        visited.editShown(visited.shownScope(search: ""), select: true, selected: &selected, excluded: &excluded)
        XCTAssertEqual(excluded, ["immediate", "deep"])
        initial.editShown(initial.shownScope(search: ""), select: false, selected: &selected, excluded: &excluded)
        XCTAssertEqual(excluded, ["deep"])
        XCTAssertEqual(selected, ["offscreen"])
    }

    func testShownActionsUseTheCurrentSearchAndKeepOutOfScopeDraftIDs() async throws {
        struct Choice: Decodable { let selected: [String]; let excluded: [String] }
        struct Scenario: Decodable {
            let spec: TreeEditorSpec
            let nodes: [[String: JSONValue]]
            let initial, selectShown, clearShown, includeParent, excludeParent: Choice
        }
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let fixture = try JSONDecoder().decode(Scenario.self, from: Data(contentsOf:
            root.appendingPathComponent("testdata/tree-editor/shown-selection.json")))
        let spec = fixture.spec
        XCTAssertEqual(spec.selectionPolicy?.searchFilterField, "Search")
        let hierarchy = TreeSelectionHierarchy(fixture.nodes, spec: spec)
        let shown = hierarchy.shownScope(search: "")
        XCTAssertTrue(hierarchy.canSelectShown(shown))
        for side: TreeSelectionSide in [.include, .exclude] {
            var selected = Set(fixture.initial.selected)
            var excluded = Set(fixture.initial.excluded)
            hierarchy.toggle("whole", side: side, checked: true, selected: &selected, excluded: &excluded)
            let expected = side == .include ? fixture.includeParent : fixture.excludeParent
            XCTAssertEqual(selected, Set(expected.selected))
            XCTAssertEqual(excluded, Set(expected.excluded))
            hierarchy.toggle("whole", side: side, checked: false, selected: &selected, excluded: &excluded)
            XCTAssertEqual(selected, Set(fixture.initial.selected))
            XCTAssertEqual(excluded, Set(fixture.initial.excluded))
        }
        let runtime = DataSourceRuntime()
        let input = InputState(filter: ["Search": .string("producer term")])
        await runtime.setForm(dataSourceID: "draft", values: [
            "selectedIds": .array(fixture.initial.selected.map(JSONValue.string)), "unrelated": .bool(true),
        ])
        await runtime.setInput(dataSourceID: "draft", input: InputState(filter: ["Search": .string("newer search")], fetch: true))
        let late = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
            edit: .shown(shown, select: true, expectedInput: input), lifetime: nil)
        XCTAssertNil(late)

        await runtime.setInput(dataSourceID: "draft", input: input)
        let selected = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
            edit: .shown(shown, select: true, expectedInput: input), lifetime: nil)
        let selectedForm = try XCTUnwrap(selected)
        XCTAssertEqual(spec.treeIDs(in: selectedForm, side: .include), Set(fixture.selectShown.selected))
        XCTAssertEqual(spec.treeIDs(in: selectedForm, side: .exclude), Set(fixture.selectShown.excluded))
        XCTAssertEqual(selectedForm["unrelated"], .bool(true))
        let cleared = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
            edit: .shown(shown, select: false, expectedInput: input), lifetime: nil)
        let clearedForm = try XCTUnwrap(cleared)
        XCTAssertEqual(spec.treeIDs(in: clearedForm, side: .include), Set(fixture.clearShown.selected))
        XCTAssertEqual(spec.treeIDs(in: clearedForm, side: .exclude), Set(fixture.clearShown.excluded))
    }

    func testConfiguredTreePresentationExpandsMarkedRowsAndFindsCodes() throws {
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(#"""
        {"defaultExpandedDepth":2,"initialExpandedField":"detail.open","searchFields":["detail.code"]}
        """#.utf8))
        let preset: [String: JSONValue] = ["detail": .object(["open": .bool(true), "code": .string("AB-713")])]
        let other: [String: JSONValue] = ["detail": .object(["open": .string("true"), "code": .number(439)])]
        XCTAssertTrue(spec.isTreeRowInitiallyExpanded(preset, depth: 0))
        XCTAssertFalse(spec.isTreeRowInitiallyExpanded(other, depth: 0))
        XCTAssertTrue(spec.matchesTreeSearch(preset, label: "First item", query: "ab-713"))
        XCTAssertTrue(spec.matchesTreeSearch(other, label: "Second item", query: "439"))
        XCTAssertFalse(spec.matchesTreeSearch(other, label: "Second item", query: "713"))
        XCTAssertTrue(TreeEditorSpec(defaultExpandedDepth: 1).isTreeRowInitiallyExpanded(other, depth: 0))
        XCTAssertFalse(TreeEditorSpec().matchesTreeSearch(preset, label: "First item", query: "713"))
    }
    func testLazyBranchSelectionKeepsEachExplicitIdentity() throws {
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(#"""
        {"identityField":"id.id","lazyChildren":{"dataSourceRef":"children","parentParameter":"ParentID","hasChildrenField":"branch"},
        "selectionPolicy":{"includeWhen":{"source":"row","field":"eligible","equals":true}}}
        """#.utf8))
        let rows = try JSONDecoder().decode([[String: JSONValue]].self, from: Data(#"""
        [{"id":{"id":"root:7"},"eligible":true,"children":[{"id":{"id":"child:8"},"eligible":true}]}]
        """#.utf8))
        let hierarchy = TreeSelectionHierarchy(rows, spec: spec)
        var selected: Set<String> = ["child:8"]
        var excluded: Set<String> = []
        hierarchy.toggle("root:7", side: .include, checked: true, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["root:7", "child:8"])
        hierarchy.toggle("root:7", side: .include, checked: false, selected: &selected, excluded: &excluded)
        XCTAssertEqual(selected, ["child:8"])
    }

    private struct Scenario: Decodable {
        let nodes: [[String: JSONValue]]
        let steps: [Step]
        struct Step: Decodable {
            let id, mode: String
            let checked, familyMixedInclude, familyMixedExclude, versionCanInclude, versionCanExclude: Bool
            let selected, excluded: [String]
            let family, version, excludeOnly, includeOnly: String?
        }
    }

    private func fixture() throws -> (TreeEditorSpec, Scenario, TreeSelectionHierarchy) {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let file = root.appendingPathComponent("testdata/tree-editor/inherited-selection.json")
        let scenario = try JSONDecoder().decode(Scenario.self, from: Data(contentsOf: file))
        let source = #"{"selectionMode":"includeExclude","selectedField":"choice.include","excludedField":"choice.exclude","selectionPolicy":{"inheritSelection":true,"bindDraft":true,"includeWhen":{"source":"row","field":"include","equals":true},"excludeWhen":{"source":"row","field":"exclude","equals":true}}}"#
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(source.utf8))
        XCTAssertEqual(TreeSelectionHierarchy.identity(["id": .number(1.5)], spec: spec), "1.5")
        XCTAssertEqual(spec.treeIDs(in: ["choice": .object(["include": .array([.number(1.5), .number(17)])])], side: .include), Set(["1.5", "17"]))
        XCTAssertEqual(spec.selectionPolicy?.inheritSelection, true)
        return (spec, scenario, TreeSelectionHierarchy(scenario.nodes, spec: spec))
    }

    func testSharedTransitionsAndBoundDraft() async throws {
        let (spec, scenario, hierarchy) = try fixture()
        let runtime = DataSourceRuntime()
        let lifetime = DialogReceiptLifetime()
        await runtime.setForm(dataSourceID: "draft", values: ["note": .string("keep"), "choice": .object(["sibling": .bool(true)])])
        for step in scenario.steps {
            let side = try XCTUnwrap(TreeSelectionSide(rawValue: step.mode))
            _ = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy, key: step.id, side: side, checked: step.checked, lifetime: lifetime)
            let form = await runtime.form(dataSourceID: "draft")
            let selected = spec.treeIDs(in: form, side: .include)
            let excluded = spec.treeIDs(in: form, side: .exclude)
            XCTAssertEqual(selected, Set(step.selected))
            XCTAssertEqual(excluded, Set(step.excluded))
            XCTAssertEqual(form["note"], .string("keep"))
            XCTAssertEqual(form["choice"]?.objectValue?["sibling"], .bool(true))
            let states = hierarchy.states(selected: selected, excluded: excluded)
            XCTAssertEqual(states["family"]?.effective?.rawValue, step.family)
            XCTAssertEqual(states["family"]?.mixedInclude, step.familyMixedInclude)
            XCTAssertEqual(states["family"]?.mixedExclude, step.familyMixedExclude)
            XCTAssertEqual(states["version"]?.effective?.rawValue, step.version)
            XCTAssertEqual(states["version"]?.canInclude, step.versionCanInclude)
            XCTAssertEqual(states["version"]?.canExclude, step.versionCanExclude)
            XCTAssertEqual(states["exclude-only"]?.effective?.rawValue, step.excludeOnly)
            XCTAssertEqual(states["include-only"]?.effective?.rawValue, step.includeOnly)
        }
        lifetime.retire()
        let late = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy, key: "family", side: .include, checked: true, lifetime: lifetime)
        XCTAssertNil(late)
    }
}

extension TreeEditorInheritanceTests {
    func testRuntimePublishesProjectedRowsAndRetainsHiddenSelections() async throws {
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(#"""
        {"identityField":"key.id","selectionMode":"includeExclude","selectionPolicy":{
          "bindDraft":true,"draftRows":{"field":"choice.rows","projection":["name","details.values"]},
          "includeWhen":{"source":"row","field":"allowed","equals":true},
          "excludeWhen":{"source":"row","field":"allowed","equals":true}},
         "lazyChildren":{"dataSourceRef":"children","parentParameter":"ParentID","hasChildrenField":"branch"}}
        """#.utf8))
        let rows = try JSONDecoder().decode([[String: JSONValue]].self, from: Data(#"""
        [{"key":{"id":"root"},"name":"Root","allowed":true,
          "children":[{"key":{"id":"child"},"name":"Child","details":{"values":[1,2]},"allowed":true,"other":"omit"}]}]
        """#.utf8))
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(#"{"view":{"content":{}},"dataSource":{"draft":{}}}"#.utf8))
        let runtime = ForgeRuntime()
        let windowID = await runtime.openWindowInline(key: "tree", title: "Tree", metadata: metadata).id
        let hierarchy = TreeSelectionHierarchy(rows, spec: spec)
        await runtime.editTreeSelection(windowID: windowID, ref: "draft", spec: spec, hierarchy: hierarchy,
                                        key: "child", side: .exclude, checked: true, dialog: nil)
        var root = rows[0]
        root.removeValue(forKey: "children")
        let filtered = TreeSelectionHierarchy([root], spec: spec)
        await runtime.editTreeSelection(windowID: windowID, ref: "draft", spec: spec, hierarchy: filtered,
                                        key: "root", side: .include, checked: true, dialog: nil)
        let form = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
        XCTAssertEqual(form["selectedIds"], .array([.string("root")]))
        XCTAssertEqual(form["excludedIds"], .array([.string("child")]))
        XCTAssertEqual(form["choice"]?.objectValue?["rows"], .array([
            .object(["id": .string("root"), "values": .object(["name": .string("Root"), "details.values": .null])]),
            .object(["id": .string("child"), "values": .object(["name": .string("Child"), "details.values": .array([.number(1), .number(2)])])])
        ]))
        await runtime.editTreeSelection(windowID: windowID, ref: "draft", spec: spec, hierarchy: hierarchy,
                                        key: "child", side: .exclude, checked: false, dialog: nil)
        let updated = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
        XCTAssertEqual(updated["choice"]?.objectValue?["rows"]?.arrayValue?.compactMap { $0.objectValue?["id"] }, [.string("root")])
    }

    func testRuntimePublishesOnlyExplicitIDsAndRejectsStaleDialog() async throws {
        let (spec, _, hierarchy) = try fixture()
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(#"{"view":{"content":{}},"dataSource":{"draft":{}}}"#.utf8))
        let runtime = ForgeRuntime()
        let windowID = await runtime.openWindowInline(key: "tree", title: "Tree", metadata: metadata).id
        let key = "draft"
        await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: key, values: ["note": .string("keep")])
        await runtime.editTreeSelection(windowID: windowID, ref: key, spec: spec, hierarchy: hierarchy,
                                        key: "family", side: .include, checked: true, dialog: nil)
        await runtime.editTreeSelection(windowID: windowID, ref: key, spec: spec, hierarchy: hierarchy,
                                        key: "version", side: .exclude, checked: true, dialog: nil)
        let expected: [String: JSONValue] = ["note": .string("keep"), "choice": .object([
            "include": .array([.string("family")]), "exclude": .array([.string("version")])
        ])]
        let published = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: key)
        XCTAssertEqual(published, expected)
        await runtime.editTreeSelection(windowID: windowID, ref: key, spec: spec, hierarchy: hierarchy,
                                        key: "family", side: .exclude, checked: true, dialog: ("closed", UUID()))
        let stored = await runtime.formJSONValue(windowID: windowID, dataSourceRef: key)
        XCTAssertEqual(stored, expected)
    }
}

extension TreeEditorInheritanceTests {
    func testLeafSelectionPublishesOnlyEligibleLeavesAndPreservesTheDraft() async throws {
        struct Scenario: Decodable {
            struct Step: Decodable {
                let id: String
                let checked: Bool
                let selected: [String]
                let mediumMixed, highEnabled: Bool
            }
            let nodes: [[String: JSONValue]]
            let steps: [Step]
        }
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let scenario = try JSONDecoder().decode(Scenario.self, from: Data(contentsOf: root.appendingPathComponent("testdata/tree-editor/leaf-selection.json")))
        let specJSON = #"{"selectedField":"choice.include","excludedField":"choice.exclude","selectionPolicy":{"bindDraft":true,"includeWhen":{"source":"row","field":"eligible","equals":true},"leafSelection":{"exclusiveGroupField":"group","exclusiveBranchField":"branch"}}}"#
        let spec = try JSONDecoder().decode(TreeEditorSpec.self, from: Data(specJSON.utf8))
        let hierarchy = TreeSelectionHierarchy(scenario.nodes, spec: spec)
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(#"{"view":{"content":{}},"dataSource":{"draft":{}}}"#.utf8))
        let runtime = ForgeRuntime()
        let windowID = await runtime.openWindowInline(key: "leaf-tree", title: "Tree", metadata: metadata).id
        await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: "draft", values: ["choice": .object(["exclude": .array([.string("obsolete")]), "title": .string("Keep")])])
        for step in scenario.steps {
            await runtime.editTreeSelection(windowID: windowID, ref: "draft", spec: spec, hierarchy: hierarchy,
                                            key: step.id, side: .include, checked: step.checked, dialog: nil)
            let published = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
            let stored = await runtime.formJSONValue(windowID: windowID, dataSourceRef: "draft")
            XCTAssertEqual(published, stored)
            let selected = spec.treeIDs(in: published, side: .include)
            let excluded = spec.treeIDs(in: published, side: .exclude)
            XCTAssertEqual(selected, Set(step.selected), step.id)
            XCTAssertEqual(excluded, step.id == "empty-tier" ? Set(["obsolete"]) : [])
            XCTAssertEqual(published["choice"]?.objectValue?["title"], .string("Keep"))
            let states = hierarchy.states(selected: selected, excluded: excluded)
            XCTAssertEqual(states["a-medium"]?.mixedInclude, step.mediumMixed, step.id)
            XCTAssertEqual(states["a-high"]?.canInclude, step.highEnabled, step.id)
        }
        await runtime.editTreeSelection(windowID: windowID, ref: "draft", spec: spec, hierarchy: hierarchy,
                                        key: "a-4", side: .include, checked: false, dialog: ("closed", UUID()))
        let final = await runtime.formJSONValue(windowID: windowID, dataSourceRef: "draft")
        XCTAssertEqual(spec.treeIDs(in: final, side: .include), Set(["b-1", "a-4"]))
    }
}
