import Foundation

public struct TreeEditorSelectionPolicy: Codable, Sendable {
    public let includeWhen: DashboardConditionDef?
    public let excludeWhen: DashboardConditionDef?
    public let inheritSelection: Bool?
    public let storeOppositeChildren: Bool?
    public let openedBranchesOnly: Bool?
    public let disabledIdsField: String?
    public let bindDraft: Bool?
    public let shownActions: Bool?
    public let allActions: Bool?
    public let searchFilterField: String?
    public let draftRows: TreeEditorDraftRows?
    public let leafSelection: TreeEditorLeafSelectionPolicy?

    package var usesHierarchy: Bool { inheritSelection == true || leafSelection != nil }
}

public struct TreeEditorDraftRows: Codable, Sendable {
    public let field: String
    public let projection: [String]
}

public struct TreeEditorLeafSelectionPolicy: Codable, Sendable {
    public let exclusiveGroupField: String?
    public let exclusiveBranchField: String?
    public let cycleIncludeExclude: Bool?
}

package enum TreeSelectionSide: String, Sendable { case include, exclude }

package struct TreeShownScope: Sendable {
    package let visible: Set<String>
    fileprivate let matching: Set<String>
    package func matches(_ key: String) -> Bool { matching.contains(key) }
}

package enum TreeSelectionEdit: Sendable {
    case toggle(String, TreeSelectionSide, Bool)
    case shown(TreeShownScope, select: Bool, expectedInput: InputState?)
    case all(TreeShownScope, TreeSelectionSide?, expectedInput: InputState?)
}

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
    private var cyclesLeaves: Bool { spec.selectionPolicy?.leafSelection?.cycleIncludeExclude == true }
    private let independent: Bool
    private let spec: TreeEditorSpec

    package init(_ rows: [[String: JSONValue]], spec: TreeEditorSpec, openedBranches: Set<String>? = nil) {
        self.spec = spec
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
                                  isLeaf: childItems == nil, group: (leafPolicy?.exclusiveGroupField).flatMap(field),
                                  branch: (leafPolicy?.exclusiveBranchField).flatMap(field),
                                  row: policy?.draftRows != nil || policy?.shownActions == true || policy?.allActions == true ? row : nil))
                if openedBranches?.contains(id) != false {
                    visit(childItems?.compactMap(\.objectValue) ?? [], parent: offset)
                }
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

    package func states(selected: Set<String>, excluded: Set<String>, disabled: Set<String> = []) -> [String: TreeSelectionState] {
        if cyclesLeaves {
            return Dictionary(uniqueKeysWithValues: nodes.indices.map { index in
                (nodes[index].id, cycleState(index, selected: selected, excluded: excluded, disabled: disabled).state)
            })
        }
        if leafSelection {
            let active = activeBranches(selected)
            return Dictionary(uniqueKeysWithValues: nodes.indices.map { index in
                (nodes[index].id, leafState(at: index, selected: selected, active: active, disabled: disabled).state)
            })
        }
        var states: [String: TreeSelectionState] = [:]
        for node in nodes {
            let inherited = independent ? nil : node.parent.flatMap { states[nodes[$0].id]?.effective }
            let explicit: TreeSelectionSide? = excluded.contains(node.id) ? .exclude : selected.contains(node.id) ? .include : nil
            if disabled.contains(node.id) {
                states[node.id] = TreeSelectionState(effective: explicit, canInclude: false, canExclude: false)
                continue
            }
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

    package func toggle(_ id: String, side: TreeSelectionSide, checked: Bool, selected: inout Set<String>, excluded: inout Set<String>, disabled: Set<String> = []) {
        guard !disabled.contains(id), let start = offsets[id] else { return }
        if cyclesLeaves {
            let edit = cycleState(start, selected: selected, excluded: excluded, disabled: disabled)
            guard side == .include, edit.state.canInclude else { return }
            for leaf in edit.leaves {
                selected.remove(leaf.id)
                excluded.remove(leaf.id)
                if edit.next == .include && leaf.include { selected.insert(leaf.id) }
                if edit.next == .exclude && leaf.exclude { excluded.insert(leaf.id) }
            }
            return
        }
        if leafSelection {
            guard side == .include else { return }
            let result = leafState(at: start, selected: selected, active: activeBranches(selected), disabled: disabled)
            guard result.state.canInclude else { return }
            if checked && !result.fullySelected {
                selected.formUnion(result.leaves)
            } else {
                selected.subtract(result.leaves)
                if result.state.effective == .include { selected.remove(id) }
            }
            excluded.formIntersection(disabled)
            return
        }
        guard let state = states(selected: selected, excluded: excluded, disabled: disabled)[id],
              side == .include ? state.canInclude : state.canExclude else { return }
        let selecting = checked && !state.mixedInclude && !state.mixedExclude
        let storeOpposite = selecting && spec.selectionPolicy?.inheritSelection == true && spec.selectionPolicy?.storeOppositeChildren == true
        for node in nodes[start..<(independent ? start + 1 : nodes[start].end)] where !disabled.contains(node.id) {
            selected.remove(node.id)
            excluded.remove(node.id)
            if storeOpposite && node.id != id {
                if side == .include && !node.include && node.exclude { excluded.insert(node.id) }
                if side == .exclude && node.include && !node.exclude { selected.insert(node.id) }
            }
        }
        if selecting {
            if side == .include { selected.insert(id) } else { excluded.insert(id) }
        }
    }

    package func shownScope(search: String) -> TreeShownScope {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if query.isEmpty {
            let all = Set(offsets.keys)
            return TreeShownScope(visible: all, matching: all)
        }
        var matching: Set<String> = []
        var visible: Set<String> = []
        var visibleUntil = 0
        for (index, node) in nodes.enumerated() {
            if let row = node.row {
                let label = SelectorUtil.resolveJSON(.object(row), selector: spec.labelField ?? "name").flatMap(primitiveIdentityString) ?? node.id
                if spec.matchesTreeSearch(row, label: label, query: query) {
                    matching.insert(node.id)
                    visible.insert(node.id)
                    if spec.lazyChildren != nil { visibleUntil = max(visibleUntil, node.end) }
                }
            }
            if index < visibleUntil { visible.insert(node.id) }
        }
        for node in nodes.reversed() where visible.contains(node.id) {
            if let parent = node.parent { visible.insert(nodes[parent].id) }
        }
        return TreeShownScope(visible: visible, matching: matching)
    }

    package func canSelectShown(_ scope: TreeShownScope, disabled: Set<String> = []) -> Bool {
        scope.matching.contains { id in
            guard !disabled.contains(id), let index = offsets[id] else { return false }
            return nodes[index].include || nodes[index].exclude
        }
    }

    package func canChoose(_ id: String, side: TreeSelectionSide) -> Bool {
        guard let index = offsets[id] else { return false }
        return side == .include ? nodes[index].include : nodes[index].exclude
    }

    package func setAll(_ scope: TreeShownScope, side: TreeSelectionSide?, selected: inout Set<String>, excluded: inout Set<String>, disabled: Set<String> = []) {
        guard !leafSelection || cyclesLeaves else { return }
        guard let side else {
            selected.formIntersection(disabled)
            excluded.formIntersection(disabled)
            return
        }
        var ids = side == .include ? selected : excluded
        var index = 0
        while index < nodes.count {
            let node = nodes[index]
            if (!cyclesLeaves || node.isLeaf), !disabled.contains(node.id), scope.matching.contains(node.id), side == .include ? node.include : node.exclude {
                ids.insert(node.id)
                for child in nodes[(index + 1)..<node.end] where !disabled.contains(child.id) && scope.visible.contains(child.id) { ids.remove(child.id) }
                index = node.end
            } else {
                index += 1
            }
        }
        selected = side == .include ? ids : selected.intersection(disabled)
        excluded = side == .exclude ? ids : excluded.intersection(disabled)
    }

    package func editShown(_ scope: TreeShownScope, select: Bool, selected: inout Set<String>, excluded: inout Set<String>, disabled: Set<String> = []) {
        guard !leafSelection else { return }
        if !select {
            let editable = scope.visible.subtracting(disabled)
            selected.subtract(editable)
            excluded.subtract(editable)
            return
        }
        let inherited = spec.selectionPolicy?.inheritSelection == true ? states(selected: selected, excluded: excluded, disabled: disabled) : nil
        var index = 0
        while index < nodes.count {
            let node = nodes[index]
            guard !disabled.contains(node.id), scope.matching.contains(node.id), node.include || node.exclude else {
                index += 1
                continue
            }
            let end = independent ? index + 1 : node.end
            let include = node.include
            if inherited == nil || (include ? inherited?[node.id]?.canInclude : inherited?[node.id]?.canExclude) == true {
                selected.remove(node.id)
                excluded.remove(node.id)
                if include { selected.insert(node.id) } else { excluded.insert(node.id) }
                for child in nodes[(index + 1)..<end] where !disabled.contains(child.id) && scope.visible.contains(child.id) {
                    selected.remove(child.id)
                    excluded.remove(child.id)
                    if scope.matching.contains(child.id) {
                        if include && !child.include && child.exclude { excluded.insert(child.id) }
                        if !include && child.include && !child.exclude { selected.insert(child.id) }
                    }
                }
            }
            index = end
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

    private func cycleState(_ index: Int, selected: Set<String>, excluded: Set<String>, disabled: Set<String>)
        -> (state: TreeSelectionState, leaves: [Node], next: TreeSelectionSide?) {
        let node = nodes[index]
        let leaves = nodes[index..<node.end].filter { $0.isLeaf && ($0.include || $0.exclude) && !disabled.contains($0.id) }
        let included = leaves.filter { selected.contains($0.id) }.count
        let excludedCount = leaves.filter { excluded.contains($0.id) }.count
        let effective: TreeSelectionSide?
        if node.isLeaf && disabled.contains(node.id) {
            effective = excluded.contains(node.id) ? .exclude : selected.contains(node.id) ? .include : nil
        } else if !leaves.isEmpty && included == leaves.count && excludedCount == 0 {
            effective = .include
        } else if !leaves.isEmpty && excludedCount == leaves.count && included == 0 {
            effective = .exclude
        } else {
            effective = nil
        }
        let partial = effective == nil && (included > 0 || excludedCount > 0)
        let canInclude = node.include && leaves.contains { $0.include }
        let canExclude = node.exclude && leaves.contains { $0.exclude }
        let next: TreeSelectionSide? = effective == nil && !partial ? (canInclude ? .include : .exclude)
            : effective == .include && canExclude ? .exclude : nil
        return (TreeSelectionState(effective: effective, canInclude: !disabled.contains(node.id) && (canInclude || canExclude),
                                   canExclude: false, mixedInclude: partial), leaves, next)
    }

    private func leafState(at index: Int, selected: Set<String>, active: [String: Set<String>], disabled: Set<String>)
        -> (state: TreeSelectionState, leaves: [String], fullySelected: Bool) {
        let node = nodes[index]
        let checked = node.isLeaf && selected.contains(node.id)
        var selectedCount = 0
        var compatible = true
        var groups: [String: String] = [:]
        var leaves: [String] = []
        for leaf in nodes[index..<node.end] where leaf.isLeaf && leaf.include && !disabled.contains(leaf.id) {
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
                                       canInclude: !disabled.contains(node.id) && node.include && ((compatible && !leaves.isEmpty) || checked),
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
        selectionPolicy?.disabledIdsField != nil || selectionPolicy?.usesHierarchy == true || selectionPolicy?.shownActions == true || selectionPolicy?.allActions == true ||
            (lazyChildren != nil && selectionPolicy != nil) ||
            (selectionPolicy?.bindDraft == true && selectionPolicy?.draftRows != nil)
    }

    package func treeIDs(in form: [String: JSONValue], side: TreeSelectionSide) -> Set<String> {
        let key = side == .include ? selectedField ?? "selectedIds" : excludedField ?? "excludedIds"
        let value = form[key] ?? JSONValue(any: SelectorUtil.resolve(JSONValue.object(form), selector: key))
        return Set(value?.arrayValue?.compactMap(primitiveIdentityString) ?? [])
    }

    package func disabledTreeValues(in form: [String: JSONValue]) -> [JSONValue] {
        guard let field = selectionPolicy?.disabledIdsField else { return [] }
        return SelectorUtil.resolveJSON(.object(form), selector: field)?.arrayValue ?? []
    }

    package static func disabledTreeIDs(_ values: [JSONValue]) -> Set<String> {
        Set(values.compactMap { value in
            switch value {
            case .string, .number: return primitiveIdentityString(value)
            default: return nil
            }
        })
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
        editTreeSelection(ref, spec: spec, hierarchy: hierarchy, edit: .toggle(key, side, checked), lifetime: lifetime)
    }

    func editTreeSelection(_ ref: String, spec: TreeEditorSpec, hierarchy: TreeSelectionHierarchy,
                           edit: TreeSelectionEdit, lifetime: DialogReceiptLifetime?) -> [String: JSONValue]? {
        func matches(_ expected: InputState?) -> Bool {
            guard let expected else { return true }
            let status = control(dataSourceID: ref)
            return input(dataSourceID: ref) == expected && !expected.fetch && !expected.refresh &&
                !status.loading && status.error == nil && !status.inactive
        }
        func apply() -> SubmittedFormPatchDisposition {
            let current = form(dataSourceID: ref)
            var selected = spec.treeIDs(in: current, side: .include)
            var excluded = spec.treeIDs(in: current, side: .exclude)
            let before = (selected, excluded)
            let disabled = TreeEditorSpec.disabledTreeIDs(spec.disabledTreeValues(in: current))
            switch edit {
            case .toggle(let key, let side, let checked):
                hierarchy.toggle(key, side: side, checked: checked, selected: &selected, excluded: &excluded, disabled: disabled)
            case .shown(let scope, let select, let expectedInput):
                guard matches(expectedInput) else { return .unchanged }
                hierarchy.editShown(scope, select: select, selected: &selected, excluded: &excluded, disabled: disabled)
            case .all(let scope, let side, let expectedInput):
                guard matches(expectedInput) else { return .unchanged }
                hierarchy.setAll(scope, side: side, selected: &selected, excluded: &excluded, disabled: disabled)
            }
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
        await editTreeSelection(windowID: windowID, ref: ref, spec: spec, hierarchy: hierarchy, edit: .toggle(key, side, checked), dialog: dialog)
    }

    package func editTreeSelection(windowID: String, ref: String, spec: TreeEditorSpec, hierarchy: TreeSelectionHierarchy,
                                   edit: TreeSelectionEdit, dialog: (id: String, presentation: UUID)?) async {
        let source = WindowIdentity(windowID: windowID).dataSourceID(ref: ref)
        let signal = await signals.form(dataSourceID: source)
        let lifetime = dialog.flatMap { dialogReceiptLifetime("\(windowID)Dialog\($0.id)", id: $0.presentation) }
        guard !Task.isCancelled, windowState(id: windowID) != nil, dialog == nil || lifetime != nil,
              let next = await dataSourceRuntime.editTreeSelection(source, spec: spec, hierarchy: hierarchy,
                                                                    edit: edit, lifetime: lifetime) else { return }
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
