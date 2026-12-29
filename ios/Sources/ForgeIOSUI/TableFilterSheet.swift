import SwiftUI
import ForgeIOSRuntime

struct TableFilterDraft: Identifiable {
    let id = UUID()
    let sets: [TableFilterSetDef]
    let values: [String: JSONValue]
    let authorization: [String: JSONValue]
}

struct TableFilterSheet: View {
    let draft: TableFilterDraft
    let runtime: ForgeRuntime?
    let context: ExecutionContext?
    let apply: (TableFilterSetDef, [String: JSONValue]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var values: [String: JSONValue]
    @State private var selected: Int
    @State private var choices: [String: [(JSONValue, String)]] = [:]
    @State private var loadFailed = false
    @State private var attempt = 0
    @State private var error: String?

    init(draft: TableFilterDraft, runtime: ForgeRuntime?, context: ExecutionContext?,
         apply: @escaping (TableFilterSetDef, [String: JSONValue]) -> Void) {
        self.draft = draft
        self.runtime = runtime
        self.context = context
        self.apply = apply
        _values = State(initialValue: draft.values)
        _selected = State(initialValue: draft.sets.firstIndex { $0.default == true } ?? 0)
    }

    private var fields: [TableFilterFieldDef] { draft.sets[selected].template ?? [] }
    private var pending: Bool { fields.contains { $0.optionReader != nil && choices[$0.id] == nil } }

    var body: some View {
        NavigationStack {
            Form {
                if draft.sets.count > 1 {
                    Picker("Filter set", selection: $selected) {
                        ForEach(draft.sets.indices, id: \.self) { index in
                            Text(draft.sets[index].name ?? String(index + 1)).tag(index)
                        }
                    }
                }
                if loadFailed {
                    Text("Could not load filter choices.").foregroundStyle(.red)
                    Button("Try again") { attempt += 1 }
                } else if pending {
                    ProgressView("Loading filter choices…")
                }
                ForEach(fields, id: \.id) { field in
                    Section {
                        control(field)
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
                Button("Clear filters") { values = [:]; error = nil }
            }
            .navigationTitle("Filter rows")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Apply") { submit() }.disabled(pending || loadFailed) }
            }
        }
        .task(id: [selected, attempt]) {
            choices = [:]
            loadFailed = false
            error = nil
            guard fields.contains(where: { $0.optionReader != nil }) else { return }
            guard let runtime, let context else { loadFailed = true; return }
            do {
                let options = try await runtime.tableFilterOptions(windowID: context.windowID, source: context.dataSourceRef,
                    fields: fields, authorization: draft.authorization)
                try Task.checkCancellation()
                choices = options
            } catch {
                if !Task.isCancelled { loadFailed = true }
            }
        }
    }

    @ViewBuilder private func control(_ field: TableFilterFieldDef) -> some View {
        let id = field.id
        let title = field.label ?? id
        if field.optionReader != nil || field.options?.isEmpty == false || field.type == "boolean" {
            let kind = field.type == "boolean" ? "checkbox" : field.multiple ? "multiselect" : "select"
            let item = ItemDef(id: id, label: title, type: kind, options: field.options ?? [])
            if field.multiple {
                Text(title).font(.caption.weight(.semibold))
                NativeWidgetView.multipleChoices(choices[id] ?? NativeWidgetContract.options(item), value: values[id]) {
                    values[id] = $0
                }
            } else {
                NativeWidgetView(item: item, value: values[id], onChange: { values[id] = $0 }, loadedOptions: choices[id])
            }
        } else {
            TextField(title, text: Binding(get: { NativeWidgetContract.text(values[id]) }, set: { values[id] = .string($0) }))
                .autocorrectionDisabled()
                .accessibilityLabel(title)
            Text(field.operator ?? "equal").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func submit() {
        var result: [String: JSONValue] = [:]
        do {
            for field in fields {
                guard var value = values[field.id], value != .null, value != .string(""), value != .array([]) else { continue }
                let type = field.type ?? "string"
                if case .string(let raw) = value, field.optionReader == nil, field.options?.isEmpty != false {
                    if type.hasSuffix("[]") {
                        value = try JSONDecoder().decode(JSONValue.self, from: Data(raw.utf8))
                        guard value.arrayValue != nil else { throw ClientFilterError.invalidOperand }
                    } else if ["int", "integer", "number", "float", "double"].contains(type) {
                        guard let number = Double(raw), number.isFinite else { throw ClientFilterError.invalidOperand }
                        value = .number(number)
                    }
                }
                _ = try ClientFilterRuntime.matches(value, expected: value, operation: field.operator ?? "equal")
                result[field.id] = value
            }
            apply(draft.sets[selected], result)
            dismiss()
        } catch { self.error = "Check filter values and operators. List values must be JSON arrays." }
    }
}
