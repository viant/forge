import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI
#if os(macOS)
import SwiftUI
import AppKit
#endif

private actor DialogReads {
    private(set) var requests: [ForgeRuntime.DataSourceFetchRequest] = []
    private var waiting: CheckedContinuation<Void, Never>?
    var pending: Bool { waiting != nil }
    func release() { waiting?.resume(); waiting = nil }

    func read(_ request: ForgeRuntime.DataSourceFetchRequest, member: Int = 7, hold: Bool = false) async throws -> ForgeRuntime.DataSourceFetchResult {
        requests.append(request)
        switch request.dataSourceRef {
        case "membership": return .init(rows: [["id": .number(Double(member))]])
        case "books": return .init(rows: [["id": .number(19), "title": .string("Tides"), "author": .string("R.")]])
        case "detail":
            if hold { await withCheckedContinuation { waiting = $0 } }
            return .init(rows: [["id": .number(19), "title": .string("High tide")]])
        default: XCTFail("Unexpected datasource: \(request.dataSourceRef)"); return .init()
        }
    }
}

final class TableDialogLinkTests: XCTestCase {
    private func metadata(authorized: Bool = true) throws -> WindowMetadata {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/dialog-links.json"))
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        raw["authorizationSnapshot"] = ["principal": ["roles": authorized ? ["librarian"] : []], "account": ["id": 7]]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    private func waitFor(_ ready: () async -> Bool) async throws {
        for _ in 0..<300 {
            if await ready() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Timed out waiting for native dialog state")
    }

    func testDialogLinkResolvesAndAwaitsCloseAfterSingleAuthorizedRead() async throws {
        for form in ["", "phone", "tablet"] {
            let runtime = ForgeRuntime(targetContext: .init(platform: "ios", formFactor: form, surface: "app"))
            let id = await runtime.openWindowInline(key: "shelfLinks", title: "Library", metadata: try metadata()).id
            let resolved = await runtime.windowMetadata(id: id)
            let table = try XCTUnwrap(resolved?.view?.content?.containers.first { $0.id == "catalog" })
            let column = try XCTUnwrap(table.table?.columns.first)
            let row: [String: JSONValue] = ["id": .number(19), "title": .string("Tides")]
            let target = resolveColumnLinkTargetFromContext(column: column, context: .init(row: row, value: row["title"]))
            guard case .dialog(let dialogID, let parameters, let awaitResult) = target else { return XCTFail("Missing dialog link") }
            XCTAssertEqual(parameters, ["book": .number(19)])
            XCTAssertTrue(awaitResult)
            let reads = DialogReads()
            await runtime.registerDataSourceLoader { try await reads.read($0) }
            // A stale button must not bypass the container's referenced reader.
            _ = await runtime.activateTableDialog(windowID: id, source: "books", container: table, row: row,
                dialogID: dialogID, parameters: parameters, awaitResult: awaitResult)
            let blocked = await reads.requests
            XCTAssertTrue(blocked.isEmpty)
            await runtime.setWindowFormValue(windowID: id, values: ["branch": .number(7)])
            await runtime.automaticallyRefreshDataSourceCollection(windowID: id, dataSourceRef: "membership", fetchData: true)
            let action = Task {
                await runtime.activateTableDialog(windowID: id, source: "books", container: table, row: row,
                    dialogID: dialogID, parameters: parameters, awaitResult: awaitResult)
            }
            try await waitFor { await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")["message"] == .string("High tide") }
            let payload: [String: JSONValue] = ["closed": .bool(true)]
            await runtime.closeDialog(windowID: id, dialogID: dialogID, payload: payload)
            let result = await action.value
            XCTAssertEqual(result, payload)
            let calls = await reads.requests
            XCTAssertEqual(calls.map(\.dataSourceRef), ["membership", "detail"])
            XCTAssertEqual(calls.first?.resolvedInputs, ["branch": .number(7)])
            XCTAssertEqual(calls.last?.input.parameters, parameters)
            XCTAssertEqual(calls.last?.bypassCache, true)
        }
    }

    func testLateOpenEffectsCannotUpdateClosedOrReplacedDialog() async throws {
        for mode in ["close", "replace", "cancel", "denied"] {
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "shelfLinks", title: "Library", metadata: try metadata()).id
            let reads = DialogReads()
            await runtime.registerDataSourceLoader { try await reads.read($0, hold: true) }
            let open = Task { await runtime.presentDialog(windowID: id, dialogID: "inspectBook", parameters: ["book": .number(19)]) }
            try await waitFor { await reads.pending }
            if mode == "denied" {
                _ = await runtime.updateWindowInline(id: id, title: "Library", metadata: try metadata(authorized: false))
            } else if mode == "replace" {
                _ = await runtime.presentDialog(windowID: id, dialogID: "inspectBook", parameters: ["book": .number(19)])
            } else if mode == "cancel" {
                open.cancel()
            } else {
                await runtime.closeDialogPublic(windowID: id, dialogID: "inspectBook")
            }
            await reads.release()
            _ = await open.value
            let current = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertTrue(current.isEmpty, mode)
            let calls = await reads.requests
            XCTAssertEqual(calls.map(\.dataSourceRef), ["detail"])
        }
    }

    #if os(macOS)
    @MainActor
    func testMountedScopedVisibilityAndExplicitBoundaryLoading() async throws {
        _ = NSApplication.shared
        for mode in ["allowed", "denied", "different"] {
            let runtime = ForgeRuntime()
            let definition = try metadata(authorized: mode != "denied")
            let id = await runtime.openWindowInline(key: "shelfLinks", title: "Library", metadata: definition).id
            let reads = DialogReads()
            await runtime.registerDataSourceLoader { try await reads.read($0, member: mode == "different" ? 8 : 7) }
            let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480),
                                styleMask: [.borderless], backing: .buffered, defer: false)
            host.alphaValue = 0
            host.contentView = NSHostingView(rootView: WindowContentView(runtime: runtime, window: .init(windowID: id), metadata: definition))
            host.orderBack(nil)
            defer { host.orderOut(nil); host.contentView = nil }
            let expected = mode == "allowed" ? ["membership", "books"] : mode == "different" ? ["membership"] : []
            try await waitFor { await runtime.windowFormJSONValue(windowID: id)["branch"] == .number(7) }
            try await waitFor { await reads.requests.count >= expected.count }
            try await Task.sleep(for: .milliseconds(100))
            let calls = await reads.requests
            XCTAssertEqual(calls.map(\.dataSourceRef), expected, mode)
        }
    }
    #endif
}
