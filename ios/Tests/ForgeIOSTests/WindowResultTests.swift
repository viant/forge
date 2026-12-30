import XCTest
@testable import ForgeIOSRuntime

final class WindowResultTests: XCTestCase {
    private typealias Row = [String: JSONValue]

    private func target() throws -> Row {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/window-result.json"))
        return try JSONDecoder().decode(Row.self, from: data)
    }

    private func library(_ subject: String? = "reader") -> WindowMetadata {
        let code = #"""
            ({
                open: ({context,target}) => {
                    const accepted = context.handlers.window.openTarget({target});
                    if (typeof accepted !== 'boolean') throw Error('Open must return synchronously');
                    return accepted;
                },
                inspect: ({context,target}) => ({accepted:context.handlers.window.openTarget({context,target})}),
                returned: ({context,result}) => {
                    const state = context.signals.windowForm;
                    state.value = {...state.peek(),returned:result,source:context.identity.dataSourceRef,
                        deliveries:(state.peek().deliveries || 0)+1};
                }
            })
            """#
        return WindowMetadata(namespace: "Library", dataSources: ["shelf": .init(), "membership": .init()],
            actions: .init(code: code), authorizationSnapshot: subject.map { ["principal": .object(["subject": .string($0)])] } ?? [:])
    }

    private func setup(_ subject: String? = "reader") async -> (ForgeRuntime, ExecutionContext) {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "library", title: "Library", metadata: library(subject), conversationID: "session")
        await runtime.setWindowFormValue(windowID: window.id, values: ["OwnerId": .number(7)])
        await runtime.registerDataSourceLoader { _ in XCTFail("Opening a chapter should not load any datasource"); return nil }
        await runtime.registerWindowMetadataRequestLoader { [weak runtime] request in
            XCTAssertEqual(request.windowKey, "chapter")
            XCTAssertEqual(request.parameters["OwnerId"], .number(7))
            XCTAssertEqual(request.conversationID, "session")
            let pending = await runtime?.pendingWindow(request.windowID)
            XCTAssertEqual(pending?.callerWindowID, window.id)
            let code = #"""
                ({
                    save: ({context}) => context.handlers.window.commit({payload:{title:'Tides',flag:false}}),
                    empty: ({context}) => context.handlers.window.commitWindow({payload:{}}),
                    cancel: ({context}) => context.handlers.window.closeWindow({}),
                    forged: ({context}) => context.handlers.window.commit({windowId:'other',payload:{}}),
                    forgedClose: ({context}) => context.handlers.window.closeWindow({windowId:'other'})
                })
                """#
            return WindowMetadata(namespace: "Chapter", dataSources: ["draft": .init()], actions: .init(code: code))
        }
        return (runtime, ExecutionContext(windowID: window.id, dataSourceRef: "shelf"))
    }

    private func open(_ runtime: ForgeRuntime, _ context: ExecutionContext, _ target: Row) async throws -> ExecutionContext {
        let accepted = await runtime.execute(ExecutionDef(action: "Library.open", event: "onClick"), context: context, args: ["target": .object(target)])
        XCTAssertEqual(accepted, .bool(true))
        let chapter = await runtime.windows.first { $0.key == "chapter" }
        return ExecutionContext(windowID: try XCTUnwrap(chapter?.id), dataSourceRef: "draft")
    }

    func testCommitCancelAndDirectHostCloseReturnOnce() async throws {
        for action in ["Chapter.save", "Chapter.empty", "window.commit", "window.commitWindow", "Chapter.cancel", "window.closeWindow", "host"] {
            let (runtime, parent) = await setup()
            let child = try await open(runtime, parent, target())
            let arguments: Row = ["payload": .object(["title": .string("Tides"), "flag": .bool(false)])]
            if action == "host" { await runtime.closeWindow(id: child.windowID) }
            else { await runtime.execute(.init(action: action, event: "onClick"), context: child, args: arguments) }
            await runtime.closeWindow(id: child.windowID)
            let state = await runtime.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], .number(1), action)
            XCTAssertEqual(state["source"], .string("shelf"))
            if ["Chapter.cancel", "window.closeWindow", "host"].contains(action) {
                XCTAssertEqual(state["returned"], .object(["status": .string("canceled"), "canceled": .bool(true), "reason": .string("window_closed")]), action)
            } else {
                XCTAssertEqual(state["returned"], .object(["status": .string("committed"), "payload": action == "Chapter.empty" ? .object([:]) : arguments["payload"]!]), action)
            }
            let pending = await runtime.pendingWindow(child.windowID)
            XCTAssertNil(pending)
        }
    }

    func testScopeRevocationReplacementAndSelectionChangesPreventReturn() async throws {
        for change in ["owner", "metadata", "actor", "session", "selection", "child", "disposed", "unrelated"] {
            let (rt, parent) = await setup()
            let child = try await open(rt, parent, target())
            switch change {
            case "owner":
                for owner in [9, 7] {
                    await rt.setWindowFormValue(windowID: parent.windowID, values: ["OwnerId": .number(Double(owner))])
                }
            case "actor", "metadata":
                _ = await rt.updateWindowInline(id: parent.windowID, title: "Library", metadata: library(change == "actor" ? "other" : "reader"))
                _ = await rt.updateWindowInline(id: parent.windowID, title: "Library", metadata: library())
            case "session": await rt.registerDataSourceLoader { _ in nil }
            case "selection":
                await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "shelf", selected: ["id": .number(8)])
                await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "shelf", selected: nil)
            case "child": _ = await rt.updateWindowInline(id: child.windowID, title: "Another", metadata: library())
            case "disposed": await rt.closeWindow(id: parent.windowID)
            default:
                await rt.setWindowFormValue(windowID: parent.windowID, values: ["query": .string("unrelated")])
                await rt.setDataSourceCollection(windowID: parent.windowID, dataSourceRef: "membership", rows: [["id": .number(10)]])
            }
            await rt.execute(.init(action: "window.commit"), context: child, args: ["payload": .object(["value": .number(4)])])
            let state = await rt.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], change == "unrelated" ? .number(1) : nil, change)
            let pending = await rt.pendingWindow(child.windowID)
            XCTAssertNil(pending)
        }
    }

    func testRejectsConflictingUnknownOrForgedActionsAndAllowsPublicNoReview() async throws {
        let (rt, parent) = await setup(nil)
        var spec = try target()
        let rejected = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(spec)])
        XCTAssertEqual(rejected, .bool(false))
        spec.removeValue(forKey: "reviewedScope")
        for invalid: Row in [["onResult": .string("Library.unknown")], ["onResult": .bool(true)], ["awaitResult": .bool(true)], ["outbound": .array([])]] {
            let result = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(spec.merging(invalid) { _, new in new })])
            XCTAssertEqual(result, .bool(false))
        }
        let count = await rt.windows.count
        XCTAssertEqual(count, 1)
        let child = try await open(rt, parent, spec)
        for name in ["Chapter.forged", "Chapter.forgedClose"] {
            let outcome = await rt.execute(.init(action: name), context: child)
            XCTAssertEqual(outcome, .bool(false))
        }
        for name in ["window.commit", "window.closeWindow"] {
            let outcome = await rt.execute(.init(action: name), context: child, args: ["windowId": .string(parent.windowID)])
            XCTAssertEqual(outcome, .bool(false))
        }
        let openWindows = await rt.windows.count
        XCTAssertEqual(openWindows, 2)
        await rt.execute(.init(action: "Chapter.save"), context: child)
        let form = await rt.windowFormJSONValue(windowID: parent.windowID)
        XCTAssertEqual(form["deliveries"], .number(1))
    }

    func testFailedAndCanceledLoadsCannotLeaveAPendingChild() async throws {
        for mode in ["error", "empty", "close", "dispose"] {
            let (rt, parent) = await setup()
            await rt.registerWindowMetadataRequestLoader { [weak rt] request in
                if mode == "error" { throw URLError(.timedOut) }
                if mode == "empty" { return nil }
                await rt?.closeWindow(id: mode == "dispose" ? parent.windowID : request.windowID)
                return WindowMetadata(namespace: "Late")
            }
            let accepted = await rt.execute(.init(action: "Library.open"), context: parent, args: ["target": .object(try target())])
            XCTAssertEqual(accepted, .bool(true))
            let state = await rt.windowFormJSONValue(windowID: parent.windowID)
            XCTAssertEqual(state["deliveries"], mode == "dispose" ? nil : .number(1))
            if mode != "dispose" {
                XCTAssertEqual(state["returned"]?.objectValue?["reason"], .string(mode == "close" ? "window_closed" : "load_failed"))
            }
            let late = await rt.windows.first { $0.key == "chapter" }
            XCTAssertNil(late)
        }
    }
}

extension WindowResultTests {
    func testReferencedOwnerFieldsObserveTransientChangesWithoutExtraReads() async throws {
        for source in ["collection", "metrics", "selection"] {
            for change in [false, true] {
                let (rt, parent) = await setup()
                var spec = try target()
                let field = ["collection": "0.owner", "metrics": "owner", "selection": "selected.owner"][source]!
                spec["reviewedScope"] = .array([.object(["parameter": .string("OwnerId"), "source": .string(source),
                    "dataSourceRef": .string("membership"), "field": .string(field)])])
                func publish(_ owner: Double, _ label: String) async {
                    let row: Row = ["owner": .number(owner), "label": .string(label)]
                    switch source {
                    case "collection": await rt.setDataSourceCollection(windowID: parent.windowID, dataSourceRef: "membership", rows: [row])
                    case "metrics": await rt.setDataSourceMetrics(windowID: parent.windowID, dataSourceRef: "membership", values: row)
                    default: await rt.setDataSourceSelection(windowID: parent.windowID, dataSourceRef: "membership", selected: row)
                    }
                }
                await publish(7, "First")
                let child = try await open(rt, parent, spec)
                if change { await publish(8, "Second") }
                await publish(7, "Third")
                await rt.execute(.init(action: "Chapter.save"), context: child)
                let form = await rt.windowFormJSONValue(windowID: parent.windowID)
                XCTAssertEqual(form["deliveries"], change ? nil : .number(1), source)
                let state = await rt.registeredDataSourceSnapshot(windowID: parent.windowID, dataSourceRef: "membership")
                XCTAssertTrue(state?.buttonInputs.isEmpty == true)
            }
        }
    }

    func testCompetingCommitAndCloseOnlyConsumeOneResult() async throws {
        let (rt, parent) = await setup()
        let child = try await open(rt, parent, target())
        async let save: JSONValue? = rt.execute(.init(action: "window.commitWindow"), context: child,
            args: ["payload": .object(["value": .number(1)])])
        async let close: Void = rt.closeWindow(id: child.windowID)
        _ = await (save, close)
        let form = await rt.windowFormJSONValue(windowID: parent.windowID)
        XCTAssertEqual(form["deliveries"], .number(1))
        let windows = await rt.windows
        XCTAssertEqual(windows.map(\.id), [parent.windowID])
    }
}

extension WindowResultTests {
    func testMismatchedReviewReturnsFalseInsideTheCallingAction() async throws {
        let (rt, parent) = await setup()
        var spec = try target()
        spec["parameters"] = .object(["OwnerId": .number(8)])
        let result = await rt.execute(.init(action: "Library.inspect"), context: parent, args: ["target": .object(spec)])
        XCTAssertEqual(result, .object(["accepted": .bool(false)]))
        let count = await rt.windows.count
        XCTAssertEqual(count, 1)
    }
}

extension WindowResultTests {
    // Synthetic chapter editor. Exercise the declared dialog lifecycle through
    // window.openTarget and observe the actual caller's named result.
    private func editor(_ hooks: [String], code: String,
                        load: (@Sendable (ForgeRuntime.DataSourceFetchRequest) async throws -> ForgeRuntime.DataSourceFetchResult?)? = nil
    ) async throws -> (ForgeRuntime, String, String, UUID) {
        let (runtime, parent) = await setup()
        if let load { await runtime.registerDataSourceLoader(load) }
        let metadata = WindowMetadata(namespace: "Chapter",
            dialogs: [.init(id: "editor", dataSourceRef: "draft",
                on: hooks.map { .init(action: $0, event: "onClose") })],
            dataSources: ["draft": .init(), "detail": .init()], actions: .init(code: code))
        await runtime.registerWindowMetadataRequestLoader { _ in metadata }
        let id = try await open(runtime, parent, target()).windowID
        let presentation = await runtime.openDialog(windowID: id, dialogID: "editor", parameters: ["page": .number(7)])
        return (runtime, parent.windowID, id, try XCTUnwrap(presentation))
    }

    func testOnlyTheDismissedEditorMayCompleteItsWindow() async throws {
        for change in ["current", "reopen", "replaceWindow", "replaceBeforeClose", "revoked", "restoreBeforeClose",
                       "restoreBetweenHooks", "effects"] {
            let (runtime, parent, child, first) = try await editor(["Test.before", "Chapter.dismiss", "Test.after"], code: #"""
                ({dismiss: ({context,parameters}) => {
                    if (parameters.page !== 7) return;
                    if (context.signals.windowForm.peek().reopen)
                        context.handlers.window.openDialog({dialogId:"editor",parameters:{page:8}});
                    context.handlers.window.closeWindow({});
                }})
                """#)
            let metadata = await runtime.windowMetadata(id: child)
            let original = try XCTUnwrap(metadata)
            if change == "replaceBeforeClose" {
                await runtime.updateWindowInline(id: child, title: "Other", metadata: original)
            } else if change == "restoreBeforeClose" {
                let signal = await runtime.signals.metadata(windowID: child)
                await signal.set(nil)
                await signal.set(original)
            }
            await runtime.registerHandler("Test.before") { [weak runtime] args in
                guard let runtime else { return nil }
                XCTAssertEqual(args.args["parameters"], .object(["page": .number(7)]))
                switch change {
                case "reopen":
                    await runtime.openDialog(windowID: child, dialogID: "editor", parameters: ["page": .number(8)])
                case "replaceWindow":
                    await runtime.updateWindowInline(id: child, title: "Other", metadata: original)
                case "replaceBeforeClose", "restoreBeforeClose":
                    XCTFail("An obsolete editor dispatched a close hook")
                case "revoked", "restoreBetweenHooks":
                    let signal = await runtime.signals.metadata(windowID: child)
                    await signal.set(nil)
                    if change == "restoreBetweenHooks" { await signal.set(original) }
                case "effects":
                    await runtime.setWindowFormValue(windowID: child, values: ["reopen": .bool(true)])
                default: break
                }
                return nil
            }
            await runtime.registerHandler("Test.after") { _ in
                XCTFail("Close dispatch continued after ownership changed: \(change)")
                return nil
            }
            let closed = await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: first)
            let duplicate = await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: first)
            let result = await runtime.windowFormJSONValue(windowID: parent)
            let window = await runtime.windowState(id: child)
            XCTAssertTrue(closed, change)
            XCTAssertFalse(duplicate, change)
            XCTAssertEqual(window == nil, change == "current", change)
            XCTAssertEqual(result["deliveries"], change == "current" ? .number(1) : nil, change)
            if change == "reopen" || change == "effects" {
                let next = await runtime.dialogState(windowID: child, dialogID: "editor")
                XCTAssertTrue(next.open, change)
                XCTAssertNotEqual(next.presentationID, first)
                XCTAssertEqual(next.args["page"], .number(8), change)
            }
        }
    }

    private actor CloseRead {
        var calls = 0
        private var pending: CheckedContinuation<Void, Never>?

        func pause(_ started: XCTestExpectation) async {
            calls += 1
            guard calls == 1 else { return XCTFail("Duplicate close read") }
            await withCheckedContinuation { pending = $0; started.fulfill() }
        }

        func release() { pending?.resume(); pending = nil }
    }

    func testSuspendedCloseBelongsToOneDismissal() async throws {
        for change in ["current", "cancel", "reopen", "reopenAndDismiss", "authorization", "restoreDuringRead", "replaceWindow"] {
            let read = CloseRead()
            let started = expectation(description: change)
            let (runtime, parent, child, first) = try await editor(["Chapter.finish", "Chapter.after"], code: #"""
                ({
                    finish: ({context,parameters}) => {
                        if (parameters.page !== 7) return;
                        return context.Context("detail").handlers.dataSource.fetchRecords({parameters:{page:7}})
                            .then(() => { context.signals.windowForm.value = {finished:true}; });
                    },
                    after: ({context,parameters}) => {
                        if (parameters.page === 7)
                            context.handlers.window.commit({payload:{done:context.signals.windowForm.peek().finished}});
                    }
                })
                """#) { request in
                XCTAssertEqual(request.dataSourceRef, "detail")
                XCTAssertEqual(request.resolvedInputs["page"], .number(7))
                await read.pause(started)
                return .init(rows: [])
            }
            let close = Task { await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: first) }
            await fulfillment(of: [started], timeout: 5)
            let metadata = await runtime.windowMetadata(id: child)
            let original = try XCTUnwrap(metadata)
            switch change {
            case "cancel": close.cancel()
            case "reopen", "reopenAndDismiss":
                let next = await runtime.openDialog(windowID: child, dialogID: "editor", parameters: ["page": .number(8)])
                let stale = await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: first)
                XCTAssertFalse(stale)
                if change == "reopenAndDismiss" {
                    await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: next)
                }
            case "restoreDuringRead":
                let signal = await runtime.signals.metadata(windowID: child)
                await signal.set(nil)
                await signal.set(original)
            case "authorization":
                await runtime.updateWindowInline(id: child, title: "Revoked", metadata: .init())
                await runtime.updateWindowInline(id: child, title: "Restored", metadata: original)
            case "replaceWindow":
                await runtime.updateWindowInline(id: child, title: "Other", metadata: original)
            default:
                let duplicate = await runtime.closeDialog(windowID: child, dialogID: "editor", presentationID: first)
                XCTAssertFalse(duplicate)
            }
            await read.release()
            let closed = await close.value
            let calls = await read.calls
            let result = await runtime.windowFormJSONValue(windowID: parent)
            let window = await runtime.windowState(id: child)
            XCTAssertTrue(closed, change)
            XCTAssertEqual(calls, 1, change)
            XCTAssertEqual(window == nil, change == "current", change)
            XCTAssertEqual(result["deliveries"], change == "current" ? .number(1) : nil, change)
            if change == "current" {
                XCTAssertEqual(result["returned"], .object(["status": .string("committed"), "payload": .object(["done": .bool(true)])]))
            } else {
                let form = await runtime.windowFormJSONValue(windowID: child)
                let dialog = await runtime.dialogState(windowID: child, dialogID: "editor")
                XCTAssertNil(form["finished"], change)
                XCTAssertEqual(dialog.open, change == "reopen", change)
            }
        }
    }
}

extension WindowResultTests {
    private actor RefreshLog {
        var events: [String] = []
        func record(_ event: String) { events.append(event) }
    }

    func testNamedReturnNavigatesOnlyAfterAnAdmittedRefresh() async throws {
        let code = #"""
            ({
                open: ({context,target}) => context.handlers.window.openTarget({target}),
                returned: ({context,result}) => {
                    if (result.status !== 'committed') return;
                    context.Context('chapters').handlers.dataSource.fetchCollection({cache:{bypassCache:true}});
                    context.handlers.window.openTarget({target:{kind:'window',windowKey:'reader'}});
                },
                failed: ({context,error}) => { context.signals.form.value = {status:error?.status??0}; }
            })
            """#
        let chapters = DataSourceDef(autoSelect: false, parameters: [
            .init(name: "branch", input: "windowForm", location: .string("branch"), required: true)
        ], on: [.init(action: "Library.failed", event: "onError")])
        let metadata = WindowMetadata(namespace: "Library", dataSources: ["shelf": .init(), "chapters": chapters],
            actions: .init(code: code), authorizationSnapshot: ["principal": .object(["subject": .string("reader")])])
        for mode in ["loaded", "empty", "skipped", "denied", "timeout", "cancel", "input", "form", "actor",
                     "restoreMetadata", "transport", "disposed", "cancelChild", "ordinary"] {
            let runtime = ForgeRuntime(), log = RefreshLog()
            let id = await runtime.openWindowInline(key: "library", title: "Library", metadata: metadata).id
            let parent = ExecutionContext(windowID: id, dataSourceRef: "shelf")
            await runtime.setWindowFormValue(windowID: id, values: ["OwnerId": .number(7),
                "branch": mode == "skipped" ? .null : .number(3)])
            await runtime.registerWindowMetadataLoader { key in
                await log.record(key)
                return WindowMetadata(namespace: "Chapter", dataSources: ["draft": .init()])
            }
            await runtime.registerDataSourceLoader { [weak runtime] request in
                await log.record(request.dataSourceRef)
                XCTAssertEqual(request.resolvedInputs, ["branch": .number(3)])
                XCTAssertTrue(request.bypassCache)
                switch mode {
                case "denied", "ordinary": throw NSError(domain: "Forge.DataSource.HTTP", code: 403)
                case "timeout": throw URLError(.timedOut)
                case "cancel": throw CancellationError()
                case "input":
                    await runtime?.setDataSourceInputParameters(windowID: id, dataSourceRef: "chapters", parameters: ["q": .string("new")])
                case "form": await runtime?.setWindowFormValue(windowID: id, values: ["branch": .number(4)])
                case "restoreMetadata":
                    let signal = await runtime?.signals.metadata(windowID: id)
                    let original = await signal?.peek()
                    await signal?.set(nil)
                    await signal?.set(original)
                case "actor": await runtime?.updateWindowInline(id: id, title: "Other", metadata: .init())
                case "transport": await runtime?.registerDataSourceLoader { _ in nil }
                case "disposed": await runtime?.closeWindow(id: id)
                default: break
                }
                return .init(rows: mode == "empty" ? [] : [["id": .number(8)]])
            }
            if mode == "ordinary" {
                await runtime.execute(.init(action: "Library.returned", event: "onClick"), context: parent,
                                      args: ["result": .object(["status": .string("committed")])])
            } else {
                let child = try await open(runtime, parent, target())
                await runtime.execute(.init(action: mode == "cancelChild" ? "window.closeWindow" : "window.commit"), context: child)
                await runtime.closeWindow(id: child.windowID)
            }
            var expected = mode == "ordinary" ? [] : ["chapter"]
            if mode != "skipped" && mode != "cancelChild" { expected.append("chapters") }
            if ["loaded", "empty", "ordinary"].contains(mode) { expected.append("reader") }
            let events = await log.events
            XCTAssertEqual(events, expected, mode)
            if mode == "disposed" { continue }
            let control = await runtime.dataSourceControl(windowID: id, dataSourceRef: "chapters")
            let failure = await runtime.dataSourceForm(windowID: id, dataSourceRef: "chapters")
            XCTAssertFalse(control.loading, mode)
            if mode == "denied" || mode == "ordinary" || mode == "timeout" {
                XCTAssertNotNil(control.error, mode)
                XCTAssertEqual(failure["status"], .number(mode == "timeout" ? 0 : 403), mode)
            } else {
                XCTAssertNil(control.error, mode)
                XCTAssertNil(failure["status"], mode)
            }
        }
    }
}

extension WindowResultTests {
    func testReviewedDirtyStatusUsesOnlyTheDeclaredFormAndRetiresTransientEdits() async throws {
        for mode in ["unmounted", "prefill", "latePrefill", "unrelated", "lateEdit", "lateReset", "editReset", "receiptReset",
                     "alreadyDirty", "expectDirty", "undeclared", "unknownField", "wrongType", "missing"] {
            let (runtime, parent) = await setup()
            let id = parent.windowID
            let source = ExecutionContext(windowID: id, dataSourceRef: "membership")
            let draft = WindowIdentity(windowID: id).dataSourceID(ref: source.dataSourceRef)
            func seed() async {
                await runtime.execute(.init(action: "dataSource.setFormData"), context: source,
                                      args: ["values": .object(["name": .string("Original")])])
            }
            func edit() async {
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: source.dataSourceRef, values: ["name": .string("Edit")])
            }
            if ["prefill", "editReset", "receiptReset"].contains(mode) { await seed() }
            if mode == "alreadyDirty" || mode == "expectDirty" { await edit() }
            var spec = try target()
            let rule: Row = ["parameter": .string("clean"), "source": .string("formStatus"),
                "field": .string(mode == "unknownField" ? "dirty.value" : "dirty"),
                "dataSourceRef": .string(mode == "undeclared" ? "unknown" : "membership")]
            spec["reviewedScope"] = .array((spec["reviewedScope"]?.arrayValue ?? []) + [.object(rule)])
            if mode != "missing" {
                spec["parameters"] = .object(["OwnerId": .number(7), "clean": mode == "wrongType" ? .string("false") : .bool(mode == "expectDirty")])
            }
            if ["alreadyDirty", "undeclared", "unknownField", "wrongType", "missing"].contains(mode) {
                let result = await runtime.execute(.init(action: "Library.open", event: "onClick"),
                                                   context: parent, args: ["target": .object(spec)])
                let count = await runtime.windows.count
                XCTAssertEqual(result, .bool(false), mode)
                XCTAssertEqual(count, 1, mode)
                continue
            }
            let child = try await open(runtime, parent, spec)
            switch mode {
            case "latePrefill": await seed()
            case "unrelated": await runtime.setDataSourceForm(windowID: id, dataSourceRef: "shelf", values: ["other": .bool(true)])
            case "lateEdit": await edit()
            case "lateReset", "editReset": await edit(); await seed()
            case "receiptReset":
                let disposition = await runtime.dataSourceRuntime.applySubmittedFormPatch(dataSourceID: draft,
                    submitted: ["name": .string("Original")], patch: ["name": .string("Revised")], files: [:],
                    guardedFields: [], guardedValueFields: [], presentation: nil, receiptLifetime: nil, receiptSelection: nil)
                XCTAssertEqual(disposition, .apply)
                await seed()
            default: break
            }
            await runtime.execute(.init(action: "Chapter.save"), context: child)
            let result = await runtime.windowFormJSONValue(windowID: id)
            let snapshot = await runtime.dataSourceRuntime.registeredSnapshot(dataSourceID: draft)
            let stale = ["lateEdit", "lateReset", "editReset", "receiptReset"].contains(mode)
            XCTAssertEqual(result["deliveries"], stale ? nil : .number(1), mode)
            XCTAssertTrue(snapshot?.buttonInputs.isEmpty ?? true, mode)
            if mode == "unmounted" { XCTAssertNil(snapshot) }
        }
    }
}

extension WindowResultTests {
    func testOneReviewedParameterCanConstrainMultipleFormsAndWindowFields() async throws {
        let refs = ["shelf", "membership", "notes", "author", "edition", "review"]
        let base = library()
        let metadata = WindowMetadata(namespace: base.namespace,
            dataSources: Dictionary(uniqueKeysWithValues: refs.map { ($0, DataSourceDef()) }),
            actions: base.actions, authorizationSnapshot: base.authorizationSnapshot)
        var spec = try target()
        spec["parameters"] = .object(["OwnerId": .number(7), "proof": .object([
            "clean": .bool(false), "count": .number(0), "active": .bool(true)
        ])])
        var rules = spec["reviewedScope"]?.arrayValue ?? []
        rules.append(.object(["source": .string("collection"), "dataSourceRef": .string("membership"),
                              "field": .string("0.active"), "parameter": .string("proof.active")]))
        for field in ["books", "holds"] {
            rules.append(.object(["source": .string("windowForm"), "field": .string(field), "parameter": .string("proof.count")]))
        }
        for ref in refs {
            rules.append(.object(["source": .string("formStatus"), "dataSourceRef": .string(ref),
                                  "field": .string("dirty"), "parameter": .string("proof.clean")]))
        }
        spec["reviewedScope"] = .array(rules)
        for change in ["none", "membership", "review", "holds"] {
            let (runtime, parent) = await setup()
            let id = parent.windowID
            await runtime.updateWindowInline(id: id, title: "Library", metadata: metadata)
            await runtime.setWindowFormValue(windowID: id, values: ["OwnerId": .number(7), "books": .number(0), "holds": .number(0)])
            await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: [["active": .bool(true)]])
            let child = try await open(runtime, parent, spec)
            if change == "holds" {
                for count in [1.0, 0] { await runtime.setWindowFormValue(windowID: id, values: ["holds": .number(count)]) }
            } else if change != "none" {
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: change, values: ["text": .string("new")])
                await runtime.setDataSourceForm(windowID: id, dataSourceRef: change, values: [:])
            }
            await runtime.execute(.init(action: "Chapter.save"), context: child)
            let state = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(state["deliveries"], change == "none" ? .number(1) : nil, change)
        }
    }
}
