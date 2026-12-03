import Foundation

public struct TreeEditorSelectionPolicy: Codable, Sendable {
    public let includeWhen: DashboardConditionDef?
    public let excludeWhen: DashboardConditionDef?
    public let inheritSelection: Bool?
    public let bindDraft: Bool?
}

package enum TreeSelectionSide: String { case include, exclude }

package struct TreeSelectionState {
    package let effective: TreeSelectionSide?
    package let canInclude: Bool
    package let canExclude: Bool
    package var mixedInclude = false
    package var mixedExclude = false
}

// Preorder intervals let a parent edit clear explicit descendants even when search hides them.
package struct TreeSelectionHierarchy {
    private struct Node {
        let id: String
        let parent: Int?
        var end: Int
        let include: Bool
        let exclude: Bool
    }
    private var nodes: [Node] = []
    private var offsets: [String: Int] = [:]

    package init(_ rows: [[String: JSONValue]], spec: TreeEditorSpec) {
        let policy = spec.selectionPolicy
        func rowPredicate(_ condition: DashboardConditionDef?) -> Bool {
            guard let condition, condition.dataSourceRef == nil else { return false }
            let children = condition.all + condition.any + [condition.not].compactMap { $0 }
            return children.isEmpty ? condition.source?.lowercased() == "row" : children.allSatisfy(rowPredicate)
        }
        let include = rowPredicate(policy?.includeWhen) ? policy?.includeWhen : nil
        let exclude = spec.selectionMode?.lowercased() == "includeexclude" && rowPredicate(policy?.excludeWhen) ? policy?.excludeWhen : nil
        func allowed(_ condition: DashboardConditionDef?, _ row: [String: JSONValue]) -> Bool {
            guard let condition else { return false }
            return DashboardRuntime.evaluateDashboardCondition(condition) { leaf in
                SelectorUtil.resolve(JSONValue.object(row), selector: leaf.selector ?? leaf.field ?? leaf.key)
            }
        }
        func visit(_ rows: [[String: JSONValue]], parent: Int?) {
            for row in rows {
                guard let id = Self.identity(row, spec: spec), offsets[id] == nil else { continue }
                let offset = nodes.count
                offsets[id] = offset
                nodes.append(Node(id: id, parent: parent, end: offset + 1, include: allowed(include, row), exclude: allowed(exclude, row)))
                visit(Self.children(row, spec: spec), parent: offset)
                nodes[offset].end = nodes.count
            }
        }
        visit(rows, parent: nil)
    }

    package static func identity(_ row: [String: JSONValue], spec: TreeEditorSpec) -> String? {
        let field = spec.identityField ?? "id"
        let value = row[field] ?? JSONValue(any: SelectorUtil.resolve(JSONValue.object(row), selector: field))
        if let id = value?.stringValue, !id.isEmpty { return id }
        return value?.intValue.map(String.init)
    }

    package static func children(_ row: [String: JSONValue], spec: TreeEditorSpec) -> [[String: JSONValue]] {
        let field = spec.childrenField ?? "children"
        let value = row[field] ?? (field.contains(".") ? JSONValue(any: SelectorUtil.resolve(JSONValue.object(row), selector: field)) : nil)
        return value?.arrayValue?.compactMap(\.objectValue) ?? []
    }

    package func states(selected: Set<String>, excluded: Set<String>) -> [String: TreeSelectionState] {
        var states: [String: TreeSelectionState] = [:]
        for node in nodes {
            let inherited = node.parent.flatMap { states[nodes[$0].id]?.effective }
            let explicit: TreeSelectionSide? = excluded.contains(node.id) ? .exclude : selected.contains(node.id) ? .include : nil
            let forced: TreeSelectionSide? = inherited == .include && !node.include && node.exclude ? .exclude
                : inherited == .exclude && node.include && !node.exclude ? .include : nil
            states[node.id] = TreeSelectionState(effective: forced ?? (inherited == .exclude ? .exclude : explicit ?? inherited),
                canInclude: node.include && inherited == nil, canExclude: node.exclude && forced == nil && inherited != .exclude)
        }
        for node in nodes.reversed() {
            guard let parent = node.parent, let state = states[node.id] else { continue }
            let key = nodes[parent].id
            if selected.contains(node.id) || state.mixedInclude { states[key]?.mixedInclude = true }
            if excluded.contains(node.id) || state.mixedExclude { states[key]?.mixedExclude = true }
        }
        return states
    }

    package func toggle(_ id: String, side: TreeSelectionSide, checked: Bool, selected: inout Set<String>, excluded: inout Set<String>) {
        guard let start = offsets[id], let state = states(selected: selected, excluded: excluded)[id],
              side == .include ? state.canInclude : state.canExclude else { return }
        for node in nodes[start..<nodes[start].end] {
            selected.remove(node.id)
            excluded.remove(node.id)
        }
        if checked && !state.mixedInclude && !state.mixedExclude {
            if side == .include { selected.insert(id) } else { excluded.insert(id) }
        }
    }
}

extension TreeEditorSpec {
    package func treeIDs(in form: [String: JSONValue], side: TreeSelectionSide) -> Set<String> {
        let key = side == .include ? selectedField ?? "selectedIds" : excludedField ?? "excludedIds"
        let ids = SelectorUtil.resolve(JSONValue.object(form), selector: key) as? [Any?] ?? []
        return Set(ids.compactMap { $0 as? String })
    }

    fileprivate func replacingTreeIDs(in form: [String: JSONValue], selected: Set<String>, excluded: Set<String>) -> [String: JSONValue]? {
        let includeKey = selectedField ?? "selectedIds"
        let excludeKey = excludedField ?? "excludedIds"
        guard let included = SelectorUtil.setting(.array(selected.sorted().map(JSONValue.string)), in: .object(form), selector: includeKey) else { return nil }
        return SelectorUtil.setting(.array(excluded.sorted().map(JSONValue.string)), in: included, selector: excludeKey)?.objectValue
    }
}

extension DataSourceRuntime {
    // Both bound fields must be based on the same live draft. Other controls may update it while this editor is open.
    func editTreeSelection(_ ref: String, spec: TreeEditorSpec, hierarchy: TreeSelectionHierarchy, key: String,
                           side: TreeSelectionSide, checked: Bool, lifetime: DialogReceiptLifetime?) -> [String: JSONValue]? {
        func apply() -> SubmittedFormPatchDisposition {
            let current = form(dataSourceID: ref)
            var selected = spec.treeIDs(in: current, side: .include)
            var excluded = spec.treeIDs(in: current, side: .exclude)
            let before = (selected, excluded)
            hierarchy.toggle(key, side: side, checked: checked, selected: &selected, excluded: &excluded)
            guard before != (selected, excluded), let next = spec.replacingTreeIDs(in: current, selected: selected, excluded: excluded) else { return .unchanged }
            setForm(dataSourceID: ref, values: next)
            return .apply
        }
        guard (lifetime?.whileCurrent(apply) ?? apply()) == .apply else { return nil }
        return form(dataSourceID: ref)
    }
}

extension ForgeRuntime {
    package func editTreeSelection(windowID: String, ref: String, spec: TreeEditorSpec, hierarchy: TreeSelectionHierarchy,
                                   key: String, side: TreeSelectionSide, checked: Bool, dialog: (id: String, presentation: UUID)?) async {
        let source = WindowIdentity(windowID: windowID).dataSourceID(ref: ref)
        let signal = await signals.form(dataSourceID: source)
        let lifetime = dialog.flatMap { dialogReceiptLifetime("\(windowID)Dialog\($0.id)", id: $0.presentation) }
        guard !Task.isCancelled, windowState(id: windowID) != nil, dialog == nil || lifetime != nil,
              let next = await dataSourceRuntime.editTreeSelection(source, spec: spec, hierarchy: hierarchy, key: key, side: side,
                                                                    checked: checked, lifetime: lifetime) else { return }
        await signal.publishTreeSelection(spec, from: next, lifetime: lifetime)
    }
}

extension Signal where Value == [String: JSONValue] {
    fileprivate func publishTreeSelection(_ spec: TreeEditorSpec, from form: Value, lifetime: DialogReceiptLifetime?) {
        func apply() -> SubmittedFormPatchDisposition {
            guard let result = spec.replacingTreeIDs(in: peek(), selected: spec.treeIDs(in: form, side: .include),
                                                     excluded: spec.treeIDs(in: form, side: .exclude)) else { return .unchanged }
            set(result)
            return .apply
        }
        _ = lifetime?.whileCurrent(apply) ?? apply()
    }
}
