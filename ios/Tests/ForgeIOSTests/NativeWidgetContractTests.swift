import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

final class NativeWidgetContractTests: XCTestCase {
    func testDraftSchemaGuardsNativeMutationBeforeCallingNamedValidation() async throws {
        let data = Data(#"""
        {
          "view":{"content":{"id":"draft","fetchData":false}},
          "dataSource":{"draft":{"autoFetch":false},"writer":{"autoFetch":false}},
          "actions":{"code":"({checkDraft: ({form}) => form.title === 'Reserved' ? 'Choose another title.' : ''})"},
          "schemas":{"draft":{"type":"object","invariants":[
            {"assert":{"field":"title","notEmpty":true},"message":"Enter a title."}
          ]}}
        }
        """#.utf8)
        let metadata = try JSONDecoder().decode(WindowMetadata.self, from: data)
        let draft = try JSONDecoder().decode(DraftFormSpec.self, from:
            Data(#"{"validation":{"schemaRef":"draft"},"validate":"checkDraft","submit":{"dataSourceRef":"writer"}}"#.utf8))
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(key: "draft-schema", title: "Draft", metadata: metadata)

        let invalid: [String: JSONValue] = ["title": .string("")]
        await runtime.setDataSourceForm(windowID: window.id, dataSourceRef: "draft", values: invalid)
        let rejected = await runtime.executeMutationCommand(windowID: window.id, sourceDataSourceRef: "draft",
            command: try XCTUnwrap(draft.submit), extras: NativeDraftState.submitExtras(invalid), draftForm: draft)
        XCTAssertFalse(rejected.accepted)
        XCTAssertTrue(rejected.error?.contains("Enter a title.") == true)

        let reserved = await runtime.draftValidationMessage(windowID: window.id, source: "draft", spec: draft,
            form: ["title": .string("Reserved")])
        XCTAssertEqual(reserved, "Choose another title.")
        let valid = await runtime.draftValidationMessage(windowID: window.id, source: "draft", spec: draft,
            form: ["title": .string("Available")])
        XCTAssertEqual(valid, "")

        let unavailable = try JSONDecoder().decode(DraftFormSpec.self, from:
            Data(#"{"validation":{"schemaRef":"missing"}}"#.utf8))
        let message = await runtime.draftValidationMessage(windowID: window.id, source: "draft", spec: unavailable, form: [:])
        XCTAssertEqual(message, "Draft validation schema is unavailable: missing.")
    }

    func testNativeChartTypeNormalizationMatchesSharedAliasesAndDefault() {
        XCTAssertEqual(normalizeNativeChartType(nil), "line")
        XCTAssertEqual(normalizeNativeChartType("Horizontal-Bar"), "horizontal_bar")
        XCTAssertEqual(normalizeNativeChartType("horizontalBar"), "horizontal_bar")
        XCTAssertEqual(normalizeNativeChartType("funnel"), "funnel_bar")
        XCTAssertEqual(normalizeNativeChartType("stackedBar"), "stacked_bar")
    }
    func testConditionalEditabilitySurvivesItemRoundTrip() throws {
        let raw = Data(#"{"id":"contact","readOnlyWhen":{"source":"authorization","field":"resource.capabilities.write","notEquals":true}}"#.utf8)
        let item = try JSONDecoder().decode(ItemDef.self, from: raw)
        let encoded = try JSONEncoder().encode(item)
        let restored = try JSONDecoder().decode(ItemDef.self, from: encoded)
        XCTAssertEqual(restored.properties["readOnlyWhen"], item.properties["readOnlyWhen"])
        XCTAssertNotNil(restored.properties["readOnlyWhen"])
        let condition = try JSONDecoder().decode(DashboardConditionDef.self, from: JSONEncoder().encode(restored.properties["readOnlyWhen"]!))
        XCTAssertTrue(DashboardRuntime.evaluateDashboardCondition(condition, authorization: [:]))
        XCTAssertFalse(DashboardRuntime.evaluateDashboardCondition(condition, authorization: ["resource": ["capabilities": ["write": true]]]))
    }

    func testHiddenBindingClassSurvivesMetadataRoundTrip() throws {
        let data = Data(#"{"id":"loader","className":"extra forge-container-hidden","dataSourceRef":"lookup","fetchData":true}"#.utf8)
        let container = try JSONDecoder().decode(ContainerDef.self, from: data)
        let restored = try JSONDecoder().decode(ContainerDef.self, from: JSONEncoder().encode(container))
        XCTAssertTrue(restored.isHiddenBinding)
        XCTAssertEqual(restored.dataSourceRef, "lookup")
        XCTAssertEqual(restored.fetchData, true)
        XCTAssertFalse(ContainerDef(id: "visible").isHiddenBinding)
    }

    func testObjectEditorPreservesPayloadWhileLabelUsesDisplayName() throws {
        let value: JSONValue = .object(["name": .string("Pacific Time"), "utcOffset": .number(-8), "id": .number(7)])
        let encoded = NativeWidgetContract.editorText(value, kind: "object")
        XCTAssertEqual(NativeWidgetContract.input(encoded, kind: "object"), value)
        XCTAssertEqual(NativeWidgetContract.editorText(value, kind: "label"), "Pacific Time (GMT -8)")
        XCTAssertEqual(NativeWidgetContract.text(.object(["name": .string("Zone"), "utcOffset": .string("nan")])), "Zone")
    }

    private func fixtures() throws -> [String: JSONValue] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: root.appendingPathComponent("src/components/primitives/nativeWidgetContract.fixtures.json"))).objectValue!
    }
    func testSharedWidgetClassificationAndValues() throws {
        let fixture = try fixtures()
        for entry in fixture["booleans"]!.arrayValue!.compactMap(\.objectValue) { XCTAssertEqual(NativeWidgetContract.truthy(entry["value"]), entry["expected"]?.boolValue) }
        for widget in fixture["widgets"]!.arrayValue! {
            let item = ItemDef(widget: widget.stringValue!, id: "field")
            XCTAssertTrue(NativeWidgetContract.kinds.contains(NativeWidgetContract.kind(item)))
        }
        for value in fixture["classification"]!.arrayValue! {
            let entry = value.objectValue!
            let item = try JSONDecoder().decode(ItemDef.self, from: JSONEncoder().encode(entry["item"]!))
            XCTAssertEqual(NativeWidgetContract.kind(item), entry["expected"]?.stringValue)
        }
        for value in fixture["inputs"]!.arrayValue! {
            let entry = value.objectValue!
            let parsed = NativeWidgetContract.input(entry["text"]!.stringValue!, kind: entry["kind"]!.stringValue!)
            if entry["invalid"] == .bool(true) { XCTAssertNil(parsed) } else { XCTAssertEqual(parsed, entry["expected"]) }
        }
    }
    func testSharedDatePresetsAndTabPolicy() throws {
        let fixture = try fixtures()
        for value in fixture["presets"]!.arrayValue! {
            let entry = value.objectValue!
            let actual = NativeDateRangePreset.resolve(entry["value"]!.stringValue!, now: ISO8601DateFormatter().date(from: entry["now"]!.stringValue!)!, timeZone: entry["timeZone"]?.stringValue ?? "UTC")
            XCTAssertEqual(actual.map(JSONValue.object) ?? .null, entry["expected"])
        }
        for value in fixture["tabs"]!.arrayValue! {
            let entry = value.objectValue!
            let ids = entry["ids"]!.arrayValue!.compactMap(\.stringValue)
            let selected = StableTabsState.selected(ids: ids, requested: entry["requested"]?.stringValue, fallback: entry["default"]?.stringValue)
            XCTAssertEqual(selected, entry["selected"]?.stringValue)
            XCTAssertEqual(StableTabsState.mounted(ids: ids, selected: selected, visited: Set(entry["visited"]!.arrayValue!.compactMap(\.stringValue)), keepVisited: entry["keepVisited"] == .bool(true), activeOnly: entry["activeOnly"] == .bool(true)), entry["mounted"]!.arrayValue!.compactMap(\.stringValue))
        }
    }
    func testPrimitiveScopesAndTypedOptionsSurviveRoundTrip() throws {
        let raw = #"{"id":"root","dataSourceRef":"reader","resourceHeader":{"dataSourceRef":"identity"},"draftForm":{"dataSourceRef":"editor"},"mutationCommand":{"dataSourceRef":"writer"}}"#
        let container = try JSONDecoder().decode(ContainerDef.self, from: Data(raw.utf8))
        let parts = PrimitivePairing.scopedContainers(container)
        XCTAssertEqual(parts.first { $0.resourceHeader != nil }?.dataSourceRef, "identity")
        XCTAssertEqual(parts.first { $0.draftForm != nil }?.dataSourceRef, "editor")
        XCTAssertEqual(parts.first { $0.mutationCommand != nil }?.dataSourceRef, "reader")
        XCTAssertTrue(parts.allSatisfy { ($0.resourceHeader != nil ? 1 : 0) + ($0.draftForm != nil ? 1 : 0) + ($0.mutationCommand != nil ? 1 : 0) == 1 })
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(#"{"widget":"select","disabled":true,"options":[{"value":2,"label":"Two"},{"value":false,"label":"No"}]}"#.utf8))
        XCTAssertEqual(NativeWidgetContract.options(item).map(\.0), [.number(2), .bool(false)])
        XCTAssertTrue(NativeWidgetContract.disabled(item))
        let decoded = try JSONDecoder().decode(ItemDef.self, from: JSONEncoder().encode(item))
        XCTAssertEqual(NativeWidgetContract.options(decoded).map(\.0), [.number(2), .bool(false)])
    }

    func testObjectBackedLabelsUseSemanticNativeText() {
        XCTAssertEqual(
            NativeWidgetContract.text(.object([
                "name": .string("America/Los_Angeles"),
                "description": .string("Pacific Time"),
                "utcOffset": .number(-8),
                "utcDstOffset": .number(-7)
            ])),
            "Pacific Time (GMT -8/-7)"
        )
        XCTAssertEqual(
            NativeWidgetContract.text(.object(["id": .number(7), "caption": .string("Retail")])),
            "Retail"
        )
        XCTAssertTrue(NativeWidgetContract.text(.object(["id": .number(7)])).contains("\"id\""))
    }
    func testNativeOptionEqualityBridgesNumericStrings() {
        XCTAssertTrue(NativeWidgetContract.equivalent(.number(8), .string("8")))
        XCTAssertTrue(NativeWidgetContract.equivalent(.string("45.0"), .number(45)))
        XCTAssertFalse(NativeWidgetContract.equivalent(.string("45"), .number(8)))
        XCTAssertFalse(NativeWidgetContract.equivalent(.string("08x"), .number(8)))
    }
    func testDraftBaselineResetAndSuccessfulSaveContract() {
        let initial: [String: JSONValue] = ["id": .number(1), "name": .string("Before")]
        let edited: [String: JSONValue] = ["id": .number(1), "name": .string("After")]
        var state = NativeDraftState(baseline: initial)
        XCTAssertFalse(state.dirty(initial))
        XCTAssertTrue(state.dirty(edited))
        XCTAssertEqual(NativeDraftState.submitExtras(edited), ["data": .object(edited)])
        XCTAssertEqual(state.resetExtras(edited), ["values": .object(initial)])
        state.baseline = edited // Only the succeeded callback advances the baseline.
        XCTAssertFalse(state.dirty(edited))
        XCTAssertTrue(state.dirty(["id": .number(1), "name": .string("Edited during save")]))
    }

    func testSchemaDispatchPreservesTextSecureAndArrayEditors() throws {
        let form = try JSONDecoder().decode(SchemaBasedFormDef.self, from: Data(#"{"schema":{"type":"object","properties":{"name":{"type":"string"},"secret":{"type":"string","format":"password"},"data":{"type":"array"},"number":{"type":"number","enum":[1,2]}}}}"#.utf8))
        let kinds = Dictionary(uniqueKeysWithValues: SchemaFormRuntime.resolvedFields(for: form).map { ($0.key, NativeWidgetContract.kind(SchemaFormRuntime.nativeItem(for: $0))) })
        XCTAssertEqual(kinds["name"], "text")
        XCTAssertEqual(kinds["secret"], "password")
        XCTAssertEqual(kinds["data"], "object")
        XCTAssertEqual(kinds["number"], "select")
    }

    func testStaticOptionsApplyCurrentVisibilityAndPreservePredicateMetadata() throws {
        let json = #"""
        {"type":"select","options":[
          {"value":7,"label":"Common"},
          {"value":"extra","default":true,"visibleWhen":{"source":"authorization","field":"principal.features","contains":"extra"}},
          {"value":false,"hiddenWhen":{"source":"authorization","field":"principal.roles","contains":"limited"}}
        ]}
        """#
        let original = try JSONDecoder().decode(ItemDef.self, from: Data(json.utf8))
        let item = try JSONDecoder().decode(ItemDef.self, from: JSONEncoder().encode(original))
        func values(features: [String], roles: [String]) -> [JSONValue] {
            let options = NativeWidgetContract.visibleOptions(item.options) { condition in
                DashboardRuntime.evaluateDashboardCondition(condition, authorization: ["principal": ["features": features, "roles": roles]])
            }
            XCTAssertEqual(NativeWidgetContract.initialValue(item, declared: options), features.contains("extra") ? .string("extra") : nil)
            return NativeWidgetContract.options(item, declared: options).map(\.0)
        }
        XCTAssertEqual(values(features: [], roles: []), [.number(7), .bool(false)])
        XCTAssertEqual(values(features: ["extra"], roles: ["limited"]), [.number(7), .string("extra")])
        XCTAssertEqual(values(features: [], roles: ["limited"]), [.number(7)])
    }

    func testRootWidgetAttributesAreNotLostWhenMetadataIsExported() throws {
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(#"{"id":"amount","widget":"currency","default":12,"min":0,"accept":".csv","timeZone":"America/Los_Angeles"}"#.utf8))
        let encoded = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(item)).objectValue!
        XCTAssertEqual(encoded["default"], .number(12))
        XCTAssertEqual(encoded["min"], .number(0))
        XCTAssertEqual(encoded["timeZone"], .string("America/Los_Angeles"))
    }

}
