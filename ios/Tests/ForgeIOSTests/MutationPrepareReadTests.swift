import XCTest
@testable import ForgeIOSRuntime

private final class PrepareReadJournal: @unchecked Sendable {
    private let lock = NSLock()
    private var captured: [URLRequest] = []
    var requests: [URLRequest] { lock.withLock { captured } }
    var paths: [String] { requests.compactMap { $0.url?.path } }
    let firstReaderStatus: Int
    let holdFirstRead: DispatchSemaphore?

    init(firstReaderStatus: Int, holdFirstRead: Bool) {
        self.firstReaderStatus = firstReaderStatus
        self.holdFirstRead = holdFirstRead ? DispatchSemaphore(value: 0) : nil
    }

    func record(_ request: URLRequest) -> Int {
        lock.withLock {
            captured.append(request)
            return captured.filter { $0.url?.path == request.url?.path }.count
        }
    }
}

private final class PrepareReadHTTP: URLProtocol {
    static let readPath = "/v1/api/datasources/read/fetch"
    static let policyPath = "/v1/api/datasources/policy/fetch"
    static let writePath = "/v1/api/datasources/save/fetch"
    private static let lock = NSLock()
    private static var fixtures: [String: PrepareReadJournal] = [:]

    static func register(_ journal: PrepareReadJournal, host: String) {
        lock.withLock { fixtures[host] = journal }
    }

    static func unregister(host: String) {
        lock.withLock { _ = fixtures.removeValue(forKey: host) }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let host = url.host,
              let journal = Self.lock.withLock({ Self.fixtures[host] }) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let count = journal.record(request)
        let reader = url.path == Self.readPath
        let status = reader && count == 1 ? journal.firstReaderStatus : 200
        let body = reader ? #"{"rows":[{"stamp":51}]}"#
            : url.path == Self.policyPath ? #"{"rows":[{"permitted":true}]}"# : #"{"rows":[{"accepted":true}]}"#
        if reader && count == 1, let hold = journal.holdFirstRead {
            _ = hold.wait(timeout: .now() + 5)
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: [:])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class MutationPrepareReadTests: XCTestCase {
    private func fixture(method: String = "POST", firstReaderStatus: Int = 200, holdFirstRead: Bool = false,
                         legacy: Bool = false, eligible: Bool = true, confirmation: Bool = false, timeoutMs: Int = 30_000, named: Bool = false) async throws
        -> (ForgeRuntime, String, ActionDef, PrepareReadJournal, URLSession, String)
    {
        let host = "\(UUID().uuidString.lowercased()).test"
        let journal = PrepareReadJournal(firstReaderStatus: firstReaderStatus, holdFirstRead: holdFirstRead)
        PrepareReadHTTP.register(journal, host: host)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PrepareReadHTTP.self]
        let session = URLSession(configuration: configuration)
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://\(host)"), session: session)
        var command: [String: Any] = [
            "dataSourceRef": "save",
            "prepare": legacy ? "Items.legacy" : "Items.prepare",
            "timeoutMs": timeoutMs,
            "validateWhen": ["source": "form", "field": "enabled", "equals": true],
            "receiptWhen": ["source": "collection", "field": "0.accepted", "equals": true],
            "parameters": [["name": "original", "in": "form", "location": "draft.item"]],
        ]
        if confirmation { command["confirm"] = "Apply?" }
        let read: [String: Any] = [
            "dataSourceRef": "read",
            "parameters": [
                ["name": "item", "in": "form", "location": "item"],
                ["name": "active", "from": "draft:form", "to": "read:parameters", "location": "enabled"],
            ],
        ]
        let checks: [String: Any] = ["checks": [read.merging(["name": "records"]) { _, new in new },
            ["name": "access", "dataSourceRef": "policy"]]]
        let definition = legacy ? command : command.merging(["prepareRead": named ? checks : read]) { _, value in value }
        let json: [String: Any] = [
            "namespace": "Items",
            "actions": ["code": #"""
                ({
                  prepare: ({parameters, extras}) => {
                    const proof = extras.prepareRead;
                    const stamp = (proof.rows || proof.checks.records.rows)[0].stamp;
                    if (parameters.prepareRead || stamp !== 51 || parameters.original !== 7
                        || (proof.checks && proof.checks.access.rows[0].permitted !== true)) {
                      throw new Error('unexpected preparation inputs');
                    }
                    return {stamp};
                  },
                  legacy: ({extras}) => {
                    if (extras.prepareRead) throw new Error('legacy command received a read');
                    return {stamp: 80};
                  }
                })
                """#],
            "dataSource": [
                "draft": [:],
                "read": ["service": ["uri": PrepareReadHTTP.readPath, "method": method],
                         "params": ["projection": "stamp"],
                         "paging": ["size": 5]],
                "policy": ["service": ["uri": PrepareReadHTTP.policyPath, "method": "POST"]],
                "save": ["service": ["uri": PrepareReadHTTP.writePath, "method": "POST"],
                         "parameters": [["name": "stamp", "in": "input", "location": "save.parameters.stamp"]]],
            ],
            "dialogs": [["id": "edit", "dataSourceRef": "draft", "fetchOnOpen": false,
                         "actions": [["id": "apply", "close": false, "mutationCommand": definition]]]],
        ]
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: json))
        let id = await runtime.openWindowInline(key: "items", title: "Items", metadata: metadata).id
        _ = await runtime.presentDialog(windowID: id, dialogID: "edit", parameters: [:])
        await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["item": .number(7), "enabled": .bool(eligible)])
        await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "read", rows: [["stamp": .number(12)]])
        await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "read", parameters: ["item": .number(8)])
        return (runtime, id, metadata.dialogs[0].actions[0], journal, session, host)
    }

    func testNamedChecksUseOneSubmissionAndSkipLaterChecksAfterFailure() async throws {
        for status in [200, 503] {
            let (runtime, id, action, journal, session, host) = try await fixture(firstReaderStatus: status, named: true)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let outcome = await run(runtime, id, action)
            if status == 200 {
                XCTAssertEqual(outcome?.status, "succeeded", outcome?.error ?? "")
                XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.policyPath, PrepareReadHTTP.writePath])
                let requests = journal.requests
                if requests.count == 3 {
                    XCTAssertEqual(try requestBody(requests[1]).objectValue?["cache"], .object(["bypassCache": .bool(true)]))
                    XCTAssertEqual(try requestBody(requests[2]).objectValue?["inputs"], .object(["stamp": .number(51)]))
                }
            } else {
                XCTAssertEqual(outcome?.accepted, false)
                XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            }
        }
    }

    private func run(_ runtime: ForgeRuntime, _ id: String, _ action: ActionDef) async -> MutationCommandResult? {
        await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action)
    }

    private func requestBody(_ request: URLRequest) throws -> JSONValue {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 1024)
            while true {
                let count = stream.read(&bytes, maxLength: bytes.count)
                if count <= 0 { break }
                data.append(contentsOf: bytes.prefix(count))
            }
        }
        return try JSONDecoder().decode(JSONValue.self, from: data)
    }

    func testHTTPReadsOnceWithOriginalBindingsAndWritesOnceWithoutPublishingReaderState() async throws {
        for method in ["GET", "POST"] {
            let (runtime, id, action, journal, session, host) = try await fixture(method: method)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let outcome = await run(runtime, id, action)
            XCTAssertEqual(outcome?.status, "succeeded", outcome?.error ?? method)
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.writePath], method)
            let requests = journal.requests
            guard requests.count == 2 else { continue }
            let reader = requests[0]
            XCTAssertEqual(reader.httpMethod, method)
            XCTAssertEqual(reader.value(forHTTPHeaderField: "Cache-Control"), "no-cache")
            if method == "GET" {
                let query = URLComponents(url: try XCTUnwrap(reader.url), resolvingAgainstBaseURL: false)?.queryItems ?? []
                XCTAssertEqual(Set(query), Set([URLQueryItem(name: "item", value: "7"), URLQueryItem(name: "projection", value: "stamp"), URLQueryItem(name: "active", value: "true")]))
            } else {
                let body = try requestBody(reader)
                XCTAssertEqual(body.objectValue?["inputs"], .object(["item": .number(7), "projection": .string("stamp"), "active": .bool(true)]))
                XCTAssertEqual(body.objectValue?["cache"], .object(["bypassCache": .bool(true)]))
            }
            let writer = try requestBody(requests[1])
            XCTAssertEqual(writer.objectValue?["inputs"], .object(["stamp": .number(51)]))
            let readerRows = await runtime.dataSourceRuntime.collection(dataSourceID: WindowIdentity(windowID: id).dataSourceID(ref: "read"))
            let readerInputs = await runtime.dataSourceRuntime.input(dataSourceID: WindowIdentity(windowID: id).dataSourceID(ref: "read"))
            XCTAssertEqual(readerRows, [["stamp": .number(12)]])
            XCTAssertEqual(readerInputs.parameters, ["item": .number(8)])
        }
    }

    func testFailedHTTPReaderLeavesWriterUninvokedAndRetryReadsAgain() async throws {
        for status in [403, 500] {
            let (runtime, id, action, journal, session, host) = try await fixture(firstReaderStatus: status)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let failed = await run(runtime, id, action)
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertEqual(failed?.status, "failed")
            XCTAssertTrue(failed?.error?.contains("HTTP \(status)") == true)
            XCTAssertEqual(state.writerStatus, .notInvoked)
            XCTAssertTrue(state.retryAllowed)
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            let retry = await run(runtime, id, action)
            XCTAssertEqual(retry?.status, "succeeded", retry?.error ?? "")
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.readPath, PrepareReadHTTP.writePath])
        }
    }

    func testDraftAndPresentationChangesDuringHTTPReadLeaveWriterUninvokedAndRetryable() async throws {
        for replaceDialog in [false, true] {
            let (runtime, id, action, journal, session, host) = try await fixture(holdFirstRead: true)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let attempt = Task { await self.run(runtime, id, action) }
            for _ in 0..<100 where journal.requests.isEmpty {
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            if replaceDialog {
                _ = await runtime.presentDialog(windowID: id, dialogID: "edit", parameters: [:])
            } else {
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["item": .number(10)])
            }
            journal.holdFirstRead?.signal()
            let failed = await attempt.value
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertEqual(failed?.status, "invalid_payload")
            XCTAssertEqual(state.writerStatus, .notInvoked)
            XCTAssertTrue(state.retryAllowed)
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["item": .number(7), "enabled": .bool(true)])
            let retry = await run(runtime, id, action)
            XCTAssertEqual(retry?.status, "succeeded", retry?.error ?? "")
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.readPath, PrepareReadHTTP.writePath])
        }
    }

    func testHTTPReaderTimeoutAndCancellationAreRetryableBeforeWriter() async throws {
        for cancelled in [false, true] {
            let (runtime, id, action, journal, session, host) = try await fixture(holdFirstRead: true, timeoutMs: 1000)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let attempt = Task { await self.run(runtime, id, action) }
            for _ in 0..<100 where journal.requests.isEmpty {
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            if cancelled { attempt.cancel() }
            let outcome = await attempt.value
            journal.holdFirstRead?.signal()
            let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            XCTAssertEqual(outcome?.status, cancelled ? "cancelled" : "timed_out")
            XCTAssertEqual(state.writerStatus, .notInvoked)
            XCTAssertTrue(state.retryAllowed)
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath])
            let retry = await run(runtime, id, action)
            XCTAssertEqual(retry?.status, "succeeded", retry?.error ?? "")
            XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.readPath, PrepareReadHTTP.writePath])
        }
    }

    func testDeclinedConfirmationSendsNothingAndAcceptedConfirmationReads() async throws {
        let (runtime, id, action, journal, session, host) = try await fixture(confirmation: true)
        defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
        let declined = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action) { message in
            XCTAssertEqual(message, "Apply?")
            XCTAssertTrue(journal.paths.isEmpty)
            return false
        }
        XCTAssertEqual(declined?.status, "cancelled")
        XCTAssertTrue(journal.paths.isEmpty)
        let accepted = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: action) { _ in
            XCTAssertTrue(journal.paths.isEmpty)
            return true
        }
        XCTAssertEqual(accepted?.status, "succeeded", accepted?.error ?? "")
        XCTAssertEqual(journal.paths, [PrepareReadHTTP.readPath, PrepareReadHTTP.writePath])
    }

    func testIneligibleCommandSendsNothingAndLegacyCommandOnlyWrites() async throws {
        for legacy in [false, true] {
            let (runtime, id, action, journal, session, host) = try await fixture(legacy: legacy, eligible: legacy)
            defer { session.invalidateAndCancel(); PrepareReadHTTP.unregister(host: host) }
            let result = await run(runtime, id, action)
            if legacy {
                XCTAssertEqual(result?.status, "succeeded", result?.error ?? "")
                XCTAssertEqual(journal.paths, [PrepareReadHTTP.writePath])
                let request = try XCTUnwrap(journal.requests.first)
                XCTAssertEqual(try requestBody(request).objectValue?["inputs"], .object(["stamp": .number(80)]))
            } else {
                XCTAssertFalse(result?.accepted == true)
                XCTAssertTrue(journal.paths.isEmpty)
            }
        }
    }
}
