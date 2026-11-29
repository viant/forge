import XCTest

@testable import ForgeIOSRuntime

private actor ReadbackJournal {
    private(set) var requests: [ForgeRuntime.DataSourceFetchRequest] = []
    private var readerRelease: CheckedContinuation<Void, Never>?
    private var readerStarted: CheckedContinuation<Void, Never>?

    func blockReader() async {
        await withCheckedContinuation {
            readerRelease = $0
            readerStarted?.resume()
            readerStarted = nil
        }
    }

    func waitUntilReaderBlocked() async {
        guard readerRelease == nil else { return }
        await withCheckedContinuation { readerStarted = $0 }
    }

    func releaseReader() {
        readerRelease?.resume()
        readerRelease = nil
    }

    func record(_ request: ForgeRuntime.DataSourceFetchRequest) -> Int {
        requests.append(request)
        return requests.filter { $0.dataSourceRef == request.dataSourceRef }.count
    }
}

final class VerifiedMutationReadbackTests: XCTestCase {
    private let goodRow: [String: JSONValue] = ["key": .number(42), "tenant": .number(9), "division": .string("A"), "label": .null]

    private func metadata(actor: String = "user", httpReaderMethod: String? = nil, requiredRefresh: Bool? = nil, preparedFooter: ActionDef? = nil) throws -> WindowMetadata {
        var sources: [String: [String: Any]] = ["draft": [:], "writer": [:], "reader": [:], "related": [:]]
        if let method = httpReaderMethod {
            sources["writer"] = ["service": ["uri": "/v1/api/datasources/writer/fetch", "method": "POST"]]
            sources["reader"] = ["service": ["uri": "/v1/api/datasources/reader/fetch", "method": method], "params": ["unrelated": "excluded"]]
            sources["related"] = ["service": ["uri": "/v1/api/datasources/related/fetch", "method": "POST"]]
        }
        if let requiredRefresh {
            sources["related"] = ["parameters": [["name": "owner", "in": "input", "location": "related.parameters.owner", "required": requiredRefresh]]]
        }
        var dialog: [String: Any] = ["id": "edit"]
        if let preparedFooter {
            sources["list"] = ["selectionMode": "multi"]
            sources["prepareReader"] = [:]
            dialog["dataSourceRef"] = "draft"
            dialog["fetchOnOpen"] = false
            dialog["actions"] = [try JSONSerialization.jsonObject(with: JSONEncoder().encode(preparedFooter)), ["id": "done", "close": true]]
        }
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: [
            "view": ["content": [:]], "authorizationSnapshot": ["principal": ["subject": actor]],
            "dataSource": sources, "dialogs": [dialog],
            "actions": ["code": "({seed: ({rows}) => ({prepared: rows.length}), submit: () => ({items:[{id:42,name:null}]}), settle: ({context,result,form}) => ({settlement: result.status, invocation: result.invocationId, receipt: result.writerRecords[0].warning, readCount: result.readbackRows.length, prior: form.settlement || null, owner: context.signals.authorization.peek().principal.subject, errorPresent: !!result.error?.message})})"],
        ]))
    }

    private func footer(generated: Bool, timeoutMs: Int = 30_000, settledFormPatch: String? = nil, envelopeField: String? = nil, conflictingPath: Bool = false) throws -> ActionDef {
        var verify: [String: Any] = [
            "idsParameter": "acknowledgedIds", "fields": ["name": "label", "absent": "missingInReader"],
            "scope": [
                ["field": "tenant", "parameter": ["name": "tenantId", "in": "windowForm", "location": "tenantId"], "passToReader": true],
                ["field": "division", "parameter": ["name": "division", "in": "windowForm", "location": "division", "to": "reader"]],
            ],
        ]
        if generated { verify["submittedRows"] = "items" }
        var receiptIdentity: [String: Any] = generated ? ["field": "id", "generated": true] : ["field": "id", "submittedRows": "items"]
        receiptIdentity["envelopeField"] = envelopeField
        var reconcile: [String: Any] = ["mode": "refetch", "dataSourceRef": "reader", "identityField": "key", "verify": verify]
        if envelopeField == nil || conflictingPath { reconcile["resultPath"] = "0.data" }
        var command: [String: Any] = [
                "commandId": "submit", "dataSourceRef": "writer", "prepare": "submit", "timeoutMs": timeoutMs,
                "receiptIdentity": receiptIdentity,
                "reconcile": reconcile,
            "resultState": ["writerWarning": ["0.warning"]], "successState": ["completed": true], "refresh": [["dataSourceRef": "related"]],
        ]
        if let settledFormPatch { command["settledFormPatch"] = settledFormPatch }
        return try JSONDecoder().decode(ActionDef.self, from: JSONSerialization.data(withJSONObject: [
            "id": "submit", "close": true, "mutationCommand": command,
        ]))
    }

    func testCommandRefreshChecksOnlyExplicitlyRequiredInputs() async throws {
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"{"id":"save","mutationCommand":{"dataSourceRef":"writer","refresh":[{"dataSourceRef":"related"}]}}"#.utf8))
        for (required, owner, expected) in [(true, nil as JSONValue?, false), (true, .null, false),
                (true, .array([.string(" ")]), false), (true, .array([.number(9)]), true),
                (true, .number(0), true), (true, .bool(false), true), (false, nil, true)] {
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "items", title: "Items",
                metadata: try metadata(requiredRefresh: required, preparedFooter: action)).id
            let journal = ReadbackJournal()
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                return .init(rows: [["id": .number(1)]])
            }
            if let owner {
                await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "related", parameters: ["owner": owner])
            }
            _ = await runtime.presentDialog(windowID: id, dialogID: "edit")
            let result = await submit(runtime, id, action)
            let requests = await journal.requests
            XCTAssertEqual(result?.status, "succeeded", result?.error ?? "")
            XCTAssertEqual(requests.map(\.dataSourceRef), expected ? ["writer", "related"] : ["writer"])
            if expected, let owner { XCTAssertEqual(requests.last?.resolvedInputs["owner"], owner) }
        }
    }

    private func seeded() async throws -> (ForgeRuntime, String, ReadbackJournal) {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "items", title: "Items", metadata: try metadata())
        _ = await runtime.presentDialog(windowID: window.id, dialogID: "edit")
        await runtime.setWindowFormValue(windowID: window.id, values: ["tenantId": .number(9), "division": .string("A")], bumpPrefillRevision: false)
        return (runtime, window.id, ReadbackJournal())
    }

    private func submit(_ runtime: ForgeRuntime, _ id: String, _ action: ActionDef) async -> MutationCommandResult? {
        await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action)
    }

    private func writerReceipt() -> ForgeRuntime.DataSourceFetchResult {
        .init(rows: [["data": .array([.object(["id": .number(42)])]), "warning": .string("retained")]])
    }

    func testVerifiedRefreshOnlyRunsOnDoneForTheOriginalDialogScope() async throws {
        let action = try JSONDecoder().decode(ActionDef.self, from: Data("""
            {"id":"save","mutationCommand":{"dataSourceRef":"writer","prepare":"submit",
            "reviewedScope":[{"parameter":"owner","source":"windowForm","field":"tenantId"}],
            "receiptIdentity":{"field":"id","generated":true},
            "reconcile":{"mode":"refetch","dataSourceRef":"reader","identityField":"key","resultPath":"0.data",
            "verify":{"idsParameter":"ids","scope":[{"field":"tenant","parameter":{"name":"owner","in":"windowForm","location":"tenantId"}}]}},
            "refresh":[{"dataSourceRef":"related","bypassCache":true,"afterDialogAction":"done"}]}}
            """.utf8))
        let done = try JSONDecoder().decode(ActionDef.self, from: Data(#"{"id":"done","close":true}"#.utf8))
        for scenario in ["done", "chrome", "scope changed", "replaced"] {
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "items", title: "Items", metadata: try metadata(preparedFooter: action)).id
            let journal = ReadbackJournal(), receipt = writerReceipt(), row = goodRow
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                switch request.dataSourceRef {
                case "writer": return receipt
                case "reader": return .init(rows: [row])
                default:
                    let dialog = await runtime.dialogState(windowID: id, dialogID: "edit")
                    XCTAssertFalse(dialog.open)
                    XCTAssertTrue(request.bypassCache)
                    return .init()
                }
            }
            await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .number(9)])
            _ = await runtime.presentDialog(windowID: id, dialogID: "edit", parameters: ["owner": .number(9)])
            let result = await submit(runtime, id, action)
            XCTAssertEqual(result?.status, "succeeded", scenario + ": " + (result?.error ?? ""))
            let before = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(before, ["writer", "reader"], scenario)
            if scenario == "scope changed" {
                await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .number(10)])
            }
            if scenario == "chrome" || scenario == "replaced" {
                await runtime.closeDialogPublic(windowID: id, dialogID: "edit")
            }
            if scenario == "replaced" {
                _ = await runtime.presentDialog(windowID: id, dialogID: "edit", parameters: ["owner": .number(9)])
            }
            if scenario != "chrome" { _ = await submit(runtime, id, done) }
            let after = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(after, before + (scenario == "done" ? ["related"] : []), scenario)
        }
    }

    func testSingletonScopeIsForwardedUnchangedAndComparedWithTheRowScalar() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: false)
        let receipt = writerReceipt(), row = goodRow
        await runtime.registerDataSourceLoader { request in
            _ = await journal.record(request)
            if request.dataSourceRef == "writer" { return receipt }
            if request.dataSourceRef == "related" { return .init() }
            XCTAssertEqual(request.resolvedInputs["tenantId"], .array([.number(9)]))
            return .init(rows: [row])
        }
        await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .array([.number(8), .number(9)])], bumpPrefillRevision: false)
        let invalid = await submit(runtime, id, action)
        XCTAssertEqual(invalid?.accepted, false)
        await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .array([.number(9)])], bumpPrefillRevision: false)
        let verified = await submit(runtime, id, action)
        XCTAssertEqual(verified?.status, "succeeded", verified?.error ?? "")
        XCTAssertEqual(verified?.readbackRows, [row])
    }

    func testReadFailureAndMissingNullRetryWithoutWriterReplayAndPreserveEnvelope() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: true)
        let row = goodRow, receipt = writerReceipt()
        let fullCollection: [[String: JSONValue]] = [["key": .number(10)], ["key": .number(11)]]
        await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "reader", rows: fullCollection)
        await runtime.registerDataSourceLoader { request in
            let call = await journal.record(request)
            if request.dataSourceRef == "writer" { return receipt }
            if request.dataSourceRef == "related" { return .init() }
            XCTAssertTrue(request.bypassCache)
            XCTAssertEqual(request.input.parameters, ["acknowledgedIds": .array([.number(42)]), "tenantId": .number(9)])
            XCTAssertEqual(request.resolvedInputs, request.input.parameters)
            switch call {
            case 1: throw URLError(.timedOut)
            case 2: return .init(rows: [row.filter { $0.key != "label" }])
            default: return .init(rows: [row])
            }
        }

        for _ in 0..<2 {
            let result = await submit(runtime, id, action)
            XCTAssertEqual(result?.status, "verification_failed")
            XCTAssertEqual(result?.accepted, true)
            XCTAssertNil(result?.readbackRows)
            XCTAssertEqual(result?.writerRecords, receipt.rows.map(JSONValue.object))
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertEqual(state.writerStatus, .succeeded)
            XCTAssertEqual(state.syncStatus, .verificationFailed)
            XCTAssertTrue(state.retryAllowed)
            let dialog = await runtime.dialogState(windowID: id, dialogID: "edit")
            XCTAssertTrue(dialog.open)
            let fields = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertNil(fields["completed"])
        }

        let result = await submit(runtime, id, action)
        XCTAssertEqual(result?.status, "succeeded", result?.error ?? "")
        XCTAssertEqual(result?.readbackRows, [goodRow])
        XCTAssertEqual(result?.writerRecords, receipt.rows.map(JSONValue.object))
        let calls = await journal.requests.map(\.dataSourceRef)
        XCTAssertEqual(calls, ["writer", "reader", "reader", "reader", "related"])
        let collection = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "reader")
        XCTAssertEqual(collection, fullCollection)
        let state = await runtime.windowFormJSONValue(windowID: id)
        XCTAssertEqual(state["writerWarning"], .string("retained"))
        XCTAssertEqual(state["completed"], .bool(true))
        let dialog = await runtime.dialogState(windowID: id, dialogID: "edit")
        XCTAssertFalse(dialog.open)
    }

    func testStrictReceiptAcceptsBothShapesAndRetriesOnlyReadback() async throws {
        for receipt in [writerReceipt().rows, [["id": JSONValue.number(42), "warning": .string("retained")]]] {
            let (runtime, id, journal) = try await seeded()
            let action = try footer(generated: false, envelopeField: "data")
            let row = goodRow
            await runtime.registerDataSourceLoader { request in
                let attempt = await journal.record(request)
                switch request.dataSourceRef {
                case "writer": return .init(rows: receipt)
                case "reader":
                    XCTAssertEqual(request.resolvedInputs["acknowledgedIds"], .array([.number(42)]))
                    if attempt == 1 { throw URLError(.timedOut) }
                    return .init(rows: [row])
                default: return .init()
                }
            }
            let failed = await submit(runtime, id, action)
            XCTAssertEqual(failed?.status, "verification_failed")
            XCTAssertEqual(failed?.writerRecords, receipt.map(JSONValue.object))
            let verified = await submit(runtime, id, action)
            XCTAssertEqual(verified?.status, "succeeded")
            XCTAssertEqual(verified?.writerRecords, receipt.map(JSONValue.object))
            XCTAssertEqual(verified?.readbackRows, [row])
            let calls = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(calls, ["writer", "reader", "reader", "related"])
            let fields = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(fields["writerWarning"], .string("retained"))
        }
    }

    func testStrictReceiptRejectsAmbiguousShapesAndConfiguration() async throws {
        let flat: [String: JSONValue] = ["id": .number(42)]
        let wrapper = writerReceipt().rows[0]
        let malformed: [[[String: JSONValue]]] = [
            [flat, wrapper], [wrapper, wrapper], [wrapper.merging(flat) { old, _ in old }],
            [wrapper.merging(["id": .null]) { old, _ in old }],
            [["data": .object(flat)]], [["data": .array([.string("42")])]],
            [["data": .array([.object(wrapper)])]],
            [["data": .array([.object(flat), .object(flat)])]],
            [["data": .array([.object(["id": .string("42")])])]], [["data": .array([.object([:])])]],
        ]
        for rows in malformed {
            let (runtime, id, journal) = try await seeded()
            let action = try footer(generated: false, envelopeField: "data")
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                return .init(rows: rows)
            }
            let failed = await submit(runtime, id, action)
            XCTAssertEqual(failed?.status, "indeterminate")
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertFalse(state.retryAllowed)
            _ = await submit(runtime, id, action)
            let calls = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(calls, ["writer"])
        }
        for (field, conflict) in [("data.nested", false), ("__proto__", false), ("id", false), ("data", true)] {
            let (runtime, id, journal) = try await seeded()
            let action = try footer(generated: false, envelopeField: field, conflictingPath: conflict)
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                return .init()
            }
            let failed = await submit(runtime, id, action)
            XCTAssertEqual(failed?.status, "invalid_payload")
            let calls = await journal.requests
            XCTAssertTrue(calls.isEmpty)
        }
    }

    func testSettledFormPatchUsesOriginalReceiptOnFailureAndReadOnlyRetry() async throws {
        for handler in ["settle", "missing"] {
            let (runtime, id, journal) = try await seeded()
            let action = try footer(generated: true, settledFormPatch: handler)
            let receipt = writerReceipt(), row = goodRow
            await runtime.registerDataSourceLoader { request in
                let count = await journal.record(request)
                if request.dataSourceRef == "writer" { return receipt }
                if request.dataSourceRef == "related" { return .init() }
                if count == 1 { throw URLError(.timedOut) }
                return .init(rows: [row])
            }
            let failureResult = await submit(runtime, id, action)
            let failed = try XCTUnwrap(failureResult)
            XCTAssertEqual(failed.status, "verification_failed")
            XCTAssertEqual(failed.writerRecords, receipt.rows.map(JSONValue.object))
            let failureForm = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            if handler == "settle" {
                XCTAssertEqual(failureForm["settlement"], .string("verification_failed"))
                XCTAssertEqual(failureForm["errorPresent"], .bool(true))
                XCTAssertEqual(failureForm["readCount"], .number(0))
            } else {
                XCTAssertTrue(failureForm.isEmpty)
                XCTAssertEqual(failed.warnings.map(\.stage), ["settledFormPatch"])
            }
            let retry = await runtime.activateDialogFooter(windowID: id, dialogID: "edit",
                sourceDataSourceRef: "draft", action: action, retryVerificationInvocationId: failed.invocationId)
            let succeeded = try XCTUnwrap(retry)
            XCTAssertEqual(succeeded.status, "succeeded")
            XCTAssertEqual(succeeded.invocationId, failed.invocationId)
            XCTAssertEqual(succeeded.writerRecords, failed.writerRecords)
            XCTAssertEqual(succeeded.readbackRows, [row])
            let successForm = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            if handler == "settle" {
                XCTAssertEqual(successForm["settlement"], .string("succeeded"))
                XCTAssertEqual(successForm["prior"], .string("verification_failed"))
                XCTAssertEqual(successForm["invocation"], .string(failed.invocationId))
                XCTAssertEqual(successForm["receipt"], .string("retained"))
                XCTAssertEqual(successForm["readCount"], .number(1))
                XCTAssertEqual(successForm["owner"], .string("user"))
                XCTAssertEqual(successForm["errorPresent"], .bool(false))
            } else {
                XCTAssertTrue(successForm.isEmpty)
                XCTAssertEqual(succeeded.warnings.map(\.stage), ["settledFormPatch"])
            }
            let requests = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(requests, ["writer", "reader", "reader", "related"])
        }
    }

    func testEveryScopeAndExactIDsAreRequired() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: false)
        let row = goodRow, receipt = writerReceipt()
        await runtime.registerDataSourceLoader { request in
            let call = await journal.record(request)
            if request.dataSourceRef == "writer" { return receipt }
            if request.dataSourceRef == "related" { return .init() }
            switch call {
            case 1: return .init(rows: [row.filter { $0.key != "division" }])
            case 2: return .init(rows: [row.merging(["division": .string("B")]) { _, value in value }])
            case 3: return .init(rows: [row, row])
            case 4: return .init(rows: [row.merging(["key": .string("42")]) { _, value in value }])
            default: return .init(rows: [row])
            }
        }
        for _ in 0..<4 {
            let result = await submit(runtime, id, action)
            XCTAssertEqual(result?.status, "verification_failed")
        }
        let result = await submit(runtime, id, action)
        XCTAssertEqual(result?.status, "succeeded")
        let calls = await journal.requests.map(\.dataSourceRef)
        XCTAssertEqual(calls, ["writer", "reader", "reader", "reader", "reader", "reader", "related"])
    }

    func testChangedScopeOrActorCannotVerifyOrReplayAcknowledgedWrite() async throws {
        for changeActor in [false, true] {
            let (runtime, id, journal) = try await seeded()
            let action = try footer(generated: false, settledFormPatch: "settle")
            let changedActor = try metadata(actor: "replacement")
            let row = goodRow, receipt = writerReceipt()
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                if request.dataSourceRef == "writer" { return receipt }
                if changeActor {
                    _ = await runtime.updateWindowInline(id: id, title: "Items", metadata: changedActor)
                } else {
                    await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .number(10), "division": .string("A")], bumpPrefillRevision: false)
                }
                return .init(rows: [row])
            }

            let first = await submit(runtime, id, action)
            XCTAssertEqual(first?.status, "verification_failed")
            XCTAssertNil(first?.writerRecords)
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertEqual(state.writerStatus, .succeeded)
            XCTAssertFalse(state.retryAllowed)
            _ = await submit(runtime, id, action)
            _ = await runtime.presentDialog(windowID: id, dialogID: "edit")
            let displaced = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action,
                retryVerificationInvocationId: first?.invocationId)
            XCTAssertEqual(displaced?.status, "suppressed")
            let calls = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(calls, ["writer", "reader"])
            let windowForm = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertNil(windowForm["completed"])
            let draft = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertNil(draft["settlement"])
        }
    }
    func testReplacementDialogCanSubmitAfterStaleRetryIsSuppressed() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: true)
        let row = goodRow, receipt = writerReceipt()
        await runtime.registerDataSourceLoader { request in
            let call = await journal.record(request)
            if request.dataSourceRef == "writer" {
                if call == 1 { return receipt }
                return .init(rows: [["data": .array([.object(["id": .number(43)])])]])
            }
            if request.dataSourceRef == "related" { return .init() }
            if call == 1 { throw URLError(.timedOut) }
            return .init(rows: [row.merging(["key": .number(43)]) { _, value in value }])
        }

        let first = await submit(runtime, id, action)
        XCTAssertEqual(first?.status, "verification_failed")
        let retryId = try XCTUnwrap(first?.invocationId)
        _ = await runtime.presentDialog(windowID: id, dialogID: "edit")
        let stale = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action,
            retryVerificationInvocationId: retryId)
        XCTAssertEqual(stale?.status, "suppressed")
        let fresh = await submit(runtime, id, action)
        XCTAssertEqual(fresh?.status, "succeeded")
        XCTAssertEqual(fresh?.readbackRows?.first?["key"], .number(43))
        let requests = await journal.requests
        XCTAssertEqual(requests.map(\.dataSourceRef), ["writer", "reader", "writer", "reader", "related"])
        XCTAssertEqual(requests[3].input.parameters["acknowledgedIds"], .array([.number(43)]))
    }

    func testPreparedDialogFencesParentSelectionEvenWhenTheDraftDidNotChange() async throws {
        for change in ["label", "duringRead", "beforeRetry", "beforeWrite"] {
            let action = try footer(generated: false)
            let runtime = ForgeRuntime()
            let metadata = try metadata(preparedFooter: action)
            let id = await runtime.openWindowInline(key: "items", title: "Items", metadata: metadata).id
            let journal = ReadbackJournal()
            let receipt = writerReceipt(), goodRow = goodRow
            let selection: @Sendable (Double, String, Int) async -> Void = { key, label, index in
                let row: [String: JSONValue] = ["id": .number(key), "label": .string(label)]
                await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: "list",
                    selection: SelectionState(selected: row, selection: [row], rowIndex: index))
            }
            await selection(42, "Original", 0)
            await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .number(9), "division": .string("A")], bumpPrefillRevision: false)
            await runtime.registerDataSourceLoader { request in
                let count = await journal.record(request)
                switch request.dataSourceRef {
                case "prepareReader": return .init(rows: [["id": .number(42), "label": .string("Original")]])
                case "writer": return receipt
                case "related": return .init()
                default:
                    if change == "label" { await selection(42, "Updated caption", 10) }
                    if change == "duringRead" {
                        await selection(43, "Other", 1)
                        await selection(42, "Original again", 0)
                    }
                    if change == "beforeRetry" && count == 1 { throw URLError(.timedOut) }
                    return .init(rows: [goodRow])
                }
            }
            let operation = EditableCollectionOperationSpec(id: "edit", label: "Edit", dialogId: "edit",
                prepareSelection: .init(dataSourceRef: "prepareReader", idsParameter: "Ids", identityField: "id", prepare: "seed"))
            let prepared = await runtime.prepareEditableSelection(windowID: id, sourceDataSourceRef: "list",
                collection: .init(dataSourceRef: "list", operations: [operation]), operation: operation)
            XCTAssertEqual(prepared.status, "opened", prepared.error ?? "")
            if change == "beforeWrite" {
                await selection(43, "Other", 1)
                await selection(42, "Original again", 0)
            }
            let result = await submit(runtime, id, action)
            if change == "beforeWrite" {
                XCTAssertEqual(result?.accepted, false)
            } else if change == "label" {
                XCTAssertEqual(result?.status, "succeeded")
                XCTAssertEqual(result?.readbackRows, [goodRow])
            } else {
                XCTAssertEqual(result?.status, "verification_failed")
                if change == "beforeRetry" {
                    await selection(43, "Other", 1)
                    await selection(42, "Original again", 0)
                }
                let retry = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft",
                    action: action, retryVerificationInvocationId: result?.invocationId)
                XCTAssertEqual(retry?.status, "verification_failed")
                XCTAssertNil(retry?.readbackRows)
                let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
                XCTAssertEqual(state.writerStatus, .succeeded)
                XCTAssertFalse(state.retryAllowed)
            }
            let calls = await journal.requests.map(\.dataSourceRef)
            switch change {
            case "beforeWrite": XCTAssertEqual(calls, ["prepareReader"])
            case "label": XCTAssertEqual(calls, ["prepareReader", "writer", "reader", "related"])
            default: XCTAssertEqual(calls, ["prepareReader", "writer", "reader"])
            }
        }
    }

    func testPreparedSelectionPassesPrivateReviewArgumentsAndFencesOrderedIDs() async throws {
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"""
        {"id":"submit","mutationCommand":{"dataSourceRef":"writer","reviewedScope":[
          {"parameter":"Tenant","source":"windowForm","field":"tenantId"}
        ]}}
        """#.utf8))
        for change in ["none", "beforeFooter", "duringPreparation"] {
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "items", title: "Items",
                metadata: try metadata(preparedFooter: action)).id
            let journal = ReadbackJournal()
            let first = ["id": JSONValue.number(42)], second = ["id": JSONValue.number(43)]
            let select: @Sendable ([[String: JSONValue]]) async -> Void = { rows in
                await runtime.setDataSourceSelectionState(windowID: id, dataSourceRef: "list",
                    selection: .init(selected: rows.first, selection: rows))
            }
            await select([first, second])
            await runtime.setWindowFormValue(windowID: id, values: ["tenantId": .number(9)])
            await runtime.registerDataSourceLoader { request in
                _ = await journal.record(request)
                if request.dataSourceRef == "prepareReader" {
                    XCTAssertEqual(request.resolvedInputs, ["Tenant": .number(9), "Ids": .array([.number(42), .number(43)])])
                    if change == "duringPreparation" { await select([second, first]) }
                    return .init(rows: [first, second])
                }
                return .init(rows: [first])
            }
            let operation = EditableCollectionOperationSpec(id: "edit", label: "Edit", dialogId: "edit",
                parameters: [.init(name: "Tenant", input: "windowForm", location: .string("tenantId"))],
                prepareSelection: .init(dataSourceRef: "prepareReader", idsParameter: "Ids", identityField: "id",
                    prepare: "seed", reviewParameters: ["Tenant", "Ids"]))
            let opened = await runtime.prepareEditableSelection(windowID: id, sourceDataSourceRef: "list",
                collection: .init(dataSourceRef: "list", operations: [operation]), operation: operation)
            let presentation = await runtime.dialogState(windowID: id, dialogID: "edit")
            XCTAssertTrue(presentation.args.isEmpty)
            XCTAssertEqual(presentation.open, change != "duringPreparation")
            if change == "duringPreparation" {
                XCTAssertEqual(opened.status, "superseded")
            } else {
                XCTAssertEqual(opened.status, "opened")
                if change == "beforeFooter" {
                    await select([second, first])
                    await select([first, second])
                }
                let result = await submit(runtime, id, action)
                XCTAssertEqual(result?.status, change == "none" ? "succeeded" : "invalid_payload", result?.error ?? "")
            }
            let calls = await journal.requests.map(\.dataSourceRef)
            XCTAssertEqual(calls, change == "none" ? ["prepareReader", "writer"] : ["prepareReader"])
        }
    }

    func testHTTPReadbackSendsExactScopedEnvelopeAndRejectsUnencodableGet() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [VerifiedReadbackURLProtocol.self]
        let session = URLSession(configuration: configuration)
        for (method, envelopeField) in [("POST", nil as String?), ("POST", "data"), ("GET", nil), ("DELETE", nil)] {
            let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://fixture.test")!, session: session)
            let window = await runtime.openWindowInline(key: "items", title: "Items", metadata: try metadata(httpReaderMethod: method))
            _ = await runtime.presentDialog(windowID: window.id, dialogID: "edit")
            await runtime.setWindowFormValue(windowID: window.id, values: ["tenantId": .number(9), "division": .string("A")], bumpPrefillRevision: false)
            let result = await submit(runtime, window.id, try footer(generated: true, envelopeField: envelopeField))
            if method == "POST" {
                XCTAssertEqual(result?.status, "succeeded", result?.error ?? "")
                XCTAssertEqual(result?.readbackRows, [goodRow])
            } else if method == "GET" {
                XCTAssertEqual(result?.status, "verification_failed")
                XCTAssertEqual(result?.accepted, true)
                XCTAssertNil(result?.readbackRows)
            } else {
                XCTAssertEqual(result?.accepted, false)
                XCTAssertNil(result?.readbackRows)
            }
        }
    }

    func testConcurrentFooterActivationCannotStartAnotherReadOrWriter() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: false)
        let row = goodRow, receipt = writerReceipt()
        await runtime.registerDataSourceLoader { request in
            let call = await journal.record(request)
            if request.dataSourceRef == "writer" { return receipt }
            if request.dataSourceRef == "related" { return .init() }
            await journal.blockReader()
            if call == 1 { throw URLError(.timedOut) }
            return .init(rows: [row])
        }

        for readAttempt in 1...2 {
            async let background = runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action)
            await journal.waitUntilReaderBlocked()
            let duplicate = await submit(runtime, id, action)
            XCTAssertEqual(duplicate?.status, "suppressed")
            await journal.releaseReader()
            let result = await background
            XCTAssertEqual(result?.status, readAttempt == 1 ? "verification_failed" : "succeeded")
        }
        let calls = await journal.requests.map(\.dataSourceRef)
        XCTAssertEqual(calls, ["writer", "reader", "reader", "related"])
    }

    func testReaderDeadlinePreservesAcknowledgementWhenLoaderIgnoresCancellation() async throws {
        let (runtime, id, journal) = try await seeded()
        let action = try footer(generated: true, timeoutMs: 1000)
        let row = goodRow, receipt = writerReceipt()
        await runtime.registerDataSourceLoader { request in
            let attempt = await journal.record(request)
            if request.dataSourceRef == "writer" { return receipt }
            if request.dataSourceRef == "related" { return .init() }
            if attempt == 1 { await journal.blockReader() }
            return .init(rows: [row])
        }
        let timedOut = await submit(runtime, id, action)
        XCTAssertEqual(timedOut?.status, "verification_failed")
        XCTAssertTrue(timedOut?.error?.contains("timed out") == true)
        let verified = await submit(runtime, id, action)
        XCTAssertEqual(verified?.status, "succeeded")
        await journal.releaseReader()
        let calls = await journal.requests.map(\.dataSourceRef)
        XCTAssertEqual(calls, ["writer", "reader", "reader", "related"])
    }

}


private final class VerifiedReadbackURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        let result: String
        switch url.path {
        case "/v1/api/datasources/writer/fetch":
            result = #"{"rows":[{"data":[{"id":42}],"warning":"retained"}]}"#
        case "/v1/api/datasources/reader/fetch":
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Cache-Control"), "no-cache")
            var body = request.httpBody ?? Data()
            if body.isEmpty, let stream = request.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var chunk = [UInt8](repeating: 0, count: 1024)
                while true {
                    let count = stream.read(&chunk, maxLength: chunk.count)
                    if count <= 0 { break }
                    body.append(contentsOf: chunk.prefix(count))
                }
            }
            var envelope = (try? JSONDecoder().decode(JSONValue.self, from: body))?.objectValue ?? [:]
            let readInvocation = envelope.removeValue(forKey: "invocationId")?.stringValue ?? ""
            XCTAssertNotNil(UUID(uuidString: readInvocation))
            XCTAssertEqual(envelope, [
                "inputs": .object(["acknowledgedIds": .array([.number(42)]), "tenantId": .number(9)]),
                "cache": .object(["bypassCache": .bool(true)]),
            ])
            result = #"{"rows":[{"key":42,"tenant":9,"division":"A","label":null}]}"#
        case "/v1/api/datasources/related/fetch":
            result = #"{"rows":[]}"#
        default:
            XCTFail("Unexpected HTTP path: \(url.path)")
            result = #"{"rows":[]}"#
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [:])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(result.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
