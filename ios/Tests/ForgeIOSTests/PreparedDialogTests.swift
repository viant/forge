import XCTest

@testable import ForgeIOSRuntime

private actor DialogReadLog {
    var requests: [ForgeRuntime.DataSourceFetchRequest] = []
    func record(_ request: ForgeRuntime.DataSourceFetchRequest) -> Int {
        requests.append(request)
        return requests.count
    }
}

final class PreparedDialogTests: XCTestCase {
    typealias Row = [String: JSONValue]
    private let owner: Row = ["id": .number(7), "categories": .array([.string("a")])]
    private let object: Row = ["excluded": .array([])]
    private let action = #"""
        {"event":"onClick","handler":"window.openPreparedDialog","args":["editor"],
         "prepareRead":{"owner":{"dataSourceRef":"parent","identityField":"id","parameter":"parentID"},
           "dataSourceRef":"rules","prepare":"Catalog Editor.prepare","pendingField":"opening","errorField":"problem"}}
        """#

    private func fixture(path: String = "/v1/api/datasources/rules/fetch", subject: String = "editor") async throws
        -> (ForgeRuntime, ExecutionContext, ExecutionDef)
    {
        let script = #"""
            ({
              prepare:({context,owner})=>{
                if(context.Context || context.handlers || context.signals.collection)throw Error('Mutable preparation context');
                const form=context.signals.windowForm.peek();
                if(context.authorization.principal.subject !== 'editor' || form.blocked)return false;
                if(form.unsafe)return {inputs:JSON.parse('{"nested":{"__proto__":{}}}'),parameters:{parentID:owner.id}};
                if(form.changeSignal)context.signals.windowForm.value={bad:true};
                return {inputs:{body:{ids:[owner.id],categories:owner.categories,strict:false}},
                  parameters:{parentID:form.wrong ? 8 : owner.id,region:form.region,limit:0,optional:null}};
              },
              start:({context})=>{
                const rules=context.Context('rules');
                if (!rules.signals.collection.peek().length) return false;
                context.signals.form.value={ready:rules.signals.collection.peek()[0].excluded.length===0,
                  source:rules.signals.input.peek().parameters.body.ids[0],parent:context.signals.input.peek().parameters.parentID};
              }
            })
            """#
        let metadata: [String: Any] = [
            "namespace": "Catalog Editor", "actions": ["code": script],
            "authorizationSnapshot": ["principal": ["subject": subject, "roles": ["write"]]],
            "dataSource": [
                "source": [:], "parent": [:], "draft": ["autoFetch": false],
                "rules": ["cardinality": "object", "selectors": ["data": "rows"], "service": ["method": "POST", "uri": path]],
            ],
            "view": [
                "content": [
                    "containers": [
                        [
                            "id": "root", "dataSourceRef": "source",
                            "items": [
                                ["id": "add", "type": "button", "on": [try JSONSerialization.jsonObject(with: Data(action.utf8))]]
                            ],
                        ]
                    ]
                ]
            ],
            "dialogs": [
                [
                    "id": "editor", "dataSourceRef": "draft", "fetchOnOpen": false,
                    "on": [["event": "onOpen", "handler": "Catalog Editor.start"]],
                ]
            ],
        ]
        let decoded = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: metadata))
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [DialogReadHTTP.self]
        let runtime = ForgeRuntime(
            windowMetadataBaseURL: URL(string: "https://editor.test")!, session: URLSession(configuration: config))
        let id = await runtime.openWindowInline(key: "catalog", title: "Catalog", metadata: decoded).id
        let resolved = await runtime.windowMetadata(id: id)
        let event = try XCTUnwrap(resolved?.view?.content?.containers.first?.items.first?.on.first)
        XCTAssertEqual(event.prepareRead?.owner.identityField, "id")
        await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "parent", rows: [owner])
        await runtime.setWindowFormValue(windowID: id, values: ["parentID": .array([.string("007")]), "region": .string("east")])
        return (runtime, ExecutionContext(windowID: id, dataSourceRef: "source"), event)
    }

    func testReaderPublishedBeforeLifecycleAndRepeatedClickUsesSingleLease() async throws {
        let (runtime, context, event) = try await fixture()
        let id = context.windowID
        let log = DialogReadLog()
        await runtime.registerDataSourceLoader { request in
            _ = await log.record(request)
            let pending = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(pending["opening"], .bool(true))
            let duplicate = await runtime.execute(event, context: context)
            XCTAssertEqual(duplicate, .bool(false))
            let state = await runtime.dialogState(windowID: id, dialogID: "editor")
            XCTAssertFalse(state.open)
            return .init(rows: [self.object])
        }
        let result = await runtime.execute(event, context: context)
        XCTAssertEqual(result, .bool(true))
        let state = await runtime.dialogState(windowID: id, dialogID: "editor")
        XCTAssertTrue(state.open)
        XCTAssertEqual(state.args, ["parentID": .number(7), "region": .string("east"), "limit": .number(0), "optional": .null])
        let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(form, ["ready": .bool(true), "source": .number(7), "parent": .number(7)])
        let repeated = await runtime.execute(event, context: context)
        XCTAssertEqual(repeated, .bool(false))
        let requests = await log.requests
        XCTAssertEqual(requests.count, 1)
        let request = try XCTUnwrap(requests.first)
        XCTAssertTrue(request.bypassCache)
        XCTAssertNotNil(request.invocationId)
        XCTAssertEqual(request.dataSourceRef, "rules")
        XCTAssertEqual(
            request.resolvedInputs,
            ["body": .object(["ids": .array([.number(7)]), "categories": .array([.string("a")]), "strict": .bool(false)])])
        let read = await runtime.registeredDataSourceSnapshot(windowID: id, dataSourceRef: "rules")
        XCTAssertEqual(read?.input.parameters, request.resolvedInputs)
        XCTAssertEqual(read?.collection, [object])
        XCTAssertEqual(read?.stale, false)
        let window = await runtime.windowFormJSONValue(windowID: id)
        XCTAssertEqual(window["opening"], .bool(false))
    }

    func testIneligibleOrStaleOwnerNeverReads() async throws {
        for fault in ["owner", "many", "missing", "busy", "failed", "stale", "wrong", "readonly", "blocked", "effect", "unsafe"] {
            let (runtime, context, event) = try await fixture(subject: fault == "readonly" ? "viewer" : "editor")
            let id = context.windowID
            switch fault {
            case "owner": await runtime.setWindowFormValue(windowID: id, values: ["parentID": .number(8)])
            case "many", "missing":
                await runtime.setDataSourceCollection(
                    windowID: id, dataSourceRef: "parent", rows: fault == "many" ? [owner, owner] : [])
            case "busy": await runtime.setDataSourceControl(windowID: id, dataSourceRef: "parent", control: .init(loading: true))
            case "failed":
                await runtime.setDataSourceControl(windowID: id, dataSourceRef: "parent", control: .init(error: "Unavailable"))
            case "stale":
                await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "parent", parameters: ["id": .number(9)])
            default: await runtime.setWindowFormValue(windowID: id, values: [fault == "effect" ? "changeSignal" : fault: .bool(true)])
            }
            await runtime.registerDataSourceLoader { _ in
                XCTFail("Unexpected read: " + fault)
                return nil
            }
            let result = await runtime.execute(event, context: context)
            XCTAssertEqual(result, .bool(false), fault)
            let state = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertNil(state["bad"])
        }
    }

    func testChangedScopeOrActorDoesNotPublishOrOpen() async throws {
        for fault in ["owner", "binding", "channels", "actor", "replacement", "reader", "lateFailure", "newRows"] {
            let (runtime, context, event) = try await fixture()
            let id = context.windowID
            let log = DialogReadLog()
            await runtime.registerDataSourceLoader { request in
                _ = await log.record(request)
                switch fault {
                case "owner": await runtime.setWindowFormValue(windowID: id, values: ["parentID": .number(9)])
                case "binding", "lateFailure": await runtime.setWindowFormValue(windowID: id, values: ["region": .string("west")])
                case "channels":
                    await runtime.setDataSourceCollection(
                        windowID: id, dataSourceRef: "parent", rows: [["id": .number(7), "categories": .array([])]])
                case "actor":
                    let next = try await self.fixture(subject: "different")
                    let metadata = await next.0.windowMetadata(id: next.1.windowID)
                    _ = await runtime.updateWindowInline(id: id, title: "New", metadata: try XCTUnwrap(metadata))
                case "newRows":
                    await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "rules", rows: [["new": .bool(true)]])
                case "reader":
                    await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "rules", parameters: ["new": .bool(true)])
                default:
                    await runtime.openDialog(windowID: id, dialogID: "editor", parameters: [:])
                    await runtime.closeDialogPublic(windowID: id, dialogID: "editor")
                }
                if fault == "lateFailure" { throw URLError(.notConnectedToInternet) }
                return .init(rows: [self.object])
            }
            let result = await runtime.execute(event, context: context)
            let state = await runtime.dialogState(windowID: id, dialogID: "editor")
            let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "rules")
            let form = await runtime.windowFormJSONValue(windowID: id)
            let requests = await log.requests
            XCTAssertEqual(requests.count, 1, fault)
            XCTAssertEqual(result, .bool(false), fault)
            XCTAssertFalse(state.open, fault)
            XCTAssertEqual(rows, fault == "newRows" ? [["new": .bool(true)]] : [], fault)
            XCTAssertEqual(form["opening"], .bool(false), fault)
            XCTAssertEqual(form["problem"], .string(""), fault)
        }
    }

    func testFailedPublicationPreservesTheStaleInputAndCannotRollBackNewRows() async throws {
        let (runtime, context, _) = try await fixture()
        let id = context.windowID, identity = WindowIdentity(windowID: id)
        let store = await runtime.dataSourceRuntime
        let reader = identity.dataSourceID(ref: "rules")
        let old: [Row] = [["revision": .number(1)]]
        await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "rules", rows: old)
        await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "rules", parameters: ["id": .number(2)])
        let original = await runtime.mutationScope(windowID: id, source: "source")
        let scope = try XCTUnwrap(original)
        let previous = try XCTUnwrap(scope.snapshot("rules"))
        XCTAssertTrue(previous.stale)
        let input = InputState(parameters: ["id": .number(7)])
        for replace in [false, true] {
            let installed = await store.installDialogRead(reader, previous: previous, input: input, rows: [object],
                                                         scope: scope, owner: "parent")
            let prior = try XCTUnwrap(installed)
            if replace {
                await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "rules", rows: [["revision": .number(2)]])
            }
            let restored = await store.restoreDialogRead(reader, previous: previous, prior: prior, input: input, rows: [object])
            XCTAssertEqual(restored, !replace)
            let result = await runtime.registeredDataSourceSnapshot(windowID: id, dataSourceRef: "rules")
            XCTAssertEqual(result?.stale, !replace)
            XCTAssertEqual(result?.collection, replace ? [["revision": .number(2)]] : old)
        }
    }

    func testReaderFailureCanRetryAndReopenWithoutReusingTheRead() async throws {
        let (runtime, context, event) = try await fixture()
        let id = context.windowID
        let log = DialogReadLog()
        await runtime.setWindowFormValue(windowID: id, values: ["parentID": .number(7)])
        await runtime.registerDataSourceLoader { request in
            if await log.record(request) == 1 { throw URLError(.notConnectedToInternet) }
            return .init(rows: [self.object])
        }
        for attempt in 1...3 {
            let result = await runtime.execute(event, context: context)
            let pending = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(result, .bool(attempt > 1))
            XCTAssertEqual(pending["opening"], .bool(false))
            XCTAssertEqual(pending["problem"]?.stringValue?.isEmpty, attempt > 1)
            if attempt > 1 { await runtime.closeDialogPublic(windowID: id, dialogID: "editor") }
        }
        let requests = await log.requests
        XCTAssertEqual(requests.count, 3)
        XCTAssertEqual(Set(requests.compactMap(\.invocationId)).count, 3)
    }

    func testCancellingHTTPReadStopsTheTransportAndReleasesTheLease() async throws {
        let (runtime, context, event) = try await fixture(path: "/v1/api/datasources/hold/fetch")
        let started = expectation(description: "Detached transport started")
        let stopped = expectation(description: "URLSession cancelled the read")
        DialogReadHTTP.observe(started: started, stopped: stopped)
        defer { DialogReadHTTP.observe(started: nil, stopped: nil) }
        let task = Task { await runtime.execute(event, context: context) }
        await fulfillment(of: [started], timeout: 5)
        let duplicate = await runtime.execute(event, context: context)
        XCTAssertEqual(duplicate, .bool(false))
        task.cancel()
        let result = await task.value
        await fulfillment(of: [stopped], timeout: 5)
        let state = await runtime.windowFormJSONValue(windowID: context.windowID)
        let reader = await runtime.dataSourceCollection(windowID: context.windowID, dataSourceRef: "rules")
        XCTAssertEqual(result, .bool(false))
        XCTAssertEqual(state["opening"], .bool(false))
        XCTAssertEqual(state["problem"], .string(""))
        XCTAssertTrue(reader.isEmpty)
        await runtime.registerDataSourceLoader { _ in .init(rows: [self.object]) }
        let retry = await runtime.execute(event, context: context)
        XCTAssertEqual(retry, .bool(true))
    }

    func testHTTPObjectAndSingleRowEnvelopeOrFailure() async throws {
        for fault in ["object", "array", "denied", "empty", "multiple", "missing"] {
            let (runtime, context, event) = try await fixture(path: "/v1/api/datasources/" + fault + "/fetch")
            let result = await runtime.execute(event, context: context)
            let allowed = ["object", "array"].contains(fault)
            let state = await runtime.dialogState(windowID: context.windowID, dialogID: "editor")
            let rows = await runtime.dataSourceCollection(windowID: context.windowID, dataSourceRef: "rules")
            let form = await runtime.windowFormJSONValue(windowID: context.windowID)
            XCTAssertEqual(result, .bool(allowed), fault)
            XCTAssertEqual(state.open, allowed, fault)
            XCTAssertEqual(rows, allowed ? [object] : [], fault)
            if !allowed { XCTAssertFalse(form["problem"]?.stringValue?.isEmpty ?? true, fault) }
        }
    }
}

private final class DialogReadHTTP: URLProtocol {
    private static let lock = NSLock()
    private static var started: XCTestExpectation?
    private static var stopped: XCTestExpectation?
    static func observe(started: XCTestExpectation?, stopped: XCTestExpectation?) {
        lock.withLock {
            Self.started = started
            Self.stopped = stopped
        }
    }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let endpoint = request.url!.deletingLastPathComponent().lastPathComponent
        let body: String
        switch endpoint {
        case "hold":
            Self.lock.withLock { Self.started?.fulfill() }
            return
        case "array": body = #"{"rows":[{"excluded":[]}]}"#
        case "object": body = #"{"rows":{"excluded":[]}}"#
        case "multiple": body = #"{"rows":[{},{}]}"#
        case "empty": body = #"{"rows":[]}"#
        default: body = #"{}"#
        }
        let response = HTTPURLResponse(
            url: request.url!, statusCode: endpoint == "denied" ? 403 : 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {
        if request.url?.deletingLastPathComponent().lastPathComponent == "hold" {
            Self.lock.withLock { Self.stopped?.fulfill() }
        }
    }
}
