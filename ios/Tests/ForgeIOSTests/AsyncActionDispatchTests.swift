import XCTest
@testable import ForgeIOSRuntime

/// Independently authored synthetic actions. Both entry points use the same callback.
final class AsyncActionDispatchTests: XCTestCase {
    private func metadata(_ callback: String, arguments: String = "[]") throws -> WindowMetadata {
        let event = #"{"event":"onClick","handler":"Sample.apply","args":\#(arguments)}"#
        let payload = #"""
        {
          "namespace":"Sample","actions":{"code":"({apply:\#(callback)})"},
          "dataSource":{"draft":{"autoFetch":false}},
          "view":{"content":{"containers":[{"id":"panel","dataSourceRef":"draft",
            "toolbar":{"items":[{"id":"apply","type":"button","on":[\#(event)]}]}}]}},
          "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,"actions":[
            {"id":"apply","label":"Apply","close":true,"on":[\#(event),{"event":"onClick","handler":"Sample.followUp"}]}]}]
        }
        """#
        return try JSONDecoder().decode(WindowMetadata.self, from: Data(payload.utf8))
    }

    func testInvalidArgumentsFailDuringDecoding() {
        XCTAssertThrowsError(try metadata("() => true", arguments: "[{}]")) { error in
            guard case DecodingError.typeMismatch(_, let context) = error else {
                return XCTFail("Unexpected decode error: \(error)")
            }
            XCTAssertTrue(context.codingPath.contains { $0.stringValue == "args" })
        }
    }

    func testThenableResultsCannotApplyPartialEffects() async throws {
        for callback in [
            "async ({context}) => {context.signals.windowForm.value={changed:true};return true;}",
            "({context}) => {context.signals.windowForm.value={changed:true};return Promise.resolve(true);}"
        ] {
            try await dispatch(callback, expectedResult: .bool(false), failure: "Async UI actions are unsupported")
        }
    }

    func testSynchronousActionDrainsZeroDelayTimer() async throws {
        try await dispatch("({context}) => {setTimeout(()=>{context.signals.windowForm.value={changed:true};},0);return true;}")
    }

    func testSuccessfulVoidActionStillClosesTheDialog() async throws {
        try await dispatch("({context}) => {context.signals.windowForm.value={changed:true};}", expectedResult: nil)
    }

    func testExplicitFalseStopsFooterAfterApplyingSynchronousEffects() async throws {
        try await dispatch("({context}) => {context.signals.windowForm.value={changed:true};return false;}",
                           expectedResult: .bool(false))
    }

    func testThrownActionStopsFooterButDoesNotSupplyAPredicateDecision() async throws {
        try await dispatch("({context}) => {context.signals.windowForm.value={changed:true};throw Error('Cannot apply');}",
                           expectedResult: .bool(false), failure: "Cannot apply")
    }

    private func dispatch(_ callback: String, expectedResult: JSONValue? = .bool(true), failure: String? = nil) async throws {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "sample", title: "Sample", metadata: try metadata(callback))
        let resolved = await runtime.windowMetadata(id: window.id)
        let toolbar = try XCTUnwrap(resolved?.view?.content?.containers.first?.toolbar?.items.first?.on.first)
        let footer = try XCTUnwrap(resolved?.dialogs.first?.actions.first)
        XCTAssertEqual(toolbar.event, "onClick")
        XCTAssertEqual(toolbar.action, "Sample.apply")
        XCTAssertEqual(footer.on.first?.action, toolbar.action)
        let context = ExecutionContext(windowID: window.id, dataSourceRef: "draft")
        if let failure {
            // Inspect the original exception separately from the UI's boolean completion result.
            let predicate = await runtime.execute(ExecutionDef(action: toolbar.action, event: "onVisible"), context: context)
            XCTAssertNil(predicate)
            let code = try XCTUnwrap(resolved?.actions?.code)
            XCTAssertThrowsError(try UIActionProjection.invoke(code: code, function: toolbar.action,
                namespace: "Sample", source: "draft", snapshots: ["draft": .object([:])], windowForm: [:], props: [:])) { error in
                guard case ActionHookRuntimeError.exception(let message) = error else {
                    return XCTFail("Unexpected projection error: \(error)")
                }
                XCTAssertTrue(message.contains(failure), message)
            }
        }
        let result = await runtime.execute(toolbar, context: context)
        let afterToolbar = await runtime.windowFormJSONValue(windowID: window.id)
        XCTAssertEqual(result, expectedResult)
        XCTAssertEqual(afterToolbar["changed"], failure == nil ? .bool(true) : nil)

        // A registered void handler can complete a successful chain, but must never follow a veto.
        await runtime.registerHandler("Sample.followUp") { [weak runtime] _ in
            await runtime?.setWindowFormValue(windowID: window.id, values: ["followed": .bool(true)])
            return nil
        }
        await runtime.setWindowFormValue(windowID: window.id, values: ["changed": .bool(false)])
        await runtime.openDialog(windowID: window.id, dialogID: "edit", parameters: [:])
        let before = await runtime.dialogState(windowID: window.id, dialogID: "edit")
        XCTAssertTrue(before.open)
        _ = await runtime.activateDialogFooter(windowID: window.id, dialogID: "edit",
                                               sourceDataSourceRef: "draft", action: footer)
        let afterFooter = await runtime.windowFormJSONValue(windowID: window.id)
        let after = await runtime.dialogState(windowID: window.id, dialogID: "edit")
        let stopped = expectedResult == .bool(false)
        XCTAssertEqual(afterFooter["changed"], .bool(failure == nil))
        XCTAssertEqual(afterFooter["followed"], stopped ? nil : .bool(true))
        XCTAssertEqual(after.open, stopped)
    }
}
