import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

private actor FooterWrites {
    var calls: [(String, [String: JSONValue])] = []
    func record(_ ref: String, _ values: [String: JSONValue]) { calls.append((ref, values)) }
}

final class DialogFooterMutationTests: XCTestCase {
    private let script = #"""
    ({
      normalize: ({value, modelRef, schema, phase, context}) => {
        if (modelRef !== 'entry' || !schema.properties.name || phase !== 'beforeMarshal') throw Error('Unexpected model context');
        return {...value, name:value.name.trim(), number:context.Context('parent').signals.form.peek().number};
      },
      project: ({value, phase}) => { if (phase !== 'afterMarshal') throw Error('Missing phase'); return {entry:value}; },
      prepare: ({context, parameters, extras}) => {
        if (!context.signals.authorization.peek().principal.roles.includes('editor')) throw Error('Access unavailable');
        if (Object.keys(extras).length) throw Error('Unexpected extra arguments');
        return {body:{...parameters.entry, selected:context.handlers.dataSource.getSelection().selected.id, approved:false, optional:null}};
      },
      reject: () => {throw Error('Validation failed')},
      wait: async () => ({}),
      effect: ({context}) => {context.handlers.dataSource.fetchCollection();return {};},
      invalid: () => []
    })
    """#

    private func metadata(_ role: String = "editor") throws -> WindowMetadata {
        let json: [String: Any] = ["namespace":"Records","actionAliases":["Edit"],"view":["content":[:]],
            "dataSource":["draft":[:], "parent":[:], "writer":[:], "list":[:]],
            "authorizationSnapshot":["principal":["subject":"user","roles":[role],"features":[]]],
            "actions":["code":script], "schemas":["entry":["type":"object","properties":["name":["type":"string"],"number":["type":"integer"]]]],
            "resourceModels":["entry":["schemaRef":"entry","write":["dataSourceRef":"writer","mode":"full"],
                "fields":["name":["write":"label"],"number":["write":"number"]],"hooks":["beforeMarshal":"Edit.normalize","afterMarshal":"Records.project"]]]]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func action(prepare: String = "Edit.prepare", confirmation: String? = nil, missingField: Bool = false) throws -> ActionDef {
        var command: [String: Any] = ["dataSourceRef":"writer", "prepare":prepare, "payload":["modelRef":"entry","source":["scope":"form"],"target":"$"],
            "refresh":[["dataSourceRef":"list","bypassCache":true]], "resultState":["receipt":["0.id"]],
            "validateWhen":["source":"authorization","field":"principal.roles","contains":"editor"]]
        if let confirmation { command["confirm"] = confirmation }
        if missingField { command["resultState"] = ["unknown":["0.absent"]] }
        return try JSONDecoder().decode(ActionDef.self, from: JSONSerialization.data(withJSONObject: [
            "id":"submit","label":"Apply","close":true,"on":[["event":"onClick","handler":"legacy.execute"]],
            "visibleWhen":["source":"authorization","field":"principal.subject","matches":"^user$"],
            "disabledWhen":["not":["source":"selection","field":"selected.id","exists":true]],
            "mutationCommand":command
        ]))
    }

    private func seeded(_ role: String = "editor") async throws -> (ForgeRuntime, String, FooterWrites) {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key:"record",title:"Record",metadata:try metadata(role))
        let writes = FooterWrites()
        await runtime.registerHandler("legacy.execute") { _ in await writes.record("legacy",[:]); return .bool(true) }
        await runtime.registerDataSourceLoader { request in
            await writes.record(request.dataSourceRef,request.input.parameters)
            return ForgeRuntime.DataSourceFetchResult(rows:[["id":.number(37)]])
        }
        await runtime.setDataSourceForm(windowID:window.id,dataSourceRef:"parent",values:["number":.number(0)])
        await runtime.setDataSourceSelection(windowID:window.id,dataSourceRef:"draft",selected:["id":.number(9)],rowIndex:0)
        await runtime.setDataSourceForm(windowID:window.id,dataSourceRef:"draft",values:["name":.string(" value ")])
        return (runtime,window.id,writes)
    }

    func testFooterRunsScopedHooksAndExactlyOnePreparedWrite() async throws {
        let (runtime, id, capture) = try await seeded()
        let writerID = WindowIdentity(windowID:id).dataSourceID(ref:"writer")
        await runtime.dataSourceRuntime.setInput(dataSourceID:writerID,input:InputState(fetch:true))
        let footer = try action()
        let visible = await runtime.mutationPredicateAllows(windowID:id,dataSourceRef:"draft",condition:footer.visibleWhen)
        let disabled = await runtime.mutationPredicateAllows(windowID:id,dataSourceRef:"draft",condition:footer.disabledWhen)
        let valid = await runtime.mutationPredicateAllows(windowID:id,dataSourceRef:"draft",condition:footer.footerCommand?.validateWhen)
        XCTAssertTrue(visible, "Visible")
        XCTAssertFalse(disabled, "Enabled")
        XCTAssertTrue(valid, "Authorized")
        let result = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:footer)
        XCTAssertEqual(footer.footerCommand?.commandId,"submit")
        XCTAssertEqual(result?.status,"succeeded",result?.error ?? "")
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0),["writer","list"])
        XCTAssertEqual(calls.first?.1,["body":.object(["label":.string("value"),"number":.number(0),"selected":.number(9),"approved":.bool(false),"optional":.null])])
        let state = await runtime.windowFormJSONValue(windowID:id)
        XCTAssertEqual(state["receipt"],.number(37))
    }

    func testPreparationFailuresAndReadOnlyRoleNeverDispatch() async throws {
        let (runtime,id,capture) = try await seeded()
        for name in ["missing","reject","wait","effect","invalid"] {
            let result = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:try action(prepare:"Records."+name))
            XCTAssertEqual(result?.accepted,false,name)
            XCTAssertEqual(result?.status,"invalid_payload",name)
        }
        let calls = await capture.calls
        XCTAssertTrue(calls.isEmpty)
        let (denied,other,deniedCapture) = try await seeded("reader")
        let result = await denied.activateDialogFooter(windowID:other,dialogID:"editor",sourceDataSourceRef:"draft",action:try action())
        XCTAssertEqual(result?.status,"invalid")
        let deniedCalls = await deniedCapture.calls
        XCTAssertTrue(deniedCalls.isEmpty)
    }

    func testFooterBindsAuthoredMetadataDefaultsWithoutForwardingThemToTheWriter() async throws {
        let document = #"""
        {
          "namespace":"Records", "view":{"content":{}}, "dataSource":{"draft":{},"writer":{}},
          "dialogs":[{"id":"editor","dataSourceRef":"draft","fetchOnOpen":false}],
          "schemas":{"settings":{"type":"object","properties":{"catalog":{"type":"object"}}}},
          "resourceModels":{"settings":{"schemaRef":"settings","fields":{"catalog":{"default":{
            "policies":[{"enabled":false,"limit":0,"optional":null}]
          }}}}},
          "actions":{"code":"({prepare:({parameters})=>({body:parameters.catalog.policies[0],namespace:parameters.namespace})})"}
        }
        """#
        let definition = #"""
        {"id":"save","mutationCommand":{"dataSourceRef":"writer","prepare":"Records.prepare","parameters":[
          {"name":"catalog","in":"metadata","location":"resourceModels.settings.fields.catalog.default"},
          {"name":"namespace","in":"metadata","location":"namespace"}
        ]}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(document.utf8))
        let footer = try JSONDecoder().decode(ActionDef.self, from: Data(definition.utf8))
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "records", title: "Records", metadata: metadata)
        let capture = FooterWrites()
        await runtime.registerDataSourceLoader { request in
            await capture.record(request.dataSourceRef, request.input.parameters)
            return .init(rows: [["id": .number(1)]])
        }
        let shown = await runtime.presentDialog(windowID: window.id, dialogID: "editor")
        XCTAssertTrue(shown)
        let result = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "draft", action: footer)
        XCTAssertEqual(result?.status, "succeeded", result?.error ?? "")
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0), ["writer"])
        XCTAssertEqual(calls.first?.1, ["body": .object(["enabled": .bool(false), "limit": .number(0), "optional": .null]),
                                       "namespace": .string("Records")])
    }

    func testSelectionChangeDuringConfirmationRejectsAndLegacyClickStillWorks() async throws {
        let (runtime,id,capture) = try await seeded()
        let result = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:try action(confirmation:"Apply selection?")) { _ in
            await runtime.setDataSourceSelection(windowID:id,dataSourceRef:"draft",selected:["id":.number(10)],rowIndex:1)
            return true
        }
        XCTAssertEqual(result?.accepted,false)
        let click = try JSONDecoder().decode(ActionDef.self,from:Data(#"{"id":"legacy","on":[{"event":"onClick","handler":"legacy.execute"}]}"#.utf8))
        _ = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:click)
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0),["legacy"])
    }

    func testCommittedWriteReportsMissingReceiptAndRefreshFailureSeparately() async throws {
        let (runtime,id,capture) = try await seeded()
        await runtime.registerDataSourceLoader { request in
            await capture.record(request.dataSourceRef,request.input.parameters)
            if request.dataSourceRef == "list" { throw NSError(domain:"Fixture",code:1) }
            return ForgeRuntime.DataSourceFetchResult(rows:[["id":.number(37)]])
        }
        let footer = try action(missingField:true)
        let result = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:footer)
        XCTAssertEqual(result?.status,"succeeded",result?.error ?? "")
        XCTAssertEqual(Set(result?.warnings.map(\.stage) ?? []),["refresh","resultState"])
        let state = await runtime.mutationCommandState(windowID:id,command:try XCTUnwrap(footer.footerCommand))
        XCTAssertEqual(state.writerStatus,.succeeded)
        XCTAssertEqual(state.syncStatus,.partialFailure)
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0),["writer","list"])
    }
    func testUnknownWriteStaysGuardedUntilResolved() async throws {
        let (runtime,id,capture) = try await seeded()
        await runtime.registerDataSourceLoader { request in
            await capture.record(request.dataSourceRef, request.input.parameters)
            throw URLError(.timedOut)
        }
        let footer = try action()
        let first = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:footer)
        let retry = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:footer)
        XCTAssertEqual(first?.status, "indeterminate")
        XCTAssertEqual(retry?.accepted, false)
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0), ["writer"])
    }

    func testRevocationDuringConfirmationDoesNotWrite() async throws {
        let (runtime,id,capture) = try await seeded()
        let revoked = try metadata("viewer")
        let result = await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:try action(confirmation:"Confirm")) { _ in
            _ = await runtime.updateWindowInline(id:id,title:"Record",metadata:revoked)
            return true
        }
        XCTAssertEqual(result?.accepted,false)
        let calls = await capture.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testConflictingWritersShareOneWindowLeaseAcrossConfirmationAndUnknownWrite() async throws {
        let (runtime,id,capture) = try await seeded()
        func footer(_ actionID: String, target: String, prepare: String? = nil, confirm: Bool = false) throws -> ActionDef {
            var command: [String: Any] = ["dataSourceRef":target,"serializationGroup":"record.edit"]
            if let prepare { command["prepare"] = prepare }
            if confirm { command["confirm"] = "Apply?" }
            return try JSONDecoder().decode(ActionDef.self, from: JSONSerialization.data(withJSONObject:["id":actionID,"mutationCommand":command]))
        }
        let first = try footer("first",target:"writer",confirm:true)
        let other = try footer("other",target:"list")
        let cancelled = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:first) { _ in
            let blocked = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:other)
            XCTAssertEqual(blocked?.status,"group_busy")
            return false
        }
        XCTAssertEqual(cancelled?.status,"cancelled")
        let invalid = try footer("bad",target:"writer",prepare:"Edit.reject")
        let rejected = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:invalid)
        XCTAssertEqual(rejected?.status,"invalid_payload")
        await runtime.registerDataSourceLoader { request in
            await capture.record(request.dataSourceRef,request.input.parameters)
            throw URLError(.networkConnectionLost)
        }
        let unknown = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:first) { _ in true }
        XCTAssertEqual(unknown?.status,"indeterminate")
        let blocked = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:other)
        XCTAssertEqual(blocked?.status,"group_busy")
        let released = await runtime.resolveIndeterminateMutationCommand(windowID:id,command:try XCTUnwrap(first.footerCommand))
        XCTAssertTrue(released)
        await runtime.registerDataSourceLoader { request in
            await capture.record(request.dataSourceRef,request.input.parameters)
            return .init(rows:[])
        }
        let next = await runtime.activateDialogFooter(windowID:id,dialogID:"edit",sourceDataSourceRef:"draft",action:other)
        XCTAssertEqual(next?.status,"succeeded")
        let calls = await capture.calls
        XCTAssertEqual(calls.map(\.0),["writer","list"])
    }

    func testOpenAndCloseRunDeclaredLifecycleOnceAndReopenResetsTypedState() async throws {
        let raw = #"{"view":{"content":{}},"dataSource":{"draft":{}},"dialogs":[{"id":"record","dataSourceRef":"draft","on":[{"event":"onOpen","handler":"dataSource.setWindowFormData","parameters":[{"name":"done","in":"const","location":"false","codec":{"name":"boolean"}},{"name":"receipt","in":"const","location":"null","codec":{"name":"json"}}]},{"event":"onClose","handler":"fixture.closed"}]}]}"#
        let metadata = try JSONDecoder().decode(WindowMetadata.self,from:Data(raw.utf8))
        let runtime = ForgeRuntime(), calls = FooterWrites()
        let window = await runtime.openWindowInline(key:"edit",title:"Edit",metadata:metadata)
        await runtime.registerHandler("fixture.closed"){ _ in await calls.record("close",[:]); return .bool(true) }
        _ = await runtime.presentDialog(windowID:window.id,dialogID:"record")
        await runtime.setWindowFormValue(windowID:window.id,values:["done":.bool(true),"receipt":.number(17)],bumpPrefillRevision:false)
        _ = await runtime.presentDialog(windowID:window.id,dialogID:"record")
        let during = await runtime.windowFormJSONValue(windowID:window.id)
        XCTAssertEqual(during["done"],.bool(true))
        await runtime.closeDialogPublic(windowID:window.id,dialogID:"record")
        await runtime.closeDialogPublic(windowID:window.id,dialogID:"record")
        _ = await runtime.presentDialog(windowID:window.id,dialogID:"record")
        let reopened = await runtime.windowFormJSONValue(windowID:window.id)
        XCTAssertEqual(reopened["done"],.bool(false))
        XCTAssertEqual(reopened["receipt"],.null)
        let events = await calls.calls
        XCTAssertEqual(events.map(\.0),["close"])
    }

    func testDialogFetchPolicyPreservesExplicitAndContentOwnedDrafts() throws {
        for (source, expected) in [
            (#"{}"#, true), (#"{"fetchOnOpen":false}"#, false), (#"{"content":{"id":"draft","fetchData":false}}"#, false),
            (#"{"fetchOnOpen":true,"content":{"id":"draft","fetchData":false}}"#, true)
        ] {
            XCTAssertEqual(try JSONDecoder().decode(DialogDef.self,from:Data(source.utf8)).shouldFetchOnOpen, expected)
        }
    }

}

extension DialogFooterMutationTests {
    func testClosingCommandDismissesOnlyConfirmedOriginalPresentation() async throws {
        for mode in ["success","empty","refresh","failed","unknown","cancel","reopened","selection","keep"] {
            let (runtime,id,capture) = try await seeded()
            let raw: [String: Any] = [
                "id":"save", "close":mode != "keep", "mutationCommand":[
                    "dataSourceRef":"writer", "confirm":"Save?", "resultState":["saved":["0.id"]], "refresh":[["dataSourceRef":"list"]]
                ]
            ]
            let footer = try JSONDecoder().decode(ActionDef.self,from:JSONSerialization.data(withJSONObject:raw))
            await runtime.openDialog(windowID:id,dialogID:"editor",parameters:[:])
            await runtime.registerDataSourceLoader { request in
                await capture.record(request.dataSourceRef, request.input.parameters)
                if request.dataSourceRef == "writer" {
                    if mode == "failed" { throw NSError(domain:"writer",code:422) }
                    if mode == "unknown" { throw URLError(.timedOut) }
                    if mode == "empty" { return .init(rows:[]) }
                    if mode == "reopened" {
                        await runtime.closeDialogPublic(windowID:id,dialogID:"editor")
                        await runtime.openDialog(windowID:id,dialogID:"editor",parameters:[:])
                    }
                    if mode == "selection" {
                        await runtime.setDataSourceSelection(windowID:id,dataSourceRef:"draft",selected:["id":.number(17)])
                    }
                    return .init(rows:[["id":.number(7)]])
                }
                if mode == "refresh" { throw NSError(domain:"reader",code:500) }
                return .init(rows:[])
            }
            let result=await runtime.activateDialogFooter(windowID:id,dialogID:"editor",sourceDataSourceRef:"draft",action:footer,confirm:{_ in mode != "cancel"})
            let open=await runtime.dialogState(windowID:id,dialogID:"editor").open
            XCTAssertEqual(open,!["success","empty","refresh"].contains(mode),mode)
            let calls = await capture.calls
            XCTAssertEqual(calls.filter{$0.0=="writer"}.count,mode == "cancel" ? 0 : 1,mode)
            switch mode {
            case "success","keep": XCTAssertEqual(result?.status,"succeeded",mode)
            case "empty","refresh":
                XCTAssertEqual(result?.status,"succeeded",mode)
                XCTAssertEqual(result?.warnings.map(\.stage),[mode == "empty" ? "resultState" : "refresh"],mode)
            case "unknown": XCTAssertEqual(result?.status,"indeterminate",mode)
            case "failed": XCTAssertEqual(result?.status,"failed",mode)
            case "cancel": XCTAssertEqual(result?.status,"cancelled",mode)
            default: XCTAssertEqual(result?.status,"superseded",mode)
            }
        }
    }
}

extension DialogFooterMutationTests {
    func testReopenedAwaitResultOwnsItsWaiterWhenThePriorCommandCompletes() async throws {
        let document = #"{"view":{"content":{}},"dataSource":{"draft":{},"writer":{}},"dialogs":[{"id":"editor","dataSourceRef":"draft"}]}"#
        let metadata=try JSONDecoder().decode(WindowMetadata.self,from:Data(document.utf8))
        let runtime=ForgeRuntime(), id=await runtime.openWindowInline(key:"record",title:"Record",metadata:metadata).id
        let old=Task { await runtime.openDialogAwaitResult(windowID:id,dialogID:"editor",parameters:["name":.string("first")]) }
        func waitForPresentation(_ name: String) async -> UUID? {
            let updates = await runtime.dialogUpdates(windowID:id,dialogID:"editor")
            for await state in updates where state.open && state.args["name"] == .string(name) { return state.presentationID }
            return nil
        }
        let first = await waitForPresentation("first")
        let initialID = try XCTUnwrap(first)
        let replacement = Task { await runtime.openDialogAwaitResult(windowID:id,dialogID:"editor",parameters:["name":.string("second")]) }
        let second = await waitForPresentation("second")
        let newID = try XCTUnwrap(second)
        XCTAssertNotEqual(initialID,newID)
        // This is the dismissal path used when an admitted command settles.
        await runtime.closeDialog(windowID:id,dialogID:"editor",presentationID:initialID)
        let stillOpen = await runtime.dialogState(windowID:id,dialogID:"editor")
        XCTAssertTrue(stillOpen.open)
        XCTAssertEqual(stillOpen.presentationID,newID)
        await runtime.closeDialog(windowID:id,dialogID:"editor",presentationID:newID,payload:["choice":.number(2)])
        let firstResult = await old.value
        let secondResult = await replacement.value
        XCTAssertNil(firstResult)
        XCTAssertEqual(secondResult,["choice":.number(2)])
    }
}

extension DialogFooterMutationTests {
    func testNonclosingReceiptSettlesWindowStateAfterAnotherPresentationOpens() async throws {
        let data = #"{"view":{"content":{}},"dataSource":{"draft":{"autoFetch":false},"writer":{},"list":{"autoFetch":false}},"dialogs":[{"id":"editor","dataSourceRef":"draft","fetchOnOpen":false}]}"#
        let definition = try JSONDecoder().decode(WindowMetadata.self, from: Data(data.utf8))
        let json = #"{"id":"apply","mutationCommand":{"dataSourceRef":"writer","pendingState":{"busy":true},"successState":{"busy":false},"errorState":{"busy":false},"refresh":[{"dataSourceRef":"list","clearSelection":true}]}}"#
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(json.utf8))
        for rejected in [false, true] {
            let runtime = ForgeRuntime(), calls = FooterWrites()
            let window = await runtime.openWindowInline(key: "document", title: "Document", metadata: definition)
            let started = expectation(description: "Original write started")
            let release = AsyncStream<Void>.makeStream()
            await runtime.registerDataSourceLoader { request in
                await calls.record(request.dataSourceRef, request.input.parameters)
                if request.dataSourceRef == "writer" {
                    started.fulfill()
                    for await _ in release.stream { break }
                    if rejected { throw NSError(domain: "writer", code: 403) }
                }
                return ForgeRuntime.DataSourceFetchResult(rows: [["id": .number(2)]])
            }
            _ = await runtime.presentDialog(windowID: window.id, dialogID: "editor", parameters: ["id": .number(1)])
            let write = Task { await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "draft", action: action) }
            await fulfillment(of: [started], timeout: 4)
            await runtime.closeDialogPublic(windowID: window.id, dialogID: "editor")
            _ = await runtime.presentDialog(windowID: window.id, dialogID: "editor", parameters: ["id": .number(2)])
            let replacement = await runtime.dialogState(windowID: window.id, dialogID: "editor")
            let busy = await runtime.windowFormJSONValue(windowID: window.id)["busy"]
            XCTAssertEqual(busy, .bool(true))
            release.continuation.yield(())
            release.continuation.finish()
            let result = await write.value
            let state = await runtime.windowFormJSONValue(windowID: window.id)
            let present = await runtime.dialogState(windowID: window.id, dialogID: "editor")
            let refs = await calls.calls.map(\.0)
            XCTAssertEqual(result?.status, rejected ? "failed" : "succeeded")
            XCTAssertEqual(state["busy"], .bool(false))
            XCTAssertEqual(present.presentationID, replacement.presentationID)
            XCTAssertEqual(present.args["id"], .number(2))
            XCTAssertEqual(refs, rejected ? ["writer"] : ["writer", "list"])
        }
    }
}

extension DialogFooterMutationTests {
    private func formPatchWindow(subject: String = "owner") throws -> WindowMetadata {
        let json: [String: Any] = [
            "view": ["content": [:]], "dataSource": ["draft": [:], "writer": [:], "list": [:], "stage": [:], "undo": [:]],
            "dialogs": [["id": "editor", "dataSourceRef": "draft", "fetchOnOpen": false]],
            "authorizationSnapshot": ["principal": ["subject": subject, "roles": ["editor"]]]
        ]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testSuccessFormStateAppliesOnlyToTheUnchangedFieldsOfItsSubmittingDialog() async throws {
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"""
            {"id":"save","mutationCommand":{"dataSourceRef":"writer","successState":{"saved":true},
             "successFormState":{"code":"","count":0,"busy":false,"receipt":null,"detail":{"ids":[1,2]}},
             "refresh":[{"dataSourceRef":"list","bypassCache":true}]}}
            """#.utf8))
        let patch = try XCTUnwrap(action.footerCommand).successFormState
        // receipt is absent and detail is explicitly null in the submitted draft.
        let initial: [String: JSONValue] = ["code": .string("old"), "count": .number(3), "busy": .bool(true),
                                             "detail": .null, "note": .string("original")]
        for mode in ["success", "changed", "absentToNull", "nullToAbsent", "signalChanged", "conflictWithWarning", "reopened", "revoked", "rejected", "unknown"] {
            let runtime = ForgeRuntime(), calls = FooterWrites()
            let id = await runtime.openWindowInline(key: "records", title: "Records", metadata: try formPatchWindow()).id
            let params: [String: JSONValue] = ["id": .number(7)]
            _ = await runtime.presentDialog(windowID: id, dialogID: "editor", parameters: params)
            await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: initial)
            let started = expectation(description: "Started " + mode)
            let release = AsyncStream<Void>.makeStream()
            await runtime.registerDataSourceLoader { req in
                let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
                await calls.record(req.dataSourceRef, form)
                if req.dataSourceRef == "writer" {
                    started.fulfill()
                    for await _ in release.stream { break }
                    if mode == "rejected" { throw NSError(domain: "Forge.DataSource.HTTP", code: 403) }
                    if mode == "unknown" { throw URLError(.timedOut) }
                }
                if req.dataSourceRef == "list", mode == "conflictWithWarning" { throw NSError(domain: "reader", code: 503) }
                return .init(rows: [])
            }
            let submit = Task { await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action) }
            await fulfillment(of: [started], timeout: 4)
            var current = initial
            current["note"] = .string("unrelated edit")
            switch mode {
            case "changed", "conflictWithWarning": current["code"] = .string("new edit")
            case "absentToNull": current["receipt"] = .null
            case "nullToAbsent": current.removeValue(forKey: "detail")
            case "reopened":
                let first = await runtime.dialogState(windowID: id, dialogID: "editor")
                await runtime.closeDialogPublic(windowID: id, dialogID: "editor")
                _ = await runtime.presentDialog(windowID: id, dialogID: "editor", parameters: params)
                let second = await runtime.dialogState(windowID: id, dialogID: "editor")
                XCTAssertNotEqual(first.presentationID, second.presentationID)
            case "revoked":
                let signal = await runtime.signals.metadata(windowID: id)
                await signal.set(try formPatchWindow(subject: "replacement"))
            default: break
            }
            await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: current)
            if mode == "signalChanged" {
                let source = WindowIdentity(windowID: id).dataSourceID(ref: "draft")
                let signal = await runtime.signals.form(dataSourceID: source)
                await signal.set(current.merging(["code": .string("visible edit")]) { _, edit in edit })
            }
            release.continuation.yield(())
            release.continuation.finish()
            let result = await submit.value
            let expected = mode == "success" ? current.merging(patch) { _, terminal in terminal } : current
            let visibleExpected = mode == "signalChanged" ? current.merging(["code": .string("visible edit")]) { _, edit in edit } : expected
            let visible = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            let stored = await runtime.formJSONValue(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(visible, visibleExpected, mode)
            XCTAssertEqual(stored, expected, mode)
            let events = await calls.calls
            let global = await runtime.windowFormJSONValue(windowID: id)
            switch mode {
            case "revoked", "rejected", "unknown":
                XCTAssertEqual(result?.status, ["revoked": "superseded", "rejected": "failed", "unknown": "indeterminate"][mode], mode)
                XCTAssertNil(global["saved"], mode)
                XCTAssertEqual(events.map(\.0), ["writer"], mode)
            default:
                XCTAssertEqual(result?.status, "succeeded", mode)
                XCTAssertEqual(global["saved"], .bool(true), mode)
                let state = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
                let expectedMessage: String
                switch mode {
                case "conflictWithWarning": expectedMessage = "Saved. Some related data could not be refreshed."
                case "changed", "absentToNull", "nullToAbsent", "signalChanged": expectedMessage = "Saved the submitted version. Your newer changes are still in the form."
                default: expectedMessage = "Completed"
                }
                XCTAssertEqual(state.message, expectedMessage, mode)
                XCTAssertEqual(events.map(\.0), ["writer", "list"], mode)
                XCTAssertEqual(events.last?.1, visibleExpected, "The owner refresh must see the settled form: " + mode)
            }
        }
    }

    func testSuccessFormStateRejectsInvalidMetadataAndRequiresALiveDialog() async throws {
        let runtime = ForgeRuntime(), calls = FooterWrites()
        let id = await runtime.openWindowInline(key: "records", title: "Records", metadata: try formPatchWindow()).id
        await runtime.registerDataSourceLoader { request in
            await calls.record(request.dataSourceRef, request.input.parameters)
            return .init(rows: [])
        }
        func footer(_ spec: [String: Any]) throws -> ActionDef {
            let json: [String: Any] = ["id": "apply", "mutationCommand": ["dataSourceRef": "writer"].merging(spec) { _, next in next }]
            return try JSONDecoder().decode(ActionDef.self, from: JSONSerialization.data(withJSONObject: json))
        }
        let active = try footer(["successFormState": ["note": ""]])
        let closed = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: active)
        XCTAssertEqual(closed?.status, "invalid_payload")
        let unscoped = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: try XCTUnwrap(active.footerCommand))
        XCTAssertEqual(unscoped.status, "invalid_payload")

        _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
        for spec: [String: Any] in [
            ["successFormState": ["__proto__": 1]], ["successFormState": ["nested.field": 1]],
            ["clearFormFields": ["file"], "successFormState": ["file": ""]],
            ["before": [["command": ["commandId": "stage", "dataSourceRef": "writer", "successFormState": ["file": ""]]]]],
            ["before": [["command": ["commandId": "stage", "dataSourceRef": "writer"],
                         "cleanup": ["commandId": "undo", "dataSourceRef": "writer", "successFormState": ["file": ""]]]]]
        ] {
            let result = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: try footer(spec))
            XCTAssertEqual(result?.status, "invalid_payload", String(describing: spec))
        }
        let missingForm = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "missing", action: active)
        XCTAssertEqual(missingForm?.status, "invalid_payload")
        let avoided = await calls.calls
        XCTAssertTrue(avoided.isEmpty)
        await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("temp"), "note": .string("pending")])
        let combined = try footer(["clearFormFields": ["file"], "successFormState": ["note": "done"]])
        let applied = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: combined)
        let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(applied?.status, "succeeded")
        XCTAssertEqual(form, ["file": .null, "note": .string("done")])
        let empty = try footer(["successFormState": [:]])
        let allowed = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: try XCTUnwrap(empty.footerCommand))
        XCTAssertEqual(allowed.status, "succeeded")
    }
}

extension DialogFooterMutationTests {
    private func receiptPatchWindow(confirm: Bool = false, subject: String = "user", recovery: Bool = false) throws -> WindowMetadata {
        var command: [String: Any] = [
            "commandId": "stage", "dataSourceRef": "writer", "prepare": "stage",
            "receiptWhen": ["source": "collection", "field": "0.status", "equals": "accepted"],
            "rejectedWhen": ["source": "collection", "field": "0.status", "equals": "rejected"],
            "settledFormPatch": "receive", "settledFormPatchSource": "receipt",
            "settledFormPatchFields": ["file", "url"], "confirm": confirm ? "Stage?" : "",
            "reviewedScope": [["parameter": "owner", "source": "windowForm", "field": "owner"]]
        ]
        if recovery {
            command["invocationParameter"] = "RequestId"
            command["recovery"] = ["dataSourceRef": "session", "parameter": "RequestId"]
        }
        let json: [String: Any] = [
            "view": ["content": [:]], "dataSource": ["draft": [:], "writer": [:], "session": [:]],
            "authorizationSnapshot": ["principal": ["subject": subject]],
            "dialogs": [["id": "editor", "fetchOnOpen": false, "dataSourceRef": "draft",
                        "content": ["containers": [["dataSourceRef": "draft", "mutationCommand": command]]]]],
            "actions": ["code": #"""
                ({
                  stage: ({context}) => ({file: context.signals.form.peek().file}),
                  receive: ({context, result}) => {
                    if (result.status !== 'succeeded' || result.commandId !== 'stage' || result.readbackRows.length ||
                        !Object.isFrozen(result.writerRecords) || !Object.isFrozen(result.writerRecords[0]))
                      throw Error('Unexpected result');
                    const row = result.writerRecords[0];
                    if (row.writeContext) context.signals.form.value = {};
                    if (!row.proof) throw Error('Receipt proof is missing.\nSecondary detail.');
                    return {url: row.url, proof: row.proof, file: null};
                  }
                })
                """#]
        ]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func receiptPatchSetup(confirm: Bool = false, recovery: Bool = false) async throws -> (ForgeRuntime, String, UUID, MutationCommandDef) {
        let runtime = ForgeRuntime(), metadata = try receiptPatchWindow(confirm: confirm, recovery: recovery)
        let id = await runtime.openWindowInline(key: "files", title: "Files", metadata: metadata).id
        let command = try XCTUnwrap(metadata.dialogs.first?.content?.containers.first?.mutationCommand)
        await runtime.setWindowFormValue(windowID: id, values: ["owner": .string("original")], bumpPrefillRevision: false)
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor", parameters: ["owner": .string("original")])
        let state = await runtime.dialogState(windowID: id, dialogID: "editor")
        return (runtime, id, try XCTUnwrap(state.presentationID), command)
    }

    func testRecoveryReadsTheOriginalCorrelationAndKeepsTheWriteGuardUntilConfirmation() async throws {
        let (runtime, id, presentation, command) = try await receiptPatchSetup(recovery: true)
        let calls = FooterWrites()
        await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("pending")])
        await runtime.registerDataSourceLoader { request in
            await calls.record(request.dataSourceRef, request.input.parameters)
            let count = await calls.calls.count
            if count < 3 { return .init(rows: [["status": .string("working")]]) }
            XCTAssertTrue(request.bypassCache)
            return .init(rows: [["status": .string("accepted"), "url": .string("/item"), "proof": .string("proof")]])
        }
        let unknown = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft",
            command: command, dialogID: "editor", dialogPresentationID: presentation)
        XCTAssertEqual(unknown.status, "indeterminate")
        let pending = await runtime.mutationCommandState(windowID: id, command: command)
        XCTAssertEqual(pending.recoveryAvailable, true)
        XCTAssertTrue(pending.guarded)
        let wrong = await runtime.checkMutationOutcome(windowID: id, source: "draft", command: command,
            invocationId: "other", presentationID: presentation)
        XCTAssertEqual(wrong.status, "suppressed")
        let waiting = await runtime.checkMutationOutcome(windowID: id, source: "draft", command: command,
            invocationId: unknown.invocationId, presentationID: presentation)
        XCTAssertEqual(waiting.status, "indeterminate")
        let recovered = await runtime.checkMutationOutcome(windowID: id, source: "draft", command: command,
            invocationId: unknown.invocationId, presentationID: presentation)
        XCTAssertEqual(recovered.status, "succeeded")
        let attempts = await calls.calls
        XCTAssertEqual(attempts.map(\.0), ["writer", "session", "session"])
        XCTAssertEqual(attempts[0].1["RequestId"], .string(unknown.invocationId))
        XCTAssertEqual(attempts[1].1, ["RequestId": .string(unknown.invocationId)])
        XCTAssertEqual(attempts[1].1, attempts[2].1)
        let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(form, ["file": .null, "url": .string("/item"), "proof": .string("proof")])
    }

    func testReceiptSettlementUsesEachAcknowledgedInvocationOnTheOriginalDraft() async throws {
        let (runtime, id, presentation, command) = try await receiptPatchSetup()
        let calls = FooterWrites()
        await runtime.registerDataSourceLoader { request in
            let file = request.input.parameters["file"]?.stringValue ?? "missing"
            await calls.record(request.dataSourceRef, request.input.parameters)
            return .init(rows: [["status": .string("accepted"), "url": .string("/items/" + file), "proof": .string("proof-" + file)]])
        }
        for name in ["first", "second"] {
            let revision = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
            _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: revision, dialog: ("editor", presentation)) { .string(name) }
            let result = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft",
                command: command, dialogID: "editor", dialogPresentationID: presentation)
            XCTAssertEqual(result.status, "succeeded", result.error ?? "")
            XCTAssertTrue(result.warnings.isEmpty)
            XCTAssertNil(result.readbackRows)
            let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(form, ["file": .null, "url": .string("/items/" + name), "proof": .string("proof-" + name)])
            let stored = await runtime.formJSONValue(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(stored, form)
            let dialog = await runtime.dialogState(windowID: id, dialogID: "editor")
            XCTAssertEqual(dialog.presentationID, presentation)
        }
        let refs = await calls.calls.map(\.0)
        XCTAssertEqual(refs, ["writer", "writer"])
    }

    func testReceiptSettlementReportsOnlyAnAuthoredWarningAndRetainsTheSubmittedFile() async throws {
        for writeContext in [false, true] {
            let (runtime, id, presentation, command) = try await receiptPatchSetup()
            let calls = FooterWrites()
            await runtime.registerDataSourceLoader { request in
                await calls.record(request.dataSourceRef, request.input.parameters)
                if request.input.parameters["file"] == .string("first") {
                    return .init(rows: [["status": .string("accepted"), "url": .string("/first"), "proof": .string("original")]])
                }
                return .init(rows: [["status": .string("accepted"), "url": .string("/second"), "writeContext": .bool(writeContext)]])
            }
            for name in ["first", "second"] {
                let revision = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
                _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: revision,
                    dialog: ("editor", presentation)) { .string(name) }
                let result = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: command,
                    dialogID: "editor", dialogPresentationID: presentation)
                XCTAssertTrue(result.accepted)
                XCTAssertEqual(result.status, "succeeded")
                XCTAssertNil(result.error)
                let state = await runtime.mutationCommandState(windowID: id, command: command)
                XCTAssertEqual(state.writerStatus, .succeeded)
                XCTAssertEqual(state.warnings, result.warnings)
                if name == "first" {
                    XCTAssertTrue(result.warnings.isEmpty)
                    XCTAssertEqual(state.syncStatus, .succeeded)
                } else {
                    let message = writeContext ? "Saved. Some related data could not be refreshed." : "Receipt proof is missing."
                    XCTAssertEqual(state.message, message)
                    XCTAssertEqual(state.syncStatus, .partialFailure)
                    let warning = writeContext ? "The settlement action receive could not update the form." : message
                    XCTAssertEqual(result.warnings, [.init(stage: "settledFormPatch", dataSourceRef: "draft", message: warning)])
                }
            }
            let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            let stored = await runtime.formJSONValue(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(form, ["file": .string("second"), "url": .string("/first"), "proof": .string("original")])
            XCTAssertEqual(stored, form)
            let requests = await calls.calls
            XCTAssertEqual(requests.map(\.0), ["writer", "writer"])
            XCTAssertEqual(requests.map { $0.1["file"] }, [.string("first"), .string("second")])
        }
    }

    func testReceiptSettlementProjectionKeepsTheAuthoredErrorTyped() {
        let code = #"({receive:()=>{throw Error('Receipt proof is missing.\nSecondary detail.');}})"#
        XCTAssertThrowsError(try UIActionProjection.invoke(code: code, function: "receive", namespace: nil,
            source: "draft", snapshots: [:], windowForm: [:], props: [:], selectionPreparation: true,
            requirePlainPatch: true, readOnlyResult: true)) { error in
            XCTAssertEqual((error as? ReceiptSettlementActionError)?.message, "Receipt proof is missing.")
        }
        XCTAssertThrowsError(try UIActionProjection.invoke(code: code, function: "receive", namespace: nil,
            source: "draft", snapshots: [:], windowForm: [:], props: [:], selectionPreparation: true,
            requirePlainPatch: true)) { error in
            guard case .exception = error as? ActionHookRuntimeError else { return XCTFail("Expected an action hook exception") }
        }
    }

    func testReceiptSettlementPreservesDraftWhenTheAcknowledgementCannotApply() async throws {
        for mode in ["replacement", "file-reading", "same-file", "edited", "actor", "scope", "selection", "rejected", "unknown"] {
            let (runtime, id, presentation, command) = try await receiptPatchSetup()
            let initial: [String: JSONValue] = ["file": .string("pending"), "url": .string("/before")]
            await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: initial)
            let replacementMetadata = try receiptPatchWindow(subject: "other")
            await runtime.registerDataSourceLoader { request in
                XCTAssertEqual(request.dataSourceRef, "writer")
                switch mode {
                case "replacement":
                    _ = await runtime.presentDialog(windowID: id, dialogID: "editor", parameters: ["owner": .string("original")])
                    await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("replacement")])
                case "file-reading":
                    _ = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
                case "same-file":
                    let revision = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
                    _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: revision, dialog: ("editor", presentation)) { .string("pending") }
                case "edited":
                    await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("pending"), "url": .null])
                case "actor":
                    _ = await runtime.updateWindowInline(id: id, title: "Files", metadata: replacementMetadata)
                case "scope":
                    await runtime.setWindowFormValue(windowID: id, values: ["owner": .string("other")], bumpPrefillRevision: false)
                case "selection":
                    await runtime.setDataSourceSelection(windowID: id, dataSourceRef: "draft", selected: initial.merging(["key": .number(2)]) { _, new in new })
                case "rejected": return .init(rows: [["status": .string("rejected")]])
                case "unknown": return .init(rows: [["status": .string("unknown")]])
                default: break
                }
                return .init(rows: [["status": .string("accepted"), "url": .string("/receipt"), "proof": .string("received")]])
            }
            let result = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft",
                command: command, dialogID: "editor", dialogPresentationID: presentation)
            XCTAssertTrue(result.accepted, mode)
            let expectedStatus: String
            switch mode {
            case "rejected": expectedStatus = "failed"
            case "unknown": expectedStatus = "indeterminate"
            case "replacement", "actor", "scope", "selection": expectedStatus = "superseded"
            default: expectedStatus = "succeeded"
            }
            XCTAssertEqual(result.status, expectedStatus, mode)
            var expected = initial
            if mode == "edited" { expected["url"] = .null }
            if mode == "replacement" { expected = ["file": .string("replacement")] }
            if mode == "selection" { expected["key"] = .number(2) }
            let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(form, expected, mode)
            let stored = await runtime.formJSONValue(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(stored, expected, mode)
        }
    }

    func testReceiptSettlementDoesNotDispatchFromAChangedDraftOrRemovedPresentation() async throws {
        let (runtime, id, presentation, command) = try await receiptPatchSetup(confirm: true)
        let calls = FooterWrites()
        await runtime.registerDataSourceLoader { request in
            await calls.record(request.dataSourceRef, request.input.parameters)
            return .init()
        }
        await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("pending")])
        let changed = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: command,
            dialogID: "editor", dialogPresentationID: presentation, confirm: { _ in
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": .string("replacement")])
                return true
            })
        XCTAssertEqual(changed.status, "invalid_payload")
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor", parameters: ["owner": .string("original")])
        let removed = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft", command: command,
            dialogID: "editor", dialogPresentationID: presentation, confirm: { _ in
                XCTFail("A retired presentation reached confirmation")
                return true
            })
        XCTAssertEqual(removed.status, "invalid_payload")
        let refs = await calls.calls.map(\.0)
        XCTAssertTrue(refs.isEmpty)
    }

    func testReceiptSettlementRejectsIncompatibleMetadataBeforeDispatch() async throws {
        let defaultCommand = MutationCommandDef(dataSourceRef: "writer", settledFormPatchSource: "", settledFormPatchFields: [])
        XCTAssertNil(defaultCommand.settledFormPatchValidationError)
        let (runtime, id, presentation, command) = try await receiptPatchSetup()
        let calls = FooterWrites()
        await runtime.registerDataSourceLoader { request in
            await calls.record(request.dataSourceRef, request.input.parameters)
            return .init()
        }
        let spec = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(command)) as? [String: Any])
        let invalid: [[String: Any]] = [
            ["receiptWhen": NSNull(), "rejectedWhen": NSNull()],
            ["settledFormPatchSource": "unsupported"],
            ["settledFormPatch": " Editor.settle "],
            ["settledFormPatchFields": ["file", "file"]],
            ["settledFormPatchFields": ["nested.file"]],
            ["group": [["command": ["commandId": "member", "dataSourceRef": "writer"]]]],
            ["reconcile": ["mode": "refetch", "dataSourceRef": "draft", "verify": ["idsParameter": "ids", "scope": []]]]
        ]
        for overrides in invalid {
            let data = try JSONSerialization.data(withJSONObject: spec.merging(overrides) { _, new in new })
            let invalidCommand = try JSONDecoder().decode(MutationCommandDef.self, from: data)
            let result = await runtime.executeMutationCommand(windowID: id, sourceDataSourceRef: "draft",
                command: invalidCommand, dialogID: "editor", dialogPresentationID: presentation)
            XCTAssertEqual(result.status, "invalid_payload")
        }
        let refs = await calls.calls.map(\.0)
        XCTAssertTrue(refs.isEmpty)
    }

    func testReplacementFileIntentsAtSaveReceipt() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".csv")
        try Data("key,value".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let original = try await NativeWidgetView.readFile(url)
        XCTAssertEqual(original.objectValue?["data"], .string(Data("key,value".utf8).base64EncodedString()))
        for mode in ["pending", "same", "failed", "clear", "unrelated", "cancelled", "cleanupField"] {
            let runtime = ForgeRuntime(), calls = FooterWrites()
            let id = await runtime.openWindowInline(key: "files", title: "Files", metadata: try formPatchWindow()).id
            _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
            let state = await runtime.dialogState(windowID: id, dialogID: "editor")
            let dialog = ("editor", try XCTUnwrap(state.presentationID))
            let field = mode == "cleanupField" ? "attachment" : mode == "unrelated" ? "another" : "file"
            let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"""
                {"mutationCommand":{"dataSourceRef":"writer","successFormState":{"file":null,"done":true},
                 "clearFormFields":["attachment"],"refresh":[{"dataSourceRef":"list"}]}}
                """#.utf8))
            await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["file": original, "attachment": original, "note": .string("untouched")])
            let sent = expectation(description: "writer"), response = AsyncStream<Void>.makeStream()
            await runtime.registerDataSourceLoader { request in
                await calls.record(request.dataSourceRef, request.input.parameters)
                if request.dataSourceRef == "writer" { sent.fulfill(); for await _ in response.stream { break } }
                return .init()
            }
            let submission = Task { await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action) }
            await fulfillment(of: [sent], timeout: 4)
            // Cancelling the system picker never enters the accepted-URL callback.
            let readGate = AsyncStream<Void>.makeStream()
            var reading: Task<JSONValue?, Error>?
            if mode != "cancelled" {
                let revision = runtime.beginFormFile(windowID: id, source: "draft", field: field, presentation: dialog.1)
                reading = Task {
                    try await runtime.editFormFile(windowID: id, source: "draft", field: field, revision: revision, dialog: dialog) {
                        if mode == "pending" { for await _ in readGate.stream { break } }
                        if mode == "failed" { throw CocoaError(.fileReadCorruptFile) }
                        return try await NativeWidgetView.readFile(mode == "clear" ? nil : url)
                    }
                }
                if mode != "pending" { _ = await reading?.result }
            }
            response.continuation.yield(()); response.continuation.finish()
            let result = await submission.value, form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            XCTAssertEqual(result?.status, "succeeded", mode)
            let refs = await calls.calls.map(\.0)
            XCTAssertEqual(refs, ["writer", "list"], mode)
            let conflict = ["pending","same","failed","clear","cleanupField"].contains(mode)
            XCTAssertEqual(form["done"], conflict ? nil : .bool(true), mode)
            XCTAssertEqual(form["file"], conflict && mode != "clear" ? original : .null, mode)
            XCTAssertEqual(form["attachment"], mode == "cleanupField" ? original : .null, mode)
            XCTAssertEqual(form["note"], .string("untouched"), mode)
            let status = await runtime.mutationCommandState(windowID: id, command: try XCTUnwrap(action.footerCommand))
            if conflict { XCTAssertEqual(status.message, "Saved the submitted version. Your newer changes are still in the form.", mode) }
            readGate.continuation.yield(()); readGate.continuation.finish()
            _ = await reading?.result
        }
    }

    func testFileChoiceBeforeDispatchAndSupersededReads() async throws {
        let runtime = ForgeRuntime(), calls = FooterWrites()
        let id = await runtime.openWindowInline(key: "files", title: "Files", metadata: try formPatchWindow()).id
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
        let presentation = await runtime.dialogState(windowID: id, dialogID: "editor").presentationID
        let dialog = ("editor", try XCTUnwrap(presentation))
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"{"mutationCommand":{"dataSourceRef":"writer","confirm":"Continue?","successFormState":{"file":null}}}"#.utf8))
        await runtime.registerDataSourceLoader { q in await calls.record(q.dataSourceRef, q.input.parameters); return .init() }
        let first = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
        let blocked = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action, confirm: { _ in XCTFail("pending file reached confirmation"); return true })
        XCTAssertEqual(blocked?.status, "invalid_payload")
        let second = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
        let latest = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: second, dialog: dialog) { .string("new") }
        let stale = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: first, dialog: dialog) { .string("old") }
        XCTAssertEqual(latest, .string("new")); XCTAssertNil(stale)
        let changed = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action, confirm: { _ in
            let clear = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
            _ = try? await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: clear, dialog: dialog) { .null }
            return true
        })
        XCTAssertEqual(changed?.status, "invalid_payload")
        let beforeRetry = await calls.calls.count; XCTAssertEqual(beforeRetry, 0)
        let failed = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
        do {
            _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: failed, dialog: dialog) { throw CocoaError(.fileReadCorruptFile) }
            XCTFail("the file error was lost")
        } catch {}
        let retry = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action, confirm: { _ in true })
        XCTAssertEqual(retry?.status, "succeeded")
        let old = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
        await runtime.closeDialogPublic(windowID: id, dialogID: "editor")
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
        let reopened = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action, confirm: { _ in true })
        XCTAssertEqual(reopened?.status, "succeeded")
        let late = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: old, dialog: dialog) { .string("old") }
        XCTAssertNil(late)
    }
}

extension DialogFooterMutationTests {
    func testOrderedFileSaveCleansUpTheConfirmedStepWhenSelectionChanges() async throws {
        let runtime = ForgeRuntime(), calls = FooterWrites()
        let id = await runtime.openWindowInline(key: "files", title: "Files", metadata: try formPatchWindow()).id
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
        let presentation = await runtime.dialogState(windowID: id, dialogID: "editor").presentationID
        let dialog = ("editor", try XCTUnwrap(presentation))
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"""
        {"mutationCommand":{"commandId":"save","dataSourceRef":"writer","clearFormFields":["file"],
         "before":[{"command":{"commandId":"stage","dataSourceRef":"stage"},"cleanup":{"commandId":"undo","dataSourceRef":"undo"}}]}}
        """#.utf8))
        await runtime.registerDataSourceLoader { q in
            await calls.record(q.dataSourceRef, q.input.parameters)
            if q.dataSourceRef == "stage" {
                let second = runtime.beginFormFile(windowID: id, source: "draft", field: "file", presentation: presentation)
                _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "file", revision: second, dialog: dialog) { .string("replacement") }
            }
            return .init(rows: [[:]])
        }
        let result = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action)
        XCTAssertEqual(result?.status, "invalid_payload")
        let refs = await calls.calls.map(\.0), form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(refs, ["stage", "undo"]); XCTAssertEqual(form["file"], .string("replacement"))
    }

    func testFileReadsOnSiblingPathsProtectTheirTopLevelPatchAndBothComplete() async throws {
        let runtime = ForgeRuntime(), id = await runtime.openWindowInline(key: "files", title: "Files", metadata: try formPatchWindow()).id
        _ = await runtime.presentDialog(windowID: id, dialogID: "editor")
        let presentation = await runtime.dialogState(windowID: id, dialogID: "editor").presentationID
        let dialog = ("editor", try XCTUnwrap(presentation))
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"{"mutationCommand":{"dataSourceRef":"writer","successFormState":{"files":null}}}"#.utf8))
        let a = runtime.beginFormFile(windowID: id, source: "draft", field: "files.first", presentation: presentation)
        let b = runtime.beginFormFile(windowID: id, source: "draft", field: "files.second", presentation: presentation)
        _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "files.second", revision: b, dialog: dialog) { .number(2) }
        let blocked = await runtime.activateDialogFooter(windowID: id, dialogID: "editor", sourceDataSourceRef: "draft", action: action)
        XCTAssertEqual(blocked?.status, "invalid_payload")
        _ = try await runtime.editFormFile(windowID: id, source: "draft", field: "files.first", revision: a, dialog: dialog) { .number(1) }
        let form = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        XCTAssertEqual(form["files"], .object(["first": .number(1), "second": .number(2)]))
    }

    @MainActor
    func testNativeFileBindingPublishesOnceAfterReadingAndOnceForAnExplicitClear() async throws {
        let runtime = ForgeRuntime(), changes = FooterWrites()
        let id = await runtime.openWindowInline(key: "files", title: "Files", metadata: try formPatchWindow()).id
        let window = await runtime.windowContext(id: id)
        let container = try JSONDecoder().decode(ContainerDef.self, from: Data(#"{"dataSourceRef":"draft"}"#.utf8))
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(#"{"id":"choose","dataField":"file","type":"file","on":[{"event":"onValueChange","handler":"fixture.changed"}]}"#.utf8))
        await runtime.registerHandler("fixture.changed") { args in
            await changes.record("change", args.args); return .bool(true)
        }
        let menu = MenuListRenderer(runtime: runtime, window: window, container: container, items: [item])
        let chooser = try XCTUnwrap(menu.formFileChoice(for: item))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
        try Data("abc".utf8).write(to: url); defer { try? FileManager.default.removeItem(at: url) }
        let first = chooser.begin()
        let before = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft"), beforeCalls = await changes.calls.count
        XCTAssertNil(before["file"]); XCTAssertEqual(beforeCalls, 0)
        try await chooser.apply(url, first)
        let selected = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
        let expected = try await NativeWidgetView.readFile(url)
        XCTAssertEqual(selected["file"], expected)
        try await chooser.apply(nil, chooser.begin())
        let cleared = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft"), events = await changes.calls
        XCTAssertEqual(cleared["file"], .null)
        XCTAssertEqual(events.map { $0.1["value"] }, [expected, .null])
    }
}
