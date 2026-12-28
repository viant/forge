import ForgeIOSRuntime
import SwiftUI

struct ToolbarActionMenu: View {
    let item: ToolbarItemDef
    let runtime: ForgeRuntime?
    let context: ExecutionContext?
    let windowForm: [String: JSONValue]
    let state: [JSONValue]
    let matches: (DashboardConditionDef?) -> Bool
    let symbol: (String?) -> String
    var selection: SelectionState = .init()
    var operations: [Operation] = []

    struct Operation {
        let label: String
        let button: AnyView
    }

    @State private var visibility: [String: Bool] = [:]
    @State private var readOnly: [String: Bool] = [:]

    var body: some View {
        menu(item, path: item.id ?? "", ancestors: [])
            .task(id: state + [.object(windowForm)]) {
                var visibility: [String: Bool] = [:]
                var readOnly: [String: Bool] = [:]
                await evaluate(item, path: item.id ?? "", visibility: &visibility, readOnly: &readOnly)
                guard !Task.isCancelled else { return }
                self.visibility = visibility
                self.readOnly = readOnly
            }
    }

    private func menu(_ item: ToolbarItemDef, path: String, ancestors: [ToolbarItemDef]) -> AnyView {
        guard isVisible(item, path: path) else { return AnyView(EmptyView()) }
        let children = item.resolvedMenuItems(windowForm: windowForm)
        let disabled = isDisabled(item, path: path)
        let extra = ancestors.isEmpty ? operations : []
        if item.hasMenuItems || !extra.isEmpty {
            return AnyView(Menu {
                if extra.isEmpty {
                    ForEach(children) { child in
                        menu(child, path: "\(path)/\(child.id ?? "")", ancestors: ancestors + [item])
                    }
                } else {
                    let entries = extra + children.map { child in
                        Operation(label: child.label ?? child.id ?? "",
                                  button: menu(child, path: "\(path)/\(child.id ?? "")", ancestors: ancestors + [item]))
                    }
                    let sorted = entries.sorted { $0.label.localizedStandardCompare($1.label) == .orderedAscending }
                    ForEach(sorted.indices, id: \.self) { sorted[$0].button }
                }
            } label: { label(item) }
                .disabled(disabled)
                .accessibilityLabel(item.ariaLabel ?? item.label ?? item.id ?? "Actions"))
        }
        return AnyView(Button {
            guard let runtime, let context else { return }
            Task { await runtime.activateToolbarMenuItem(ancestors + [item], context: context) }
        } label: { label(item) }
            .disabled(disabled)
            .accessibilityHint(item.tooltip ?? ""))
    }

    @ViewBuilder private func label(_ item: ToolbarItemDef) -> some View {
        let label = item.label ?? item.id ?? "Action"
        if item.icon != nil {
            Label(label, systemImage: symbol(item.icon))
        } else {
            Text(label)
        }
    }

    private func isVisible(_ item: ToolbarItemDef, path: String) -> Bool {
        matches(item.visibleWhen) && (item.hiddenWhen.map { !matches($0) } ?? true) &&
            (visibility[path] ?? !item.on.contains { $0.event == "onVisible" })
    }

    private func declaredDisabled(_ item: ToolbarItemDef) -> Bool {
        item.menuDisabled(hasSelection: !selection.selection.isEmpty || selection.selected != nil, matches: matches)
    }

    private func isDisabled(_ item: ToolbarItemDef, path: String) -> Bool {
        declaredDisabled(item) || (readOnly[path] ?? item.on.contains { $0.event == "onReadonly" })
    }

    private func evaluate(_ item: ToolbarItemDef, path: String, visibility: inout [String: Bool], readOnly: inout [String: Bool]) async {
        guard !Task.isCancelled, matches(item.visibleWhen), item.hiddenWhen.map({ !matches($0) }) ?? true else { return }
        for event in item.on where event.event == "onVisible" || event.event == "onReadonly" {
            let result = await runtime?.execute(event, context: context)?.boolValue
            if event.event == "onVisible", result == false { visibility[path] = false; return }
            if event.event == "onReadonly", result == true { readOnly[path] = true }
        }
        visibility[path] = true
        if readOnly[path] == nil { readOnly[path] = false }
        for entry in item.resolvedMenuItems(windowForm: windowForm) {
            await evaluate(entry, path: "\(path)/\(entry.id ?? "")", visibility: &visibility, readOnly: &readOnly)
        }
    }
}
