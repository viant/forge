import XCTest
@testable import ForgeIOSRuntime

// Synthetic book picker. Exercise the metadata action and native effects together.
final class DialogWindowTargetTests: XCTestCase {
    private let metadata = WindowMetadata(namespace: "Shelf",
        dialogs: [.init(id: "books", dataSourceRef: "titles", on: [.init(action: "Shelf.closed", event: "onClose")])],
        dataSources: ["titles": .init()], actions: .init(code: #"""
            ({
                choose: ({context,row}) => {
                    const accepted = context.handlers.window.openTarget({target:{
                        kind:"window", windowKey:"book", windowTitle:row.title, inTab:false,
                        parameters:{edition:row.edition}, closeDialogOnOpen:"books"
                    }});
                    context.signals.windowForm.value = {completed:true};
                    return accepted;
                },
                closed: ({context}) => { context.signals.windowForm.value = {dismissed:true}; },
                plain: ({context}) => context.handlers.window.openTarget({target:{kind:"window",windowKey:"book"}})
            })
            """#))

    private func setup() async -> (ForgeRuntime, ExecutionContext) {
        let runtime = ForgeRuntime()
        let parent = await runtime.openWindowInline(key: "shelf", title: "Shelf", metadata: metadata, conversationID: "session")
        let context = ExecutionContext(windowID: parent.id, dataSourceRef: "titles")
        await runtime.registerDataSourceLoader { _ in XCTFail("Unexpected datasource request"); return nil }
        await runtime.execute(.init(action: "window.openDialog", args: ["books"]), context: context)
        return (runtime, context)
    }

    private static func choose(_ runtime: ForgeRuntime, _ context: ExecutionContext) async -> JSONValue? {
        await runtime.execute(.init(action: "Shelf.choose", event: "onClick"), context: context,
                              args: ["row": .object(["title": .string("Sea"), "edition": .number(2)])])
    }

    private actor Loader {
        var calls = 0
        var pending: CheckedContinuation<Void, Never>?
        func load(_ mode: String, started: XCTestExpectation? = nil) async throws -> WindowMetadata? {
            calls += 1
            if calls == 1 {
                if let started {
                    await withCheckedContinuation { pending = $0; started.fulfill() }
                }
                if mode == "denied" { throw URLError(.userAuthenticationRequired) }
                if mode == "empty" { return nil }
            }
            return WindowMetadata(namespace: "Book")
        }
        func resume() { pending?.resume(); pending = nil }
    }

    func testFailureKeepsDialogAndExistingChildThenAllowsRetry() async {
        for mode in ["denied", "empty"] {
            let (runtime, context) = await setup()
            let other = await runtime.openWindowInline(key: "book", title: "Other", metadata: .init(namespace: "Other"))
            let loader = Loader()
            await runtime.registerWindowMetadataRequestLoader { request in
                XCTAssertEqual(request.conversationID, "session")
                XCTAssertEqual(request.parameters, ["edition": .number(2)])
                return try await loader.load(mode)
            }
            let original = await runtime.dialogState(windowID: context.windowID, dialogID: "books")
            let failed = await Self.choose(runtime, context)
            let remaining = await runtime.windows
            let retained = await runtime.dialogState(windowID: context.windowID, dialogID: "books")
            let before = await runtime.windowFormJSONValue(windowID: context.windowID)
            XCTAssertEqual(failed, .bool(false))
            XCTAssertEqual(remaining.map(\.id), [context.windowID, other.id])
            XCTAssertEqual(retained, original)
            XCTAssertTrue(before.isEmpty)

            let retried = await Self.choose(runtime, context)
            let windows = await runtime.windows
            let dialog = await runtime.dialogState(windowID: context.windowID, dialogID: "books")
            let after = await runtime.windowFormJSONValue(windowID: context.windowID)
            let calls = await loader.calls
            XCTAssertEqual(retried, .bool(true))
            XCTAssertEqual(calls, 2)
            XCTAssertEqual(windows.count, 3)
            XCTAssertEqual(windows.last?.metadata?.namespace, "Book")
            XCTAssertEqual(windows.last?.title, "Sea")
            XCTAssertEqual(windows.last?.inTab, false)
            XCTAssertEqual(windows.last?.parameters, ["edition": .number(2)])
            XCTAssertEqual(dialog.lastClosedPresentationID, original.presentationID)
            XCTAssertEqual(after, ["dismissed": .bool(true), "completed": .bool(true)])
        }
    }

    func testSuspendedTargetBelongsToOnePresentationAndChild() async throws {
        for mode in ["duplicate", "reopen", "form", "selection", "parent", "replaceParent", "authorization",
                     "child", "replaceChild", "cancel", "collection", "transport"] {
            let (runtime, context) = await setup()
            let loader = Loader()
            let started = expectation(description: mode)
            await runtime.registerWindowMetadataLoader { _ in try await loader.load(mode, started: started) }
            let task = Task { await Self.choose(runtime, context) }
            await fulfillment(of: [started], timeout: 5)
            let pending = await runtime.windows.first { $0.key == "book" }
            let child = try XCTUnwrap(pending)
            let parent = context.windowID
            let original = await runtime.dialogState(windowID: parent, dialogID: "books")
            XCTAssertTrue(original.open)
            XCTAssertNil(child.metadata)
            switch mode {
            case "duplicate":
                let duplicate = await Self.choose(runtime, context)
                XCTAssertEqual(duplicate, .bool(false))
            case "reopen":
                await runtime.closeDialogPublic(windowID: parent, dialogID: "books")
                await runtime.execute(.init(action: "window.openDialog", args: ["books"]), context: context)
            case "form":
                await runtime.setWindowFormValue(windowID: parent, values: ["section": .number(2)])
                await runtime.setWindowFormValue(windowID: parent, values: [:], replace: true)
            case "selection":
                await runtime.setDataSourceSelection(windowID: parent, dataSourceRef: "titles", selected: ["id": .number(3)])
                await runtime.setDataSourceSelection(windowID: parent, dataSourceRef: "titles", selected: nil)
            case "collection":
                await runtime.setDataSourceCollection(windowID: parent, dataSourceRef: "titles", rows: [["id": .number(1)]])
            case "transport": await runtime.registerDataSourceLoader { _ in nil }
            case "parent": await runtime.closeWindow(id: parent)
            case "replaceParent": await runtime.updateWindowInline(id: parent, title: "Replacement", metadata: metadata)
            case "authorization":
                await runtime.signals.metadata(windowID: parent).set(.init(authorizationSnapshot: ["role": .string("new")]))
            case "child": await runtime.closeWindow(id: child.id)
            case "replaceChild": await runtime.updateWindowInline(id: child.id, title: "Other", metadata: .init(namespace: "Other"))
            default: task.cancel()
            }
            let held = await runtime.dialogState(windowID: parent, dialogID: "books")
            await loader.resume()
            let result = await task.value
            let calls = await loader.calls
            let windows = await runtime.windows
            let children = windows.filter { $0.key == "book" }
            let dialog = await runtime.dialogState(windowID: parent, dialogID: "books")
            let form = await runtime.windowFormJSONValue(windowID: parent)
            XCTAssertEqual(calls, 1, mode)
            XCTAssertEqual(result, .bool(mode == "duplicate"), mode)
            if mode == "duplicate" {
                XCTAssertEqual(children.map { $0.metadata?.namespace }, ["Book"])
                XCTAssertFalse(dialog.open)
            } else {
                XCTAssertEqual(children.map { $0.metadata?.namespace }, mode == "replaceChild" ? ["Other"] : [], mode)
                if mode != "parent" { XCTAssertEqual(held, dialog, mode) }
                XCTAssertNil(form["completed"], mode)
            }
        }
    }

    func testReopenedDialogCanOpenIndependentlyOfPendingRequest() async {
        let (runtime, context) = await setup()
        let loader = Loader()
        let started = expectation(description: "first window")
        await runtime.registerWindowMetadataLoader { _ in try await loader.load("denied", started: started) }
        let task = Task { await Self.choose(runtime, context) }
        await fulfillment(of: [started], timeout: 5)
        await runtime.closeDialogPublic(windowID: context.windowID, dialogID: "books")
        let stale = await Self.choose(runtime, context)
        XCTAssertEqual(stale, .bool(false))
        await runtime.execute(.init(action: "window.openDialog", args: ["books"]), context: context)
        let fresh = await Self.choose(runtime, context)
        XCTAssertEqual(fresh, .bool(true))
        let child = await runtime.windows.last
        await loader.resume()
        let late = await task.value
        let remaining = await runtime.windows
        let calls = await loader.calls
        XCTAssertEqual(late, .bool(false))
        XCTAssertEqual(calls, 2)
        XCTAssertEqual(remaining.count, 2)
        XCTAssertEqual(remaining.last?.id, child?.id)
        XCTAssertEqual(remaining.last?.metadata?.namespace, "Book")
    }

    func testOrdinaryWindowTargetDoesNotDismissDialog() async {
        let (runtime, context) = await setup()
        await runtime.registerWindowMetadataLoader { _ in .init(namespace: "Book") }
        let result = await runtime.execute(.init(action: "Shelf.plain"), context: context)
        let dialog = await runtime.dialogState(windowID: context.windowID, dialogID: "books")
        XCTAssertEqual(result, .bool(true))
        XCTAssertTrue(dialog.open)
    }
}
