import XCTest
@testable import ForgeIOSRuntime

private actor VerificationTransport {
    var requests: [ForgeRuntime.DataSourceFetchRequest] = []
    var responses: [[String: JSONValue]] = []
    private var hold = false
    private var waiter: CheckedContinuation<Void, Never>?

    func configure(_ responses: [[String: JSONValue]], hold: Bool = false) {
        self.responses = responses
        self.hold = hold
    }

    func load(_ request: ForgeRuntime.DataSourceFetchRequest) async -> ForgeRuntime.DataSourceFetchResult {
        requests.append(request)
        if request.dataSourceRef == "writer" { return .init(rows: [["id": .number(24)]]) }
        if request.dataSourceRef == "edit" {
            let row: [String: JSONValue] = ["id": .string("24"), "url": .string("edited"), "eligible": .bool(true)]
            return .init(rows: [row], form: row)
        }
        if hold { await withCheckedContinuation { waiter = $0 } }
        return .init(rows: [responses.removeFirst()])
    }

    func release() {
        hold = false
        waiter?.resume()
        waiter = nil
    }
}

final class FieldVerificationRuntimeTests: XCTestCase {
    // Independent fixture using the public descriptor, authoring, dialog and mutation contracts.
    private let code = #"""
    ({
      prepare: ({context}) => {
        const draft=context.Context('create').signals.form;
        draft.value={...draft.peek(),eligible:true};
        return true;
      },
      request: ({form}) => form.requests ?? (form.eligible ? {mode:'remote',url:form.url.trim(),fallback:''} : null),
      result: ({response}) => response[0],
      changed: ({context}) => {
        const status=context.signals.windowForm.peek().createdStatus;
        context.handlers.dataSource.setWindowFormField({field:'changed',value:status});
      },
      invalidate: ({context}) => context.handlers.window.invalidateConfiguredField({context,key:'create'}),
      validate: ({context,form}) => context.handlers.window.validateConfiguredField({context,key:'edit',values:form}),
      write: ({context}) => {
        const key=context.identity.dataSourceRef;
        const form=context.signals.form.peek();
        if(key==='create') {
          const error=context.handlers.window.validateConfiguredField({context,key,values:form.projectedRequests ? {...form,requests:form.projectedRequests} : form});
          if(error)throw Error(error);
        }
        const fallback=key==='edit'
          ? context.handlers.window.outputConfiguredField({context,key,record:Number(form.id),source:form.url.trim()})
          : form.fallback;
        return {entry:{id:Number(form.id), url:form.url.trim(), fallback}};
      }
    })
    """#

    private func metadata(subject: String = "one", role: String = "editor", URI: String = "/verify", expiry: String = "first", group: Bool = false, reuseVerified: Bool = false) throws -> WindowMetadata {
        func descriptor(_ form: String, _ state: String) -> [String: Any] {
            var value: [String: Any] = ["form":form,"reader":"proof","request":"Edit.request","result":"Edit.result",
                "state":state,"dialog":"warning","parameter":"request","record":"id","identity":["mode","url"],
                "resultField":"fallback","retryBy":"mode","retries":["remote":3],"delay":1,"loadWhen":["eligible"],
                "messages":["pending":"Checking","failed":"Unavailable","invalid":"Invalid","confirm":"Review","required":"Verify"]]
            if form == "create" {
                value["prepare"] = "Edit.prepare"
                value["changed"] = "Edit.changed"
            } else { value["outputSource"] = "url" }
            if group && form == "create" {
                value["multipleRequests"] = true
                value.removeValue(forKey: "resultField")
                value["identity"] = ["mode", "url", "xml"]
            }
            if reuseVerified { value["reuseVerified"] = true }
            return value
        }
        let raw: [String: Any] = [
            "namespace":"Edit","actions":["code":code],
            "authorizationSnapshot":["principal":["subject":subject,"roles":[role]],"expiresAt":expiry],
            "resourceModels":["fieldVerification":["schemaRef":"fieldVerification","fields":[
                "create":["default":descriptor("create","created")],"edit":["default":descriptor("edit","edited")]]]],
            "dataSource":["create":[:],"edit":["on":[["event":"onSuccess","handler":"window.loadConfiguredField","args":["edit"]]]],
                "proof":["uri":URI,"method":"POST"],"writer":[:],"review":[:]],
            "dialogs":[["id":"warning","dataSourceRef":"review","fetchOnOpen":false,"actions":[
                ["id":"cancel","label":"Cancel","close":true],["id":"continue","label":"Continue",
                    "disabledWhen":["not":["source":"selection","field":"selected.acknowledged","equals":true]],
                    "on":[["event":"onClick","handler":"dialog.commit"]]]]],
                ["id":"editor","dataSourceRef":"create","fetchOnOpen":false,"actions":[["id":"save","label":"Save",
                    "mutationCommand":["dataSourceRef":"writer","prepare":"Edit.write",
                        "validateWhen":["source":"authorization","field":"principal.roles","contains":"editor"]]]]]]
        ]
        return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    private func waitFor(_ predicate: () async -> Bool) async throws {
        let limit = ContinuousClock.now + .seconds(3)
        while !(await predicate()) {
            if ContinuousClock.now >= limit { throw NSError(domain: "FieldVerificationTest", code: 1) }
            try await Task.sleep(for: .milliseconds(5))
        }
    }

    private func seeded(group: Bool = false, reuseVerified: Bool = false) async throws -> (ForgeRuntime, ForgeRuntime.WindowState, VerificationTransport, WindowMetadata) {
        let runtime = ForgeRuntime()
        let metadata = try metadata(group: group, reuseVerified: reuseVerified)
        let window = await runtime.openWindowInline(key: "example", title: "Example", metadata: metadata)
        let transport = VerificationTransport()
        await runtime.registerDataSourceLoader { await transport.load($0) }
        return (runtime, window, transport, metadata)
    }

    private func fieldControl(key: String) throws -> ItemDef {
        let raw: [String: Any] = ["id":"address","type":"text","dataField":"url","on":[
            ["event":"onBlur","handler":"window.verifyConfiguredField","args":[key]]]]
        return try JSONDecoder().decode(ItemDef.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    func testCreateControlBlurCoalescesAndWritesFalseAfterWarningFooterAcknowledges() async throws {
        let (runtime, window, transport, original) = try await seeded()
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "create")
        let save = try XCTUnwrap(original.dialogs.last?.actions.first)
        let review = try XCTUnwrap(original.dialogs.first?.actions.last)
        let control = try fieldControl(key: "create")
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: "create", values: ["id":.number(24),"url":.string("  new  ")])
        await transport.configure([
            ["accept":.bool(false),"status":.string("warning")],
            ["accept":.bool(true),"status":.string("warning"),"confirmationRequired":.bool(true),
                "warnings":.array([.string("Read this")]),"fieldValue":.bool(false)]
        ], hold: true)
        let first = Task { await runtime.executeControlBlur(control, context: context) }
        try await waitFor { await transport.requests.count == 1 }
        let second = Task { await runtime.executeControlBlur(control, context: context) }
        try await waitFor { await runtime.windowFormJSONValue(windowID: window.id)["changed"] == .string("pending") }
        let pending = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(pending?.status, "invalid_payload")
        _ = await runtime.updateWindowInline(id: window.id, title: "Example", metadata: try metadata(expiry: "renewed"))
        await transport.release()
        await first.value
        await second.value
        try await waitFor { await runtime.dialogState(windowID: window.id, dialogID: "warning").open }
        let unacknowledged = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(unacknowledged?.status, "invalid_payload")
        let probeRequests = await transport.requests
        XCTAssertEqual(probeRequests.count, 2)
        XCTAssertTrue(probeRequests.allSatisfy { $0.bypassCache && $0.resolvedInputs == [
            "request":.object(["mode":.string("remote"),"url":.string("new"),"fallback":.string("")])
        ] })
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "review", selected: ["acknowledged":.bool(true)],rowIndex: 0)
        _ = await runtime.activateDialogFooter(windowID: window.id, dialogID: "warning", sourceDataSourceRef: "review", action: review)
        try await waitFor { await runtime.windowFormJSONValue(windowID: window.id)["createdNeedsConfirmation"] == .bool(false) }
        let writes = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(writes?.status, "succeeded", writes?.error ?? "")
        let calls = await transport.requests
        XCTAssertEqual(calls.last?.input.parameters, ["entry":.object(["id":.number(24),"url":.string("new"),"fallback":.bool(false)])])
        _ = await runtime.execute(ExecutionDef(action: "Edit.invalidate"), context: context)
        let state = await runtime.windowFormJSONValue(windowID: window.id)
        XCTAssertEqual(state["createdStatus"], .string("required"))
    }

    func testGroupsReadIndividuallyReviewOnceAndValidateEveryProjectedMember() async throws {
        let (runtime, window, transport, metadata) = try await seeded(group: true)
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "create")
        let save = try XCTUnwrap(metadata.dialogs.last?.actions.first)
        let review = try XCTUnwrap(metadata.dialogs.first?.actions.last)
        let verify = ExecutionDef(action: "window.verifyConfiguredField", args: ["create"])
        let firstRequest: JSONValue = .object(["mode": .string("remote"), "url": .string("address")])
        let secondRequest: JSONValue = .object(["mode": .string("inline"), "xml": .string("markup")])
        let values: [String: JSONValue] = ["id": .number(24), "url": .string("label"), "fallback": .string("preserved"),
            "requests": .array([firstRequest, secondRequest])]
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: "create", values: values)
        await transport.configure([
            ["accept": .bool(false), "status": .string("warning")],
            ["accept": .bool(true), "status": .string("warning"), "confirmationRequired": .bool(true),
             "warnings": .array([.string("First warning")]), "fieldValue": .bool(false)],
            ["accept": .bool(true), "status": .string("warning"), "confirmationRequired": .bool(true),
             "warnings": .array([.string("Second warning")])]
        ], hold: true)
        let first = Task { await runtime.execute(verify, context: context) }
        try await waitFor { await transport.requests.count == 1 }
        let duplicate = Task { await runtime.execute(verify, context: context) }
        let pending = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(pending?.status, "invalid_payload")
        await transport.release()
        let firstResult = await first.value
        let duplicateResult = await duplicate.value
        XCTAssertEqual(firstResult, .bool(true))
        XCTAssertEqual(duplicateResult, .bool(true))
        try await waitFor { await runtime.dialogState(windowID: window.id, dialogID: "warning").open }
        let requests = await transport.requests
        XCTAssertEqual(requests.map(\.resolvedInputs), [["request": firstRequest], ["request": firstRequest], ["request": secondRequest]])
        let state = await runtime.windowFormJSONValue(windowID: window.id)
        XCTAssertEqual(state["createdWarnings"], .string("First warning Second warning"))
        let unacknowledged = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(unacknowledged?.status, "invalid_payload")
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "review", selected: ["acknowledged": .bool(true)], rowIndex: 0)
        _ = await runtime.activateDialogFooter(windowID: window.id, dialogID: "warning", sourceDataSourceRef: "review", action: review)
        try await waitFor { await runtime.windowFormJSONValue(windowID: window.id)["createdNeedsConfirmation"] == .bool(false) }

        let explicitNull: JSONValue = .object(["mode": .string("inline"), "xml": .string("markup"), "url": .null])
        for projected in [[firstRequest, explicitNull], [secondRequest, firstRequest], [firstRequest]] {
            var candidate = values
            candidate["projectedRequests"] = .array(projected)
            await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: "create", values: candidate)
            let rejected = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
            XCTAssertEqual(rejected?.status, "invalid_payload")
        }
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: "create", values: values)
        let saved = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(saved?.status, "succeeded", saved?.error ?? "")
        let written = await transport.requests.last?.input.parameters["entry"]?.objectValue
        XCTAssertEqual(written?["fallback"], .string("preserved"))
        let dialog = await runtime.dialogState(windowID: window.id, dialogID: "warning")
        XCTAssertFalse(dialog.open)
    }

    func testGroupSelectionAwayAndBackRetiresInFlightVerdictsBeforeNextRead() async throws {
        let (runtime, window, transport, metadata) = try await seeded(group: true)
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "create")
        let save = try XCTUnwrap(metadata.dialogs.last?.actions.first)
        let verify = ExecutionDef(action: "window.verifyConfiguredField", args: ["create"])
        let group: JSONValue = .array([.object(["url": .string("one")]), .object(["xml": .string("two")])])
        let original: [String: JSONValue] = ["id": .number(24), "url": .string("label"), "eligible": .bool(true), "requests": group]
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "create", selected: original, rowIndex: 0)
        await transport.configure([
            ["accept": .bool(true), "status": .string("warning"), "confirmationRequired": .bool(true)]
        ], hold: true)
        let pending = Task { await runtime.execute(verify, context: context) }
        try await waitFor { await transport.requests.count == 1 }
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "create", selected: original, rowIndex: 1)
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "create", selected: original, rowIndex: 0)
        await transport.release()
        let discarded = await pending.value
        XCTAssertEqual(discarded, .bool(false))
        let rejected = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(rejected?.status, "invalid_payload")
        let calls = await transport.requests
        XCTAssertEqual(calls.map(\.dataSourceRef), ["proof"])
        let dialog = await runtime.dialogState(windowID: window.id, dialogID: "warning")
        XCTAssertFalse(dialog.open)
    }

    func testStaleGroupWarningAcknowledgementCannotAuthorizeAWrite() async throws {
        let (runtime, window, transport, metadata) = try await seeded(group: true)
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "create")
        let save = try XCTUnwrap(metadata.dialogs.last?.actions.first)
        let review = try XCTUnwrap(metadata.dialogs.first?.actions.last)
        let verify = ExecutionDef(action: "window.verifyConfiguredField", args: ["create"])
        let group: JSONValue = .array([.object(["url": .string("one")]), .object(["xml": .string("two")])])
        let selected: [String: JSONValue] = ["id": .number(24), "url": .string("label"), "eligible": .bool(true), "requests": group]
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "create", selected: selected, rowIndex: 0)
        await transport.configure([
            ["accept": .bool(true), "status": .string("warning"), "confirmationRequired": .bool(true)],
            ["accept": .bool(true), "status": .string("verified")]
        ])
        let verified = await runtime.execute(verify, context: context)
        XCTAssertEqual(verified, .bool(true))
        try await waitFor { await runtime.dialogState(windowID: window.id, dialogID: "warning").open }
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "create", selected: selected, rowIndex: 1)
        let staleDialog = await runtime.dialogState(windowID: window.id, dialogID: "warning")
        XCTAssertTrue(staleDialog.open)
        await runtime.setDataSourceSelection(windowID: window.id, dataSourceRef: "review", selected: ["acknowledged": .bool(true)], rowIndex: 0)
        _ = await runtime.activateDialogFooter(windowID: window.id, dialogID: "warning", sourceDataSourceRef: "review", action: review)
        let rejected = await runtime.activateDialogFooter(windowID: window.id, dialogID: "editor", sourceDataSourceRef: "create", action: save)
        XCTAssertEqual(rejected?.status, "invalid_payload")
        let calls = await transport.requests
        XCTAssertEqual(calls.map(\.dataSourceRef), ["proof", "proof"])
    }

    private func draftSpec() throws -> DraftFormSpec {
        try JSONDecoder().decode(DraftFormSpec.self, from: Data(#"""
        {"validate":"Edit.validate","submitWhen":{"source":"form","field":"eligible","equals":true},
         "submit":{"dataSourceRef":"writer","prepare":"Edit.write","validateWhen":{"source":"authorization","field":"principal.roles","contains":"editor"}}}
        """#.utf8))
    }

    private func submitEdit(_ runtime: ForgeRuntime, windowID: String) async throws -> MutationCommandResult {
        let spec = try draftSpec()
        let form = await runtime.formJSONValue(windowID: windowID, dataSourceRef: "edit")
        return await runtime.executeMutationCommand(windowID: windowID, sourceDataSourceRef: "edit",
            command: try XCTUnwrap(spec.submit), extras: NativeDraftState.submitExtras(form), draftForm: spec)
    }

    func testEditSourceSuccessLoadsAndWritesExplicitNullThenRejectsReplacement() async throws {
        let (runtime, window, transport, _) = try await seeded()
        let source = "edit"
        let context = ExecutionContext(windowID: window.id, dataSourceRef: source)
        await transport.configure([["accept":.bool(true),"status":.string("verified"),"fieldValue":.null]])
        _ = await runtime.refreshDataSourceRows(windowID: window.id, dataSourceRef: source)
        try await waitFor { await runtime.windowFormJSONValue(windowID: window.id)["editedStatus"] == .string("verified") }
        let updated = await runtime.formJSONValue(windowID: window.id, dataSourceRef: source)
        XCTAssertEqual(updated["fallback"], .null)
        let writes = try await submitEdit(runtime, windowID: window.id)
        XCTAssertEqual(writes.status, "succeeded", writes.error ?? "")
        let calls = await transport.requests
        XCTAssertEqual(calls.map(\.dataSourceRef), ["edit", "proof", "writer"])
        XCTAssertEqual(calls.last?.input.parameters, ["entry":.object(["id":.number(24),"url":.string("edited"),"fallback":.null])])
        await runtime.setDataSourceForm(windowID: window.id,dataSourceRef: source,values:["id":.string("24"),"url":.string("replaced"),"eligible":.bool(true)])
        let validation = await runtime.execute(ExecutionDef(action: "window.validateConfiguredField", args: [source]), context: context)
        XCTAssertEqual(validation, .string("Verify"))
        let rejected = try await submitEdit(runtime, windowID: window.id)
        XCTAssertEqual(rejected.status, "invalid_payload")
    }

    func testOptedInPositiveReceiptIsReusedForTheSameNativeForm() async throws {
        let (runtime, window, transport, _) = try await seeded(reuseVerified: true)
        let source = "edit"
        let context = ExecutionContext(windowID: window.id, dataSourceRef: source)
        let verify = ExecutionDef(action: "window.verifyConfiguredField", args: [source])
        let positive: [String: JSONValue] = ["accept": .bool(true), "status": .string("verified")]
        await transport.configure([positive, positive, positive])
        let first: [String: JSONValue] = ["id": .number(7), "url": .string("source"), "eligible": .bool(true)]
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: source, values: first)
        let original = await runtime.execute(verify, context: context)
        let repeated = await runtime.execute(verify, context: context)
        XCTAssertEqual(original, .bool(true))
        XCTAssertEqual(repeated, .bool(true))
        let originalRequests = await transport.requests.count
        XCTAssertEqual(originalRequests, 1)
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: source, values: first.merging(["id": .number(8)]) { _, new in new })
        let differentRecord = await runtime.execute(verify, context: context)
        let finalRequests = await transport.requests.count
        XCTAssertEqual(differentRecord, .bool(true))
        XCTAssertEqual(finalRequests, 2)
    }

    func testActorOrReaderReplacementCannotPublishAnInFlightReceipt() async throws {
        for replacement in [try metadata(subject: "two", role: "reader"), try metadata(URI: "/replaced-reader")] {
            let (runtime, window, transport, _) = try await seeded()
            let source = "edit"
            let context = ExecutionContext(windowID: window.id, dataSourceRef: source)
            await runtime.setDataSourceForm(windowID: window.id,dataSourceRef: source,values:["id":.string("24"),"url":.string("original"),"eligible":.bool(true)])
            await transport.configure([["accept":.bool(true),"status":.string("verified"),"fieldValue":.string("obsolete")]], hold: true)
            let verify = Task { await runtime.execute(ExecutionDef(action: "window.verifyConfiguredField", args: [source]), context: context) }
            try await waitFor { await transport.requests.count == 1 }
            _ = await runtime.updateWindowInline(id: window.id, title: "Example", metadata: replacement)
            await transport.release()
            let outcome = await verify.value
            XCTAssertEqual(outcome, .bool(false))
            let values = await runtime.formJSONValue(windowID: window.id,dataSourceRef: source)
            XCTAssertNil(values["fallback"])
            let rejected = try await submitEdit(runtime, windowID: window.id)
            XCTAssertFalse(rejected.accepted)
            let calls = await transport.requests
            XCTAssertEqual(calls.map(\.dataSourceRef), ["proof"])
        }
    }
}
