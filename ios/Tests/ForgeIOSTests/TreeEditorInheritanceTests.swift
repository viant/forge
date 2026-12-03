import XCTest
@testable import ForgeIOSRuntime

final class TreeEditorInheritanceTests: XCTestCase {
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
