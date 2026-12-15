import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

private actor LookupReads {
    var requests: [ForgeRuntime.DataSourceFetchRequest] = []
    var pause: CheckedContinuation<Void, Never>?

    func read(_ request: ForgeRuntime.DataSourceFetchRequest, suspend: Bool) async -> ForgeRuntime.DataSourceFetchResult {
        requests.append(request)
        if suspend { await withCheckedContinuation { pause = $0 } }
        return .init(rows: [["id": .number(41)]])
    }

    func resume() { pause?.resume(); pause = nil }
}

final class SelectionOnlyLookupTests: XCTestCase {
    private func metadata(role: String, subject: String = "editor") throws -> WindowMetadata {
        try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: [
            "namespace": "Lookup", "authorizationSnapshot": ["principal": ["subject": subject, "roles": [role]]],
            "dataSource": ["draft": [:], "picker": ["selectionMode": "multi", "uniqueKey": [["field": "id"]]], "context": ["on": [["event": "onSuccess", "handler": "Lookup.loaded"]]]],
            "dialogs": [["id": "parent", "dataSourceRef": "draft"], ["id": "browse", "dataSourceRef": "picker"]],
            "actions": ["code": #"""
              ({
                many: ({context, records, record, value}) => {
                  const parent = context.signals.windowForm;
                  parent.value = {...parent.peek(), picked: true};
                  const observed = context.Context('context').signals.form;
                  observed.value = {records, count: (observed.peek().count || 0) + 1,
                      single: record !== undefined || value !== undefined};
                },
                chosen: ({context, record, value}) => {
                  if (record.name !== value) throw Error('The live selection was not mapped.');
                  const form = context.signals.form.peek();
                  const allowed = context.authorization.principal.roles.includes('owner');
                  context.signals.form.value = {...form, authorized: allowed};
                  if (allowed) {
                    const reader = context.Context('context');
                    reader.handlers.dataSource.setInputParameters({Id:[record.id]});
                    reader.handlers.dataSource.fetchCollection({cache:{bypassCache:true}});
                  }
                  return true;
                },
                loaded: ({context}) => {
                  const draft = context.Context('draft').signals.form;
                  draft.value = {...draft.peek(), defaultsLoaded:true};
                }
              })
              """#],
        ]))
    }

    private func waitFor(_ check: () async -> Bool) async -> Bool {
        for _ in 0..<500 {
            if await check() { return true }
            try? await Task.sleep(for: .milliseconds(2))
        }
        return false
    }

    private func select(_ runtime: ForgeRuntime, windowID: String, presentation: UUID) async {
        await runtime.openSelectionOnlyLookup(windowID: windowID, source: "draft", dialogID: "browse",
            parameters: [.init(name: "advertiserId", direction: "out", location: .string("id")),
                         .init(name: "advertiserName", direction: "out", location: .string("name"))],
            valueField: "advertiserName", parent: (id: "parent", presentation: presentation),
            callback: .init(action: "Lookup.chosen", event: "onLookup"))
    }

    private func commit(_ runtime: ForgeRuntime, windowID: String) async {
        _ = await runtime.execute(.init(action: "dialog.commit"), context: .init(windowID: windowID, dataSourceRef: "picker"),
            args: ["windowId": .string(windowID), "dialogId": .string("browse"),
                   "payload": .object(["id": .number(41), "name": .string("Selected Advertiser")])])
    }

    func testNativeCapturedLookupPublishesSelectedPairAndRunsOneAuthoredRead() async throws {
        for role in ["owner", "reader"] {
            let runtime = ForgeRuntime(), reads = LookupReads()
            let windowID = await runtime.openWindowInline(key: "fixture", title: "Fixture", metadata: try metadata(role: role)).id
            await runtime.registerDataSourceLoader { request in await reads.read(request, suspend: false) }
            _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
            let parent = await runtime.dialogState(windowID: windowID, dialogID: "parent")
            let token = try XCTUnwrap(parent.presentationID)
            async let pending: Void = select(runtime, windowID: windowID, presentation: token)
            let opened = await waitFor { await runtime.dialogState(windowID: windowID, dialogID: "browse").open }
            XCTAssertTrue(opened)
            let original = await runtime.dialogState(windowID: windowID, dialogID: "browse").presentationID
            await select(runtime, windowID: windowID, presentation: token)
            let afterDuplicate = await runtime.dialogState(windowID: windowID, dialogID: "browse").presentationID
            XCTAssertEqual(afterDuplicate, original)
            await commit(runtime, windowID: windowID)
            await pending
            let form = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
            XCTAssertEqual(form["advertiserId"], .number(41))
            XCTAssertEqual(form["advertiserName"], .string("Selected Advertiser"))
            XCTAssertEqual(form["authorized"], .bool(role == "owner"))
            let requests = await reads.requests
            XCTAssertEqual(requests.count, role == "owner" ? 1 : 0)
            if role == "owner" {
                XCTAssertEqual(requests.first?.dataSourceRef, "context")
                XCTAssertEqual(requests.first?.input.parameters, ["Id": .array([.number(41)])])
                XCTAssertEqual(requests.first?.bypassCache, true)
                XCTAssertEqual(form["defaultsLoaded"], .bool(true))
            }
        }
    }

    func testCancelledOrSupersededLookupCannotApplySelectionOrLateDefaults() async throws {
        for interruption in ["cancel", "parent", "role", "lateRead"] {
            let runtime = ForgeRuntime(), reads = LookupReads()
            let owner = try metadata(role: "owner"), reader = try metadata(role: "reader")
            let windowID = await runtime.openWindowInline(key: "fixture", title: "Fixture", metadata: owner).id
            await runtime.registerDataSourceLoader { request in await reads.read(request, suspend: interruption == "lateRead") }
            _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
            let parent = await runtime.dialogState(windowID: windowID, dialogID: "parent")
            let token = try XCTUnwrap(parent.presentationID)
            async let pending: Void = select(runtime, windowID: windowID, presentation: token)
            let opened = await waitFor { await runtime.dialogState(windowID: windowID, dialogID: "browse").open }
            XCTAssertTrue(opened)
            switch interruption {
            case "cancel":
                await runtime.closeDialogPublic(windowID: windowID, dialogID: "browse")
            case "parent":
                _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
                await commit(runtime, windowID: windowID)
            case "role":
                _ = await runtime.updateWindowInline(id: windowID, title: "Fixture", metadata: reader)
                _ = await runtime.updateWindowInline(id: windowID, title: "Fixture", metadata: owner)
                await commit(runtime, windowID: windowID)
            default:
                await commit(runtime, windowID: windowID)
                let started = await waitFor { await reads.pause != nil }
                XCTAssertTrue(started)
                _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
                await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: "draft", values: ["advertiserName": .string("Replacement")])
                await reads.resume()
            }
            await pending
            let form = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
            XCTAssertEqual(form["advertiserName"], interruption == "lateRead" ? .string("Replacement") : nil)
            XCTAssertNil(form["defaultsLoaded"])
            let requests = await reads.requests
            XCTAssertEqual(requests.count, interruption == "lateRead" ? 1 : 0)
        }
    }

    private func multipleCallback(type: String = "lookup", scope: String = "noop",
                                  dialog: String = "browse", event: String = "onLookup") throws -> ExecutionDef? {
        let item = try JSONDecoder().decode(ItemDef.self, from: JSONSerialization.data(withJSONObject: [
            "type": type, "scope": scope, "lookup": ["dialogId": dialog, "multiple": true],
            "on": [["event": event, "handler": "Lookup.many"]],
        ]))
        return MenuListRenderer.selectionOnlyLookupCallback(item)
    }

    func testMultipleCallbackRequiresSelectionOnlyDialogLookup() throws {
        XCTAssertEqual(try multipleCallback()?.action, "Lookup.many")
        XCTAssertNil(try multipleCallback(type: "text"))
        XCTAssertNil(try multipleCallback(scope: "form"))
        XCTAssertNil(try multipleCallback(dialog: " "))
        XCTAssertNil(try multipleCallback(event: "onChange"))
    }

    func testMultipleLookupUsesOnlyTheConfirmedOrderedRecords() async throws {
        let first: [String: JSONValue] = ["id": .number(9), "active": .bool(false)]
        let second: [String: JSONValue] = ["id": .number(2), "name": .null]
        let rows = JSONValue.array([.object(first), .object(second)])
        let explicit = JSONValue.object(["selection": rows, "selected": .object(["id": .number(99)])])
        let callback = try XCTUnwrap(multipleCallback())
        let cases: [(String, JSONValue?)] = [
            ("live", nil), ("envelope", explicit), ("array", rows),
            ("cancel", nil), ("cancelled", .object(["selection": rows, "cancelled": .bool(true)])),
            ("canceled", .object(["selection": rows, "canceled": .bool(true)])),
            ("empty", .object(["selection": .array([]), "selected": .object(first)])),
            ("onlySelected", .object(["selected": .object(first)])),
            ("emptyObject", .object([:])), ("null", .null), ("scalar", .number(1)),
            ("mixed", .array([.object(first), .null])), ("unstructured", .array([.object([:])])),
            ("noSelection", nil), ("parent", explicit), ("actor", explicit), ("inputs", explicit), ("draft", explicit), ("window", explicit)
        ]
        for (scenario, supplied) in cases {
            let runtime = ForgeRuntime(), reads = LookupReads()
            let metadata = try metadata(role: "owner")
            let windowID = await runtime.openWindowInline(key: "fixture", title: "Fixture", metadata: metadata).id
            await runtime.registerDataSourceLoader { request in await reads.read(request, suspend: false) }
            _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
            let parent = await runtime.dialogState(windowID: windowID, dialogID: "parent")
            let token = try XCTUnwrap(parent.presentationID)
            var draft: [String: JSONValue] = ["id": .number(42)]
            await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: "draft", values: draft)
            async let pending: Void = runtime.openSelectionOnlyLookup(windowID: windowID, source: "draft", dialogID: "browse",
                parameters: [.init(name: "owner", input: "form", location: .string("id")),
                             .init(name: "id", direction: "out", location: .string("id"))],
                valueField: "id", parent: (id: "parent", presentation: token), callback: callback, multiple: true)
            let opened = await waitFor { await runtime.dialogState(windowID: windowID, dialogID: "browse").open }
            XCTAssertTrue(opened, scenario)
            let state = await runtime.dialogState(windowID: windowID, dialogID: "browse")
            XCTAssertEqual(state.selectionMode, "multi")
            XCTAssertEqual(state.args["owner"], .number(42))
            // Even an invalid explicit result must win over a populated datasource.
            if scenario == "noSelection" {
                await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: "picker", values: ["selection": rows])
            } else {
                await runtime.toggleDataSourceMultiSelection(windowID: windowID, dataSourceRef: "picker", row: first, rowIndex: 1)
                await runtime.toggleDataSourceMultiSelection(windowID: windowID, dataSourceRef: "picker", row: second, rowIndex: 0)
            }
            switch scenario {
            case "parent": _ = await runtime.presentDialog(windowID: windowID, dialogID: "parent")
            case "actor":
                _ = await runtime.updateWindowInline(id: windowID, title: "Fixture", metadata: try self.metadata(role: "owner", subject: "other"))
                _ = await runtime.updateWindowInline(id: windowID, title: "Fixture", metadata: metadata)
            case "window":
                await runtime.setWindowFormValue(windowID: windowID, values: ["owner": .number(99)])
            case "inputs":
                await runtime.setDataSourceInputParameters(windowID: windowID, dataSourceRef: "draft", parameters: ["owner": .number(99)])
            case "draft":
                draft["id"] = .number(99)
                await runtime.setDataSourceForm(windowID: windowID, dataSourceRef: "draft", values: draft)
            default: break
            }
            if scenario == "cancel" {
                await runtime.closeDialogPublic(windowID: windowID, dialogID: "browse")
            } else {
                var args: [String: JSONValue] = ["dialogId": .string("browse")]
                args["payload"] = supplied
                _ = await runtime.execute(.init(action: "dialog.commit"), context: .init(windowID: windowID, dataSourceRef: "picker"), args: args)
            }
            await pending
            let current = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "draft")
            let observed = await runtime.dataSourceForm(windowID: windowID, dataSourceRef: "context")
            let requests = await reads.requests
            XCTAssertEqual(current, draft, scenario)
            XCTAssertTrue(requests.isEmpty, scenario)
            let window = await runtime.windowFormJSONValue(windowID: windowID)
            if ["live", "envelope", "array"].contains(scenario) {
                XCTAssertEqual(window["picked"], .bool(true))
                XCTAssertEqual(observed, ["records": rows, "count": .number(1), "single": .bool(false)], scenario)
            } else {
                XCTAssertNil(window["picked"], scenario)
                XCTAssertTrue(observed.isEmpty, scenario)
            }
        }
    }
}
