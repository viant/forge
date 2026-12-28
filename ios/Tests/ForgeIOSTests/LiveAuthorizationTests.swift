import XCTest
@testable import ForgeIOSRuntime

final class LiveAuthorizationTests: XCTestCase {
    func testDecodedNullSubjectFailsTheNonemptyPresentationCondition() async throws {
        let payload = #"""
        {"authorizationSnapshot":{"principal":{"subject":null,"enabled":false,"count":0}},
         "view":{"content":{"containers":[{"id":"editor","visibleWhen":{"source":"authorization","field":"principal.subject","notEmpty":true}}]}}}
        """#
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "test", title: "Test", metadata: metadata)
        let retained = await runtime.windowMetadata(id: window.id)
        let live = try XCTUnwrap(retained)
        let rule = try XCTUnwrap(live.view?.content?.containers.first?.visibleWhen)
        // Native presentation passes Foundation values, including NSNull, to the condition evaluator.
        let snapshot = try JSONEncoder().encode(live.authorizationSnapshot)
        let facts = try XCTUnwrap(JSONSerialization.jsonObject(with: snapshot) as? [String: Any])
        let principal = try XCTUnwrap(facts["principal"] as? [String: Any])
        XCTAssertTrue(principal["subject"] is NSNull)
        func allows(_ condition: DashboardConditionDef) -> Bool {
            DashboardRuntime.evaluateDashboardCondition(condition, authorization: facts)
        }
        XCTAssertFalse(allows(rule))
        XCTAssertTrue(allows(DashboardConditionDef(source: "authorization", field: "principal.subject", empty: true)))
        XCTAssertFalse(allows(DashboardConditionDef(source: "authorization", field: "principal.subject", exists: true)))
        XCTAssertFalse(allows(DashboardConditionDef(source: "authorization", field: "principal.missing", notEmpty: true)))
        XCTAssertTrue(allows(DashboardConditionDef(source: "authorization", field: "principal.enabled", notEmpty: true)))
        XCTAssertTrue(allows(DashboardConditionDef(source: "authorization", field: "principal.count", notEmpty: true)))
        XCTAssertTrue(allows(DashboardConditionDef(source: "authorization", field: "principal.enabled", equals: .bool(false))))
        XCTAssertTrue(allows(DashboardConditionDef(source: "authorization", field: "principal.count", equals: .number(0))))
    }

    func testMetadataStreamPublishesGrantAndRevocationWithoutReopening() async throws {
        let runtime = ForgeRuntime()
        let initial = WindowMetadata(authorizationSnapshot: ["principal": .object(["roles": .array([]), "features": .array([])])])
        await runtime.registerWindowMetadataLoader { _ in initial }
        let window = await runtime.openWindow(key: "test", title: "Test")
        await runtime.setWindowFormValue(windowID: window.id, values: ["draft": .string("keep")])
        let stream = await runtime.windowMetadataUpdates(id: window.id)
        var iterator = stream.makeAsyncIterator()
        _ = await iterator.next()
        let granted = WindowMetadata(authorizationSnapshot: ["principal": .object(["roles": .array([.string("REVIEWER")]), "features": .array([.string("REPORTING")])])])
        let signal = await runtime.signals.metadata(windowID: window.id)
        await signal.set(granted)
        let grantEvent = await iterator.next()
        XCTAssertEqual(grantEvent??.authorizationSnapshot, granted.authorizationSnapshot)
        await signal.set(initial)
        let revokeEvent = await iterator.next()
        XCTAssertEqual(revokeEvent??.authorizationSnapshot, initial.authorizationSnapshot)
        let retained = await runtime.windowFormJSONValue(windowID: window.id)
        XCTAssertEqual(retained["draft"], .string("keep"))
    }
}

extension LiveAuthorizationTests {
    func testOrdinaryActionUsesCurrentWindowAuthorizationAndStopsEffectsAfterRevocation() async throws {
        // A synthetic editor opens a dialog using its published window principal.
        let code = """
            ({
                open: ({context}) => {
                    const principal = context.signals.authorization.peek().principal;
                    if (!principal?.roles.includes('editor')) return false;
                    return context.handlers.window.openDialog({execution: {args: ['editor']}});
                },
                review: ({context}) => {
                    if (!context.authorization.principal?.roles.includes('editor')) return false;
                    window.open('https://example.test/review');
                    return context.handlers.window.openDialog({execution: {args: ['editor']}});
                }
            })
            """
        func metadata(roles: [String]?) throws -> WindowMetadata {
            var value: [String: Any] = [
                "namespace": "Records", "actions": ["code": code], "dataSource": ["records": [:]],
                "dialogs": [["id": "editor"], ["id": "confirm", "dataSourceRef": "records", "fetchOnOpen": false]]
            ]
            if let roles { value["authorizationSnapshot"] = ["principal": ["subject": "member", "roles": roles]] }
            return try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: value))
        }
        let editor = try metadata(roles: ["editor"]), viewer = try metadata(roles: ["viewer"])
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "records", title: "Records", metadata: editor).id
        let context = ExecutionContext(windowID: id, dataSourceRef: "records")
        let signal = await runtime.signals.metadata(windowID: id)
        let open = ExecutionDef(action: "Records.open", event: "onClick")
        for (current, allowed) in [(editor, true), (viewer, false), (try metadata(roles: nil), false)] {
            await signal.set(current)
            let result = await runtime.execute(open, context: context, args: ["authorization": .object(editor.authorizationSnapshot)])
            let dialog = await runtime.dialogState(windowID: id, dialogID: "editor")
            XCTAssertEqual(result, .bool(allowed))
            XCTAssertEqual(dialog.open, allowed)
            if dialog.open { await runtime.closeDialogPublic(windowID: id, dialogID: "editor") }
        }

        await signal.set(editor)
        await runtime.registerExternalURLHandler { _ in await signal.set(viewer) }
        let result = await runtime.execute(ExecutionDef(action: "Records.review", event: "onClick"), context: context)
        let dialog = await runtime.dialogState(windowID: id, dialogID: "editor")
        let current = await runtime.windowMetadata(id: id)
        XCTAssertEqual(current?.authorizationSnapshot, viewer.authorizationSnapshot)
        XCTAssertEqual(result, .bool(false))
        XCTAssertFalse(dialog.open)

        // Repeat through a real closing footer. An interrupted projection must
        // stop both the following handler and the implicit close.
        await signal.set(editor)
        await runtime.registerHandler("Records.finish") { _ in
            XCTFail("The revoked action continued to the next handler")
            return nil
        }
        await runtime.openDialog(windowID: id, dialogID: "confirm", parameters: [:])
        let before = await runtime.dialogState(windowID: id, dialogID: "confirm")
        XCTAssertTrue(before.open)
        let action = try JSONDecoder().decode(ActionDef.self, from: Data(#"""
        {"id":"go","close":true,"on":[
            {"event":"onClick","handler":"Records.review"},
            {"event":"onClick","handler":"Records.finish"}]}
        """#.utf8))
        _ = await runtime.activateDialogFooter(windowID: id, dialogID: "confirm", sourceDataSourceRef: "records", action: action)
        let pending = await runtime.dialogState(windowID: id, dialogID: "confirm")
        let destination = await runtime.dialogState(windowID: id, dialogID: "editor")
        let revoked = await runtime.windowMetadata(id: id)
        XCTAssertEqual(revoked?.authorizationSnapshot, viewer.authorizationSnapshot)
        XCTAssertTrue(pending.open)
        XCTAssertEqual(pending.presentationID, before.presentationID)
        XCTAssertFalse(destination.open)
    }
}
