import XCTest
@testable import ForgeIOSRuntime

final class TreeEditorAllActionsTests: XCTestCase {
    func testScopedBulkSelectionClearsTheEntireOppositeSide() async throws {
        struct Choice: Decodable { let selected: [String]; let excluded: [String] }
        struct Scenario: Decodable {
            let spec: TreeEditorSpec
            let rows: [[String: JSONValue]]
            let initial, targetAll, excludeAll: Choice
        }
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let source = root.appendingPathComponent("testdata/tree-editor/all-actions.json")
        let fixture = try JSONDecoder().decode(Scenario.self, from: Data(contentsOf: source))
        let spec = fixture.spec
        XCTAssertEqual(spec.selectionPolicy?.allActions, true)
        let hierarchy = TreeSelectionHierarchy(fixture.rows, spec: spec)
        let shown = hierarchy.shownScope(search: "")
        let runtime = DataSourceRuntime()
        let input = InputState(filter: ["Search": .string("producer filter")])
        await runtime.setForm(dataSourceID: "draft", values: [
            "selectedIds": .array(fixture.initial.selected.map(JSONValue.string)),
            "excludedIds": .array(fixture.initial.excluded.map(JSONValue.string)),
            "note": .string("preserve"),
        ])
        await runtime.setInput(dataSourceID: "draft", input: InputState(filter: input.filter, fetch: true))
        let stale = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
                                                    edit: .all(shown, .include, expectedInput: input), lifetime: nil)
        XCTAssertNil(stale)

        await runtime.setInput(dataSourceID: "draft", input: input)
        for (side, expected) in [(TreeSelectionSide.include, fixture.targetAll), (.exclude, fixture.excludeAll)] {
            let updated = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
                                                         edit: .all(shown, side, expectedInput: input), lifetime: nil)
            let form = try XCTUnwrap(updated)
            XCTAssertEqual(spec.treeIDs(in: form, side: .include), Set(expected.selected))
            XCTAssertEqual(spec.treeIDs(in: form, side: .exclude), Set(expected.excluded))
            XCTAssertEqual(form["note"], .string("preserve"))
        }
        let cleared = await runtime.editTreeSelection("draft", spec: spec, hierarchy: hierarchy,
                                                     edit: .all(shown, nil, expectedInput: input), lifetime: nil)
        let form = try XCTUnwrap(cleared)
        XCTAssertTrue(spec.treeIDs(in: form, side: .include).isEmpty)
        XCTAssertTrue(spec.treeIDs(in: form, side: .exclude).isEmpty)
    }
}
