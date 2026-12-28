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

extension ToolbarItemDef {
    package func menuDisabled(hasSelection: Bool, matches: (DashboardConditionDef?) -> Bool) -> Bool {
        disabled == true || enabled == false ||
            ((enableWhenSelection == true || requiresSelection == true) && !hasSelection) ||
            (disabledWhen.map { matches($0) } ?? false) || (readOnlyWhen.map { matches($0) } ?? false)
    }
}

extension ForgeRuntime {
    /// Recheck ancestors as well as the leaf. A menu can stay open across a
    /// selection, account or window-form change.
    package func activateToolbarMenuItem(_ path: [ToolbarItemDef], context: ExecutionContext) async {
        guard let item = path.last, !item.hasMenuItems else { return }
        for node in path {
            for event in node.on where event.event == "onVisible" || event.event == "onReadonly" {
                let result = await execute(event, context: context)?.boolValue
                guard result == (event.event == "onVisible") else { return }
            }
        }
        guard let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              !Task.isCancelled else { return }
        let selected = !scope.editableSelectedRows.isEmpty
        for node in path {
            guard scope.allows(node.visibleWhen), node.hiddenWhen.map({ !scope.allows($0) }) ?? true,
                  !node.menuDisabled(hasSelection: selected, matches: { scope.allows($0) }) else { return }
        }
        for event in item.on where event.event == "onClick" {
            await execute(event, context: context)
        }
    }
}
