import Foundation
import XCTest

@testable import ForgeIOSRuntime

/// Synthetic adapters only. These cases never invoke the system clipboard.
@MainActor private final class FakeTextWriter {
    var count = 0
    var matches = true
    func write(_ text: String) -> Bool {
        count += 1
        matches = matches && text == "Fixture"
        return true
    }
}

final class UserActionClipboardTests: XCTestCase {
    private func fixture(code: String? = nil, surface: String = "app") async throws -> (ForgeRuntime, ExecutionContext, [ItemDef]) {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/user-actions.json"))
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        if let code { raw["actions"] = ["code": code] }
        let meta = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
        let runtime = ForgeRuntime(targetContext: .init(platform: "ios", surface: surface))
        let id = await runtime.openWindowInline(key: "noteBoard", title: "Notes", metadata: meta).id
        await runtime.setWindowFormValue(windowID: id, values: ["key": .number(7), "label": .string("Fixture")])
        let live = await runtime.windowMetadata(id: id)
        let panel = try XCTUnwrap(live?.view?.content?.containers.first)
        return (runtime, .init(windowID: id, dataSourceRef: try XCTUnwrap(panel.dataSourceRef)), panel.items)
    }

    @MainActor
    func testSharedActionsNeedDirectActivationAndOnlyProduceOneWrite() async throws {
        let (runtime, context, items) = try await fixture()
        let writes = FakeTextWriter()
        let requested = expectation(description: "one declared dependent read")
        requested.assertForOverFulfill = true
        await runtime.registerDataSourceLoader { request in
            requested.fulfill()
            XCTAssertEqual(request.dataSourceRef, "details")
            XCTAssertEqual(request.resolvedInputs, ["key": .number(7)])
            await Task.yield()
            return .init(rows: [["label": .string("Fixture")]])
        }
        let ids = await runtime.execute(ExecutionDef(action: "Notes.generate"), context: context)
        let generated = try XCTUnwrap(ids?.arrayValue?.compactMap(\.stringValue))
        XCTAssertEqual(Set(generated).count, 2)
        let copy = try XCTUnwrap(items.first { $0.id == "copyLabel" })
        let direct = await runtime.activateUserButton(copy, context: context, dialog: nil, writeText: { writes.write($0) })
        XCTAssertEqual(direct, .bool(true))
        XCTAssertEqual(writes.count, 1)
        let detail = try XCTUnwrap(items.first { $0.id == "copyDetail" })
        let result = await runtime.activateUserButton(detail, context: context, dialog: nil, writeText: { writes.write($0) })
        await fulfillment(of: [requested], timeout: 5)
        let later = try XCTUnwrap(result?.arrayValue?.compactMap(\.stringValue))
        XCTAssertEqual(Set(later + generated).count, 4)
        XCTAssertEqual(writes.count, 2)
        XCTAssertTrue(writes.matches)
    }

    @MainActor
    func testScriptedExecutionLifecyclePreviewAndDisabledButtonsCannotWrite() async throws {
        let (runtime, context, items) = try await fixture()
        let writes = FakeTextWriter()
        let button = try XCTUnwrap(items.first)
        let clicked = try XCTUnwrap(button.on.first)
        let forged: [String: JSONValue] = [
            "userWrite": .bool(true), "event": .object(["isTrusted": .bool(true)]), "clipboard": .bool(true),
        ]
        let programmatic = await runtime.execute(clicked, context: context, args: forged)
        XCTAssertEqual(programmatic, .bool(false))
        let lifecycle = await runtime.execute(ExecutionDef(action: clicked.action, event: "onOpen"), context: context, args: forged)
        XCTAssertEqual(lifecycle, .bool(false))
        let noCapability = try UIActionProjection.invoke(
            code: "({inspect:()=>typeof navigator})", function: "inspect", namespace: nil,
            source: "notes", snapshots: ["notes": .object([:])], windowForm: [:], props: forged)
        XCTAssertEqual(noCapability.result, .string("undefined"))
        for extra in [
            #""disabled":true"#, #""readOnly":true"#, #""disabledWhen":{"source":"windowForm","field":"key","equals":7}"#,
            #""visibleWhen":{"source":"windowForm","field":"key","equals":8}"#,
        ] {
            let raw = #"{"type":"button","on":[{"event":"onClick","handler":"Notes.copy"}],\#(extra)}"#
            let item = try JSONDecoder().decode(ItemDef.self, from: Data(raw.utf8))
            let refused = await runtime.activateUserButton(item, context: context, dialog: nil, writeText: { writes.write($0) })
            XCTAssertEqual(refused, .bool(false))
        }
        let (preview, other, previewItems) = try await fixture(surface: "preview")
        let result = await preview.activateUserButton(
            try XCTUnwrap(previewItems.first), context: other, dialog: nil, writeText: { writes.write($0) })
        XCTAssertEqual(result, .bool(false))
        XCTAssertEqual(writes.count, 0)
    }

    @MainActor
    func testClipboardIsWriteOnlySingleUseAndDoesNotTransferToTimersOrNestedEvents() async throws {
        for (callback, expected) in [
            (
                "async()=>{if(typeof navigator.clipboard.readText!=='undefined')throw Error();await navigator.clipboard.writeText('Fixture');await navigator.clipboard.writeText('second')}",
                1
            ),
            ("()=>{const write=navigator.clipboard.writeText;setTimeout(()=>write('later'),0)}", 0),
            ("async()=>{await Promise.resolve();await navigator.clipboard.writeText('later')}", 0),
            ("()=>navigator.clipboard.readText()", 0),
        ] {
            let (runtime, context, items) = try await fixture(code: "({copy:" + callback + "})")
            let writes = FakeTextWriter()
            let result = await runtime.activateUserButton(
                try XCTUnwrap(items.first), context: context, dialog: nil, writeText: { writes.write($0) })
            XCTAssertEqual(result, .bool(false))
            XCTAssertEqual(writes.count, expected)
            XCTAssertTrue(writes.matches)
        }
    }

    @MainActor
    func testFooterRequiresItsOwnPresentationAndDoesNotLendActivation() async throws {
        let (runtime, context, items) = try await fixture()
        let id = context.windowID
        let writes = FakeTextWriter()
        let event = try XCTUnwrap(items.first?.on.first)
        let action = ActionDef(id: "copy", label: "Copy", on: [event])
        await runtime.openDialog(windowID: id, dialogID: "editor", parameters: [:])
        let original = await runtime.dialogState(windowID: id, dialogID: "editor")
        _ = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "notes", action: action)
        _ = await runtime.activatePlainFooter(
            windowID: id, dialogID: "editor", sourceDataSourceRef: "notes", action: action,
            presentation: UUID(), writeText: { writes.write($0) })
        XCTAssertEqual(writes.count, 0)
        let repeated = ActionDef(id: "copy", label: "Copy", on: [event, event])
        _ = await runtime.activatePlainFooter(
            windowID: id, dialogID: "editor", sourceDataSourceRef: "notes", action: repeated,
            presentation: original.presentationID, writeText: { writes.write($0) })
        XCTAssertEqual(writes.count, 1)
        XCTAssertTrue(writes.matches)
    }

    @MainActor
    func testSuspendedCopyCannotOutliveWindowPresentationCallerOrInput() async throws {
        for fault in ["window", "dialog", "reopen", "owner", "actor", "record", "cancel"] {
            let (runtime, context, items) = try await fixture()
            let id = context.windowID
            let writes = FakeTextWriter()
            await runtime.openDialog(windowID: id, dialogID: "editor", parameters: [:])
            let opening = await runtime.dialogState(windowID: id, dialogID: "editor")
            let presentation = try XCTUnwrap(opening.presentationID)
            let request = expectation(description: "single read")
            request.assertForOverFulfill = true
            await runtime.registerDataSourceLoader { input in
                request.fulfill()
                XCTAssertEqual(input.dataSourceRef, "details")
                switch fault {
                case "window": await runtime.closeWindow(id: id)
                case "dialog": await runtime.closeDialogPublic(windowID: id, dialogID: "editor")
                case "reopen":
                    await runtime.closeDialogPublic(windowID: id, dialogID: "editor")
                    await runtime.openDialog(windowID: id, dialogID: "editor", parameters: [:])
                case "owner": await runtime.setWindowFormValue(windowID: id, values: ["key": .number(8)])
                case "actor":
                    let replacement = WindowMetadata(
                        dataSources: ["notes": .init(), "details": .init()],
                        authorizationSnapshot: ["principal": .object(["subject": .string("other")])])
                    _ = await runtime.updateWindowInline(id: id, title: "Replacement", metadata: replacement)
                case "record": await runtime.setDataSourceForm(windowID: id, dataSourceRef: "notes", values: ["id": .number(8)])
                default: throw CancellationError()
                }
                return .init(rows: [["label": .string("Fixture")]])
            }
            let result = await runtime.activateUserButton(
                try XCTUnwrap(items.last), context: context,
                dialog: ("editor", presentation), writeText: { writes.write($0) })
            await fulfillment(of: [request], timeout: 5)
            XCTAssertNotEqual(result, .bool(true), fault)
            XCTAssertEqual(writes.count, 0, fault)
        }
    }
}

extension UserActionClipboardTests {
    @MainActor
    func testButtonsWithoutDatasourceKeepBuiltInAndRegisteredDispatch() async throws {
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "sheet", title: "Sheet", metadata: WindowMetadata()).id
        let context = ExecutionContext(windowID: id)
        let writes = FakeTextWriter()
        await runtime.registerHandler("showStatus") { args in .bool(args.args.isEmpty) }
        for name in ["showStatus", "window.openDialog"] {
            let raw = #"{"id":"go","type":"button","on":[{"event":"onClick","handler":"\#(name)","args":["status"]}]}"#
            let item = try JSONDecoder().decode(ItemDef.self, from: Data(raw.utf8))
            let result = await runtime.activateUserButton(item, context: context, dialog: nil, writeText: { writes.write($0) })
            if name == "showStatus" { XCTAssertEqual(result, .bool(true)) }
        }
        let opened = await runtime.dialogState(windowID: id, dialogID: "status")
        XCTAssertTrue(opened.open)
        XCTAssertEqual(writes.count, 0)
    }

    @MainActor
    func testFailedWriteRejectsTheAwaitedOperation() async throws {
        let code = #"""
            ({copy:async()=>{try{await navigator.clipboard.writeText("Fixture");return "wrong"}catch{return "rejected"}}})
            """#
        let (runtime, context, items) = try await fixture(code: code)
        let writes = FakeTextWriter()
        let result = await runtime.activateUserButton(try XCTUnwrap(items.first), context: context, dialog: nil) {
            _ = writes.write($0)
            return false
        }
        XCTAssertEqual(result, .string("rejected"))
        XCTAssertEqual(writes.count, 1)
    }

    @MainActor
    func testDeferredCallbacksCannotUseTheClipboardAfterARead() async throws {
        for body in [
            "const write=navigator.clipboard.writeText;setTimeout(()=>write('deferred'),0);await read()",
            "await read();const write=navigator.clipboard.writeText;setTimeout(()=>write('deferred'),0)",
            "setTimeout(async()=>{await read();await navigator.clipboard.writeText('deferred')},0)",
            "await read();Promise.resolve().then(()=>navigator.clipboard.writeText('detached'))",
        ] {
            let code =
                "({copy:async({context})=>{const read=()=>context.Context('details').handlers.dataSource.fetchRecords({});" + body
                + "}})"
            let (runtime, context, items) = try await fixture(code: code)
            await runtime.registerDataSourceLoader { request in
                XCTAssertEqual(request.dataSourceRef, "details")
                await Task.yield()
                return .init(rows: [])
            }
            let writes = FakeTextWriter()
            _ = await runtime.activateUserButton(
                try XCTUnwrap(items.first), context: context, dialog: nil, writeText: { writes.write($0) })
            XCTAssertEqual(writes.count, 0)
        }
    }

    @MainActor
    func testUserActionDoesNotGrantItsLifecycleHooksClipboardAccess() async throws {
        let raw = #"""
            {"windowKey":"notes","namespace":"Demo",
             "dataSource":{"notes":{"on":[{"event":"onSuccess","handler":"Demo.check"}]}},
             "dialogs":[{"id":"detail","dataSourceRef":"notes","fetchOnOpen":false,"on":[{"event":"onOpen","handler":"Demo.check"}]}],
             "actions":{"code":"({go:({context})=>{context.handlers.dataSource.fetchCollection();context.handlers.window.openDialog({dialogId:'detail'});},check:({context})=>{context.signals.form.value={seen:true,allowed:typeof navigator!=='undefined'}}})"}}
            """#
        let runtime = ForgeRuntime()
        let meta = try JSONDecoder().decode(WindowMetadata.self, from: Data(raw.utf8))
        let id = await runtime.openWindowInline(key: "notes", title: "Notes", metadata: meta).id
        let item = try JSONDecoder().decode(
            ItemDef.self, from: Data(#"{"type":"button","on":[{"event":"onClick","handler":"Demo.go"}]}"#.utf8))
        let writes = FakeTextWriter()
        await runtime.registerDataSourceLoader { request in
            XCTAssertEqual(request.dataSourceRef, "notes")
            return .init(rows: [[:]])
        }
        _ = await runtime.activateUserButton(
            item, context: .init(windowID: id, dataSourceRef: "notes"), dialog: nil, writeText: { writes.write($0) })
        let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "notes")
        let opened = await runtime.dialogState(windowID: id, dialogID: "detail")
        XCTAssertTrue(opened.open)
        XCTAssertEqual(form, ["seen": .bool(true), "allowed": .bool(false)])
        XCTAssertEqual(writes.count, 0)
    }
}

extension UserActionClipboardTests {
    @MainActor
    func testPendingButtonChecksOnlyDeclaredCollectionAndControlInputs() async throws {
        let definition = #"""
        {"type":"button","id":"copy","on":[{"event":"onClick","handler":"Notes.copyDetail"}],
         "visibleWhen":{"all":[
            {"source":"collection","dataSourceRef":"membership","field":"0.access.enabled","equals":true},
            {"source":"control","dataSourceRef":"membership","field":"loaded","equals":true},
            {"source":"control","dataSourceRef":"membership","field":"stale","equals":false}
         ]},
         "disabledWhen":{"any":[
            {"source":"control","dataSourceRef":"membership","field":"loading","equals":true},
            {"source":"control","dataSourceRef":"membership","field":"error","notEmpty":true}
         ]}}
        """#
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(definition.utf8))
        let member: [String: JSONValue] = ["access": .object(["enabled": .bool(true)])]
        let granted = [member] + Array(repeating: ["label": JSONValue.string("Other")], count: 1024)
        let permitted = ["equal", "otherSource", "otherRow", "otherField", "unobservedControl"]
        for change in permitted + ["denied", "revokeRestore", "reload", "error", "input", "cancel", "failure"] {
            let (runtime, context, _) = try await fixture()
            let id = context.windowID
            let initial = await runtime.windowMetadata(id: id)
            var sources = try XCTUnwrap(initial?.dataSources)
            sources["membership"] = DataSourceDef(autoFetch: false)
            let metadata = WindowMetadata(namespace: "Notes", dataSources: sources, actions: initial?.actions)
            _ = await runtime.updateWindowInline(id: id, title: "Notes", metadata: metadata)
            await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: granted)
            let request = expectation(description: "single detail read")
            request.assertForOverFulfill = true
            await runtime.registerDataSourceLoader { [weak runtime] input in
                request.fulfill()
                XCTAssertEqual(input.dataSourceRef, "details")
                guard let runtime else { throw CancellationError() }
                switch change {
                case "equal", "otherRow", "otherField":
                    var rows = granted
                    if change == "otherRow" { rows[1]["label"] = .string("Edited") }
                    if change == "otherField" { rows[0]["label"] = .string("Edited") }
                    await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: rows)
                case "otherSource":
                    await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "details", rows: [member])
                case "unobservedControl":
                    await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: .init(inactive: true))
                case "denied", "revokeRestore":
                    await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: [])
                    if change == "revokeRestore" {
                        await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: granted)
                    }
                case "reload", "error":
                    let changed = change == "reload" ? ControlState(loading: true) : ControlState(error: "Unavailable")
                    await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: changed)
                    await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: .init())
                case "input":
                    await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "membership", parameters: ["page": .number(2)])
                    await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "membership", parameters: [:])
                case "cancel": throw CancellationError()
                default: throw URLError(.timedOut)
                }
                return .init(rows: [["label": .string("Fixture")]])
            }
            let writes = FakeTextWriter()
            _ = await runtime.activateUserButton(item, context: context, dialog: nil, writeText: { writes.write($0) })
            await fulfillment(of: [request], timeout: 3)
            XCTAssertEqual(writes.count, permitted.contains(change) ? 1 : 0, change)
            let released = await runtime.registeredDataSourceSnapshot(windowID: id, dataSourceRef: "membership")
            XCTAssertEqual(released?.buttonInputs.count, 0, change)
            await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: granted)
            await runtime.registerDataSourceLoader { _ in .init(rows: [["label": .string("Fixture")]]) }
            _ = await runtime.activateUserButton(item, context: context, dialog: nil, writeText: { writes.write($0) })
            XCTAssertEqual(writes.count, permitted.contains(change) ? 2 : 1, change)
            XCTAssertTrue(writes.matches)
        }
    }
}
