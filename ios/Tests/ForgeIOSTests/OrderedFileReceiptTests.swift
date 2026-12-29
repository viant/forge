import XCTest
@testable import ForgeIOSRuntime

private actor UploadLog {
    var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    func append(_ request: ForgeRuntime.DataSourceFetchRequest) -> Int {
        calls.append(request)
        return calls.count
    }
}

final class OrderedFileReceiptTests: XCTestCase {
    private let image = JSONValue.object(["name": .string("cover.png"), "size": .number(1), "data": .string("YQ==")])
    private let actions = #"""
    ({
      prepareCover: ({context,extras}) => ({file:context.signals.form.peek().cover,variant:extras.variant}),
      prepareInsert: ({context}) => ({file:context.signals.form.peek().insert}),
      prepareSave: ({extras:{steps}}) => ({
        cover:steps.coverUpload?.invocationId,
        url:steps.coverUpload?.rows[0].url,
        insert:steps.insertUpload?.invocationId
      })
    })
    """#

    private func command(_ edit: (inout [String: Any]) -> Void = { _ in }) throws -> MutationCommandDef {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let bytes = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/ordered-files.json"))
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        edit(&raw)
        return try JSONDecoder().decode(MutationCommandDef.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    private func metadata(_ actor: String = "owner") -> WindowMetadata {
        WindowMetadata(namespace: "Library", dialogs: [.init(id: "editor", dataSourceRef: "draft", fetchOnOpen: false)], dataSources: ["draft": .init(), "upload": .init(), "save": .init()],
            actions: .init(code: actions), authorizationSnapshot: ["principal": .object(["subject": .string(actor)])])
    }

    private func file(_ runtime: ForgeRuntime, _ id: String, _ field: String) async throws {
        let version = runtime.beginFormFile(windowID: id, source: "draft", field: field, presentation: nil)
        let value = image
        _ = try await runtime.editFormFile(windowID: id, source: "draft", field: field,
                                           revision: version, dialog: nil) { value }
    }

    private func setup(insert: Bool = false) async throws -> (ForgeRuntime, String) {
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "library", title: "Library", metadata: metadata()).id
        try await file(runtime, id, "cover")
        if insert { try await file(runtime, id, "insert") }
        return (runtime, id)
    }

    func testOnlyAcknowledgedSelectedFileReusesOriginalInvocationOnDefinitiveRetry() async throws {
        for failed in [2, 3] {
            let (rt, id) = try await setup(insert: true)
            let journal = UploadLog()
            let save = try command { raw in
                var steps = raw["before"] as! [[String: Any]]
                var cover = steps[0]["command"] as! [String: Any]
                cover["invocationParameter"] = "attempt"
                steps[0]["command"] = cover
                raw["before"] = steps
            }
            await rt.registerDataSourceLoader { request in
                let n = await journal.append(request)
                if n == failed { throw NSError(domain: "Forge.DataSource.HTTP", code: 403) }
                return .init(rows: [["ok": .bool(true), "url": .string("image-\(n)")]])
            }
            let first = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save)
            XCTAssertEqual(first.status, "failed", first.error ?? "")
            let draft = await rt.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(draft["cover"], image)
            XCTAssertEqual(draft["insert"], image)
            let next = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save)
            XCTAssertEqual(next.status, "succeeded", next.error ?? "")
            let calls = await journal.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), failed == 2 ? ["upload", "upload", "upload", "save"] : ["upload", "upload", "save", "save"])
            XCTAssertEqual(calls.last?.input.parameters["url"], .string("image-1"))
            XCTAssertEqual(calls.first?.input.parameters["attempt"], calls.last?.input.parameters["cover"])
            if failed == 3 { XCTAssertEqual(calls[2].input.parameters, calls[3].input.parameters) }
            let cleared = await rt.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(cleared["cover"], .null)
            XCTAssertEqual(cleared["insert"], .null)
        }
    }

    func testChangingOwnerFileDraftOrPreparedInputRequiresFreshUpload() async throws {
        for change in ["file", "form", "parent", "selection", "input", "actor", "parameters", "unowned", "failedPicker", "reopen", "unknown"] {
            let rt = ForgeRuntime()
            let id = await rt.openWindowInline(key: "library", title: "Library", metadata: metadata()).id
            if change == "reopen" { _ = await rt.presentDialog(windowID: id, dialogID: "editor") }
            let journal = UploadLog()
            let save = try command()
            if change == "unowned" {
                await rt.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["cover": image])
            } else { try await file(rt, id, "cover") }
            let dialog = change == "reopen" ? "editor" : nil
            await rt.registerDataSourceLoader { request in
                if await journal.append(request) == 2 {
                    if change == "unknown" { throw URLError(.timedOut) }
                    throw NSError(domain: "Forge.DataSource.HTTP", code: 422)
                }
                return .init(rows: [["ok": .bool(true), "url": .string("image")]])
            }
            let first = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save, dialogID: dialog)
            XCTAssertEqual(first.status, change == "unknown" ? "indeterminate" : "failed", change)
            var extras: [String: JSONValue] = [:]
            switch change {
            case "reopen":
                await rt.closeDialogPublic(windowID: id, dialogID: "editor")
                _ = await rt.presentDialog(windowID: id, dialogID: "editor")
            case "unknown":
                let cleared = await rt.resolveIndeterminateMutationCommand(windowID: id, command: save)
                XCTAssertTrue(cleared)
            case "file": try await file(rt, id, "cover")
            case "failedPicker":
                let revision = rt.beginFormFile(windowID: id, source: "draft", field: "cover", presentation: nil)
                _ = try? await rt.editFormFile(windowID: id, source: "draft", field: "cover",
                    revision: revision, dialog: nil) { throw URLError(.cannotOpenFile) }
            case "form":
                await rt.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["cover": image, "name": .string("other")])
                await rt.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["cover": image])
            case "parent": await rt.setWindowFormValue(windowID: id, values: ["owner": .number(9)])
            case "selection": await rt.setDataSourceSelection(windowID: id, dataSourceRef: "draft", selected: ["cover": image, "id": .number(3)])
            case "input": await rt.setDataSourceInputParameters(windowID: id, dataSourceRef: "draft", parameters: ["owner": .number(9)])
            case "actor": _ = await rt.updateWindowInline(id: id, title: "Library", metadata: metadata("other"))
            case "parameters": extras["variant"] = .string("changed")
            default: break
            }
            let second = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save, extras: extras, dialogID: dialog)
            XCTAssertEqual(second.status, "succeeded", change)
            let calls = await journal.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), ["upload", "save", "upload", "save"], change)
        }
    }

    func testInvalidReuseConfigurationsNeverDispatch() async throws {
        let (rt, id) = try await setup()
        await rt.registerDataSourceLoader { _ in XCTFail("Invalid metadata must not dispatch"); return .init() }
        for mode in ["path", "duplicate", "missingReceipt", "cleanup", "overlap"] {
            let definition = try command { raw in
                var steps = raw["before"] as! [[String: Any]]
                switch mode {
                case "path": steps[0]["reuseReceiptForFile"] = "input.cover"
                case "duplicate": steps[1]["reuseReceiptForFile"] = "cover"
                case "missingReceipt":
                    var step = steps[0]["command"] as! [String: Any]
                    step.removeValue(forKey: "receiptWhen")
                    steps[0]["command"] = step
                case "cleanup": steps[0]["cleanup"] = ["commandId":"undo", "dataSourceRef":"upload"]
                default: raw["clearFormFields"] = ["cover"]
                }
                raw["before"] = steps
            }
            let result = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: definition)
            XCTAssertEqual(result.status, "invalid_payload", mode)
        }
    }

    func testCancelledOrderedUploadCannotReachLaterWritersOrPublishLateResult() async throws {
        let (rt, id) = try await setup(insert: true)
        let save = try command()
        let journal = UploadLog()
        let started = expectation(description: "First upload")
        let released = expectation(description: "Noncooperative loader returned")
        let (stream, resume) = AsyncStream<Void>.makeStream()
        let blocker = Task { for await _ in stream { break } }
        await rt.registerDataSourceLoader { request in
            _ = await journal.append(request)
            started.fulfill()
            await blocker.value
            released.fulfill()
            return .init(rows: [["ok": .bool(true)]])
        }
        let job = Task { await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save) }
        await fulfillment(of: [started], timeout: 5)
        job.cancel()
        let result = await job.value
        XCTAssertEqual(result.status, "indeterminate")
        resume.finish()
        await fulfillment(of: [released], timeout: 5)
        let retry = await rt.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save)
        XCTAssertEqual(retry.status, "suppressed")
        let calls = await journal.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["upload"])
        let rows = await rt.dataSourceCollection(windowID: id, dataSourceRef: "upload")
        XCTAssertTrue(rows.isEmpty)
        let draft = await rt.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(draft["cover"], image)
    }
}

extension OrderedFileReceiptTests {
    func testSuccessOnlyClearsTheSubmittedCurrentPickerRevisions() async throws {
        for replaced in [true, false] {
            let (runtime, id) = try await setup(insert: true)
            let journal = UploadLog()
            let save = try command { raw in
                if !replaced {
                    var steps = raw["before"] as! [[String: Any]]
                    steps[1]["when"] = ["source":"form", "field":"includeInsert", "equals":true]
                    raw["before"] = steps
                }
            }
            let value = image
            await runtime.registerDataSourceLoader { [weak runtime] request in
                _ = await journal.append(request)
                if replaced, let runtime, request.dataSourceRef == "save" {
                    let revision = runtime.beginFormFile(windowID: id, source: "draft", field: "insert", presentation: nil)
                    _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "insert",
                        revision: revision, dialog: nil) { value }
                }
                return .init(rows: [["ok": .bool(true), "url": .string("image")]])
            }
            let result = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: save)
            XCTAssertEqual(result.status, "succeeded")
            let calls = await journal.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), replaced ? ["upload", "upload", "save"] : ["upload", "save"])
            let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(form["cover"], .null)
            XCTAssertEqual(form["insert"], image)
        }
    }
}
