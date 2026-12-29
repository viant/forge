import XCTest

@testable import ForgeIOSRuntime

private actor HookRequests {
    var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    func log(_ request: ForgeRuntime.DataSourceFetchRequest) { calls.append(request) }
}

final class DependentHookReadTests: XCTestCase {
    typealias Row = [String: JSONValue]
    private let records: [Row] = [["code": .string("a")], ["code": .string("b")]]
    private let result: [Row] = [["code": .string("b"), "level": .number(9)], ["code": .string("a"), "level": .number(0)]]

    private func fixture(_ code: String? = nil, handler: String = "Tides.loaded") async throws -> (ForgeRuntime, ExecutionContext) {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/hooks.json"))
        var document = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        if let code {
            document["actions"] = ["code": code]
            document["dataSource"] = [
                "stations": ["on": [["event": "onSuccess", "handler": handler]]], "soundings": ["autoFetch": false],
                "submit": ["autoFetch": false],
            ]
        }
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: document))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "tideBoard", title: "Depth", metadata: metadata).id
        return (runtime, .init(windowID: id, dataSourceRef: "stations"))
    }

    func testSharedSuccessHookResumesDetachedAliasInOneReadAndSkipsEmptyInput() async throws {
        for empty in [false, true] {
            let (runtime, context) = try await fixture()
            let log = HookRequests()
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                if request.dataSourceRef == "stations" { return .init(rows: empty ? [] : self.records) }
                XCTAssertEqual(request.dataSourceRef, "soundings")
                XCTAssertEqual(request.resolvedInputs, ["Codes": .array([.string("a"), .string("b")])])
                XCTAssertFalse(request.bypassCache)
                await Task.yield()
                return .init(rows: self.result)
            }
            await runtime.refreshDataSourceCollection(windowID: context.windowID, dataSourceRef: "stations")
            let calls = await log.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), empty ? ["stations"] : ["stations", "soundings"])
            let rows = await runtime.dataSourceCollection(windowID: context.windowID, dataSourceRef: "stations")
            XCTAssertEqual(rows, empty ? [] : Array(result.reversed()))
            let detached = await runtime.registeredDataSourceSnapshot(windowID: context.windowID, dataSourceRef: "soundings")
            XCTAssertNil(detached?.collection)
        }
    }

    func testSuccessAndAbortableReadPreserveSeparateScopedReceipts() async throws {
        let code = #"""
            ({loaded:async({context,payload,collection})=>{
              const metrics=context.signals.metrics;
              const related=context.Context('soundings');
              const reply=await related.handlers.dataSource.fetchRecords({signal:new AbortController().signal});
              context.signals.windowForm.value={
                source:payload, related:reply, same:payload.rows===collection,
                readOnly:!Object.getOwnPropertyDescriptor(metrics,'value').set,
                ready:metrics.peek().ready, count:metrics.value.count,
                info:context.handlers.dataSource.getCollectionInfo(),
                detached:related.signals.metrics.peek()
              };
            }})
            """#
        let (runtime, context) = try await fixture(code)
        let log = HookRequests()
        let metrics: Row = ["ready": .bool(false), "count": .number(0)]
        let info: Row = ["hasMore": .bool(false)]
        let partial: Row = ["hasMore": .bool(true), "totalCount": .number(7), "nextCursor": .null]
        await runtime.registerDataSourceLoader { request in
            await log.log(request)
            if request.dataSourceRef == "stations" {
                return .init(rows: self.records, metrics: metrics, dataInfo: info)
            }
            return .init(rows: self.result, metrics: ["quality": .string("")], dataInfo: partial,
                         form: ["other": .bool(true)], selection: ["other": .bool(true)])
        }
        await runtime.refreshDataSourceCollection(windowID: context.windowID, dataSourceRef: "stations")
        let form = await runtime.windowFormJSONValue(windowID: context.windowID)
        XCTAssertEqual(form, [
            "source": .object(["rows": .array(records.map(JSONValue.object)), "metrics": .object(metrics), "dataInfo": .object(info)]),
            "related": .object(["rows": .array(result.map(JSONValue.object)), "metrics": .object(["quality": .string("")]), "dataInfo": .object(partial)]),
            "same": .bool(true), "readOnly": .bool(true), "ready": .bool(false), "count": .number(0),
            "info": .object(info), "detached": .object([:])
        ])
        let calls = await log.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["stations", "soundings"])
        let detached = await runtime.registeredDataSourceSnapshot(windowID: context.windowID, dataSourceRef: "soundings")
        XCTAssertNil(detached?.collection)
        XCTAssertTrue(detached?.dataInfo.isEmpty ?? true)
        XCTAssertTrue(detached?.metrics.isEmpty ?? true)
    }

    func testBareSuccessStillRunsAndADetachedNoWorkPromiseDoesNotVetoCompletion() async throws {
        for action in ["loaded", "Depth.loaded"] {
            let code = #"""
                ({loaded:({context})=>{
                  void context.lookupHandler('Tides.check')({context});
                  context.signals.windowForm.value={done:true};
                },check:async({context})=>{
                  if(!context.authorization.principal?.subject)return;
                  await context.Context('soundings').handlers.dataSource.fetchRecords({});
                }})
                """#
            let (runtime, context) = try await fixture(code, handler: action)
            let log = HookRequests()
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                return .init(rows: self.records)
            }
            await runtime.refreshDataSourceCollection(windowID: context.windowID, dataSourceRef: "stations")
            let calls = await log.calls
            let state = await runtime.windowFormJSONValue(windowID: context.windowID)
            XCTAssertEqual(calls.map(\.dataSourceRef), ["stations"])
            XCTAssertEqual(state["done"], .bool(true))
        }
    }

    func testDirectActionAndDetachedHelperResumeOncePerInvocation() async throws {
        let code = #"""
            (()=>{let entries=0;return {
             run:({context})=>{void context.lookupHandler('Depth.read')({context});return true;},
             read:async({context})=>{
              if(++entries!==1)throw Error('Repeated entry');
              const source=context.Context('soundings').handlers.dataSource;
              const a=await source.fetchRecords({parameters:{marker:0},cache:{bypassCache:true}});
              const b=await source.fetchRecords({parameters:{marker:a.rows[0].level}});
              context.signals.collection.value=b.rows;
              context.signals.windowForm.value={done:entries};
              return true;
             }
            }})()
            """#
        for name in ["Tides.run", "Tides.read"] {
            let (runtime, context) = try await fixture(code)
            let log = HookRequests()
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                return .init(rows: self.result)
            }
            for _ in 0..<2 {
                let success = await runtime.execute(.init(action: name, event: "onClick"), context: context)
                XCTAssertEqual(success, .bool(true))
            }
            let calls = await log.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), Array(repeating: "soundings", count: 4))
            XCTAssertEqual(calls.map(\.bypassCache), [true, false, true, false])
            XCTAssertEqual(calls.compactMap { $0.resolvedInputs["marker"] }, [.number(0), .number(9), .number(0), .number(9)])
            let rows = await runtime.dataSourceCollection(windowID: context.windowID, dataSourceRef: "stations")
            let form = await runtime.windowFormJSONValue(windowID: context.windowID)
            XCTAssertEqual(rows, result)
            XCTAssertEqual(form["done"], .number(1))
        }
    }

    func testDraftBaselineSurvivesDetachedReadsAndSiblingSelection() async throws {
        // Synthetic station editor. The sounding draft has no selected row.
        let code = #"""
            ({run: ({context, op}) => {
                const source = context.handlers.dataSource;
                const draft = context.Context('soundings').handlers.dataSource;
                const status = () => [source.isFormDirty(), draft.isFormDirty(), draft.isFormNotDirty()];
                switch (op) {
                    case 'seed': draft.setFormData({values: {code: 'b', level: 0}}); break;
                    case 'equal': draft.setEditedFormData({values: {level: 0, code: 'b'}}); break;
                    case 'edit': draft.setEditedFormData({values: {code: 'b', level: 9}}); break;
                    case 'reset': draft.resetFormDirty(); break;
                    case 'local': source.setEditedFormData({values: {code: 'changed'}}); break;
                    case 'read': return draft.fetchRecords({parameters: {Codes: ['a']}}).then(status);
                }
                return status();
            }})
            """#
        let (runtime, context) = try await fixture(code)
        let log = HookRequests()
        await runtime.registerDataSourceLoader { request in
            await log.log(request)
            return .init(rows: self.result)
        }
        let id = context.windowID
        let draft = ExecutionContext(windowID: id, dataSourceRef: "soundings")
        let event = ExecutionDef(action: "Tides.run", event: "onChange")
        let condition = try JSONDecoder().decode(DashboardConditionDef.self, from: Data(
            #"{"source":"formStatus","field":"dirty","dataSourceRef":"soundings","equals":true}"#.utf8))
        func check(_ op: String, dirty: Bool, local: Bool = false) async {
            let result = await runtime.execute(event, context: context, args: ["op": .string(op)])
            XCTAssertEqual(result, .array([.bool(local), .bool(dirty), .bool(!dirty)]), op)
            let clean = await runtime.execute(.init(action: "dataSource.isFormNotDirty"), context: draft)
            XCTAssertEqual(clean, .bool(!dirty), op)
            let changed = await runtime.execute(.init(action: "dataSource.isFormDirty"), context: draft)
            XCTAssertEqual(changed, .bool(dirty), op)
            let scope = await runtime.workflowPredicateScope(windowID: id, source: "stations", referencedDataSources: ["soundings"])
            XCTAssertEqual(scope?.allows(condition), dirty, op)
        }

        await runtime.setDataSourceSelection(windowID: id, dataSourceRef: "stations", selected: records[0], rowIndex: 0)
        await check("seed", dirty: false)
        await check("equal", dirty: false)
        await check("edit", dirty: true)
        await check("read", dirty: true)
        await check("equal", dirty: false)
        await check("edit", dirty: true)
        await check("local", dirty: true, local: true)
        await runtime.setDataSourceSelection(windowID: id, dataSourceRef: "stations", selected: records[1], rowIndex: 1)
        await check("inspect", dirty: true)
        await check("reset", dirty: false)
        await check("equal", dirty: true)
        await check("edit", dirty: false)
        let calls = await log.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["soundings"])
    }

    func testActorInputOrReplacementCollectionSuppressesLateReceipt() async throws {
        for change in ["window", "rows", "actor", "input", "metrics", "dataInfo", "cancel"] {
            let (runtime, context) = try await fixture()
            let log = HookRequests()
            let id = context.windowID
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                if request.dataSourceRef == "stations" { return .init(rows: self.records) }
                switch change {
                case "window": await runtime.setWindowFormValue(windowID: id, values: ["unit": .string("changed")])
                case "actor":
                    let next = WindowMetadata(
                        dataSources: ["stations": DataSourceDef(), "soundings": DataSourceDef()],
                        authorizationSnapshot: ["principal": .object(["subject": .string("other")])])
                    _ = await runtime.updateWindowInline(id: id, title: "Replacement", metadata: next)
                case "rows":
                    await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "stations", rows: [["code": .string("c")]])
                case "input":
                    await runtime.setDataSourceInputParameters(
                        windowID: id, dataSourceRef: "stations", parameters: ["scope": .number(9)])
                case "metrics":
                    await runtime.setDataSourceMetrics(windowID: id, dataSourceRef: "stations", values: ["count": .number(8)])
                case "dataInfo":
                    let source = WindowIdentity(windowID: id).dataSourceID(ref: "stations")
                    await runtime.dataSourceRuntime.setCollectionInfo(dataSourceID: source, values: ["hasMore": .bool(true)])
                default: throw CancellationError()
                }
                return .init(rows: self.result)
            }
            await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "stations")
            let calls = await log.calls
            XCTAssertEqual(calls.map(\.dataSourceRef), ["stations", "soundings"], change)
            let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "stations")
            XCTAssertEqual(rows, change == "rows" ? [["code": .string("c")]] : records, change)
        }
    }

    func testRejectedReadKeepsTypedCauseAndUndeclaredTargetsNeverLoad() async throws {
        struct Refused: Error { let id: Int }
        let (runtime, context) = try await fixture()
        await runtime.setDataSourceCollection(windowID: context.windowID, dataSourceRef: "stations", rows: records)
        let log = HookRequests()
        await runtime.registerDataSourceLoader { request in
            await log.log(request)
            throw Refused(id: 71)
        }
        let current = await runtime.mutationScope(windowID: context.windowID, source: "stations")
        let scope = try XCTUnwrap(current)
        let reader = await runtime.dependentReader(scope: scope).read
        do {
            _ = try await DataSourceHookProjection.invokeReading(
                code: try XCTUnwrap(scope.metadata.actions?.code),
                function: "Tides.loaded", scope: scope, collection: records, read: reader)
            XCTFail("Expected refusal")
        } catch let cause as Refused { XCTAssertEqual(cause.id, 71) }
        for expression in [
            "context.Context('unassigned').handlers.dataSource.fetchRecords({})", "context.lookupHandler('Foreign.read')({context})",
            "Promise.resolve(true)",
        ] {
            let code = "({run:({context})=>{context.signals.windowForm.value={published:true};return " + expression + "}})"
            do {
                _ = try await UIActionProjection.invokeReading(
                    code: code, function: "Tides.run", namespace: "Tides", scope: scope, props: [:], read: reader)
                XCTFail("Unknown or unsupported action was accepted")
            } catch is ActionHookRuntimeError {}
        }
        let calls = await log.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["soundings"])
    }
}

extension DependentHookReadTests {
    func testScopedPagingAndCancellationReachTheExistingHTTPTransport() async throws {
        let script = #"""
            ({load:async({context})=>{
              const target=context.Context('units').handlers.dataSource;
              const result=await target.fetchRecords({filter:{region:'north'},parameters:{active:false},page:3,pageSize:4});
              context.signals.collection.value=result.rows;
              return true;
            }})
            """#
        let doc: [String: Any] = [
            "namespace": "Read", "actions": ["code": script],
            "dataSource": [
                "grid": [:],
                "units": [
                    "autoFetch": false, "selectors": ["data": "rows"],
                    "paging": ["enabled": true, "size": 25, "parameters": ["page": "offset", "size": "limit"]],
                    "service": ["uri": "/v1/api/datasources/units/fetch", "method": "POST"],
                ],
            ],
        ]
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HookReaderHTTP.self]
        let session = URLSession(configuration: config)
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://units.test")!, session: session)
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: doc))
        let id = await runtime.openWindowInline(key: "grid", title: "Grid", metadata: metadata).id
        let context = ExecutionContext(windowID: id, dataSourceRef: "grid")
        let action = ExecutionDef(action: "Read.load", event: "onClick")
        let started = expectation(description: "read started")
        let stopped = expectation(description: "read stopped")
        HookReaderHTTP.hold(started, stopped)
        defer {
            HookReaderHTTP.hold(nil, nil)
            session.invalidateAndCancel()
        }
        let dispatch = Task { await runtime.execute(action, context: context) }
        await fulfillment(of: [started], timeout: 5)
        dispatch.cancel()
        let cancelled = await dispatch.value
        await fulfillment(of: [stopped], timeout: 5)
        XCTAssertEqual(cancelled, .bool(false))
        let before = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "grid")
        XCTAssertTrue(before.isEmpty)
        HookReaderHTTP.hold(nil, nil)
        let retry = await runtime.execute(action, context: context)
        XCTAssertEqual(retry, .bool(true))
        let after = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "grid")
        XCTAssertEqual(after, [["visible": .bool(true)]])
        let current = await runtime.windowMetadata(id: id)
        XCTAssertEqual(current?.dataSources["units"]?.paging?.size, 25)
    }

    func testUIActionRejectsInvalidPagingAndLateScopedResults() async throws {
        for change in ["invalid", "owner", "generation", "transport"] {
            let script = #"""
                ({noop:()=>true,load:async({context})=>{
                  const result=await context.Context('soundings').handlers.dataSource.fetchRecords({page:2,pageSize:\#(change == "invalid" ? "-1":"5")});
                  context.signals.windowForm.value={applied:true};
                  context.signals.collection.value=result.rows;
                  return true;
                }})
                """#
            let (runtime, context) = try await fixture(script, handler: "Tides.noop")
            let log = HookRequests()
            let id = context.windowID
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                if request.dataSourceRef == "stations" { return .init(rows: []) }
                XCTAssertEqual(request.input.page, 2)
                XCTAssertEqual(request.dataSource.paging?.size, 5)
                switch change {
                case "owner": await runtime.setWindowFormValue(windowID: id, values: ["owner": .number(8)])
                case "generation": await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "stations")
                case "transport":
                    await runtime.registerDataSourceLoader { _ in
                        XCTFail("No replay")
                        return nil
                    }
                default: XCTFail("Invalid page size must fail before dispatch")
                }
                return .init(rows: self.result)
            }
            let result = await runtime.execute(ExecutionDef(action: "Tides.load", event: "onClick"), context: context)
            let form = await runtime.windowFormJSONValue(windowID: id)
            let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "stations")
            let calls = await log.calls
            XCTAssertEqual(
                calls.map(\.dataSourceRef),
                change == "invalid" ? [] : change == "generation" ? ["soundings", "stations"] : ["soundings"])
            XCTAssertEqual(result, .bool(false))
            XCTAssertNil(form["applied"])
            XCTAssertTrue(rows.isEmpty)
        }
    }
}

private final class HookReaderHTTP: URLProtocol {
    private static let lock = NSLock()
    private static var start: XCTestExpectation?
    private static var stop: XCTestExpectation?
    static func hold(_ started: XCTestExpectation?, _ stopped: XCTestExpectation?) {
        lock.withLock {
            start = started
            stop = stopped
        }
    }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        XCTAssertEqual(request.url?.path, "/v1/api/datasources/units/fetch")
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream, body.isEmpty {
            stream.open()
            defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 1024)
            while true {
                let length = stream.read(&bytes, maxLength: bytes.count)
                guard length > 0 else { break }
                body.append(contentsOf: bytes.prefix(length))
            }
        }
        let envelope = try? JSONDecoder().decode(JSONValue.self, from: body)
        XCTAssertEqual(
            envelope?.objectValue?["inputs"],
            .object(["offset": .number(8), "limit": .number(4), "region": .string("north"), "active": .bool(false)]))
        if let wait = Self.lock.withLock({ Self.start }) {
            wait.fulfill()
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"rows":[{"visible":true}]}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() { Self.lock.withLock { Self.stop?.fulfill() } }
}

extension DependentHookReadTests {
    func testPostSettlementAdmissionChecksLiveScopeOnlyWhenAReadRan() async throws {
        let (runtime, context) = try await fixture()
        await runtime.setDataSourceCollection(windowID: context.windowID, dataSourceRef: "stations", rows: records)
        await runtime.registerDataSourceLoader { _ in .init(rows: self.result) }
        let initial = await runtime.mutationScope(windowID: context.windowID, source: "stations")
        let scope = try XCTUnwrap(initial)
        let reader = await runtime.dependentReader(scope: scope)
        let code = try XCTUnwrap(scope.metadata.actions?.code)
        let read = try await DataSourceHookProjection.invokeReading(
            code: code, function: "Tides.loaded", scope: scope, collection: records, read: reader.read)
        XCTAssertTrue(read.usedReader)
        XCTAssertEqual(read.effects.first?.objectValue?["kind"], .string("collection"))
        let approved = await reader.admitted()
        XCTAssertTrue(approved)
        await runtime.setWindowFormValue(windowID: context.windowID, values: ["unit": .string("changed")])
        let late = await reader.admitted()
        XCTAssertFalse(late)
        let noWork = try await DataSourceHookProjection.invokeReading(
            code: code, function: "Tides.loaded", scope: scope, collection: [], read: reader.read)
        XCTAssertFalse(noWork.usedReader)
        XCTAssertTrue(noWork.effects.isEmpty)
    }
}

extension DependentHookReadTests {
    func testHeldReadCannotPublishAfterLeavingAndReturningToTheSameWindowChoice() async throws {
        let code = #"""
        ({loaded:({context})=>{ void context.lookupHandler('Depth.populate')({context}); },
          populate:async({context})=>{
            const unit=context.signals.windowForm.peek().unit;
            const reply=await context.Context('soundings').handlers.dataSource.fetchRecords({parameters:{unit}});
            context.signals.collection.value=reply.rows;
          }})
        """#
        for scenario in ["restored", "uiRestored", "compareAndRestore", "unchanged", "otherWindow", "ordinarySource"] {
            let (runtime, context) = try await fixture(code)
            let id = context.windowID
            let other = await runtime.openWindowInline(key: "second", title: "Second", metadata: WindowMetadata()).id
            let log = HookRequests()
            let started = expectation(description: "Dependent read started")
            let (release, continuation) = AsyncStream<Void>.makeStream()
            await runtime.setWindowFormValue(windowID: id, values: ["unit": .string("m")])
            await runtime.registerDataSourceLoader { request in
                await log.log(request)
                if request.dataSourceRef == "stations" { return .init(rows: self.records) }
                XCTAssertEqual(request.resolvedInputs, ["unit": .string("m")])
                started.fulfill()
                for await _ in release { break }
                return .init(rows: self.result)
            }
            let identity = WindowIdentity(windowID: id)
            let source = identity.dataSourceID(ref: "stations")
            if scenario == "uiRestored" {
                await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "stations", rows: records)
            }
            let loading = Task {
                if scenario == "uiRestored" {
                    let outcome = await runtime.execute(.init(action: "Tides.loaded", event: "onChange"), context: context)
                    XCTAssertEqual(outcome, .bool(false))
                } else {
                    await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "stations")
                }
            }
            await fulfillment(of: [started], timeout: 5)
            let generation = await runtime.dataSourceFetchGenerations[source]
            let original: Row = ["unit": .string("m")], changed: Row = ["unit": .string("ft")]
            switch scenario {
            case "compareAndRestore":
                let formID = identity.windowFormID()
                let written = await runtime.dataSourceRuntime.commitReportFormSnapshot(
                    dataSourceID: formID, expected: original, updated: changed)
                let restored = await runtime.dataSourceRuntime.restoreForm(dataSourceID: formID, ifCurrent: changed, previous: original)
                XCTAssertEqual(written, changed)
                XCTAssertTrue(restored)
            case "ordinarySource":
                XCTAssertNotEqual(identity.dataSourceID(ref: ":windowForm"), identity.windowFormID())
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: ":windowForm", values: changed)
            default:
                let destination = scenario == "otherWindow" ? other : id
                if scenario != "unchanged" { await runtime.setWindowFormValue(windowID: destination, values: changed) }
                await runtime.setWindowFormValue(windowID: destination, values: original)
            }
            continuation.yield()
            continuation.finish()
            await loading.value
            let latest = await runtime.dataSourceFetchGenerations[source]
            let requests = await log.calls
            let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "stations")
            XCTAssertEqual(generation, latest, scenario)
            XCTAssertEqual(requests.map(\.dataSourceRef), scenario == "uiRestored" ? ["soundings"] : ["stations", "soundings"], scenario)
            let superseded = ["restored", "uiRestored", "compareAndRestore"].contains(scenario)
            XCTAssertEqual(rows, superseded ? records : result, scenario)
        }
    }
}
