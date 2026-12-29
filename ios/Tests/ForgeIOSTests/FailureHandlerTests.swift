import XCTest
@testable import ForgeIOSRuntime

private actor FailureCalls {
    private(set) var refs: [String] = []
    func record(_ request: ForgeRuntime.DataSourceFetchRequest) {
        refs.append(request.dataSourceRef)
        if request.dataSourceRef == "books" { XCTAssertTrue(request.bypassCache) }
    }
}

final class FailureHandlerTests: XCTestCase {
    private typealias Object = [String: Any]
    private let report = #"""
        ({context,form,result})=>{
          if (!Object.isFrozen(result) || !Object.isFrozen(form) || context.lookupHandler || Object.keys(result).sort().join() !== 'code,commandId,httpStatus,invocationId,status' ||
              context.handlers || context.identity.dataSourceRef!=='draft' || form.title!=='Original') throw Error('Unexpected input');
          return {state:{notice:'handled',result},refresh:true,close:true};
        }
        """#

    private func definition(handler: String? = nil, edit: (inout Object) -> Void = { _ in }) throws -> WindowMetadata {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let bytes = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/failure-handler.json"))
        var command = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? Object)
        command["pendingState"] = ["busy": true]
        command["errorState"] = ["notice": "original", "busy": false, "mode": "failed"]
        command["indeterminateState"] = ["notice": "unverified", "busy": false, "mode": "unknown"]
        command["rejectedWhen"] = ["source":"collection", "field":"0.ok", "equals":false]
        edit(&command)
        let action: Object = ["id":"save", "label":"Save", "mutationCommand":command,
            "disabledWhen":["source":"windowForm", "field":"busy", "equals":true]]
        let raw: Object = ["namespace":"Library", "actions":["code":"({failed: \(handler ?? report)})"],
            "dataSource":["draft":[:], "save":[:], "books":[:]],
            "dialogs":[["id":"editor", "dataSourceRef":"draft", "fetchOnOpen":false, "actions":[action]]],
            "authorizationSnapshot":["principal":["subject":"user", "roles":["editor"]]]]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    private func launch(_ metadata: WindowMetadata, mode: String = "denied") async throws -> (ForgeRuntime, String, ActionDef, FailureCalls) {
        let rt = ForgeRuntime()
        let id = await rt.openWindowInline(key: "library", title: "Books", metadata: metadata).id
        let calls = FailureCalls()
        await rt.setWindowFormValue(windowID: id, values: ["OwnerId": .number(7)])
        await rt.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["title": .string("Original")])
        await rt.openDialog(windowID: id, dialogID: "editor", parameters: ["OwnerId": .number(7)])
        if mode != "noTransport" {
            await rt.registerDataSourceLoader { [weak rt] request in
                await calls.record(request)
                guard let rt else { throw CancellationError() }
                if request.dataSourceRef == "books" {
                    if mode == "refreshError" { throw URLError(.notConnectedToInternet) }
                    if mode == "replaceOnRefresh" {
                        await rt.openDialog(windowID: id, dialogID: "editor", parameters: ["OwnerId": .number(7)])
                    }
                    return .init(rows: [["id": .number(7)]])
                }
                switch mode {
                case "success": return .init(rows: [["ok": .bool(true)]])
                case "rejected": return .init(rows: [["ok": .bool(false), "code": .string("CONFLICT"), "message": .string("Rejected")]])
                case "empty": return .init(rows: [])
                case "timeout": throw URLError(.timedOut)
                case "cancel": throw CancellationError()
                case "superseded": throw NSError(domain: "Fixture", code: 1, userInfo: ["code":"request_superseded"])
                case "http503": throw NSError(domain: "Forge.DataSource.HTTP", code: 503)
                case "close": await rt.closeDialogPublic(windowID: id, dialogID: "editor")
                case "replace": await rt.openDialog(windowID: id, dialogID: "editor", parameters: ["OwnerId": .number(7)])
                case "revoked":
                    _ = await rt.updateWindowInline(id: id, title: "Library", metadata: WindowMetadata(authorizationSnapshot: [:]))
                case "editRestore":
                    for title in ["Edited", "Original"] {
                        await rt.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["title": .string(title)])
                    }
                case "inputRestore":
                    for value in [9, 7] {
                        await rt.setDataSourceInputParameters(windowID: id, dataSourceRef: "draft", parameters: ["OwnerId": .number(Double(value))])
                    }
                case "ownerRestore":
                    for value in [9, 7] { await rt.setWindowFormValue(windowID: id, values: ["OwnerId": .number(Double(value))]) }
                default: break
                }
                throw NSError(domain: "Forge.DataSource.HTTP", code: 403,
                    userInfo: [NSLocalizedDescriptionKey: "Denied", "code": "FORBIDDEN", "body": "private"])
            }
        }
        let live = await rt.windowMetadata(id: id)
        return (rt, id, try XCTUnwrap(live?.dialogs.first?.actions.first), calls)
    }

    private func submit(_ rt: ForgeRuntime, _ id: String, _ action: ActionDef) async throws -> MutationCommandResult {
        let dialog = await rt.dialogState(windowID: id, dialogID: "editor")
        let result = await rt.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft",
                                                  action: action, dialogPresentationID: dialog.presentationID)
        return try XCTUnwrap(result)
    }

    func testDefinitiveAndUnconfirmedResultsAreScopedAndRedacted() async throws {
        for mode in ["denied", "http503", "timeout", "empty", "rejected", "refreshError"] {
            let (rt, id, action, calls) = try await launch(definition(), mode: mode)
            let output = try await submit(rt, id, action)
            let unknown = ["http503", "timeout", "empty"].contains(mode)
            XCTAssertEqual(output.status, unknown ? "indeterminate" : "failed", mode)
            XCTAssertEqual(output.error, unknown ? nil : mode == "rejected" ? "Rejected" : "Denied")
            let form = await rt.windowFormJSONValue(windowID: id)
            XCTAssertEqual(form["notice"], .string("handled"), mode)
            XCTAssertEqual(form["mode"], .string(unknown ? "unknown" : "failed"))
            XCTAssertEqual(form["busy"], .bool(false))
            let result = try XCTUnwrap(form["result"]?.objectValue)
            XCTAssertEqual(result["commandId"], .string("save"))
            XCTAssertEqual(result["invocationId"], .string(output.invocationId))
            XCTAssertEqual(result["status"], .string(output.status))
            XCTAssertEqual(result["httpStatus"], mode == "http503" ? .number(503) : unknown || mode == "rejected" ? .null : .number(403))
            XCTAssertEqual(result["code"], unknown ? .null : mode == "rejected" ? .string("CONFLICT") : .string("FORBIDDEN"))
            XCTAssertEqual(output.warnings.first?.stage, mode == "refreshError" ? "refresh" : nil)
            let closed = await rt.dialogState(windowID: id, dialogID: "editor")
            XCTAssertFalse(closed.open)
            if unknown {
                let repeatResult = try await submit(rt, id, action)
                XCTAssertEqual(repeatResult.status, "suppressed")
                let state = await rt.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
                XCTAssertTrue(state.guarded)
                XCTAssertFalse(state.retryAllowed)
            }
            let refs = await calls.refs
            XCTAssertEqual(refs, ["save", "books"], mode)
        }
    }

    func testStaleCanceledAndUnadmittedWritesNeverRunTheHandler() async throws {
        for mode in ["cancel", "superseded", "close", "replace", "revoked", "inputRestore", "editRestore", "ownerRestore", "noTransport", "success", "replaceOnRefresh"] {
            let (rt, id, action, calls) = try await launch(definition(), mode: mode)
            let result = try await submit(rt, id, action)
            let form = await rt.windowFormJSONValue(windowID: id)
            let refs = await calls.refs
            let open = await rt.dialogState(windowID: id, dialogID: "editor").open
            if mode == "replaceOnRefresh" {
                XCTAssertTrue(open)
                XCTAssertEqual(refs, ["save", "books"])
                let rows = await rt.dataSourceCollection(windowID: id, dataSourceRef: "books")
                XCTAssertTrue(rows.isEmpty)
            } else {
                XCTAssertNil(form["result"], mode)
                XCTAssertEqual(refs, mode == "noTransport" ? [] : mode == "success" ? ["save","books"] : ["save"], mode)
                if mode == "success" { XCTAssertEqual(result.status, "succeeded") }
                if mode == "noTransport" { XCTAssertFalse(result.accepted) }
                if mode == "replace" { XCTAssertTrue(open) }
            }
        }
    }

    func testInvalidEffectsKeepOriginalFailureAndStaticState() async throws {
        for handler in ["()=>null", "()=>{throw Error('secondary')}", "async()=>({close:true})", "()=>({refresh:'yes'})",
            "()=>({state:{'nested.key':1}})", "()=>({state:{constructor:1}})", "()=>({writer:'another'})",
            "({context})=>{context.signals.form.value={};return {close:true}}"] {
            let (rt, id, action, calls) = try await launch(definition(handler: handler))
            let result = try await submit(rt, id, action)
            XCTAssertEqual(result.status, "failed")
            XCTAssertEqual(result.error, "Denied")
            XCTAssertEqual(result.warnings.first?.stage, handler == "()=>null" ? nil : "failureHandler", handler)
            let form = await rt.windowFormJSONValue(windowID: id)
            XCTAssertEqual(form["notice"], .string("original"))
            let open = await rt.dialogState(windowID: id, dialogID: "editor").open
            XCTAssertTrue(open)
            let refs = await calls.refs
            XCTAssertEqual(refs, ["save"])
        }
    }

    func testInvalidDeclarationsRejectBeforeDispatch() async throws {
        for mode in ["bare", "missing", "noReview", "noReceipt", "recovery", "deferred", "selfRefresh", "before", "wrongNamespace", "validation"] {
            let metadata = try definition { command in
                switch mode {
                case "bare": command["failureHandler"] = "failed"
                case "missing": command["failureHandler"] = "Library.notExported"
                case "noReview": command["reviewedScope"] = []
                case "noReceipt": command["receiptWhen"] = nil
                case "recovery": command["recovery"] = ["dataSourceRef":"books", "parameter":"key"]
                case "deferred": command["refresh"] = [["dataSourceRef":"books","afterDialogAction":"close"]]
                case "selfRefresh": command["refresh"] = [["dataSourceRef":"save"]]
                case "before": command["before"] = []
                case "wrongNamespace": command["failureHandler"] = "Other.failed"
                default: command["validateWhen"] = ["source":"form", "field":"ready", "equals":true]
                }
            }
            let (rt, id, action, calls) = try await launch(metadata)
            let result = try await submit(rt, id, action)
            XCTAssertFalse(result.accepted, mode)
            let refs = await calls.refs
            XCTAssertTrue(refs.isEmpty)
        }
    }
}

extension FailureHandlerTests {
    func testOwnTransitionCanDisableSubmitAndStillRefreshAndClose() async throws {
        let definition = try definition(handler: "()=>({state:{ready:false},refresh:true,close:true})") {
            $0["validateWhen"] = ["all":[
                ["source":"windowForm", "field":"busy", "notEquals":true],
                ["source":"windowForm", "field":"ready", "equals":true]
            ]]
        }
        for mode in ["denied", "http503", "replaceOnRefresh"] {
            let (rt, id, action, calls) = try await launch(definition, mode: mode)
            await rt.setWindowFormValue(windowID: id, values: ["ready": .bool(true)])
            let outcome = try await submit(rt, id, action)
            XCTAssertEqual(outcome.status, mode == "http503" ? "indeterminate" : "failed")
            let state = await rt.windowFormJSONValue(windowID: id)
            XCTAssertEqual(state["ready"], .bool(false))
            let requests = await calls.refs
            XCTAssertEqual(requests, ["save", "books"])
            let open = await rt.dialogState(windowID: id, dialogID: "editor").open
            XCTAssertEqual(open, mode == "replaceOnRefresh")
        }
    }
}
