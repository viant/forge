import XCTest
@testable import ForgeIOSRuntime

final class DataSourceHookProjectionTests: XCTestCase {
    func testFetchHooksReadBoundInputAndRestoreTheScopedSelection() async throws {
        let payload = #"""
        {"namespace":"Test",
         "actions":{"code":"({decorate:({context,collection})=>{const id=context.signals.input.peek().parameters.Id;const policy=context.Context('policy');return policy.signals.control.value.loaded?collection.map(row=>({...row,scoped:row.id===id})):collection;},restore:({context,collection})=>{const rows=collection.filter(row=>row.scoped);context.handlers.dataSource.setSelected({selection:rows,selected:rows[0]});context.handlers.dataSource.setFormData({values:{ready:context.handlers.dataSource.peekSelection().selection.length===1}});}})"},
         "dataSource":{"policy":{"autoSelect":false},"source":{"autoSelect":false,"selectionMode":"multi",
           "on":[{"event":"onFetch","handler":"Test.decorate"},{"event":"onSuccess","handler":"Test.restore"}]}}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "scoped", title: "Scoped", metadata: metadata)
        await runtime.registerDataSourceLoader { request in
            if request.dataSourceRef == "policy" { return .init(rows: [["allowed": .bool(true)]]) }
            XCTAssertEqual(request.input.parameters["Id"], .number(7))
            return .init(rows: [["id": .number(5)], ["id": .number(7)]])
        }
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "policy")
        await runtime.setDataSourceInputParameters(windowID: window.id, dataSourceRef: "source", parameters: ["Id": .number(7)])
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")

        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let selection = await runtime.dataSourceSelectionState(windowID: window.id, dataSourceRef: "source")
        let form = await runtime.dataSourceForm(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(rows.compactMap { $0["scoped"] }, [.bool(false), .bool(true)])
        XCTAssertEqual(selection.selection, [["id": .number(7), "scoped": .bool(true)]])
        XCTAssertEqual(form["ready"], .bool(true))
    }

    func testFetchHookPublishesWindowFormToTheOriginatingWindow() async throws {
        let source = #"""
        {
          "namespace":"Workspace",
          "authorizationSnapshot":{"principal":{"features":["ScopedEditor"]}},
          "actions":{"code":"({prepare:({context,collection})=>{const form=context.signals.windowForm; form.value={...form.peek(),recordId:collection[0].id}; context.handlers.dataSource.setFormData({values:{source:context.identity.dataSourceRef}}); return collection;}, ready:({context})=>{const form=context.signals.windowForm; form.value={...form.peek(),ready:form.peek().recordId===7&&context.signals.authorization.peek().principal.features.includes('ScopedEditor')};}})"},
          "dataSource":{"source":{"autoSelect":false,"on":[{"event":"onFetch","handler":"Workspace.prepare"},{"event":"onSuccess","handler":"Workspace.ready"}]}}
        }
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(source.utf8))
        let runtime = ForgeRuntime()
        let origin = await runtime.openWindowInline(key: "origin", title: "Origin", metadata: metadata)
        let other = await runtime.openWindowInline(key: "other", title: "Other", metadata: metadata)
        await runtime.setWindowFormValue(windowID: origin.id, values: ["draftNote": .string("Keep")])
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(7)]]) }

        await runtime.refreshDataSourceCollection(windowID: origin.id, dataSourceRef: "source")

        let form = await runtime.windowFormJSONValue(windowID: origin.id)
        let otherForm = await runtime.windowFormJSONValue(windowID: other.id)
        let dataSourceForm = await runtime.dataSourceForm(windowID: origin.id, dataSourceRef: "source")
        XCTAssertEqual(form["recordId"], .number(7))
        XCTAssertEqual(form["ready"], .bool(true))
        XCTAssertEqual(form["draftNote"], .string("Keep"))
        XCTAssertEqual(dataSourceForm["source"], .string("source"))
        XCTAssertNil(otherForm["recordId"])
        XCTAssertNil(otherForm["ready"])
    }

    func testDeclaredAliasRestoresScopedWindowState() async throws {
        let source = #"{"namespace":"Records","actionAliases":["Shared"],"actions":{"code":"({restore: ({context, collection}) => collection.map(row => ({...row, title:context.signals.windowForm.peek().title}))})"},"dataSource":{"source":{"selectionMode":"single","on":[{"event":"onFetch","handler":"Shared.restore"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(source.utf8))
        XCTAssertNil(metadata.actionNamespace(for: "Other.restore"))
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "draft", title: "Draft", metadata: metadata)
        await runtime.setWindowFormValue(windowID: window.id, values: ["title": .string("Saved")])
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(2)]]) }
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(rows, [["id": .number(2), "title": .string("Saved")]])
    }

    func testDependentLoaderFetchUpdatesSourceAndStopsCycle() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({load: ({context}) => {const target=context.Context('labels'); target.handlers.dataSource.setInputParameters({Id:7}); target.handlers.dataSource.fetchCollection();}, apply: ({context,collection}) => {const source=context.Context('source'); source.signals.form.value={summary:collection[0].label}; source.handlers.dataSource.fetchCollection();}})"},"dataSource":{"source":{"on":[{"event":"onSuccess","handler":"Test.load"}]},"labels":{"on":[{"event":"onSuccess","handler":"Test.apply"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        actor Calls {
            var refs: [String] = []
            func add(_ ref: String) { refs.append(ref) }
        }
        let calls = Calls()
        let runtime = ForgeRuntime()
        await runtime.registerWindowMetadataLoader { _ in metadata }
        let window = await runtime.openWindow(key: "test", title: "Test")
        await runtime.registerDataSourceLoader { request in
            await calls.add(request.dataSourceRef)
            if request.dataSourceRef == "labels" {
                XCTAssertEqual(request.input.parameters["Id"], .number(7))
                return .init(rows: [["label": .string("Resolved targeting")]])
            }
            return .init(rows: [["id": .number(7)]])
        }
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let form = await runtime.dataSourceRuntime.form(dataSourceID: WindowIdentity(windowID: window.id).dataSourceID(ref: "source"))
        XCTAssertEqual(form["summary"], .string("Resolved targeting"))
        let requested = await calls.refs
        XCTAssertEqual(requested, ["source", "labels"])
    }

    func testRegisteredLoaderRunsSuccessAndFailureHooks() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({success: ({context}) => { context.signals.form.value = {status:'loaded'}; }, failure: ({context}) => { context.signals.form.value = {status:'failed'}; }})"},"dataSource":{"source":{"on":[{"event":"onSuccess","handler":"Test.success"},{"event":"onError","handler":"Test.failure"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        await runtime.registerWindowMetadataLoader { _ in metadata }
        let window = await runtime.openWindow(key: "test", title: "Test")
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(1)]]) }
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let id = WindowIdentity(windowID: window.id).dataSourceID(ref: "source")
        let loaded = await runtime.dataSourceRuntime.form(dataSourceID: id)
        XCTAssertEqual(loaded["status"], .string("loaded"))
        await runtime.registerDataSourceLoader { _ in throw URLError(.cannotConnectToHost) }
        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let failed = await runtime.dataSourceRuntime.form(dataSourceID: id)
        XCTAssertEqual(failed["status"], .string("failed"))
    }

    func testRecordsCrossDatasourceEffectsInOrderWithoutChangingSnapshot() throws {
        let snapshots: [String: JSONValue] = ["source": .object(["form": .object(["id": .number(7)])]), "labels": .object([:])]
        let code = #"({load: ({context}) => { context.signals.form.value = {...context.signals.form.peek(), loading:true}; setTimeout(() => { const target = context.Context('labels'); target.handlers.dataSource.setInputParameters({Id:7}); target.handlers.dataSource.fetchCollection(); }, 0); }})"#
        let projection = try DataSourceHookProjection.invoke(code: code, function: "Workspace.load", namespace: "Workspace", source: "source", snapshots: snapshots, collection: [])
        let effects = projection.effects
        XCTAssertEqual(effects.map { $0.objectValue?["kind"]?.stringValue }, ["form", "input", "fetch"])
        XCTAssertEqual(effects[1].objectValue?["ref"], .string("labels"))
        XCTAssertEqual(snapshots["source"]?.objectValue?["form"]?.objectValue?["loading"], nil)
    }

    func testRejectsDelayedWorkInsteadOfExecutingItEarly() {
        XCTAssertThrowsError(try DataSourceHookProjection.invoke(code: "({load: () => setTimeout(() => {}, 1000)})", function: "load", namespace: nil, source: "source", snapshots: ["source": .object([:])], collection: []))
    }

    func testOnFetchReturnsTransformedRowsAlongsideOrderedEffects() throws {
        let projection = try DataSourceHookProjection.invoke(
            code: "({transform: ({context,collection}) => {context.signals.form.value={status:'projected'}; return collection.map(row => ({...row,label:String(row.label).toUpperCase()}));}})",
            function: "Test.transform", namespace: "Test", source: "source",
            snapshots: ["source": .object(["form": .object([:]), "collection": .array([])])],
            collection: [["id": .number(1), "label": .string("ready")]]
        )
        XCTAssertEqual(projection.result?.arrayValue?.first?.objectValue?["label"], .string("READY"))
        XCTAssertEqual(projection.effects.first?.objectValue?["kind"], .string("form"))
    }

    func testRegisteredLoaderPublishesOnFetchRowsBeforeOnSuccess() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({transform: ({collection}) => collection.map(row => ({...row,label:String(row.label).toUpperCase()})), success: ({context}) => {context.signals.form.value={seen:context.handlers.dataSource.getCollection()[0].label};}})"},"dataSource":{"source":{"on":[{"event":"onFetch","handler":"Test.transform"},{"event":"onSuccess","handler":"Test.success"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        await runtime.registerWindowMetadataLoader { _ in metadata }
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(1), "label": .string("ready")]]) }
        let window = await runtime.openWindow(key: "test", title: "Test")

        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")

        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let form = await runtime.dataSourceForm(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(rows.first?["label"], .string("READY"))
        XCTAssertEqual(form["seen"], .string("READY"))
    }

    func testNilAndThrowingOnFetchHooksPreserveRegisteredRows() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({noop: () => undefined, broken: () => {throw new Error('bad transform');}})"},"dataSource":{"source":{"on":[{"event":"onFetch","handler":"Test.noop"},{"event":"onFetch","handler":"Test.broken"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        await runtime.registerWindowMetadataLoader { _ in metadata }
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(1), "label": .string("raw")]]) }
        let window = await runtime.openWindow(key: "test", title: "Test")

        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")

        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(rows.first?["label"], .string("raw"))
    }

    func testLifecycleFailureExposesOnlyTransportStatus() async throws {
        let payload = #"""
        {"namespace":"Test","actions":{"code":"({failed:({context,error})=>{context.signals.form.value={status:error?.status??0,keys:Object.keys(error??{}).join(','),reads:typeof context.handlers.dataSource.fetchRecords}},ok:({context,error})=>{context.signals.form.value={clean:error===undefined}}})"},
         "dataSource":{"source":{"service":{"uri":"/rejected","method":"GET"},"on":[{"event":"onError","handler":"Test.failed"},{"event":"onSuccess","handler":"Test.ok"}]}}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HookProjectionURLProtocol.self]
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://preview.test")!, session: URLSession(configuration: config))
        let window = await runtime.openWindowInline(key: "rejection", title: "Test", metadata: metadata)
        func refresh() async -> [String: JSONValue] {
            await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")
            return await runtime.dataSourceForm(windowID: window.id, dataSourceRef: "source")
        }
        let direct = await refresh()
        XCTAssertEqual(direct["status"], .number(422))
        XCTAssertEqual(direct["keys"], .string("status"))
        XCTAssertEqual(direct["reads"], .string("undefined"))
        await runtime.registerDataSourceLoader { _ in throw URLError(.timedOut) }
        let timeout = await refresh()
        XCTAssertEqual(timeout["status"], .number(0))
        XCTAssertEqual(timeout["keys"], .string(""))
        await runtime.registerDataSourceLoader { _ in
            throw NSError(domain: "Forge.DataSource.HTTP", code: 409, userInfo: [NSLocalizedDescriptionKey: "synthetic detail"])
        }
        let typed = await refresh()
        XCTAssertEqual(typed["status"], .number(409))
        XCTAssertEqual(typed["keys"], .string("status"))
        await runtime.registerDataSourceLoader { _ in throw CancellationError() }
        let cancelled = await refresh()
        XCTAssertEqual(cancelled, typed)
        await runtime.registerDataSourceLoader { _ in throw NSError(domain: "other", code: 422) }
        let unrelated = await refresh()
        XCTAssertEqual(unrelated["status"], .number(0))
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(1)]]) }
        let success = await refresh()
        XCTAssertEqual(success["clean"], .bool(true))
    }

    func testScopedHTTPReceiptsMatchForOnSuccessAndDetachedReads() async throws {
        let code = #"""
        ({loaded:({context,payload})=>{
            context.signals.form.value={payload,metrics:context.signals.metrics.peek()};
        },read:({context})=>context.Context('sensor').handlers.dataSource.fetchRecords({})})
        """#
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HookProjectionURLProtocol.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://preview.test")!, session: session)
        typealias Row = [String: JSONValue]
        let rows: JSONValue = .array([.object(["value": .number(0)])])
        let cases: [(String, String, String, Row, Row)] = [
            ("reply.summary", "reply.items.0",
             #"{"reply":{"items":[{"value":0}],"summary":{"more":true,"count":5}},"private":"ignore"}"#,
             ["hasMore": .bool(true), "more": .bool(true), "count": .number(5), "totalCount": .number(5)], ["value": .number(0)]),
            ("reply.summary", "reply.items.0",
             #"{"reply":{"items":[{"value":0}],"summary":{"more":true}},"dataInfo":{},"metrics":{},"private":"ignore"}"#,
             [:], [:]),
            (".", ".",
             #"{"reply":{"items":[{"value":0}]},"hasMore":false,"private":"ignore"}"#,
             ["hasMore": .bool(false)], ["hasMore": .bool(false)]),
            ("", "",
             #"{"reply":{"items":[{"value":0}]},"dataInfo":{"hasMore":true},"metrics":{"ready":false},"private":"ignore"}"#,
             ["hasMore": .bool(true)], ["ready": .bool(false)])
        ]
        for (infoPath, metricsPath, body, info, metrics) in cases {
            let document: [String: Any] = [
                "namespace": "Board", "actions": ["code": code],
                "dataSource": ["grid": [:], "sensor": [
                    "service": ["uri": "/sensor", "method": "GET"], "autoSelect": false,
                    "selectors": ["data": "reply.items", "dataInfo": infoPath, "metrics": metricsPath],
                    "paging": ["enabled": true, "dataInfoSelectors": ["hasMore": "more", "totalCount": "count"]],
                    "on": [["event": "onSuccess", "handler": "Board.loaded"]]
                ]]
            ]
            let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: document))
            let id = await runtime.openWindowInline(key: "board", title: "Board", metadata: metadata).id
            let context = ExecutionContext(windowID: id, dataSourceRef: "grid")
            let receipt: JSONValue = .object(["rows": rows, "dataInfo": .object(info), "metrics": .object(metrics)])
            HookProjectionURLProtocol.body = body
            let initialCalls = HookProjectionURLProtocol.calls
            let result = await runtime.execute(.init(action: "Board.read", event: "onClick"), context: context)
            XCTAssertEqual(result, receipt)
            XCTAssertEqual(HookProjectionURLProtocol.calls, initialCalls + 1)
            await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "sensor")
            let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "sensor")
            XCTAssertEqual(form, ["payload": receipt, "metrics": .object(metrics)])
            XCTAssertEqual(HookProjectionURLProtocol.calls, initialCalls + 2)
        }
    }

    func testCancelledHTTPReadCannotPublishAPriorReceipt() async throws {
        let source = #"""
        {"namespace":"Board","actions":{"code":"({loaded:({context,payload})=>{context.signals.windowForm.value={ran:true}}})"},
         "dataSource":{"sensor":{"uri":"/cancelled","on":[{"event":"onSuccess","handler":"Board.loaded"}]}}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(source.utf8))
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HookProjectionURLProtocol.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://preview.test")!, session: session)
        let id = await runtime.openWindowInline(key: "board", title: "Board", metadata: metadata).id
        await runtime.setDataSourceMetrics(windowID: id, dataSourceRef: "sensor", values: ["count": .number(5)])
        let initialCalls = HookProjectionURLProtocol.calls
        await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "sensor")
        let form = await runtime.windowFormJSONValue(windowID: id)
        XCTAssertNil(form["ran"])
        XCTAssertEqual(HookProjectionURLProtocol.calls, initialCalls + 1)
    }

    func testDirectFetchPathPublishesOnFetchTransformation() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({transform: ({collection}) => collection.map(row => ({...row,label:String(row.label).toUpperCase()}))})"},"dataSource":{"source":{"service":{"uri":"/source","method":"GET"},"on":[{"event":"onFetch","handler":"Test.transform"}]}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [HookProjectionURLProtocol.self]
        HookProjectionURLProtocol.body = #"{"data":[{"id":1,"label":"direct"}]}"#
        let runtime = ForgeRuntime(windowMetadataBaseURL: URL(string: "https://preview.test")!, session: URLSession(configuration: configuration))
        await runtime.registerWindowMetadataLoader { _ in metadata }
        let window = await runtime.openWindow(key: "test", title: "Test")

        await runtime.refreshDataSourceCollection(windowID: window.id, dataSourceRef: "source")

        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(rows.first?["label"], .string("DIRECT"))
    }

    func testNamespacedUIActionsReturnPredicatesAndApplyBoundedEffects() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({allowed: ({context}) => {const allowed=context.signals.windowForm.peek().enabled===true;context.signals.windowForm.value={shouldNotApply:true};return allowed;}, open: ({context,row}) => {context.signals.windowForm.value={...context.signals.windowForm.peek(),opened:true};return context.handlers.window.openDialog({execution:{args:['detail']},parameters:{Id:row.id}});}, external: () => window.open('https://example.test/help'), unsafe: () => window.open('javascript:alert(1)')})"},"dataSource":{"source":{}},"dialogs":[{"id":"detail"}]}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        let openedURLs = UIActionURLCapture()
        await runtime.registerExternalURLHandler { url in await openedURLs.add(url) }
        await runtime.registerWindowMetadataLoader { _ in metadata }
        let window = await runtime.openWindow(key: "test", title: "Test")
        await runtime.setWindowFormValue(windowID: window.id, values: ["enabled": .bool(true)])
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "source")

        let allowed = await runtime.execute(ExecutionDef(action: "Test.allowed", event: "onVisible"), context: context)
        XCTAssertEqual(allowed, .bool(true))
        let predicateWindowForm = await runtime.windowFormJSONValue(windowID: window.id)
        XCTAssertNil(predicateWindowForm["shouldNotApply"])
        _ = await runtime.execute(ExecutionDef(action: "Test.open", event: "onClick"), context: context, args: ["row": .object(["id": .number(7)])])

        let actionWindowForm = await runtime.windowFormJSONValue(windowID: window.id)
        let dialog = await runtime.dialogState(windowID: window.id, dialogID: "detail")
        XCTAssertEqual(actionWindowForm["opened"], .bool(true))
        XCTAssertEqual(dialog.props["Id"], .number(7))
        _ = await runtime.execute(ExecutionDef(action: "Test.external", event: "onClick"), context: context)
        _ = await runtime.execute(ExecutionDef(action: "Test.unsafe", event: "onClick"), context: context)
        let capturedURLs = await openedURLs.values()
        XCTAssertEqual(capturedURLs, [URL(string: "https://example.test/help")!])
    }

    func testProjectedUIActionsApplyCollectionSelectionAndWindowFieldEffects() async throws {
        let payload = #"{"namespace":"Test","actions":{"code":"({mutate: ({context}) => {context.handlers.dataSource.setWindowFormField({item:{dataField:'mode'},value:'review'});context.handlers.dataSource.setCollection([{id:2,name:'updated'}]);context.handlers.dataSource.setSelected({selection:[{id:2,name:'updated'}]});return true;}})"},"dataSource":{"source":{}}}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        await runtime.registerWindowMetadataLoader { _ in metadata }
        let window = await runtime.openWindow(key: "test", title: "Test")
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "source")

        _ = await runtime.execute(ExecutionDef(action: "Test.mutate", event: "onClick"), context: context)

        let windowForm = await runtime.windowFormJSONValue(windowID: window.id)
        let rows = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "source")
        let selection = await runtime.dataSourceSelectionState(windowID: window.id, dataSourceRef: "source")
        XCTAssertEqual(windowForm["mode"], .string("review"))
        XCTAssertEqual(rows.first?["id"], .number(2))
        XCTAssertEqual(selection.selected?["id"], .number(2))
    }
}

private final class HookProjectionURLProtocol: URLProtocol {
    nonisolated(unsafe) static var body = "{}"
    private static let lock = NSLock()
    private static var count = 0
    static var calls: Int { lock.withLock { count } }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.withLock { Self.count += 1 }
        if request.url?.path == "/cancelled" {
            client?.urlProtocol(self, didFailWithError: URLError(.cancelled))
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: request.url?.path == "/rejected" ? 422 : 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Self.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

private actor UIActionURLCapture {
    private var urls: [URL] = []
    func add(_ url: URL) { urls.append(url) }
    func values() -> [URL] { urls }
}
