import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

private actor PageRequests {
    private(set) var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    func record(_ request: ForgeRuntime.DataSourceFetchRequest) { calls.append(request) }
}

final class WindowActionPagingTests: XCTestCase {
    func testOrdinaryActionReadsTheCurrentRegisteredPage() async {
        let code = """
        ({
            inspect: ({context}) => {
                const rows = context.Context('rows'), ds = rows.handlers.dataSource;
                const control = rows.signals.control.peek(), input = ds.peekInput();
                return {loaded: control.loaded, stale: control.stale, error: control.error,
                    page: ds.getPage(), size: ds.getPageSize(), info: ds.getCollectionInfo(),
                    fetch: input.fetch, refresh: input.refresh, unknown: !!context.Context('other')};
            }
        })
        """
        let runtime = ForgeRuntime()
        let metadata = WindowMetadata(namespace: "Workspace", dataSources: [
            "button": DataSourceDef(), "rows": DataSourceDef(paging: DataSourcePagingDef(size: 40))
        ], actions: ActionsDef(code: code))
        let window = await runtime.openWindowInline(key: "paging", title: "Paging", metadata: metadata)
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "button")
        let action = ExecutionDef(action: "Workspace.inspect")
        let id = WindowIdentity(windowID: window.id).dataSourceID(ref: "rows")
        let info: [String: JSONValue] = ["totalCount": .number(0), "pageCount": .number(1)]
        let unresolved = await runtime.execute(action, context: context)
        XCTAssertEqual(unresolved?.objectValue?["loaded"], .bool(false))

        let input = InputState(page: 1, fetch: true, refresh: true)
        await runtime.dataSourceRuntime.setInput(dataSourceID: id, input: input)
        await runtime.dataSourceRuntime.setCollection(dataSourceID: id, rows: [], forInput: input)
        await runtime.dataSourceRuntime.setCollectionInfo(dataSourceID: id, values: info)
        await runtime.setDataSourceMetrics(windowID: window.id, dataSourceRef: "rows", values: ["totalCount": .number(99)])
        let loaded = await runtime.execute(action, context: context)
        XCTAssertEqual(loaded, .object([
            "loaded": .bool(true), "stale": .bool(false), "error": .null, "page": .number(1),
            "size": .number(40), "info": .object(info), "fetch": .bool(true), "refresh": .bool(true),
            "unknown": .bool(false)
        ]))

        await runtime.dataSourceRuntime.setInput(dataSourceID: id, input: InputState(page: 2))
        await runtime.dataSourceRuntime.setControl(dataSourceID: id, control: ControlState(error: "Unavailable"))
        let stale = await runtime.execute(action, context: context)
        XCTAssertEqual(stale?.objectValue?["stale"], .bool(true))
        XCTAssertEqual(stale?.objectValue?["error"], .string("Unavailable"))
        XCTAssertEqual(stale?.objectValue?["page"], .number(2))
    }

    func testWindowFormQuickSearchCommitsBeforeOneScopedRefresh() async throws {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/operations.json"))
        let window = try JSONDecoder().decode(WindowMetadata.self, from: data)
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "shelf", title: "Shelf", metadata: window).id
        let requests = PageRequests()
        await runtime.registerDataSourceLoader { request in
            await requests.record(request)
            return .init(rows: [])
        }
        let table = try XCTUnwrap(window.view?.content?.containers.first)
        let item = try XCTUnwrap(table.table?.toolbar?.items.first)
        let field = try XCTUnwrap(item.dataField)
        let source = try XCTUnwrap(table.dataSourceRef)
        let context = ExecutionContext(windowID: id, dataSourceRef: source)
        await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: source)
        await item.commitTableSearch("absent", field: field, runtime: runtime, context: context)
        let missing = await requests.calls
        XCTAssertTrue(missing.isEmpty)
        await runtime.setWindowFormValue(windowID: id, values: ["branchId": .number(7)])
        await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: source)
        await runtime.setDataSourcePage(windowID: id, dataSourceRef: source, page: 3)
        await item.commitTableSearch("  dune  ", field: field, runtime: runtime, context: context)
        await item.commitTableSearch("", field: field, runtime: runtime, context: context)
        let calls = await requests.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), Array(repeating: source, count: 4))
        XCTAssertEqual(calls.map { $0.resolvedInputs["offset"] }, [.number(0), .number(50), .number(0), .number(0)])
        XCTAssertEqual(calls.map(\.bypassCache), [false, false, true, true])
        for (request, query) in zip(calls.dropFirst(2), ["dune", ""]) {
            XCTAssertEqual(request.input.page, 1)
            XCTAssertEqual(request.resolvedInputs, ["branch": .number(7), "query": .string(query), "offset": .number(0), "limit": .number(25)])
        }
    }

    func testPageActionsKeepClientLocalAndLifecycleReadsScoped() async throws {
        let data = #"""
        {"namespace":"Gallery","dataSource":{
          "source":{"on":[{"event":"onSuccess","handler":"Gallery.page"}]},
          "rows":{"paging":{"enabled":true,"size":12,"mode":"offset","parameters":{"page":"start","size":"take"}}},
          "local":{"paginationMode":"client"},"writer":{"autoFetch":false}},
          "actions":{"code":"({page:({context})=>{const rows=context.Context('rows').handlers.dataSource;rows.setPage(2,{cache:{bypassCache:true}});context.Context('local').handlers.dataSource.setPage(3)},stage:({context})=>{context.handlers.dataSource.setInputParameters({q:'new'})},load:({context})=>{context.handlers.dataSource.fetchCollection()}})"}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(data.utf8))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "gallery", title: "Gallery", metadata: metadata).id
        let requests = PageRequests()
        await runtime.registerDataSourceLoader { request in
            await requests.record(request)
            return .init(rows: [])
        }
        await runtime.refreshDataSourceCollection(windowID: id, dataSourceRef: "source")
        let local = await runtime.dataSourceInputState(windowID: id, dataSourceRef: "local")
        XCTAssertEqual(local.page, 3)
        await runtime.setDataSourcePage(windowID: id, dataSourceRef: "rows", page: 3)
        let context = ExecutionContext(windowID: id, dataSourceRef: "rows")
        await runtime.execute(.init(action: "Gallery.stage"), context: context)
        await runtime.execute(.init(action: "Gallery.load"), context: context)
        let calls = await requests.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["source", "rows", "rows", "rows"])
        XCTAssertEqual(calls.map { $0.resolvedInputs["start"] }, [nil, .number(12), .number(24), .number(24)])
        XCTAssertEqual(calls.map(\.bypassCache), [false, true, false, false])
    }

    func testAdmittedPageOwnsItsFetchAndSuccessPatches() async throws {
        let source = #"""
        {"namespace":"Catalog","dataSource":{"rows":{"on":[
            {"event":"onFetch","handler":"Catalog.decorate"},{"event":"onSuccess","handler":"Catalog.done"}]}},
         "actions":{"code":"({load:({context})=>context.handlers.dataSource.setPage(1),decorate:({context,collection})=>{context.signals.windowForm.value={loaded:true};return collection},done:({context})=>{context.signals.windowForm.value={done:true}}})"}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(source.utf8))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "catalog", title: "Catalog", metadata: metadata).id
        await runtime.registerDataSourceLoader { _ in .init(rows: [["id": .number(1)]]) }
        await runtime.execute(.init(action: "Catalog.load"), context: .init(windowID: id, dataSourceRef: "rows"))
        let state = await runtime.windowFormJSONValue(windowID: id)
        let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "rows")
        XCTAssertEqual(state["loaded"], .bool(true))
        XCTAssertEqual(state["done"], .bool(true))
        XCTAssertEqual(rows, [["id": .number(1)]])
    }

    func testSearchDoesNotPublishResultsAfterOwnerChangeOrCancellation() async throws {
        for cancel in [false, true] {
            let runtime = ForgeRuntime()
            let metadata = WindowMetadata(namespace: "Search", dataSources: ["rows": DataSourceDef()],
                actions: ActionsDef(code: "({load:({context})=>{const ds=context.handlers.dataSource;ds.setPage(1);ds.fetchCollection()}})"))
            let id = await runtime.openWindowInline(key: "search", title: "Search", metadata: metadata).id
            let context = ExecutionContext(windowID: id, dataSourceRef: "rows")
            let requests = PageRequests()
            await runtime.registerDataSourceLoader { request in
                await requests.record(request)
                if cancel {
                    withUnsafeCurrentTask { $0?.cancel() }
                } else {
                    await runtime.setWindowFormValue(windowID: id, values: ["scope": .string("elsewhere")])
                }
                return .init(rows: [["stale": .bool(true)]])
            }
            _ = await Task { await runtime.execute(.init(action: "Search.load"), context: context) }.value
            let rows = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "rows")
            let control = await runtime.dataSourceControl(windowID: id, dataSourceRef: "rows")
            let calls = await requests.calls
            XCTAssertTrue(rows.isEmpty)
            XCTAssertFalse(control.loading)
            XCTAssertEqual(calls.count, 1)
        }
    }
}
