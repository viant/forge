import XCTest
@testable import ForgeIOSRuntime

final class TableValueProjectionTests: XCTestCase {
    func testListBadgeLabelsUseTheAuthoredFieldAndVisibility() throws {
        let source = Data(#"""
        {"id":"name","badges":[
            {"field":"details.labels","each":true},
            {"field":"details.labels","each":true,"equals":"Priority","valueMap":{"Priority":"Approved"},
             "visibleWhen":{"source":"authorization","field":"principal.roles","contains":"ROLE_APPROVER"}},
            {"field":"details.labels","label":"Existing scalar badge"}
        ]}
        """#.utf8)
        let column = try JSONDecoder().decode(ColumnDef.self, from: source)
        let reloaded = try JSONDecoder().decode(ColumnDef.self, from: JSONEncoder().encode(column))
        let row: [String:JSONValue] = ["name": .string("Deal"), "details": .object([
            "labels": .array([.string(" Priority "), .string("Priority"), .string(""), .number(15), .string("Seasonal")])
        ])]
        func labels(roles: [String]) -> [String] {
            reloaded.listBadgeLabels(row: row) { condition in
                DashboardRuntime.evaluateDashboardCondition(condition, authorization: ["principal": ["roles": roles]])
            }
        }
        XCTAssertEqual(labels(roles: []), ["Priority", "Priority", "Seasonal"])
        XCTAssertEqual(labels(roles: ["ROLE_APPROVER"]), ["Priority", "Priority", "Seasonal", "Approved"])
        XCTAssertTrue(reloaded.listBadgeLabels(row: ["details": .object(["labels": .string("Seasonal")])]) { _ in true }.isEmpty)
    }

    func testPrincipalColumnProjectsBothUserAndGroupNames() throws {
        let column = try JSONDecoder().decode(ColumnDef.self, from: Data(#"{"id":"contactName","on":[{"event":"onValue","handler":"principal"}]}"#.utf8))
        let code = "({principal: ({row}) => row.contactName || row.groupName || '—'})"
        XCTAssertEqual(try TableValueProjection.value(row: ["contactName": .string("Reviewer")], column: column, code: code), .string("Reviewer"))
        XCTAssertEqual(try TableValueProjection.value(row: ["contactName": .string(""), "groupName": .string("Operations")], column: column, code: code), .string("Operations"))
    }

    func testFillRemainingWidthSurvivesMetadataRoundTrip() throws {
        let table = try JSONDecoder().decode(TableDef.self, from: Data(#"{"fillRemainingWidth":true,"columns":[{"id":"name"}]}"#.utf8))
        XCTAssertEqual(table.fillRemainingWidth, true)
        let roundTrip = try JSONDecoder().decode(TableDef.self, from: JSONEncoder().encode(table))
        XCTAssertEqual(roundTrip.fillRemainingWidth, true)
    }

    func testNamespacedDisplayHookPreservesRawRecord() throws {
        let column = try JSONDecoder().decode(ColumnDef.self, from: Data(#"{"id":"eventName","on":[{"event":"onValue","handler":"Advertiser Workspace.label"}]}"#.utf8))
        let row: [String: JSONValue] = ["eventName": .string("ORDER_CREATED")]
        let code = #"({label: ({value, row}) => value.toLowerCase().replaceAll('_', ' ')})"#
        XCTAssertEqual(try TableValueProjection.value(row: row, column: column, code: code, namespace: "Advertiser Workspace"), .string("order created"))
        XCTAssertEqual(row["eventName"], .string("ORDER_CREATED"))
    }

    func testStructuredResultIsNotFlattened() throws {
        let column = try JSONDecoder().decode(ColumnDef.self, from: Data(#"{"id":"details","on":[{"event":"onValue","handler":"summary"}]}"#.utf8))
        let result = try TableValueProjection.value(row: ["details": .string("Details")], column: column, code: #"({summary: ({row}) => ({title: 'Event', body: row.details})})"#)
        XCTAssertEqual(result, .object(["title": .string("Event"), "body": .string("Details")]))
    }

    func testMissingHookIsReportedInsteadOfPassingRawValueAsSuccess() throws {
        let column = try JSONDecoder().decode(ColumnDef.self, from: Data(#"{"id":"created","on":[{"event":"onValue","handler":"missing"}]}"#.utf8))
        XCTAssertThrowsError(try TableValueProjection.value(row: [:], column: column, code: "({})"))
    }
}

extension TableValueProjectionTests {
    typealias Row = [String: JSONValue]

    func testSharedColumnUsesWindowAliasAndPublishedScopeWithoutFetching() async throws {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/hooks.json"))
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: data)
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "tideBoard", title: "Tides", metadata: metadata).id
        await runtime.registerDataSourceLoader { _ in XCTFail("Display projections must not load data"); return nil }
        let table = try XCTUnwrap(metadata.view?.content?.containers.first)
        let columns = try XCTUnwrap(table.table?.columns)
        let source = try XCTUnwrap(table.dataSourceRef)
        let rows: [Row] = [["code": .string("a"), "level": .number(0)]]
        for unit in ["m", "ft"] {
            await runtime.setWindowFormValue(windowID: id, values: ["unit": .string(unit)])
            let batch = try await TableValueProjection.project(runtime: runtime, windowID: id, source: source, rows: rows, columns: columns)
            XCTAssertEqual(batch?.failures, [])
            XCTAssertEqual(batch?.values, [["level": .string("tideBoard/stations/0/" + unit)]])
        }
        XCTAssertEqual(rows.first?["level"], .number(0))
    }

    private func displayColumn(_ key: String, _ name: String) -> ColumnDef {
        ColumnDef(id: key, name: key.uppercased(), on: [ExecutionDef(action: name, event: "onValue")])
    }

    func testOneEvaluationPerBatchKeepsRowPositionsAndWindowOwnedEdits() async throws {
        let code = #"""
        (() => {
          let count=0;
          return {
            cell:({context,row,col,colIndex,rowIndex,value})=>{
              const ref=context.identity.dataSourceRef;
              const owner=ref==='choices'?context.Context('records'):context;
              const staged=owner.signals.windowForm.value.changes?.[row.id]?.[col.id];
              return {value:staged??value,n:++count,col:col.name,colIndex,rowIndex,
                actor:owner.authorization.principal.subject,
                units:owner.handlers.dataSource.getFormData().units,
                size:context.handlers.dataSource.peekFullCollection().length};
            }
          };
        })()
        """#
        let metadata = WindowMetadata(namespace:"Grid",dataSources:["records":.init(),"choices":.init()],actions:ActionsDef(code:code),
                                      authorizationSnapshot:["principal":.object(["subject":.string("fixture")])])
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key:"table",title:"Table",metadata:metadata).id
        await runtime.setDataSourceForm(windowID:id,dataSourceRef:"records",values:["units":.string("cm")])
        let changes:Row = ["changes":.object(["7":.object(["left":.bool(false)])])]
        await runtime.setWindowFormValue(windowID:id,values:changes)
        let rows:[Row]=Array(repeating:["id":.number(7),"left":.bool(true),"right":.number(0)],count:128)
        let columns=[ColumnDef(id:"id"),displayColumn("left","Grid.cell"),displayColumn("right","Grid.cell")]
        for _ in 0..<2 {
            let batch=try await TableValueProjection.project(runtime:runtime,windowID:id,source:"choices",rows:rows,columns:columns)
            let values=try XCTUnwrap(batch?.values)
            XCTAssertEqual(batch?.failures,[])
            XCTAssertEqual(values.count,128)
            XCTAssertEqual(values[0]["left"]?.objectValue,["value":.bool(false),"n":.number(1),"col":.string("LEFT"),
                "colIndex":.number(1),"rowIndex":.number(0),"actor":.string("fixture"),"units":.string("cm"),"size":.number(128)])
            XCTAssertEqual(values[127]["right"]?.objectValue?["value"],.number(0))
            XCTAssertEqual(values[127]["right"]?.objectValue?["n"],.number(256))
            XCTAssertEqual(values[127]["right"]?.objectValue?["rowIndex"],.number(127))
            XCTAssertNil(values[127]["id"])
        }
    }

    func testMissingNullAndReadOnlyIsolationKeepValidProjections() async throws {
        let code = #"""
        ({
            absent:({value})=>value,
            explicit:()=>null,
            forbidden:({context})=>context.Context('hidden').signals.form.value.privateField,
            foreign:({context})=>context.lookupHandler('Foreign.title')(),
            'Foreign.title':()=>42,
            mutate:({context})=>{context.signals.windowForm.value={changed:true};return true;},
            fetch:({context})=>context.handlers.dataSource.fetchRecords({}),
            asyncValue:async()=>1,
            resolved:({context,row})=>{
                context.signals.windowForm.value.settings.name='edit';
                row.name='edit';
                return [context.signals.windowForm.peek().settings.name,row.name,
                    Object.keys(context.metadata),Object.keys(context.identity),typeof context.connector,
                    typeof context.services,typeof context.handlers.window];
            }
        })
        """#
        let metadata=WindowMetadata(namespace:"Grid",dataSources:["records":DataSourceDef()],actions:ActionsDef(code:code))
        let runtime=ForgeRuntime()
        let id=await runtime.openWindowInline(key:"table",title:"Table",metadata:metadata).id
        await runtime.registerDataSourceLoader { _ in XCTFail("Unexpected reader"); return nil }
        await runtime.setDataSourceForm(windowID:id,dataSourceRef:"hidden",values:["privateField":.string("unbound")])
        let form:Row=["settings":.object(["name":.string("original")])]
        await runtime.setWindowFormValue(windowID:id,values:form)
        let rows:[Row]=[["name":.string("raw"),"explicit":.string("present")]]
        let fields=["absent","explicit","forbidden","foreign","mutate","fetch","asyncValue","resolved"]
        let batch=try await TableValueProjection.project(runtime:runtime,windowID:id,source:"records",rows:rows,
            columns:fields.map { displayColumn($0, "Grid."+$0) })
        XCTAssertEqual(batch?.failures,["forbidden","foreign","mutate","fetch","asyncValue"])
        let values=try XCTUnwrap(batch?.values.first)
        XCTAssertEqual(values["explicit"],.null)
        XCTAssertNil(values["absent"])
        XCTAssertEqual(values.count,2)
        XCTAssertEqual(values["resolved"],.array([.string("original"),.string("raw"),.array([.string("windowKey")]),.array([.string("dataSourceRef")]),.string("undefined"),.string("undefined"),.string("undefined")]))
        let after=await runtime.windowFormJSONValue(windowID:id)
        XCTAssertEqual(after,form)
    }
}

extension TableValueProjectionTests {
    func testSignalBookkeepingIsPrivateToOneBatchWithoutReplacingAccessors() async throws {
        let code = #"""
        ({
          annotate:({context})=>{
            const signal=context.signals.windowForm;
            if(!Object.hasOwn(signal,'memo'))Object.defineProperty(signal,'memo',{value:{count:0},enumerable:false});
            signal.value.nested.name='changed';
            return [++signal.memo.count,signal.peek().nested.name,Object.keys(signal).sort()];
          },
          redefinePeek:({context})=>Object.defineProperty(context.signals.windowForm,'peek',{value:()=>({})}),
          redefineValue:({context})=>Object.defineProperty(context.signals.windowForm,'value',{value:{}}),
          replaceValue:({context})=>{context.signals.windowForm.value={};return true;}
        })
        """#
        let metadata = WindowMetadata(namespace: "Grid", dataSources: ["records": DataSourceDef()], actions: ActionsDef(code: code))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "grid", title: "Grid", metadata: metadata).id
        let form: Row = ["nested": .object(["name": .string("original")])]
        await runtime.setWindowFormValue(windowID: id, values: form)
        await runtime.registerDataSourceLoader { _ in XCTFail("A display callback dispatched a request"); return nil }
        let fields = ["annotate", "redefinePeek", "redefineValue", "replaceValue"]
        for _ in 0..<2 {
            let batch = try await TableValueProjection.project(
                runtime: runtime, windowID: id, source: "records", rows: [[:], [:]],
                columns: fields.map { displayColumn($0, "Grid." + $0) })
            XCTAssertEqual(batch?.failures, Array(fields.dropFirst()))
            for index in 0..<2 {
                XCTAssertEqual(batch?.values[index]["annotate"], .array([
                    .number(Double(index + 1)), .string("original"), .array([.string("peek"), .string("value")])
                ]))
            }
            let original = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(original, form)
        }
    }
}

extension TableValueProjectionTests {
    func testWindowColumnsRejectForeignDottedExportsAndUseLastSynchronousResult() async throws {
        let code = #"""
        ({
          'Other.label':()=> 'unassigned',
          a:()=> 'first',
          b:({row,col,value})=>[row[col.id],value],
          absent:()=>undefined,
          none:()=>null,
          ignored:()=> 'async'
        })
        """#
        let metadata = WindowMetadata(namespace: "Grid", dataSources: ["records": DataSourceDef()],
                                      actions: ActionsDef(code: code), actionAliases: ["Shared"])
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "grid", title: "Grid", metadata: metadata).id
        func chain(_ id: String, _ second: String) -> ColumnDef {
            ColumnDef(id: id, on: [
                ExecutionDef(action: "Grid.a", event: "onValue"),
                ExecutionDef(action: second, event: "onValue"),
                ExecutionDef(action: "Grid.ignored", event: "onValue", async: true)
            ])
        }
        let row: Row = ["number": .number(0), "untouched": .bool(false), "blank": .string("raw")]
        let batch = try await TableValueProjection.project(
            runtime: runtime, windowID: id, source: "records", rows: [row], columns: [
                displayColumn("blocked", "Other.label"), chain("number", "Shared.b"),
                chain("untouched", "absent"), chain("blank", "Grid.none")
            ])
        XCTAssertEqual(batch?.failures, ["blocked"])
        XCTAssertEqual(batch?.values, [["number": .array([.number(0), .number(0)]), "blank": .null]])
        XCTAssertEqual(row["untouched"], .bool(false))
        let standalone = ColumnDef(id: "untouched", on: [
            ExecutionDef(action: "Grid.a", event: "onValue"), ExecutionDef(action: "Grid.absent", event: "onValue")
        ])
        XCTAssertEqual(try TableValueProjection.value(row: row, column: standalone, code: code, namespace: "Grid"), .string("first"))
    }
}
