import XCTest
@testable import ForgeIOSRuntime

private actor CancellableReads {
    private(set) var refs: [String] = []
    private(set) var interrupted = 0

    func load(_ request: ForgeRuntime.DataSourceFetchRequest, suspend: Bool) async throws -> ForgeRuntime.DataSourceFetchResult {
        refs.append(request.dataSourceRef)
        XCTAssertEqual(request.resolvedInputs, ["book": .number(7)])
        if suspend {
            do {
                try await Task.sleep(for: .seconds(3))
                XCTFail("The loader did not receive cancellation")
            } catch is CancellationError {
                interrupted += 1
                // A transport may still return a receipt after it was canceled.
            }
        }
        return .init(rows: [["id": .number(7)]])
    }
}

final class AbortSignalTests: XCTestCase {
    private func fixture(_ body: String, asynchronous: Bool = true) async throws -> (ForgeRuntime, ExecutionContext) {
        let code = """
        ({load:\(asynchronous ? "async" : "")({context})=>{
          const controller=new window.AbortController(), signal=controller.signal;
          const load=()=>context.Context('detail').handlers.dataSource.fetchRecords({parameters:{book:7},signal});
          \(body)
        }})
        """
        let raw: [String: Any] = [
            "namespace": "Library", "actions": ["code": code],
            "dataSource": ["draft": ["autoFetch": false], "detail": ["autoFetch": false]],
            "dialogs": [["id":"editor", "dataSourceRef":"draft", "fetchOnOpen":false,
                         "on":[["event":"onOpen", "handler":"Library.load"]]]],
        ]
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: raw))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "books", title: "Books", metadata: metadata).id
        return (runtime, ExecutionContext(windowID: id, dataSourceRef: "draft"))
    }

    private let action = ExecutionDef(action: "Library.load", event: "onClick")

    func testAbortSignalsAreLocalToEachInvocationAndRespectEventAndReasonIdentity() async throws {
        let (runtime, context) = try await fixture(#"""
            if(!(signal instanceof AbortSignal) || window.AbortSignal!==globalThis.AbortSignal ||
               signal.aborted || signal.reason!==undefined) throw Error('Initial state');
            signal.throwIfAborted();
            const reason={why:'replaced'}, events=[];
            const listen=function(event){
              if(event.type==='abort' && this===signal && event.target===signal && signal.aborted)events.push('listener');
            };
            const removed=()=>events.push('removed');
            signal.addEventListener('abort',listen,{once:true});
            signal.addEventListener('abort',listen);
            signal.addEventListener('abort',removed);
            signal.removeEventListener('abort',removed);
            signal.onabort=()=>events.push('onabort');
            controller.abort(reason);
            controller.abort('ignored');
            let thrown;
            try { signal.throwIfAborted(); } catch(e) { thrown=e; }
            const other=AbortSignal.abort();
            context.signals.windowForm.value={ok:thrown===reason && signal.reason===reason &&
                other.aborted && other.reason.name==='AbortError' && AbortSignal.abort(null).reason===null,
                events};
            return true;
            """#, asynchronous: false)
        for _ in 0..<2 {
            let outcome = await runtime.execute(action, context: context)
            let state = await runtime.windowFormJSONValue(windowID: context.windowID)
            XCTAssertEqual(outcome, .bool(true))
            XCTAssertEqual(state["ok"], .bool(true))
            XCTAssertEqual(state["events"], .array([.string("listener"), .string("onabort")]))
        }
    }

    func testAbortBeforeDispatchAndBetweenQueuedReadsSendsOnlyLiveRequests() async throws {
        for (body, expected) in [
            ("controller.abort(); await load()", 0),
            ("const task=load(); controller.abort(); await task", 0),
            ("const first=load(), second=load(); await first; controller.abort(); await second", 1),
            ("await load(); await load()", 2),
        ] {
            let (runtime, context) = try await fixture(body + "; context.signals.windowForm.value={done:true};return true;")
            let reads = CancellableReads()
            await runtime.registerDataSourceLoader { try await reads.load($0, suspend: false) }
            let outcome = await runtime.execute(action, context: context)
            let state = await runtime.windowFormJSONValue(windowID: context.windowID)
            let refs = await reads.refs
            XCTAssertEqual(refs, Array(repeating: "detail", count: expected), body)
            XCTAssertEqual(outcome, .bool(expected == 2), body)
            XCTAssertEqual(state["done"], expected == 2 ? .bool(true) : nil, body)
        }
    }

    func testSuccessHookKeepsTheReadOnUnrelatedOrEqualUpdates() async throws {
        let (runtime, context) = try await fixture("""
            const response=await load();
            context.signals.windowForm.value={received:response.rows[0].id};
            return true;
            """)
        let reads = CancellableReads()
        let id = context.windowID
        await runtime.registerDataSourceLoader { request in
            await runtime.setWindowFormValue(windowID: id, values: [:])
            await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "detail", parameters: ["other": .number(1)])
            return try await reads.load(request, suspend: false)
        }
        let captured = await runtime.mutationScope(windowID: id, source: context.dataSourceRef)
        let scope = try XCTUnwrap(captured)
        let reader = await runtime.dependentReader(scope: scope).read
        let result = try await DataSourceHookProjection.invokeReading(code: try XCTUnwrap(scope.metadata.actions?.code),
            function: "Library.load", scope: scope, collection: [], read: reader)
        let refs = await reads.refs
        XCTAssertEqual(refs, ["detail"])
        XCTAssertEqual(result.effects.first?.objectValue?["value"]?.objectValue?["received"], .number(7))
    }

    func testRetiringOwnerInterruptsOnlyItsReadAndSuppressesLateEffects() async throws {
        for change in ["close", "replace", "windowForm", "input", "dialog", "cancel"] {
            let (runtime, context) = try await fixture("""
                context.signals.windowForm.value={started:true};
                await load();
                await load();
                context.signals.windowForm.value={done:true};
                return true;
                """)
            let id = context.windowID
            let reads = CancellableReads()
            await runtime.registerDataSourceLoader { try await reads.load($0, suspend: true) }
            let task = Task {
                if change == "dialog" {
                    _ = await runtime.openDialog(windowID: id, dialogID: "editor", parameters: [:])
                } else {
                    _ = await runtime.execute(action, context: context)
                }
            }
            for _ in 0..<200 {
                if await !reads.refs.isEmpty { break }
                try await Task.sleep(for: .milliseconds(5))
            }
            switch change {
            case "close": await runtime.closeWindow(id: id)
            case "replace":
                let metadata = await runtime.windowMetadata(id: id)
                _ = await runtime.updateWindowInline(id: id, title: "Other", metadata: try XCTUnwrap(metadata))
            case "windowForm": await runtime.setWindowFormValue(windowID: id, values: ["book": .number(8)])
            case "input":
                await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "draft", parameters: ["id": .number(8)])
            case "dialog": await runtime.closeDialog(windowID: id, dialogID: "editor")
            default: task.cancel()
            }
            await task.value
            let refs = await reads.refs
            let interrupted = await reads.interrupted
            let state = await runtime.windowFormJSONValue(windowID: id)
            XCTAssertEqual(refs, ["detail"], change)
            XCTAssertEqual(interrupted, 1, change)
            XCTAssertNil(state["started"], change)
            XCTAssertNil(state["done"], change)
        }
    }
}
