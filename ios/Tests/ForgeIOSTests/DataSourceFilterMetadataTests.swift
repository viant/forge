import XCTest
@testable import ForgeIOSRuntime

final class DataSourceFilterMetadataTests: XCTestCase {
    func testFilterDefinitionsPreserveFieldMappingAndOperators() throws {
        let json = #"{"filterMode":"client","quickFilterSet":"table","filterSet":[{"name":"table","default":true,"template":[{"id":"Name","field":"reportName","operator":"contains","type":"string"},{"id":"Status","field":"status","operator":"in","type":"string[]","options":[{"value":"Active","label":"Active"}]}]}]}"#
        let source = try JSONDecoder().decode(DataSourceDef.self, from: Data(json.utf8))
        let copy = try JSONDecoder().decode(DataSourceDef.self, from: JSONEncoder().encode(source))
        XCTAssertEqual(copy.filterSet, source.filterSet)
        XCTAssertEqual(copy.quickFilterSet, "table")
        XCTAssertEqual(copy.filterField(for: "Name"), "reportName")
        XCTAssertEqual(copy.filterField(for: "name"), "reportName")
        XCTAssertEqual(copy.filterField(for: "reportName"), "reportName")
        XCTAssertEqual(copy.filterField(for: "unknown"), "unknown")
        let fields = copy.filterSet.first?.objectValue?["template"]?.arrayValue
        XCTAssertEqual(fields?.first?.objectValue?["field"], .string("reportName"))
        XCTAssertEqual(fields?.last?.objectValue?["operator"], .string("in"))
    }
}

private actor FilterReads {
    private(set) var calls: [ForgeRuntime.DataSourceFetchRequest] = []
    func append(_ request: ForgeRuntime.DataSourceFetchRequest) { calls.append(request) }
}

extension DataSourceFilterMetadataTests {
    private func fixture(_ name: String) throws -> Data {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        return try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/\(name).json"))
    }

    private func library() async throws -> (ForgeRuntime, String, [TableFilterFieldDef]) {
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: fixture("filters"))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "library", title: "Library", metadata: metadata).id
        let live = await runtime.windowMetadata(id: id)
        let table = try XCTUnwrap(live?.view?.content?.containers.last?.table)
        XCTAssertEqual(table.toolbar?.items.first?.id, "filterList")
        let fields = try XCTUnwrap(table.filterSets?.first?.template)
        XCTAssertEqual(fields.map(\.id), ["BookId", "BranchId"])
        XCTAssertEqual(metadata.dataSources["books"]?.selectedFilterFields.first?["id"], .string("Name"))
        return (runtime, id, fields)
    }

    func testOneScopedReadPerPageAndOnePageOneRequestPerChange() async throws {
        let (runtime, id, fields) = try await library()
        let reads = FilterReads()
        let pages = try JSONDecoder().decode([FilterPage].self, from: fixture("filter-pages"))
        await runtime.registerDataSourceLoader { request in
            await reads.append(request)
            if request.dataSourceRef == "books" { return .init() }
            XCTAssertEqual(request.dataSourceRef, "catalog_choices")
            XCTAssertFalse(request.bypassCache)
            let index = (request.input.page ?? 0) - 1
            return .init(rows: try XCTUnwrap(pages.indices.contains(index) ? pages[index].rows : nil))
        }
        let sourceID = WindowIdentity(windowID: id).dataSourceID(ref: "books")
        let initial: [String: JSONValue] = ["Name": .string("ocean"), "Sort": .string("title"), "BookId": .array([.number(12)])]
        await runtime.dataSourceRuntime.setInput(dataSourceID: sourceID, input: .init(filter: initial, page: 3))
        let choices = try await runtime.tableFilterOptions(windowID: id, source: "books", fields: fields, authorization: [:])
        XCTAssertEqual(choices["BookId"]?.map { $0.1 }, ["Estuary", "Marsh", "Tides"])
        XCTAssertEqual(choices["BranchId"]?.map { $0.1 }, ["East", "West"])
        XCTAssertEqual(choices["BranchId"]?.map { $0.0 }, [.number(5), .number(8)])
        let selected: [String: JSONValue] = ["BranchId": .array([.number(8), .number(5)])]
        for values in [selected, selected, [:]] {
            await runtime.applyTableFilters(windowID: id, source: "books", fields: fields, values: values, authorization: [:])
        }
        let calls = await reads.calls
        XCTAssertEqual(calls.map(\.dataSourceRef), ["catalog_choices", "catalog_choices", "books", "books"])
        XCTAssertEqual(calls.map(\.input.page), [1, 2, 1, 1])
        XCTAssertEqual(calls.prefix(2).map(\.resolvedInputs), [
            ["skip": .number(0), "take": .number(2)], ["skip": .number(2), "take": .number(2)]
        ])
        let remaining = initial.filter { $0.key != "BookId" }
        XCTAssertEqual(calls.suffix(2).map(\.input.filter), [remaining.merging(selected) { _, new in new }, remaining])
        XCTAssertTrue(calls.suffix(2).allSatisfy { $0.resolvedInputs["offset"] == .number(0) })
    }

    func testAggregateStopsOnCancellationScopeChangeDuplicatesAndBounds() async throws {
        for mode in ["cancel", "stale", "auth", "duplicate", "limit", "empty", "transport", "oversize", "missing"] {
            let (runtime, id, fields) = try await library()
            let reads = FilterReads()
            let data = try JSONSerialization.jsonObject(with: fixture("filters")) as! [String: Any]
            let changed = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject:
                data.merging(["authorizationSnapshot": ["principal": ["subject": "another"]]]) { _, rhs in rhs }))
            await runtime.registerDataSourceLoader { [weak runtime] request in
                await reads.append(request)
                let page = request.input.page ?? 0
                switch mode {
                case "cancel": withUnsafeCurrentTask { $0?.cancel() }
                case "stale": await runtime?.setWindowFormValue(windowID: id, values: ["owner": .number(3)])
                case "auth": _ = await runtime?.updateWindowInline(id: id, title: "Library", metadata: changed)
                case "empty": return .init()
                case "transport": throw URLError(.notConnectedToInternet)
                case "missing": return .init(rows: [[:]])
                default: break
                }
                let start = mode == "duplicate" ? 0 : page * 10
                return .init(rows: (0..<(mode == "oversize" ? 3 : 2)).map { ["isbn": .number(Double(start + $0))] })
            }
            let task = Task {
                try await runtime.tableFilterOptions(windowID: id, source: "books", fields: fields, authorization: [:])
            }
            do {
                let result = try await task.value
                XCTAssertEqual(mode, "empty")
                XCTAssertEqual(result["BookId"]?.count, 0)
            } catch is CancellationError {
                XCTAssertTrue(["cancel", "stale", "auth"].contains(mode), mode)
            } catch let error as URLError {
                XCTAssertEqual(mode, "transport")
                XCTAssertEqual(error.code, .notConnectedToInternet)
            } catch is SelectionPreparationError {
                XCTAssertTrue(["duplicate", "limit", "oversize", "missing"].contains(mode), mode)
            }
            let count = await reads.calls.count
            XCTAssertEqual(count, mode == "limit" ? 3 : mode == "duplicate" ? 2 : 1, mode)
            let collection = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "catalog_choices")
            XCTAssertTrue(collection.isEmpty)
        }
    }
}

private struct FilterPage: Decodable {
    let rows: [[String: JSONValue]]
}

extension DataSourceFilterMetadataTests {
    func testOnlyPureCompleteCollectionProjectionsSupplyChoices() async throws {
        let pages = try JSONDecoder().decode([FilterPage].self, from: fixture("filter-pages"))
        let source = try JSONDecoder().decode(WindowMetadata.self, from: fixture("filters"))
        let fields = try XCTUnwrap(source.view?.content?.containers.last?.table?.filterSets?.first?.template)
        let reader = try XCTUnwrap(source.dataSources["catalog_choices"])
        for body in [
            "return collection.length === 3 ? collection.slice(1) : []",
            "context.signals.windowForm.value = {changed:true}; return collection",
            "return Promise.resolve(collection)",
            "throw Error('Unavailable')",
            "return [null]"
        ] {
            var sources = source.dataSources
            sources["catalog_choices"] = DataSourceDef(uniqueKey: reader.uniqueKey, paging: reader.paging,
                on: [ExecutionDef(action: "Library.prepare", event: "onFetch")])
            let script = "({prepare:({collection,context})=>{\(body)}})"
            let metadata = WindowMetadata(namespace: "Library", dataSources: sources, actions: ActionsDef(code: script))
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "library", title: "Library", metadata: metadata).id
            let reads = FilterReads()
            await runtime.registerDataSourceLoader { request in
                await reads.append(request)
                return .init(rows: pages[(request.input.page ?? 1) - 1].rows)
            }
            do {
                let result = try await runtime.tableFilterOptions(windowID: id, source: "books", fields: fields, authorization: [:])
                XCTAssertTrue(body.hasPrefix("return collection.length"))
                XCTAssertEqual(result["BookId"]?.map { $0.1 }, ["Estuary", "Marsh"])
                XCTAssertEqual(result["BranchId"]?.map { $0.1 }, ["East", "West"])
            } catch {
                XCTAssertFalse(body.hasPrefix("return collection.length"), "\(error)")
            }
            let count = await reads.calls.count
            XCTAssertEqual(count, 2)
            let state = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertNil(state["changed"])
        }
    }

    func testAuthoredFilterApplyDispatchUsesOneRequestAndKeepsSearch() async throws {
        let (runtime, id, fields) = try await library()
        let reads = FilterReads()
        let source = try JSONDecoder().decode(WindowMetadata.self, from: fixture("filters"))
        let script = "({apply:({context,filter})=>context.handlers.dataSource.setFilter({filter:{...filter,manual:true}})})"
        let metadata = WindowMetadata(namespace: "Library", dataSources: source.dataSources, actions: ActionsDef(code: script))
        _ = await runtime.updateWindowInline(id: id, title: "Library", metadata: metadata)
        await runtime.registerDataSourceLoader { request in await reads.append(request); return .init() }
        let bookID = WindowIdentity(windowID: id).dataSourceID(ref: "books")
        await runtime.dataSourceRuntime.setInput(dataSourceID: bookID, input: .init(filter: ["Name": .string("water")], page: 3))
        await runtime.applyTableFilters(windowID: id, source: "books", fields: fields, values: ["BookId": .array([.number(12)])],
            authorization: [:], on: [ExecutionDef(action: "Library.apply", event: "onApplyFilter")])
        let calls = await reads.calls
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls.first?.input.page, 1)
        XCTAssertEqual(calls.first?.input.filter, ["Name": .string("water"), "manual": .bool(true), "BookId": .array([.number(12)])])
    }
}

extension DataSourceFilterMetadataTests {
    func testHiddenAndStaticOptionsDoNotStartReadsAndAuthChangeBlocksApply() async throws {
        let (runtime, id, fields) = try await library()
        let reads = FilterReads()
        await runtime.registerDataSourceLoader { request in await reads.append(request); return .init() }
        let hidden = try JSONDecoder().decode(TableFilterFieldDef.self, from: Data(#"""
            {"id":"Archive","optionsDataSourceRef":"catalog_choices",
             "visibleWhen":{"source":"authorization","field":"principal.roles","contains":"archive"}}
            """#.utf8))
        let fixed = try JSONDecoder().decode(TableFilterFieldDef.self, from: Data(#"""
            {"id":"Review","optionsDataSourceRef":"catalog_choices","options":[{"value":7,"label":"Pending"}]}
            """#.utf8))
        let choices = try await runtime.tableFilterOptions(windowID: id, source: "books", fields: [fixed], authorization: [:])
        XCTAssertTrue(choices.isEmpty)
        do {
            _ = try await runtime.tableFilterOptions(windowID: id, source: "books", fields: [hidden], authorization: [:])
            XCTFail("A hidden option source may not load")
        } catch is CancellationError {}
        await runtime.applyTableFilters(windowID: id, source: "books", fields: fields, values: ["BookId": .array([.number(1)])],
                                        authorization: ["principal": .object(["subject": .string("prior")])])
        let count = await reads.calls.count
        XCTAssertEqual(count, 0)
    }

    func testMappedOptionsPreserveTypedValuesAndUnmappedOrder() throws {
        let rows: [[String: JSONValue]] = [
            ["value": .number(5), "label": .string("Before")], ["value": .string("5"), "label": .string("After")],
            ["value": .null], [:], ["value": .number(7), "label": .string("")], ["value": .number(4)]
        ]
        let mapped = try JSONDecoder().decode(TableFilterFieldDef.self,
            from: Data(#"{"id":"Key","optionLabelField":"label","operator":"in"}"#.utf8))
        XCTAssertTrue(mapped.multiple)
        let choices = mapped.choices(rows)
        XCTAssertEqual(choices.map { $0.0 }, [.number(4), .number(7), .string("5")])
        XCTAssertEqual(choices.map { $0.1 }, ["4", "7", "After"])
        let raw = try JSONDecoder().decode(TableFilterFieldDef.self, from: Data(#"{"id":"Key"}"#.utf8))
        XCTAssertEqual(raw.choices(rows).map { $0.0 }, [.number(5), .string("5"), .number(7), .number(4)])
    }
}
