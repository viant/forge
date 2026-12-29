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

    @MainActor
    func testPickerUsesOptionPolicyWithoutRemovingTheCurrentDisabledValue() throws {
        let json = #"""
        {"type":"select","options":[
          {"value":5,"label":"Standard"},
          {"label":"Missing value"},
          {"value":7,"label":"Configured",
            "visibleWhen":{"source":"authorization","field":"principal.features","contains":"extra"},
            "disabledWhen":{"not":{"all":[
              {"source":"collection","dataSourceRef":"settings","field":"0","exists":true},
              {"source":"collection","dataSourceRef":"settings","field":"0.key","equals":"choiceEnabled"},
              {"source":"collection","dataSourceRef":"settings","field":"0.value","equals":"true"}
            ]}}},
          {"value":8,"label":"Existing",
            "disabledWhen":{"not":{"source":"authorization","field":"principal.features","contains":"extra"}}}
        ]}
        """#
        let original = try JSONDecoder().decode(ItemDef.self, from: Data(json.utf8))
        let item = try JSONDecoder().decode(ItemDef.self, from: JSONEncoder().encode(original))
        XCTAssertEqual(menuListPredicateSources([item]) { _ in "form" }["settings"], ["collection"])
        XCTAssertEqual(item.options[2].disabledWhen?.not?.all.map(\.dataSourceRef), ["settings", "settings", "settings"])

        func checkPicker(features: [String], setting: String?, current: JSONValue,
                         labels: [String], disabled: Set<Int>, selected: Int,
                         attemptedIndex: Int, expectedChange: JSONValue?) {
            var changes: [JSONValue] = []
            let rows = setting.map { [["key": JSONValue.string("choiceEnabled"), "value": .string($0)]] } ?? []
            let authorization: [String: Any] = ["principal": ["features": features]]
            func evaluate(_ condition: DashboardConditionDef) -> Bool {
                evaluateMenuListCondition(
                    condition,
                    rows: [["value": .string("true")]],
                    authorization: authorization,
                    collections: ["settings": rows]
                )
            }
            let view = NativeWidgetView(
                item: item, value: current, onChange: { changes.append($0) },
                declaredOptions: NativeWidgetContract.visibleOptions(item.options, evaluate: evaluate),
                evaluateOptionCondition: evaluate
            )
            let picker = view.pickerOptions()
            XCTAssertTrue(picker.hasDisablePolicy)
            XCTAssertEqual(picker.choices.map(\.1), labels)
            XCTAssertEqual(picker.disabledIndices, disabled)
            XCTAssertEqual(picker.selection.wrappedValue, selected)
            picker.selection.wrappedValue = attemptedIndex
            XCTAssertEqual(changes, expectedChange.map { [$0] } ?? [])
        }

        checkPicker(features: ["extra"], setting: "true", current: .number(5),
                    labels: ["Standard", "Configured", "Existing"], disabled: [], selected: 0,
                    attemptedIndex: 1, expectedChange: .number(7))
        checkPicker(features: ["extra"], setting: "false", current: .string("7"),
                    labels: ["Standard", "Configured", "Existing"], disabled: [1], selected: 1,
                    attemptedIndex: 1, expectedChange: nil)
        checkPicker(features: ["extra"], setting: nil, current: .number(5),
                    labels: ["Standard", "Configured", "Existing"], disabled: [1], selected: 0,
                    attemptedIndex: 1, expectedChange: nil)
        checkPicker(features: [], setting: "true", current: .number(8),
                    labels: ["Standard", "Existing"], disabled: [1], selected: 1,
                    attemptedIndex: 0, expectedChange: .number(5))
        checkPicker(features: [], setting: "true", current: .number(5),
                    labels: ["Standard", "Existing"], disabled: [1], selected: 0,
                    attemptedIndex: 2, expectedChange: nil)
    }

    @MainActor
    func testPickerRechecksCurrentConditionsBeforeCommittingMenuSelection() throws {
        let json = #"""
        {"type":"select","options":[{"value":"optional",
          "visibleWhen":{"source":"windowForm","field":"visible","equals":true},
          "disabledWhen":{"source":"windowForm","field":"disabled","equals":true}}]}
        """#
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(json.utf8))
        var visible = true
        var disabled = false
        var controlDisabled = false
        var changes: [JSONValue] = []
        let picker = NativeWidgetView(
            item: item, value: nil, onChange: { changes.append($0) },
            evaluateOptionCondition: { condition in
                evaluateMenuListCondition(condition, windowForm: ["visible": visible, "disabled": disabled])
            },
            controlDisabled: { controlDisabled }
        ).pickerOptions()
        XCTAssertTrue(picker.disabledIndices.isEmpty)

        disabled = true
        picker.selection.wrappedValue = 0
        disabled = false
        visible = false
        picker.selection.wrappedValue = 0
        visible = true
        controlDisabled = true
        picker.selection.wrappedValue = 0
        XCTAssertTrue(changes.isEmpty)
        controlDisabled = false
        picker.selection.wrappedValue = 0
        XCTAssertEqual(changes, [.string("optional")])
    }

    @MainActor
    func testPickerPreservesLoadedOptionsAndEnumPrecedence() throws {
        let json = #"""
        {"type":"select","enum":["enum"],"options":[{"value":"authored","disabledWhen":{"source":"windowForm","field":"locked","equals":true}}]}
        """#
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(json.utf8))
        var changes: [JSONValue] = []
        let enumPicker = NativeWidgetView(
            item: item, value: nil, onChange: { changes.append($0) }, evaluateOptionCondition: { _ in true }
        ).pickerOptions()
        let loadedPicker = NativeWidgetView(
            item: item, value: nil, onChange: { changes.append($0) }, loadedOptions: [(.number(1), "Loaded")],
            evaluateOptionCondition: { _ in true }
        ).pickerOptions()
        XCTAssertEqual(enumPicker.choices.map(\.0), [.string("enum")])
        XCTAssertEqual(loadedPicker.choices.map(\.0), [.number(1)])
        XCTAssertTrue(enumPicker.disabledIndices.isEmpty)
        XCTAssertTrue(loadedPicker.disabledIndices.isEmpty)
        XCTAssertFalse(enumPicker.hasDisablePolicy)
        XCTAssertFalse(loadedPicker.hasDisablePolicy)
        enumPicker.selection.wrappedValue = 0
        loadedPicker.selection.wrappedValue = 0
        XCTAssertEqual(changes, [.string("enum"), .number(1)])
    }

    func testRootWidgetAttributesAreNotLostWhenMetadataIsExported() throws {
        let item = try JSONDecoder().decode(ItemDef.self, from: Data(#"{"id":"amount","widget":"currency","default":12,"min":0,"accept":".csv","timeZone":"America/Los_Angeles"}"#.utf8))
        let encoded = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(item)).objectValue!
        XCTAssertEqual(encoded["default"], .number(12))
        XCTAssertEqual(encoded["min"], .number(0))
        XCTAssertEqual(encoded["timeZone"], .string("America/Los_Angeles"))
    }

}

private actor WidgetRequests {
    private(set) var calls: [String] = []
    func record(_ ref: String) { calls.append(ref) }
}

extension NativeWidgetContractTests {
    @MainActor
    func testScopedControlUsesSameLiveAccessAsActivationAndSubmission() async throws {
        let condition = #"""
            {"all":[
                {"source":"form","field":"ready","equals":true},
                {"source":"authorization","field":"principal.roles","contains":"editor"},
                {"source":"authorization","field":"account.id","equals":7},
                {"source":"control","dataSourceRef":"membership","field":"loaded","equals":true},
                {"source":"control","dataSourceRef":"membership","field":"loading","notEquals":true},
                {"source":"control","dataSourceRef":"membership","field":"stale","notEquals":true},
                {"source":"control","dataSourceRef":"membership","field":"error","empty":true},
                {"source":"collection","dataSourceRef":"membership","field":"0.active","equals":true}
            ]}
            """#
        func metadata(_ role: String = "editor", account: Int = 7) throws -> WindowMetadata {
            let json = #"""
                {"namespace":"Notes","actions":{"code":"({copy:async()=>{await navigator.clipboard.writeText('sample');return true}})"},
                 "authorizationSnapshot":{"principal":{"roles":["\#(role)"]},"account":{"id":\#(account)}},
                 "dataSource":{"draft":{"autoFetch":false},"membership":{"autoFetch":false},"save":{"autoFetch":false}},
                 "view":{"content":{"containers":[{"id":"form","dataSourceRef":"draft","fetchData":false,"items":[
                    {"id":"copy","type":"button","label":"Copy","visibleWhen":\#(condition),
                     "on":[{"event":"onClick","handler":"Notes.copy"}]},
                    {"id":"edit","type":"text","disabledWhen":{"not":\#(condition)}}
                 ]}]}},
                 "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,
                   "actions":[{"id":"save","label":"Save","mutationCommand":{"dataSourceRef":"save","validateWhen":\#(condition)}}]}]}
                """#
            return try JSONDecoder().decode(WindowMetadata.self, from: Data(json.utf8))
        }
        let runtime = ForgeRuntime(targetContext: .init(platform: "ios", surface: "app"))
        let definition = try metadata()
        let id = await runtime.openWindowInline(key: "notes", title: "Notes", metadata: definition).id
        let requests = WidgetRequests()
        await runtime.registerDataSourceLoader { request in
            await requests.record(request.dataSourceRef)
            return .init(rows: [["id": .number(1)]])
        }
        let items = try XCTUnwrap(definition.view?.content?.containers.first?.items)
        let button = try XCTUnwrap(items.first)
        let disabled = try XCTUnwrap(NativeWidgetContract.disabledConditions(items[1])?.first)
        let save = try XCTUnwrap(definition.dialogs.first?.actions.first)
        let sources = menuListPredicateSources(items) { _ in "draft" }
        XCTAssertEqual(sources["membership"], ["control", "collection"])
        let context = ExecutionContext(windowID: id, dataSourceRef: "draft")
        await runtime.setDataSourceForm(windowID: id, dataSourceRef: "draft", values: ["ready": .bool(true)])
        await runtime.openDialog(windowID: id, dialogID: "edit", parameters: [:])
        for state in ["missing", "loading", "error", "stale", "denied", "role", "account", "restored"] {
            switch state {
            case "loading":
                await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: [["active": .bool(true)]])
                await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: .init(loading: true))
            case "error":
                await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: .init(error: "Unconfirmed"))
            case "stale":
                await runtime.setDataSourceControl(windowID: id, dataSourceRef: "membership", control: .init())
                await runtime.setDataSourceInputParameters(windowID: id, dataSourceRef: "membership", parameters: ["key": .number(2)])
            case "denied", "role", "account", "restored":
                await runtime.setDataSourceCollection(windowID: id, dataSourceRef: "membership", rows: [["active": .bool(state != "denied")]])
                _ = await runtime.updateWindowInline(id: id, title: "Notes", metadata: try metadata(state == "role" ? "reader" : "editor", account: state == "account" ? 9 : 7))
            default: break
            }
            let expected = state == "restored"
            let scope = await runtime.workflowPredicateScope(windowID: id, source: "draft", referencedDataSources: Set(sources.keys))
            XCTAssertEqual(scope?.allows(button.visibleWhen), expected, state)
            XCTAssertEqual(scope?.allows(disabled), !expected, state)
            let presentation = await runtime.dialogFooterPresentation(windowID: id, sourceDataSourceRef: "draft", actions: [save])
            XCTAssertEqual(presentation.first?.disabled, !expected, state)
            let result = await runtime.activateUserButton(button, context: context, dialog: nil, writeText: { value in
                XCTAssertTrue(expected)
                return value == "sample"
            })
            XCTAssertEqual(result, .bool(expected), state)
            let submitted = await runtime.activateDialogFooter(windowID: id, dialogID: "edit", sourceDataSourceRef: "draft", action: save)
            XCTAssertEqual(submitted?.status, expected ? "succeeded" : "invalid", state)
            let calls = await requests.calls
            XCTAssertEqual(calls, expected ? ["save"] : [], state)
        }
    }
}

extension NativeWidgetContractTests {
    func testPairingPreservesValidAndRejectedReceiptConditions() throws {
        let valid: [String: Any] = ["source": "collection", "field": "0.status", "equals": "accepted"]
        let invalid: [[String: Any]] = [
            ["any": [valid], "unexpected": true],
            ["all": [valid], "any": []],
            ["source": "collection", "field": "0.status", "typo": true],
            ["source": "collection", "field": "0.status", "equals": "accepted", "exists": true],
            ["source": "collection", "field": "0.status", "in": []],
            ["source": "form", "field": "status", "equals": "accepted"]
        ]
        for (index, condition) in ([["any": [["all": [valid]], valid]]] + invalid).enumerated() {
            let stage: [String: Any] = ["commandId": "stage", "dataSourceRef": "asset", "receiptWhen": condition]
            let container: [String: Any] = ["id": "form", "dataSourceRef": "notes",
                "draftForm": ["submit": ["dataSourceRef": "save", "before": [["command": stage]]]],
                "mutationCommand": ["dataSourceRef": "create", "receiptWhen": condition]]
            let original = try JSONDecoder().decode(ContainerDef.self, from: JSONSerialization.data(withJSONObject: container))
            let parts = PrimitivePairing.scopedContainers(original)
            XCTAssertEqual(parts.map(\.id), ["form:draftForm", "form:mutationCommand"])
            let draft = try XCTUnwrap(parts.first?.draftForm?.submit)
            let writer = try XCTUnwrap(parts.last?.mutationCommand)
            XCTAssertEqual(draft.beforeValidationError == nil, index == 0)
            XCTAssertEqual(writer.beforeValidationError == nil, index == 0)
            XCTAssertEqual(draft.beforeValidationError, original.draftForm?.submit?.beforeValidationError)
            XCTAssertEqual(writer.beforeValidationError, original.mutationCommand?.beforeValidationError)
        }
    }
}
