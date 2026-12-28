import SwiftUI
import XCTest

@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

#if os(macOS)
    import AppKit
#endif

private actor TableReads {
    var refs: [String] = []
    func record(_ ref: String) -> Int {
        refs.append(ref)
        return refs.filter { $0 == ref }.count
    }
}

final class TableSourceBindingTests: XCTestCase {
    private let document = #"""
        {
          "windowKey":"catalog","namespace":"Catalog",
          "dataSource":{"records":{},"favorites":{},"save":{"autoFetch":false}},
          "actions":{"code":"({changed:({event,context})=>{const s=context.signals.windowForm;if(event.target.value!==s.peek().mode)throw Error('Mode was not committed');s.value={...s.peek(),lastMode:event.target.value};}})"},
          "view":{"content":{"dataSourceRef":"records","containers":[
            {"id":"hidden","className":"forge-container-hidden","dataSourceRef":"save","fetchData":false},
            {"id":"browse","fetchData":true,"dataSourceRefSelector":"mode","dataSourceRefSource":"windowForm",
             "dataSourceRefs":{"all":"records","starred":"favorites","missing":"unassigned"},
             "editableCollection":{"selection":{"mode":"multi"},"operations":[]},
             "table":{"columns":[{"id":"name","name":"Name"}],"toolbar":{"items":[
               {"id":"period","type":"select","scope":"windowForm","value":"recent","options":[{"label":"Recent","value":"recent"}]},
               {"id":"mode","type":"select","scope":"windowForm","options":[{"label":"All","value":"all"},{"label":"Starred","value":"starred"}],
                "on":[{"event":"onChange","handler":"Catalog.changed"}]},
               {"id":"refresh","label":"Refresh","on":[{"event":"onClick","handler":"dataSource.fetchCollection"}]}
             ]}}}
          ]}}
        }
        """#

    func testTypedSelectorRoundTripAndFallback() throws {
        let raw = #"""
            {"id":"browse","dataSourceRef":" fallback ","dataSourceSelector":" options.0.mode ","dataSourceRefSource":"filter",
             "dataSourceRefs":{"true":" enabled ","0":"zero","empty":" "},"table":{"columns":[]}}
            """#
        let value = try JSONDecoder().decode(ContainerDef.self, from: Data(raw.utf8))
        let restored = try JSONDecoder().decode(ContainerDef.self, from: JSONEncoder().encode(value))
        let binding = try XCTUnwrap(TableSourceBinding(restored, inherited: "outer"))
        XCTAssertEqual(binding.source, "filter")
        XCTAssertEqual(binding.fallback, "fallback")
        for (key, expected): (JSONValue, String) in [
            (.bool(true), "enabled"), (.number(0), "zero"), (.string("empty"), "fallback"), (.null, "fallback"),
        ] {
            XCTAssertEqual(binding.resolve(["options": .array([.object(["mode": key])])], fallback: binding.fallback), expected)
        }
        XCTAssertEqual(binding.resolve([:], fallback: binding.fallback), "fallback")
        XCTAssertNil(TableSourceBinding(ContainerDef(id: "static", dataSourceRef: "records"), inherited: nil))
    }

    func testNonMappingReferencesSurviveUnrelatedContainersAndNeverSelectATableSource() throws {
        for raw in [
            #"{"id":"section","dataSourceRefs":["cards","events"]}"#,
            #"{"id":"grid","table":{"columns":[]},"dataSourceRefSelector":"preview","dataSourceRefs":["publish"]}"#,
            #"{"id":"notes","dataSourceRefs":{"scope":{"reader":"notes"}}}"#,
        ] {
            let data = Data(raw.utf8)
            let container = try JSONDecoder().decode(ContainerDef.self, from: data)
            XCTAssertNil(TableSourceBinding(container, inherited: nil))
            let before = try JSONDecoder().decode(JSONValue.self, from: data)
            let after = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(container))
            XCTAssertEqual(before.objectValue?["dataSourceRefs"], after.objectValue?["dataSourceRefs"])
        }
    }

    private func station() throws -> WindowMetadata {
        let root = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { path, _ in path.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("testdata/table-source-binding/window.json"))
        return try JSONDecoder().decode(WindowMetadata.self, from: data)
    }

    @MainActor
    func testNoInferredReaderFromHiddenChildOrUnrelatedCatalogEntries() async throws {
        var metadata = try station()
        let raw = try JSONEncoder().encode(metadata)
        var root = try XCTUnwrap(JSONSerialization.jsonObject(with: raw) as? [String: Any])
        var view = try XCTUnwrap(root["view"] as? [String: Any])
        var content = try XCTUnwrap(view["content"] as? [String: Any])
        content.removeValue(forKey: "dataSourceRef")
        view["content"] = content
        root["view"] = view
        metadata = try JSONDecoder().decode(WindowMetadata.self, from: JSONSerialization.data(withJSONObject: root))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "weatherStation", title: "Station", metadata: metadata).id
        let table = try XCTUnwrap(metadata.view?.content?.containers.last)
        let binding = try XCTUnwrap(TableSourceBinding(table, inherited: nil))
        var observed: [String?] = []
        let watch = Task { await binding.observe(runtime: runtime, windowID: id) { observed.append($0) } }
        defer { watch.cancel() }
        try await waitFor("unbound table") { !observed.isEmpty }
        XCTAssertEqual(observed, [nil])
        await runtime.setWindowFormValue(windowID: id, values: ["display": .object(["interval": .string("dispatchAlert")])])
        try await waitFor("unknown key is not a datasource") { observed.count == 2 }
        XCTAssertEqual(observed, [nil, nil])
        await runtime.setWindowFormValue(windowID: id, values: ["display": .object(["interval": .string("predicted")])])
        try await waitFor("mapped table") { observed.last == "outlook" }
    }

    @MainActor
    func testStaticSelectorKeepsRefreshAndMappedToolbarDoesNotGuessAReader() async throws {
        let metadata = try station()
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "weatherStation", title: "Station", metadata: metadata).id
        let window = await runtime.windowContext(id: id)
        let reads = TableReads()
        await runtime.registerDataSourceLoader { request in
            _ = await reads.record(request.dataSourceRef)
            return .init(rows: [])
        }
        let table = try XCTUnwrap(metadata.view?.content?.containers.last)
        let binding = try XCTUnwrap(TableSourceBinding(table, inherited: nil))
        let control = try JSONDecoder().decode(
            ToolbarItemDef.self, from: Data(#"{"id":"unitPicker","scope":"windowForm","field":"unit","type":"select"}"#.utf8))
        let mapped = TableWindowFormSelector(
            item: control, runtime: runtime, window: window, dataSourceRef: "outlook", sourceBinding: binding)
        await mapped.select(.string("metric"))
        let before = await reads.refs
        XCTAssertTrue(before.isEmpty)
        let ordinary = TableWindowFormSelector(item: control, runtime: runtime, window: window, dataSourceRef: "measurements")
        await ordinary.select(.string("imperial"))
        let form = await runtime.windowFormJSONValue(windowID: id)
        let after = await reads.refs
        XCTAssertEqual(form["unit"], .string("imperial"))
        XCTAssertEqual(after, ["measurements"])
    }

    @MainActor
    private func waitFor(_ reason: String, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(6)
        while !(await condition()) {
            if ContinuousClock.now > deadline {
                XCTFail("Timed out waiting for " + reason)
                return
            }
            try await Task.sleep(for: .milliseconds(15))
        }
    }

    @MainActor
    func testExistingScopesFollowTheBoundSourceWithoutFetching() async throws {
        for source in ["form", "filters", "filter", "input"] {
            let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(document.utf8))
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "catalog", title: "Catalog", metadata: metadata).id
            await runtime.registerDataSourceLoader { _ in
                XCTFail("Resolving a selector must not load data")
                return nil
            }
            var container = try XCTUnwrap(metadata.view?.content?.containers.last)
            container.dataSourceRefSource = source
            if source == "input" { container.dataSourceRefSelector = "parameters.mode" }
            let binding = try XCTUnwrap(TableSourceBinding(container, inherited: "records"))
            var changes: [String?] = []
            let task = Task { await binding.observe(runtime: runtime, windowID: id) { changes.append($0) } }
            defer { task.cancel() }
            try await waitFor("fallback") { changes.first == "records" }
            let mode: [String: JSONValue] = ["mode": .string("starred")]
            switch source {
            case "form": await runtime.setDataSourceForm(windowID: id, dataSourceRef: "records", values: mode)
            case "input": await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "records", parameters: mode)
            default:
                await runtime.replaceDataSourceFilter(
                    windowID: id, dataSourceRef: "records", filter: mode, resetPage: true, fetch: false)
            }
            try await waitFor(source) { changes.last == "favorites" }
        }
    }

    #if os(macOS)
        @MainActor
        func testMountedTableUsesOnlySelectedReaderAndReusesEmptyPage() async throws {
            let runtime = ForgeRuntime(targetContext: .init(platform: "ios", formFactor: "phone", surface: "app"))
            let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(document.utf8))
            let id = await runtime.openWindowInline(key: "catalog", title: "Catalog", metadata: metadata).id
            let context = await runtime.windowContext(id: id)
            let reads = TableReads()
            await runtime.registerDataSourceLoader { request in
                _ = await reads.record(request.dataSourceRef)
                return .init(rows: request.dataSourceRef == "favorites" ? [] : [["name": .string("First")]])
            }
            // A restored choice must prevent even a transient read of the fallback.
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("starred")])
            let resolved = await runtime.windowMetadata(id: id)
            let live = try XCTUnwrap(resolved)
            let container = try XCTUnwrap(live.view?.content?.containers.last)
            let toolbar = try XCTUnwrap(container.table?.toolbar)
            let control = try XCTUnwrap(toolbar.items.first { $0.id == "mode" })
            let binding = try XCTUnwrap(TableSourceBinding(container, inherited: nil))
            let host = mount(WindowContentView(runtime: runtime, window: context, metadata: live))
            defer {
                host.orderOut(nil)
                host.contentView = nil
            }
            try await waitFor("initial starred empty page") {
                await runtime.registeredDataSourceSnapshot(windowID: id, dataSourceRef: "favorites")?.collection != nil
            }
            func select(_ mode: String, from ref: String) async {
                let picker = TableWindowFormSelector(
                    item: control, runtime: runtime, window: context, dataSourceRef: ref, sourceBinding: binding)
                await picker.select(.string(mode))
            }
            await select("all", from: "favorites")
            try await waitFor("all page") { await runtime.dataSourceCollection(windowID: id, dataSourceRef: "records").count == 1 }
            await select("starred", from: "records")
            try await waitFor("change handler") { await runtime.windowFormJSONValue(windowID: id)["lastMode"] == .string("starred") }
            let refresh = try XCTUnwrap(toolbar.items.first { $0.id == "refresh" }?.on.first)
            await runtime.execute(refresh, context: .init(windowID: id, dataSourceRef: "favorites"))
            await select("all", from: "favorites")
            try await waitFor("return to all") { await runtime.windowFormJSONValue(windowID: id)["lastMode"] == .string("all") }
            let seen = await reads.refs
            XCTAssertEqual(seen, ["favorites", "records", "favorites"])
        }

        @MainActor
        func testMountedSwitchSkipsMissingMappingAndPreservesDenialUntilRetry() async throws {
            let runtime = ForgeRuntime()
            let metadata = try JSONDecoder().decode(WindowMetadata.self, from: Data(document.utf8))
            let id = await runtime.openWindowInline(key: "catalog", title: "Catalog", metadata: metadata).id
            let context = await runtime.windowContext(id: id)
            let reads = TableReads()
            await runtime.registerDataSourceLoader { request in
                let count = await reads.record(request.dataSourceRef)
                if request.dataSourceRef == "favorites" && count == 1 { throw URLError(.userAuthenticationRequired) }
                return .init(rows: [["name": .string(request.dataSourceRef)]])
            }
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("missing")])
            let host = mount(WindowContentView(runtime: runtime, window: context, metadata: metadata))
            defer {
                host.orderOut(nil)
                host.contentView = nil
            }
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("starred")])
            try await waitFor("refused selected read") {
                await runtime.dataSourceControl(windowID: id, dataSourceRef: "favorites").error != nil
            }
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("unknown")])
            try await waitFor("inherited fallback") {
                await runtime.dataSourceCollection(windowID: id, dataSourceRef: "records").count == 1
            }
            await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "records", parameters: ["scope": .number(2)])
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("starred")])
            await runtime.execute(
                ExecutionDef(action: "dataSource.fetchCollection"), context: .init(windowID: id, dataSourceRef: "favorites"))
            let recovered = await runtime.dataSourceCollection(windowID: id, dataSourceRef: "favorites")
            XCTAssertEqual(recovered, [["name": .string("favorites")]])
            await runtime.setWindowFormValue(windowID: id, values: ["mode": .string("all")])
            try await waitFor("new scope after returning") {
                await runtime.registeredDataSourceSnapshot(windowID: id, dataSourceRef: "records")?.stale == false
            }
            let seen = await reads.refs
            XCTAssertEqual(seen, ["favorites", "records", "favorites", "records"])
        }

        @MainActor
        func testSharedStationFixtureUsesNestedSelectorAndOnlyTheDeclaredFallback() async throws {
            let metadata = try station()
            let runtime = ForgeRuntime()
            let id = await runtime.openWindowInline(key: "weatherStation", title: "Station", metadata: metadata).id
            let context = await runtime.windowContext(id: id)
            let reads = TableReads()
            await runtime.registerDataSourceLoader { request in
                _ = await reads.record(request.dataSourceRef)
                return .init(rows: [["temperature": .number(18)]])
            }
            func show(_ interval: JSONValue) async {
                await runtime.execute(
                    ExecutionDef(action: "dataSource.setWindowFormData"),
                    context: .init(windowID: id), args: ["payload": .object(["display": .object(["interval": interval])])])
            }
            await show(.string("observed"))
            let host = mount(WindowContentView(runtime: runtime, window: context, metadata: metadata))
            defer {
                host.orderOut(nil)
                host.contentView = nil
            }
            try await waitFor("observations") {
                await runtime.dataSourceCollection(windowID: id, dataSourceRef: "measurements").count == 1
            }
            await show(.string("predicted"))
            try await waitFor("forecast") { await runtime.dataSourceCollection(windowID: id, dataSourceRef: "outlook").count == 1 }
            // Give the fallback a new input so returning to it is an observable cold load.
            await runtime.setDataSourceInputParameters(
                windowID: id, dataSourceRef: "measurements", parameters: ["revision": .number(2)])
            await show(.string("missing"))
            try await waitFor("explicit content fallback") { await reads.refs.count >= 3 }
            let calls = await reads.refs
            XCTAssertEqual(calls, ["measurements", "outlook", "measurements"])
        }

        @MainActor
        private func mount(_ content: WindowContentView) -> NSWindow {
            _ = NSApplication.shared
            let host = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 640, height: 480), styleMask: [.borderless], backing: .buffered, defer: false)
            host.alphaValue = 0
            host.contentView = NSHostingView(rootView: content)
            host.orderBack(nil)
            return host
        }
    #endif
}
