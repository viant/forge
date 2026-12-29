import XCTest
@testable import ForgeIOSRuntime

final class WindowResultTests: XCTestCase {
    private typealias Row = [String: JSONValue]

    private func target() throws -> Row {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/window-result.json"))
        return try JSONDecoder().decode(Row.self, from: data)
    }

    private func library(_ subject: String? = "reader") -> WindowMetadata {
        let code = #"""
            ({
                open: ({context,target}) => {
                    const accepted = context.handlers.window.openTarget({target});
                    if (typeof accepted !== 'boolean') throw Error('Open must return synchronously');
                    return accepted;
                },
                inspect: ({context,target}) => ({accepted:context.handlers.window.openTarget({context,target})}),
                returned: ({context,result}) => {
                    const state = context.signals.windowForm;
                    state.value = {...state.peek(),returned:result,source:context.identity.dataSourceRef,
                        deliveries:(state.peek().deliveries || 0)+1};
                }
            })
            """#
        return WindowMetadata(namespace: "Library", dataSources: ["shelf": .init(), "membership": .init()],
            actions: .init(code: code), authorizationSnapshot: subject.map { ["principal": .object(["subject": .string($0)])] } ?? [:])
    }

    private func setup(_ subject: String? = "reader") async -> (ForgeRuntime, ExecutionContext) {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "library", title: "Library", metadata: library(subject), conversationID: "session")
        await runtime.setWindowFormValue(windowID: window.id, values: ["OwnerId": .number(7)])
        await runtime.registerDataSourceLoader { _ in XCTFail("Opening a chapter should not load any datasource"); return nil }
        await runtime.registerWindowMetadataRequestLoader { [weak runtime] request in
            XCTAssertEqual(request.windowKey, "chapter")
            XCTAssertEqual(request.parameters["OwnerId"], .number(7))
            XCTAssertEqual(request.conversationID, "session")
            let pending = await runtime?.pendingWindow(request.windowID)
            XCTAssertEqual(pending?.callerWindowID, window.id)
            let code = #"""
                ({
                    save: ({context}) => context.handlers.window.commit({payload:{title:'Tides',flag:false}}),
                    empty: ({context}) => context.handlers.window.commitWindow({payload:{}}),
                    cancel: ({context}) => context.handlers.window.closeWindow({}),
                    forged: ({context}) => context.handlers.window.commit({windowId:'other',payload:{}}),
                    forgedClose: ({context}) => context.handlers.window.closeWindow({windowId:'other'})
                })
                """#
            return WindowMetadata(namespace: "Chapter", dataSources: ["draft": .init()], actions: .init(code: code))
        }
        return (runtime, ExecutionContext(windowID: window.id, dataSourceRef: "shelf"))
    }

    private func open(_ runtime: ForgeRuntime, _ context: ExecutionContext, _ target: Row) async throws -> ExecutionContext {
        let accepted = await runtime.execute(ExecutionDef(action: "Library.open", event: "onClick"), context: context, args: ["target": .object(target)])
        XCTAssertEqual(accepted, .bool(true))
        let chapter = await runtime.windows.first { $0.key == "chapter" }
        return ExecutionContext(windowID: try XCTUnwrap(chapter?.id), dataSourceRef: "draft")
    }

    func testCommitCancelAndDirectHostCloseReturnOnce() async throws {
        for action in ["Chapter.save", "Chapter.empty", "window.commit", "window.commitWindow", "Chapter.cancel", "window.closeWindow", "host"] {
            let (runtime, parent) = await setup()
            let child = try await open(runtime, parent, target())
            let arguments: Row = ["payload": .object(["title": .string("Tides"), "flag": .bool(false)])]
            if action == "host" { await runtime.closeWindow(id: child.windowID) }
            else { await runtime.execute(.init(action: action, event: "onClick"), context: child, args: arguments) }
            await runtime.closeWindow(id: child.windowID)
            let state = await runtime.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], .number(1), action)
            XCTAssertEqual(state["source"], .string("shelf"))
            if ["Chapter.cancel", "window.closeWindow", "host"].contains(action) {
                XCTAssertEqual(state["returned"], .object(["status": .string("canceled"), "canceled": .bool(true), "reason": .string("window_closed")]), action)
            } else {
                XCTAssertEqual(state["returned"], .object(["status": .string("committed"), "payload": action == "Chapter.empty" ? .object([:]) : arguments["payload"]!]), action)
            }
            let pending = await runtime.pendingWindow(child.windowID)
            XCTAssertNil(pending)
        }
    }

    func testScopeRevocationReplacementAndSelectionChangesPreventReturn() async throws {
        for change in ["owner", "metadata", "actor", "session", "selection", "child", "disposed", "unrelated"] {
            let (rt, parent) = await setup()
            let child = try await open(rt, parent, target())
            switch change {
            case "owner":
                for owner in [9, 7] {
                    await rt.setWindowFormValue(windowID: parent.windowID, values: ["OwnerId": .number(Double(owner))])
                }
            case "actor", "metadata":
                _ = await rt.updateWindowInline(id: parent.windowID, title: "Library", metadata: library(change == "actor" ? "other" : "reader"))
                _ = await rt.updateWindowInline(id: parent.windowID, title: "Library", metadata: library())
            case "session": await rt.registerDataSourceLoader { _ in nil }
            case "selection":
                await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "shelf", selected: ["id": .number(8)])
                await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "shelf", selected: nil)
            case "child": _ = await rt.updateWindowInline(id: child.windowID, title: "Another", metadata: library())
            case "disposed": await rt.closeWindow(id: parent.windowID)
            default:
                await rt.setWindowFormValue(windowID: parent.windowID, values: ["query": .string("unrelated")])
                await rt.setDataSourceCollection(windowID: parent.windowID, dataSourceRef: "membership", rows: [["id": .number(10)]])
            }
            await rt.execute(.init(action: "window.commit"), context: child, args: ["payload": .object(["value": .number(4)])])
            let state = await rt.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], change == "unrelated" ? .number(1) : nil, change)
            let pending = await rt.pendingWindow(child.windowID)
            XCTAssertNil(pending)
        }
    }

    func testRejectsConflictingUnknownOrForgedActionsAndAllowsPublicNoReview() async throws {
        let (rt, parent) = await setup(nil)
        var spec = try target()
        let rejected = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(spec)])
        XCTAssertEqual(rejected, .bool(false))
        spec.removeValue(forKey: "reviewedScope")
        for invalid: Row in [["onResult": .string("Library.unknown")], ["onResult": .bool(true)], ["awaitResult": .bool(true)], ["outbound": .array([])]] {
            let result = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(spec.merging(invalid) { _, new in new })])
            XCTAssertEqual(result, .bool(false))
        }
        let count = await rt.windows.count
        XCTAssertEqual(count, 1)
        let child = try await open(rt, parent, spec)
        for name in ["Chapter.forged", "Chapter.forgedClose"] {
            let outcome = await rt.execute(.init(action: name), context: child)
            XCTAssertEqual(outcome, .bool(false))
        }
        for name in ["window.commit", "window.closeWindow"] {
            let outcome = await rt.execute(.init(action: name), context: child, args: ["windowId": .string(parent.windowID)])
            XCTAssertEqual(outcome, .bool(false))
        }
        let openWindows = await rt.windows.count
        XCTAssertEqual(openWindows, 2)
        await rt.execute(.init(action: "Chapter.save"), context: child)
        let form = await rt.windowFormJSONValue(windowID: parent.windowID)
        XCTAssertEqual(form["deliveries"], .number(1))
    }

    func testFailedAndCanceledLoadsCannotLeaveAPendingChild() async throws {
        for mode in ["error", "empty", "close", "dispose"] {
            let (rt, parent) = await setup()
            await rt.registerWindowMetadataRequestLoader { [weak rt] request in
                if mode == "error" { throw URLError(.timedOut) }
                if mode == "empty" { return nil }
                await rt?.closeWindow(id: mode == "dispose" ? parent.windowID : request.windowID)
                return WindowMetadata(namespace: "Late")
            }
            let accepted = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(try target())])
            XCTAssertEqual(accepted, .bool(true))
            let state = await rt.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], mode == "dispose" ? nil : .number(1))
            if mode != "dispose" {
                XCTAssertEqual(state["returned"]?.objectValue?["reason"], .string(mode == "close" ? "window_closed" : "load_failed"))
            }
            let late = await rt.windows.first { $0.key == "chapter" }
            XCTAssertNil(late)
        }
    }
}

extension WindowResultTests {
    func testReferencedOwnerFieldsObserveTransientChangesWithoutExtraReads() async throws {
        for source in ["collection", "metrics", "selection"] {
            for change in [false, true] {
                let (rt, parent) = await setup()
                var spec = try target()
                let field = ["collection": "0.owner", "metrics": "owner", "selection": "selected.owner"][source]!
                spec["reviewedScope"] = .array([.object(["parameter": .string("OwnerId"), "source": .string(source),
                    "dataSourceRef": .string("membership"), "field": .string(field)])])
                func publish(_ owner: Double, _ label: String) async {
                    let row: Row = ["owner": .number(owner), "label": .string(label)]
                    switch source {
                    case "collection": await rt.setDataSourceCollection(windowID: parent.windowID, dataSourceRef: "membership", rows: [row])
                    case "metrics": await rt.setDataSourceMetrics(windowID: parent.windowID, dataSourceRef: "membership", values: row)
                    default: await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "membership", selected: row)
                    }
                }
                await publish(7, "First")
                let child = try await open(rt, parent, spec)
                if change { await publish(8, "Second") }
                await publish(7, "Third")
                await rt.execute(.init(action: "Chapter.save"), context: child)
                let form = await rt.windowFormJSONValue(windowID: parent.windowID)
                XCTAssertEqual(form["deliveries"], change ? nil : .number(1), source)
                let state = await rt.registeredDataSourceSnapshot(windowID: parent.windowID, dataSourceRef: "membership")
                XCTAssertTrue(state?.buttonInputs.isEmpty == true)
            }
        }
    }

    func testCompetingCommitAndCloseOnlyConsumeOneResult() async throws {
        let (rt, parent) = await setup()
        let child = try await open(rt, parent, target())
        async let save: JSONValue? = rt.execute(.init(action: "window.commitWindow"), context: child,
            args: ["payload": .object(["value": .number(1)])])
        async let close: Void = rt.closeWindow(id: child.windowID)
        _ = await (save, close)
        let form = await rt.windowFormJSONValue(windowID: parent.windowID)
        XCTAssertEqual(form["deliveries"], .number(1))
        let windows = await rt.windows
        XCTAssertEqual(windows.map(\.id), [parent.windowID])
    }
}

extension WindowResultTests {
    func testMismatchedReviewReturnsFalseInsideTheCallingAction() async throws {
        let (rt, parent) = await setup()
        var spec = try target()
        spec["parameters"] = .object(["OwnerId": .number(8)])
        let result = await rt.execute(.init(action: "Library.inspect"), context: parent, args: ["target": .object(spec)])
        XCTAssertEqual(result, .object(["accepted": .bool(false)]))
        let count = await rt.windows.count
        XCTAssertEqual(count, 1)
    }
}
