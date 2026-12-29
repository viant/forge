import XCTest
@testable import ForgeIOSRuntime

private actor RefreshRequests {
    private(set) var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    private var waiter: CheckedContinuation<Void, Never>?
    var pending: Bool { waiter != nil }
    func release() { waiter?.resume(); waiter = nil }

    func load(_ request: ForgeRuntime.DataSourceFetchRequest, mode: String) async throws -> ForgeRuntime.DataSourceFetchResult {
        calls.append(request)
        if request.dataSourceRef == "books" {
            XCTAssertTrue(request.bypassCache)
            return .init(rows: [["id":.number(7)]])
        }
        XCTAssertEqual(request.dataSourceRef, "save")
        if ["success","rows","failed","unknown","cancel","stale","restore","replace"].contains(mode) {
            await withCheckedContinuation { waiter = $0 }
        }
        switch mode {
        case "cancel": throw CancellationError()
        case "failed": throw NSError(domain: "Forge.DataSource.HTTP", code: 409)
        case "unknown": return .init(rows: [])
        default: return .init(rows: [["ok":.bool(true)]])
        }
    }
}

final class SelectionRefreshTests: XCTestCase {
    private typealias Object = [String: Any]
    private let initial = SelectionState(selection: [["id":.number(7)], ["id":.string("7")]], rowIndex: 1)
    private let newChoice = SelectionState(selection: [["id":.number(7)], ["id":.string("7")], ["id":.number(8)]], rowIndex: 2)

    private func configure(mode: String, source: String = "draft", prepare: String = "{Ids:[7]}",
                           change: (inout Object) -> Void = { _ in }) async throws -> (ForgeRuntime, String, ActionDef, RefreshRequests) {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/selection-refresh.json"))
        var command = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Object)
        command["prepare"] = "Library.prepare"
        change(&command)
        let code = "({prepare:()=>(\(prepare)),failed:()=>({refresh:true,close:true,state:{reported:true}})})"
        let action: Object = ["id":"save", "label":"Save", "close":true, "mutationCommand":command]
        let raw: Object = ["namespace":"Library", "actions":["code":code],
            "dataSource":["draft":[:], "save":["parameters":[["name":"Ids", "location":"save.parameters.Ids", "in":"input"],
                ["name":"body", "location":"save.parameters.body", "in":"input"]]], "books":["selectionMode":"multi"], "other":[:]],
            "dialogs":[["id":"editor", "dataSourceRef":source, "fetchOnOpen":false, "actions":[action]]],
            "authorizationSnapshot":["principal":["subject":"user", "roles":["editor"]]]]
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "library", title: "Library", metadata: metadata).id
        let requests = RefreshRequests()
        await runtime.registerDataSourceLoader { try await requests.load($0, mode: mode) }
        await runtime.setWindowFormValue(windowID: id, values: ["OwnerId":.number(7)])
        for ref in ["books","other"] {
            await runtime.setDataSourcePage(windowID: id, dataSourceRef: ref, page: 3, fetch: false)
            await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: ref, selection: initial)
        }
        let key = WindowIdentity(windowID: id).dataSourceID(ref: "books")
        let fence = await runtime.dataSourceRuntime.guardDialogSelection(dataSourceID: key, expected: initial)
        await runtime.openDialog(windowID: id, dialogID: "editor", parameters: ["OwnerId":.number(7)], selectionFence: fence)
        let live = await runtime.windowMetadata(id: id)
        return (runtime, id, try XCTUnwrap(live?.dialogs.first?.actions.first), requests)
    }

    private func submit(_ runtime: ForgeRuntime, id: String, source: String, action: ActionDef) async -> MutationCommandResult? {
        let presentation = await runtime.dialogState(windowID: id, dialogID: "editor").presentationID
        return await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: source, action: action,
                                                   dialogPresentationID: presentation)
    }

    func testConfirmedPageResetAndFailureRefreshPruneOnlySubmittedIdentities() async throws {
        for mode in ["success", "rows", "failed", "unknown", "cancel", "stale", "restore", "replace"] {
            let payload = mode == "rows" ? "{body:{rows:[{bookId:7}]}}" : "{Ids:[7]}"
            let (runtime, id, action, log) = try await configure(mode: mode, prepare: payload) { command in
                if mode == "rows" {
                    command.removeValue(forKey: "failureHandler")
                    command["refresh"] = [["dataSourceRef":"books", "bypassCache":true, "resetPageOnSuccess":true,
                        "clearSubmittedSelection":["field":"id", "submittedRows":"body.rows", "submittedField":"bookId"]]]
                }
            }
            let task = Task { await submit(runtime, id: id, source: "draft", action: action) }
            for _ in 0..<300 {
                if await log.pending { break }
                try await Task.sleep(for: .milliseconds(5))
            }
            guard await log.pending else { return XCTFail("Writer was not admitted for \(mode)") }
            await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: "books", selection: newChoice)
            if mode == "stale" || mode == "restore" {
                await runtime.setWindowFormValue(windowID: id, values: ["OwnerId":.number(8)])
                if mode == "restore" { await runtime.setWindowFormValue(windowID: id, values: ["OwnerId":.number(7)]) }
            }
            if mode == "replace" { await runtime.openDialog(windowID: id, dialogID: "editor", parameters: ["OwnerId":.number(7)]) }
            await log.release()
            let outcome = await task.value
            let calls = await log.calls
            let success = ["success","rows"].contains(mode)
            let refresh = success || ["failed", "unknown"].contains(mode)
            XCTAssertEqual(calls.map(\.dataSourceRef), refresh ? ["save","books"] : ["save"], mode)
            if mode != "rows" { XCTAssertEqual(calls.first?.resolvedInputs["Ids"], .array([.number(7)]), mode) }
            if refresh {
                XCTAssertEqual(calls.last?.input.page, success ? 1 : 3, mode)
                XCTAssertEqual(outcome?.status, success ? "succeeded" : mode == "failed" ? "failed" : "indeterminate", mode)
            }
            let selection = await runtime.dataSourceSelectionState(windowID: id, dataSourceRef: "books")
            let page = await runtime.dataSourceInputState(windowID: id, dataSourceRef: "books").page
            let other = await runtime.dataSourceSelectionState(windowID: id, dataSourceRef: "other")
            let dialog = await runtime.dialogState(windowID: id, dialogID: "editor")
            XCTAssertEqual(selection, refresh ? .init(selection: Array(newChoice.selection.dropFirst()), rowIndex: 2) : newChoice, mode)
            XCTAssertEqual(page, success ? 1 : 3, mode)
            XCTAssertEqual(other, initial, mode)
            XCTAssertEqual(dialog.open, !refresh, mode)
        }
    }

    func testOnlyTheOriginatingReviewedFooterCanUseAReset() async throws {
        for direct in [false,true] {
            let (runtime, id, action, log) = try await configure(mode: "reset") { command in
                command.removeValue(forKey:"failureHandler")
                command["refresh"] = [["dataSourceRef":"books", "resetPageOnSuccess":true, "bypassCache":true]]
            }
            let outcome: MutationCommandResult?
            if direct {
                let command = try XCTUnwrap(action.footerCommand)
                let presentation = await runtime.dialogState(windowID: id, dialogID: "editor").presentationID
                outcome = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: command,
                    dialogID: "editor", dialogPresentationID: presentation)
            } else {
                outcome = await submit(runtime, id: id, source: "draft", action: action)
            }
            let calls = await log.calls
            let page = await runtime.dataSourceInputState(windowID: id, dataSourceRef: "books").page
            XCTAssertEqual(outcome?.status, direct ? "invalid_payload" : "succeeded")
            XCTAssertEqual(calls.map(\.dataSourceRef), direct ? [] : ["save","books"])
            XCTAssertEqual(page, direct ? 3 : 1)
        }
    }

    func testResetCanClearTheOriginalSelectionAndReadOnce() async throws {
        let (runtime, id, action, log) = try await configure(mode: "reset") { command in
            command["refresh"] = [["dataSourceRef":"books", "resetPageOnSuccess":true, "clearSelection":true, "bypassCache":true]]
        }
        let outcome = await submit(runtime, id: id, source: "draft", action: action)
        let calls = await log.calls
        let selection = await runtime.dataSourceSelectionState(windowID: id, dataSourceRef: "books")
        XCTAssertEqual(calls.map(\.dataSourceRef), ["save","books"])
        XCTAssertEqual(outcome?.status, "succeeded")
        XCTAssertEqual(calls.last?.input.page, 1)
        XCTAssertEqual(selection, SelectionState())
    }

    func testOrdinarySiblingReconciliationKeepsItsExistingContract() async throws {
        let (_, _, action, _) = try await configure(mode: "sibling") { command in
            var refresh = command["refresh"] as! [Object]
            refresh.append(["dataSourceRef":"other"])
            command["refresh"] = refresh
            command["reconcile"] = ["mode":"refetch","dataSourceRef":"other"]
        }
        let command = try XCTUnwrap(action.footerCommand)
        XCTAssertNil(command.reviewedActionValidationError)
    }

    func testInvalidRefreshAndDuplicateOrMissingSubmittedIDsNeverReachWriter() async throws {
        for mode in ["duplicate", "same", "reconcile", "clear", "generated", "envelope", "selection", "malformed", "missing", "duplicateIDs", "unreviewed", "noReceipt"] {
            let payload = mode == "missing" ? "{}" : mode == "duplicateIDs" ? "{Ids:[7,7]}" : "{Ids:[7]}"
            let (runtime, id, action, log) = try await configure(mode: mode, prepare: payload) { command in
                var refresh = (command["refresh"] as! [Object])[0]
                var identity = refresh["clearSubmittedSelection"] as! Object
                switch mode {
                case "same": refresh["dataSourceRef"] = "save"
                case "reconcile": command["reconcile"] = ["mode":"refetch","dataSourceRef":"books"]
                case "clear": refresh["clearSelection"] = true
                case "generated": identity["generated"] = true
                case "envelope": identity["envelopeField"] = "records"
                case "malformed": identity["submittedRows"] = "Other"
                case "selection": command["reviewedScope"] = [["source":"selection","dataSourceRef":"books","field":"selection","parameter":"Rows"]]
                case "unreviewed": command.removeValue(forKey:"reviewedScope")
                case "noReceipt": command.removeValue(forKey:"receiptWhen")
                default: break
                }
                refresh["clearSubmittedSelection"] = identity
                command["refresh"] = mode == "duplicate" ? [refresh,refresh] : [refresh]
            }
            let outcome = await submit(runtime, id: id, source: "draft", action: action)
            let calls = await log.calls
            XCTAssertEqual(calls.count, 0, mode)
            XCTAssertEqual(outcome?.status, "invalid_payload", mode)
        }
    }
}
