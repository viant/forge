import Foundation

public struct ToolbarMenuItemsSource: Codable, Sendable {
    public let field: String
    public let on: [ExecutionDef]?
}

extension ToolbarItemDef {
    public var hasMenuItems: Bool { !menuItems.isEmpty || menuItemsFrom != nil }

    public func resolvedMenuItems(windowForm: [String: JSONValue]) -> [ToolbarItemDef] {
        guard let source = menuItemsFrom else { return menuItems }
        let input = source.field.split(separator: ".").reduce(JSONValue.object(windowForm) as JSONValue?) { row, key in
            row?.objectValue?[String(key)]
        }
        var ids = Set(menuItems.compactMap(\.id))
        let dynamicItems = (input?.arrayValue ?? []).compactMap { input -> ToolbarItemDef? in
            guard let row = input.objectValue,
                  let id = row["id"]?.stringValue, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let label = row["label"]?.stringValue, !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  ids.insert(id).inserted else { return nil }
            let args = [id, row["value"]?.stringValue ?? id]
            let executions = (source.on ?? []).map { event in
                ExecutionDef(action: event.action, event: event.event, args: event.args + args,
                    parameters: event.parameters, initAction: event.initAction, onError: event.onError,
                    onDone: event.onDone, onSuccess: event.onSuccess, async: event.async,
                    target: event.target, targetOverrides: event.targetOverrides)
            }
            var item = ToolbarItemDef(id: id, label: label, icon: row["icon"]?.stringValue,
                                      tooltip: row["tooltip"]?.stringValue, on: executions)
            item.menuPriority = row["priority"]?.intValue
            item.disabled = row["disabled"]?.boolValue
            return item
        }
        return (menuItems + dynamicItems).sorted { left, right in
            let lp = left.menuPriority ?? 0
            let rp = right.menuPriority ?? 0
            if lp != rp { return lp < rp }
            return (left.label ?? left.id ?? "").compare(right.label ?? right.id ?? "",
                options: [.caseInsensitive, .diacriticInsensitive, .numeric], locale: .current) == .orderedAscending
        }
    }
}
