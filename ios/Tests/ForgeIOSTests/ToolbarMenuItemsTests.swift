@testable import ForgeIOSRuntime
@testable import ForgeIOSUI
import XCTest

final class ToolbarMenuItemsTests: XCTestCase {
    func testMergesLoadedRowsWithAuthoredChildrenAndBindsOnlyAuthoredActions() throws {
        let menu = try JSONDecoder().decode(ToolbarItemDef.self, from: Data("""
        {"id":"options","menuItems":[{"id":"fixed","label":"Alpha 10"}],
         "menuItemsFrom":{"field":"choices.rows","on":[{"event":"onClick","handler":"fixture.open","args":["prefix"]}]}}
        """.utf8))
        let rows = try JSONDecoder().decode(JSONValue.self, from: Data("""
        [{"id":"fixed","label":"Duplicate"},{"id":"z","label":"Zeta","priority":-1},
         {"id":"a","label":"alpha 2","value":"scope","disabled":true,"on":[{"handler":"different"}]},{"id":"invalid"}]
        """.utf8))
        XCTAssertEqual(menu.resolvedMenuItems(windowForm: [:]).map(\.id), ["fixed"])
        let items = menu.resolvedMenuItems(windowForm: ["choices": .object(["rows": rows])])
        XCTAssertEqual(items.map(\.id), ["z", "a", "fixed"])
        XCTAssertEqual(items[1].on.first?.action, "fixture.open")
        XCTAssertEqual(items[1].on.first?.args, ["prefix", "a", "scope"])
        XCTAssertEqual(items[1].disabled, true)
    }
}

private actor MenuRequests {
    private(set) var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    func record(_ request: ForgeRuntime.DataSourceFetchRequest) { calls.append(request) }
}

extension ToolbarMenuItemsTests {
    private func shelf(_ roles: [String]) throws -> WindowMetadata {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/operations.json"))
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        raw["authorizationSnapshot"] = ["principal": ["subject": "fixture", "roles": roles, "features": []]]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    func testPrimaryAndMenuOperationUseLiveSelectionAndRole() async throws {
        for granted in [true, false] {
            let runtime = ForgeRuntime()
            let metadata = try shelf(granted ? ["librarian"] : [])
            let id = await runtime.openWindowInline(key: "shelf", title: "Shelf", metadata: metadata).id
            let live = await runtime.windowMetadata(id: id)
            let table = try XCTUnwrap(live?.view?.content?.containers.first)
            let container = try XCTUnwrap(PrimitivePairing.scopedContainers(table).first { $0.editableCollection != nil })
            let spec = try XCTUnwrap(container.editableCollection)
            let toolbar = try XCTUnwrap(container.table?.operationToolbar)
            let group = toolbar.group(spec.operations ?? [])
            XCTAssertEqual(group.primary?.id, "inspect")
            XCTAssertEqual(group.menu.map(\.id), ["mark"])
            XCTAssertTrue(group.inline.isEmpty)
            let source = try XCTUnwrap(spec.dataSourceRef)
            await runtime.registerDataSourceLoader { _ in XCTFail("An operation must not infer a datasource request"); return nil }
            await runtime.activateEditableOperation(windowID: id, source: source, collection: spec, operation: try XCTUnwrap(group.primary))
            let inspected = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(inspected["inspected"], .bool(true))

            let mark = try XCTUnwrap(group.menu.first)
            var expected: JSONValue?
            for ids in [[], [5], [9, 5], [5, 9, 1], []] {
                let rows = ids.map { ["id": JSONValue.number(Double($0))] }
                await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: source,
                    selection: .init(selected: rows.last, selection: rows))
                let presentation = await runtime.editableOperationPresentation(windowID: id, source: source, collection: spec)
                let allowed = granted && (1...2).contains(ids.count)
                XCTAssertEqual(presentation[mark.id]?.visible, granted)
                XCTAssertEqual(presentation[mark.id]?.disabled, !allowed)
                await runtime.activateEditableOperation(windowID: id, source: source, collection: spec, operation: mark)
                let form = await runtime.windowFormJSONValue(windowID: id)
                if allowed { expected = .array(rows.compactMap { $0["id"] }) }
                XCTAssertEqual(form["marked"], expected)
            }
        }
    }

    func testNestedMenuChecksLeafAndAncestorsAtActivation() async throws {
        let metadata = try shelf([])
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "shelf", title: "Shelf", metadata: metadata).id
        let live = await runtime.windowMetadata(id: id)
        let container = try XCTUnwrap(live?.view?.content?.containers.first)
        let source = try XCTUnwrap(container.dataSourceRef)
        let context = ExecutionContext(windowID: id, dataSourceRef: source)
        let menu = try XCTUnwrap(container.table?.operationToolbar?.menu)
        XCTAssertEqual(menu.label, "Tools")
        var parent = try XCTUnwrap(menu.menuItems?.first)
        let leaf = try XCTUnwrap(parent.menuItems.first)
        XCTAssertEqual([parent.id, leaf.id], ["browse", "again"])
        let requests = MenuRequests()
        await runtime.registerDataSourceLoader { request in
            await requests.record(request)
            return .init(rows: [])
        }
        await runtime.setWindowFormValue(windowID: id, values: ["branchId": .number(7), "phrase": .string("  dune  "), "locked": .bool(true)])
        await runtime.activateToolbarMenuItem([parent, leaf], context: context)
        await runtime.setWindowFormValue(windowID: id, values: ["locked": .bool(false)])
        parent.disabled = true
        await runtime.activateToolbarMenuItem([parent, leaf], context: context)
        parent.disabled = false
        parent.requiresSelection = true
        await runtime.activateToolbarMenuItem([parent, leaf], context: context)
        let blocked = await requests.calls
        XCTAssertTrue(blocked.isEmpty)
        await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: source, selection: .init(selected: ["id": .number(19)]))
        await runtime.activateToolbarMenuItem([parent, leaf], context: context)
        let calls = await requests.calls
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls.first?.resolvedInputs, ["branch": .number(7), "query": .string("dune"), "limit": .number(25), "offset": .number(0)])
        XCTAssertEqual(calls.first?.bypassCache, true)
    }
}
