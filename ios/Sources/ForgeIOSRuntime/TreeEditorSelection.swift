import Foundation

public struct TreeEditorSelectionPolicy: Codable, Sendable {
    public let includeWhen: DashboardConditionDef?
    public let excludeWhen: DashboardConditionDef?
    public let inheritSelection: Bool?
    public let bindDraft: Bool?
    public let draftRows: TreeEditorDraftRows?
    public let leafSelection: TreeEditorLeafSelectionPolicy?

    package var usesHierarchy: Bool { inheritSelection == true || leafSelection != nil }
}

public struct TreeEditorDraftRows: Codable, Sendable {
    public let field: String
    public let projection: [String]
}

public struct TreeEditorLeafSelectionPolicy: Codable, Sendable {
    public let exclusiveGroupField: String
    public let exclusiveBranchField: String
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
        let isLeaf: Bool
        let group: String?
        let branch: String?
        let row: [String: JSONValue]?
    }
    private var nodes: [Node] = []
    private var offsets: [String: Int] = [:]
    private let leafSelection: Bool
    private let independent: Bool

    package init(_ rows: [[String: JSONValue]], spec: TreeEditorSpec) {
        let policy = spec.selectionPolicy
        let leafPolicy = policy?.leafSelection
        leafSelection = leafPolicy != nil
        independent = spec.usesIndependentTreeSelection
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
                let childItems = Self.childItems(row, spec: spec)
                func field(_ selector: String) -> String? {
                    JSONValue(any: SelectorUtil.resolve(JSONValue.object(row), selector: selector)).flatMap(primitiveIdentityString)
                }
                nodes.append(Node(id: id, parent: parent, end: offset + 1, include: allowed(include, row), exclude: allowed(exclude, row),
                                  isLeaf: childItems == nil, group: leafPolicy.flatMap { field($0.exclusiveGroupField) },
                                  branch: leafPolicy.flatMap { field($0.exclusiveBranchField) },
                                  row: policy?.draftRows == nil ? nil : row))
                visit(childItems?.compactMap(\.objectValue) ?? [], parent: offset)
                nodes[offset].end = nodes.count
            }
        }
        visit(rows, parent: nil)
    }

    fileprivate func projectDraftRows(_ binding: TreeEditorDraftRows, selected: Set<String>, excluded: Set<String>,
                                      previous: JSONValue?) -> JSONValue {
        var retained: [String: JSONValue] = [:]
        for record in previous?.arrayValue ?? [] {
            if let id = record.objectValue?["id"]?.stringValue { retained[id] = record }
        }
        let ids = selected.sorted() + excluded.subtracting(selected).sorted()
        return .array(ids.compactMap { id in
            guard let index = offsets[id], let row = nodes[index].row else { return retained[id] }
            var values: [String: JSONValue] = [:]
            for selector in binding.projection {
                values[selector] = SelectorUtil.resolveJSON(.object(row), selector: selector) ?? .null
            }
            return .object(["id": .string(id), "values": .object(values)])
        })
    }

    package static func identity(_ row: [String: JSONValue], spec: TreeEditorSpec) -> String? {
        let field = spec.identityField ?? "id"
        let value = row[field] ?? JSONValue(any: SelectorUtil.resolve(JSONValue.object(row), selector: field))
        return value.flatMap(primitiveIdentityString)
    }

    package static func children(_ row: [String: JSONValue], spec: TreeEditorSpec) -> [[String: JSONValue]] {
        childItems(row, spec: spec)?.compactMap(\.objectValue) ?? []
    }

    private static func childItems(_ row: [String: JSONValue], spec: TreeEditorSpec) -> [JSONValue]? {
        let field = spec.childrenField ?? "children"
        let value = row[field] ?? (field.contains(".") ? JSONValue(any: SelectorUtil.resolve(JSONValue.object(row), selector: field)) : nil)
        return value?.arrayValue
    }

    package func states(selected: Set<String>, excluded: Set<String>) -> [String: TreeSelectionState] {
        if leafSelection {
            let active = activeBranches(selected)
            return Dictionary(uniqueKeysWithValues: nodes.indices.map { index in
                (nodes[index].id, leafState(at: index, selected: selected, active: active).state)
            })
        }
        var states: [String: TreeSelectionState] = [:]
        for node in nodes {
            let inherited = independent ? nil : node.parent.flatMap { states[nodes[$0].id]?.effective }
            let explicit: TreeSelectionSide? = excluded.contains(node.id) ? .exclude : selected.contains(node.id) ? .include : nil
            let forced: TreeSelectionSide? = inherited == .include && !node.include && node.exclude ? .exclude
                : inherited == .exclude && node.include && !node.exclude ? .include : nil
            states[node.id] = TreeSelectionState(effective: forced ?? (inherited == .exclude ? .exclude : explicit ?? inherited),
                canInclude: node.include && inherited == nil, canExclude: node.exclude && forced == nil && inherited != .exclude)
        }
        if independent { return states }
        for node in nodes.reversed() {
            guard let parent = node.parent, let state = states[node.id] else { continue }
            let key = nodes[parent].id
            if selected.contains(node.id) || state.mixedInclude { states[key]?.mixedInclude = true }
            if excluded.contains(node.id) || state.mixedExclude { states[key]?.mixedExclude = true }
        }
        return states
    }

    package func toggle(_ id: String, side: TreeSelectionSide, checked: Bool, selected: inout Set<String>, excluded: inout Set<String>) {
        guard let start = offsets[id] else { return }
        if leafSelection {
            guard side == .include else { return }
            let result = leafState(at: start, selected: selected, active: activeBranches(selected))
            guard result.state.canInclude else { return }
            if checked && !result.fullySelected {
                selected.formUnion(result.leaves)
            } else {
                selected.subtract(result.leaves)
                if result.state.effective == .include { selected.remove(id) }
            }
            excluded.removeAll()
            return
        }
        guard let state = states(selected: selected, excluded: excluded)[id],
              side == .include ? state.canInclude : state.canExclude else { return }
        for node in nodes[start..<(independent ? start + 1 : nodes[start].end)] {
            selected.remove(node.id)
            excluded.remove(node.id)
        }
        if checked && !state.mixedInclude && !state.mixedExclude {
            if side == .include { selected.insert(id) } else { excluded.insert(id) }
        }
    }

    private func activeBranches(_ selected: Set<String>) -> [String: Set<String>] {
        var result: [String: Set<String>] = [:]
        for id in selected {
            guard let index = offsets[id] else { continue }
            let node = nodes[index]
            guard node.isLeaf, node.include, let group = node.group, let branch = node.branch else { continue }
            result[group, default: []].insert(branch)
        }
        return result
    }

    private func leafState(at index: Int, selected: Set<String>, active: [String: Set<String>])
        -> (state: TreeSelectionState, leaves: [String], fullySelected: Bool) {
        let node = nodes[index]
        let checked = node.isLeaf && selected.contains(node.id)
        var selectedCount = 0
        var compatible = true
        var groups: [String: String] = [:]
        var leaves: [String] = []
        for leaf in nodes[index..<node.end] where leaf.isLeaf && leaf.include {
            if selected.contains(leaf.id) { selectedCount += 1 }
            if let group = leaf.group, let branches = active[group],
               branches.count != 1 || leaf.branch.map(branches.contains) != true { continue }
            if let group = leaf.group, let branch = leaf.branch,
               let previous = groups.updateValue(branch, forKey: group), previous != branch {
                compatible = false
            }
            leaves.append(leaf.id)
        }
        let state = TreeSelectionState(effective: checked ? .include : nil,
                                       canInclude: node.include && ((compatible && !leaves.isEmpty) || checked),
                                       canExclude: false, mixedInclude: !node.isLeaf && selectedCount > 0)
        return (state, leaves, selectedCount > 0 && selectedCount == leaves.count)
    }
}

extension TreeEditorSpec {
    package func matchesTreeSearch(_ row: [String: JSONValue], label: String, query: String) -> Bool {
        if query.isEmpty || label.localizedCaseInsensitiveContains(query) { return true }
        return searchFields?.contains { field in
            guard let value = resourceResolveValue(.object(row), path: field) else { return false }
            switch value {
            case .string, .number:
                return primitiveIdentityString(value)?.localizedCaseInsensitiveContains(query) ?? false
            default:
                return false
            }
        } ?? false
    }

    package func isTreeRowInitiallyExpanded(_ row: [String: JSONValue], depth: Int) -> Bool {
        if let initialExpandedField {
            return resourceResolveValue(.object(row), path: initialExpandedField)?.boolValue == true
        }
        return depth < (defaultExpandedDepth ?? 0)
    }
    package var usesIndependentTreeSelection: Bool {
        lazyChildren != nil && selectionPolicy?.usesHierarchy != true
    }

    package var usesTreeSelectionPolicy: Bool {
        selectionPolicy?.usesHierarchy == true || (lazyChildren != nil && selectionPolicy != nil) ||
            (selectionPolicy?.bindDraft == true && selectionPolicy?.draftRows != nil)
    }

    package func treeIDs(in form: [String: JSONValue], side: TreeSelectionSide) -> Set<String> {
        let key = side == .include ? selectedField ?? "selectedIds" : excludedField ?? "excludedIds"
        let value = form[key] ?? JSONValue(any: SelectorUtil.resolve(JSONValue.object(form), selector: key))
        return Set(value?.arrayValue?.compactMap(primitiveIdentityString) ?? [])
    }

    fileprivate var draftRows: TreeEditorDraftRows? {
        guard let binding = selectionPolicy?.draftRows, !binding.field.isEmpty, !binding.projection.isEmpty else { return nil }
        return binding
    }

    fileprivate func replacingTreeSelection(in form: [String: JSONValue], selected: Set<String>, excluded: Set<String>,
                                            rows: JSONValue?) -> [String: JSONValue]? {
        let includeKey = selectedField ?? "selectedIds"
        let excludeKey = excludedField ?? "excludedIds"
        guard let included = SelectorUtil.setting(.array(selected.sorted().map(JSONValue.string)), in: .object(form), selector: includeKey) else { return nil }
        guard let selection = SelectorUtil.setting(.array(excluded.sorted().map(JSONValue.string)), in: included, selector: excludeKey) else { return nil }
        guard let binding = draftRows, let rows else { return selection.objectValue }
        return SelectorUtil.setting(rows, in: selection, selector: binding.field)?.objectValue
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
            guard before != (selected, excluded) else { return .unchanged }
            let rows = spec.draftRows.map { binding in
                hierarchy.projectDraftRows(binding, selected: selected, excluded: excluded,
                    previous: SelectorUtil.resolveJSON(.object(current), selector: binding.field))
            }
            guard let next = spec.replacingTreeSelection(in: current, selected: selected, excluded: excluded, rows: rows) else { return .unchanged }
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
            let rows = spec.draftRows.flatMap { SelectorUtil.resolveJSON(.object(form), selector: $0.field) }
            guard let result = spec.replacingTreeSelection(in: peek(), selected: spec.treeIDs(in: form, side: .include),
                                                          excluded: spec.treeIDs(in: form, side: .exclude), rows: rows) else { return .unchanged }
            set(result)
            return .apply
        }
        _ = lifetime?.whileCurrent(apply) ?? apply()
    }
}
