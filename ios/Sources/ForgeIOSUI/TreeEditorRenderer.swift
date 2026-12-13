import SwiftUI
import ForgeIOSRuntime

struct TreeEditorRenderer: View {
    let runtime: ForgeRuntime
    let window: WindowContext
    let container: ContainerDef

    @State private var roots: [[String: JSONValue]] = []
    @State private var nodes: [[String: JSONValue]] = []
    @State private var branches: [String: TreeEditorBranch] = [:]
    @State private var branchTasks: [String: Task<Void, Never>] = [:]
    @State private var selected: Set<String> = []
    @State private var excluded: Set<String> = []
    @State private var expanded: Set<String> = []
    @State private var openedBranches: Set<String> = []
    @State private var search = ""
    @State private var rootInput = InputState()
    @State private var rootControl = ControlState(loading: true)
    @Environment(\.forgeDialogPresentation) private var dialogPresentation
    @State private var hierarchy: TreeSelectionHierarchy?
    @State private var boundFormReady = false
    @State private var disabledIDs: Set<String> = []
    @State private var writingSelection = false
    @State private var allTask: Task<Void, Never>?
    @State private var allError: String?

    private var spec: TreeEditorSpec { container.treeEditor! }
    private var dataSourceRef: String { spec.dataSourceRef ?? container.dataSourceRef ?? "" }
    private var rows: [TreeEditorRow] { flattenTree(nodes, spec: spec, expanded: expanded, search: search) }
    private var searchFilterField: String? { spec.selectionPolicy?.searchFilterField }
    private var followsExpansion: Bool { spec.selectionPolicy?.openedBranchesOnly == true && spec.lazyChildren == nil }
    private var activeSearch: String {
        guard let searchFilterField else { return search.trimmingCharacters(in: .whitespacesAndNewlines) }
        return (SelectorUtil.resolve(JSONValue.object(rootInput.filter), selector: searchFilterField) as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
    private var observesForm: Bool { spec.selectionPolicy?.bindDraft == true || spec.selectionPolicy?.disabledIdsField != nil }
    private var shownActionsReady: Bool {
        !writingSelection && (!observesForm || boundFormReady) &&
            (searchFilterField == nil || (!rootInput.fetch && !rootInput.refresh &&
                !rootControl.loading && !rootControl.inactive && rootControl.error == nil))
    }

    var body: some View {
        let states = hierarchy?.states(selected: selected, excluded: excluded, disabled: disabledIDs)
        VStack(alignment: .leading, spacing: 10) {
            if searchFilterField == nil && spec.searchable != false {
                TextField("Search", text: $search).textFieldStyle(.roundedBorder)
            }
            if spec.selectionPolicy?.allActions == true,
               spec.selectionPolicy?.leafSelection == nil || spec.selectionPolicy?.leafSelection?.cycleIncludeExclude == true {
                HStack {
                    Button("Clear All") { setAll(nil) }
                        .disabled(!shownActionsReady || (selected.isSubset(of: disabledIDs) && excluded.isSubset(of: disabledIDs)))
                    Button("Target All") { setAll(.include) }
                        .disabled(!shownActionsReady || rows.isEmpty || !branchTasks.isEmpty)
                    if spec.selectionMode?.lowercased() == "includeexclude" {
                        Button("Exclude All") { setAll(.exclude) }
                            .disabled(!shownActionsReady || rows.isEmpty || !branchTasks.isEmpty)
                    }
                }
                if allTask != nil { ProgressView("Loading targeting values…") }
                if let allError { Text(allError).foregroundStyle(.secondary) }
            }
            if spec.selectionPolicy?.shownActions == true, spec.selectionPolicy?.leafSelection == nil, let hierarchy {
                let scope = hierarchy.shownScope(search: search)
                HStack {
                    Button("Clear All Shown") { editShown(scope, select: false) }
                        .disabled(!shownActionsReady || !scope.visible.contains { !disabledIDs.contains($0) && (selected.contains($0) || excluded.contains($0)) })
                    Button("Select All Shown") { editShown(scope, select: true) }
                        .disabled(!shownActionsReady || activeSearch.isEmpty || !hierarchy.canSelectShown(scope, disabled: disabledIDs))
                }
            }
            if rows.isEmpty {
                Text(spec.emptyMessage ?? "No items").foregroundStyle(.secondary)
            } else {
                ForEach(rows) { row in
                    HStack(spacing: 6) {
                        Color.clear.frame(width: CGFloat(row.depth * 16), height: 1)
                        if row.parentInput != nil || (row.hasChildren && spec.collapsible != false) {
                            Button { toggleExpanded(row) } label: {
                                Image(systemName: expanded.contains(row.id) ? "chevron.down" : "chevron.right")
                            }.buttonStyle(.plain).accessibilityLabel(expanded.contains(row.id) ? "Collapse \(row.label)" : "Expand \(row.label)")
                        } else { Color.clear.frame(width: 12, height: 1) }
                        if let state = states?[row.id] {
                            Text(row.label)
                            inheritedChoice(row, side: .include, state: state)
                            if spec.selectionPolicy?.leafSelection == nil && spec.selectionMode?.lowercased() == "includeexclude" {
                                inheritedChoice(row, side: .exclude, state: state)
                            }
                        } else if spec.usesTreeSelectionPolicy {
                            Text(row.label).foregroundStyle(.secondary)
                        } else if spec.selectionMode?.lowercased() == "includeexclude" {
                            Picker(row.label, selection: includeExcludeBinding(row.id)) {
                                Text("None").tag(0); Text("Include").tag(1); Text("Exclude").tag(2)
                            }.pickerStyle(.segmented)
                        } else {
                            Toggle(row.label, isOn: selectedBinding(row.id))
                            #if os(macOS)
                                .toggleStyle(.checkbox)
                            #endif
                        }
                    }
                    if expanded.contains(row.id), let branch = branches[row.id] {
                        switch branch {
                        case .loading: ProgressView("Loading children…")
                        case .failed(let message):
                            HStack {
                                Text(message)
                                Button("Retry") { loadChildren(row) }
                            }
                        case .loaded: EmptyView()
                        }
                    }
                }
            }
            if let command = spec.mutation {
                MutationCommandButton(
                    runtime: runtime,
                    window: window,
                    sourceDataSourceRef: dataSourceRef,
                    command: command,
                    labelOverride: command.label ?? "Save selection",
                    extras: [
                        "selectedIds": .array(selected.sorted().map(JSONValue.string)),
                        "excludedIds": .array(excluded.sorted().map(JSONValue.string))
                    ]
                )
            }
        }
        .task(id: "\(window.windowID)#\(dataSourceRef)") { await observeNodes() }
        .task(id: "\(window.windowID)#\(dataSourceRef)#\(dialogPresentation?.presentation.uuidString ?? "")") {
            guard spec.usesTreeSelectionPolicy, observesForm else { return }
            boundFormReady = false
            var previousDisabled: [JSONValue]?
            let forms = await runtime.dataSourceFormUpdates(windowID: window.windowID, dataSourceRef: dataSourceRef)
            for await form in forms {
                guard !Task.isCancelled else { return }
                if spec.selectionPolicy?.bindDraft == true {
                    selected = spec.treeIDs(in: form, side: .include)
                    excluded = spec.treeIDs(in: form, side: .exclude)
                }
                let values = spec.disabledTreeValues(in: form)
                if values != previousDisabled {
                    previousDisabled = values
                    disabledIDs = TreeEditorSpec.disabledTreeIDs(values)
                }
                boundFormReady = true
            }
        }
        .task(id: dialogPresentation?.presentation) { await observeChildScope() }
        .task(id: "\(window.windowID)#\(dataSourceRef)") { await observeRootScope() }
        .task(id: "\(window.windowID)#\(dataSourceRef)#\(searchFilterField ?? "")") { await observeSearchControl() }
        .task(id: window.windowID) { await observeAuthorization() }
        .onChange(of: search) { _ in
            allTask?.cancel(); clearBranches()
            if followsExpansion { hydrateTreeState(resetExpansion: true) }
        }
        .onDisappear { allTask?.cancel(); clearBranches() }
        .accessibilityIdentifier("forge-tree-editor")
    }

    private func editShown(_ scope: TreeShownScope, select: Bool) {
        guard shownActionsReady, let hierarchy else { return }
        if spec.selectionPolicy?.bindDraft == true {
            let expectedInput = searchFilterField == nil ? nil : rootInput
            writingSelection = true
            Task {
                defer { writingSelection = false }
                await runtime.editTreeSelection(windowID: window.windowID, ref: dataSourceRef, spec: spec, hierarchy: hierarchy,
                                                edit: .shown(scope, select: select, expectedInput: expectedInput), dialog: dialogPresentation)
            }
        } else {
            var nextSelected = selected, nextExcluded = excluded
            hierarchy.editShown(scope, select: select, selected: &nextSelected, excluded: &nextExcluded, disabled: disabledIDs)
            selected = nextSelected
            excluded = nextExcluded
        }
    }

    private func setAll(_ side: TreeSelectionSide?) {
        guard shownActionsReady, side == nil || branchTasks.isEmpty, let hierarchy else { return }
        allError = nil
        writingSelection = true
        let expectedInput = searchFilterField == nil ? nil : rootInput
        allTask = Task {
            defer { writingSelection = false; allTask = nil }
            do {
                let scope = hierarchy.shownScope(search: search)
                let completed: TreeSelectionHierarchy
                if let side, let binding = spec.lazyChildren {
                    let complete = try await completeBranches(nodes, hierarchy: hierarchy, scope: scope, binding: binding, side: side)
                    completed = TreeSelectionHierarchy(complete, spec: spec)
                } else {
                    completed = hierarchy
                }
                guard !Task.isCancelled else { return }
                let resultScope = completed.shownScope(search: search)
                if spec.selectionPolicy?.bindDraft == true {
                    await runtime.editTreeSelection(windowID: window.windowID, ref: dataSourceRef, spec: spec, hierarchy: completed,
                                                    edit: .all(resultScope, side, expectedInput: expectedInput), dialog: dialogPresentation)
                } else {
                    var nextSelected = selected, nextExcluded = excluded
                    completed.setAll(resultScope, side: side, selected: &nextSelected, excluded: &nextExcluded, disabled: disabledIDs)
                    selected = nextSelected
                    excluded = nextExcluded
                }
            } catch is CancellationError {
                return
            } catch {
                if !Task.isCancelled { allError = error.localizedDescription }
            }
        }
    }

    private func completeBranches(_ items: [[String: JSONValue]], hierarchy: TreeSelectionHierarchy, scope: TreeShownScope,
                                  binding: TreeEditorLazyChildren, side: TreeSelectionSide,
                                  ancestors: Set<String> = []) async throws -> [[String: JSONValue]] {
        var result: [[String: JSONValue]] = []
        let field = spec.childrenField ?? "children"
        for row in items {
            try Task.checkCancellation()
            guard let id = treeIdentity(row, spec: spec), !ancestors.contains(id) else { continue }
            if scope.matches(id) && hierarchy.canChoose(id, side: side) {
                result.append(row)
                continue
            }
            let children: [[String: JSONValue]]
            if let loaded = resourceResolveValue(.object(row), path: field)?.arrayValue {
                children = loaded.compactMap(\.objectValue)
            } else if resourceResolveValue(.object(row), path: binding.hasChildrenField)?.boolValue == true,
                      let parent = resourceResolveValue(.object(row), path: spec.identityField ?? "id") {
                children = try await runtime.readTreeEditorChildren(windowID: window.windowID, rootRef: dataSourceRef,
                                                                    binding: binding, parent: parent, dialog: dialogPresentation)
            } else {
                result.append(row)
                continue
            }
            let childTree = TreeSelectionHierarchy(children, spec: spec)
            let childScope = childTree.shownScope(search: search)
            let complete = try await completeBranches(children, hierarchy: childTree, scope: childScope, binding: binding, side: side,
                                                        ancestors: ancestors.union([id]))
            result.append(SelectorUtil.setting(.array(complete.map(JSONValue.object)), in: .object(row), selector: field)?.objectValue ?? row)
        }
        return result
    }

    private func inheritedChoice(_ row: TreeEditorRow, side: TreeSelectionSide, state: TreeSelectionState) -> some View {
        let cycles = spec.selectionPolicy?.leafSelection?.cycleIncludeExclude == true
        let isExcluded = cycles && state.effective == .exclude
        let isOn = state.effective == side
        let mixed = side == .include ? state.mixedInclude : state.mixedExclude
        let title = side == .include ? "Include" : "Exclude"
        return Button {
            guard let hierarchy else { return }
            if spec.selectionPolicy?.bindDraft == true {
                guard !writingSelection else { return }
                writingSelection = true
                Task {
                    defer { writingSelection = false }
                    await runtime.editTreeSelection(windowID: window.windowID, ref: dataSourceRef, spec: spec, hierarchy: hierarchy,
                                                    key: row.id, side: side, checked: !isOn, dialog: dialogPresentation)
                }
            } else {
                var nextSelected = selected, nextExcluded = excluded
                hierarchy.toggle(row.id, side: side, checked: !isOn, selected: &nextSelected, excluded: &nextExcluded, disabled: disabledIDs)
                selected = nextSelected
                excluded = nextExcluded
            }
        } label: {
            if cycles {
                Image(systemName: isOn ? "checkmark.square" : mixed || isExcluded ? "minus.square" : "square")
            } else {
                Label(title, systemImage: isOn ? "checkmark.square" : mixed ? "minus.square" : "square")
            }
        }
        .disabled(writingSelection || (followsExpansion && !shownActionsReady) || !row.matchesSearch || !(side == .include ? state.canInclude : state.canExclude)
                  || (observesForm && !boundFormReady))
        .accessibilityLabel(cycles ? row.label : "\(title) \(row.label)")
        .accessibilityValue(isExcluded ? "Excluded" : isOn ? "Selected" : mixed ? "Mixed" : "Not selected")
    }

    private func selectedBinding(_ key: String) -> Binding<Bool> {
        Binding(
            get: { selected.contains(key) },
            set: { selected = WorkflowPrimitiveRuntime.toggleTreeSelection(nodes: nodes, selected: selected, key: key, checked: $0, spec: spec) }
        )
    }

    private func includeExcludeBinding(_ key: String) -> Binding<Int> {
        Binding(
            get: { excluded.contains(key) ? 2 : selected.contains(key) ? 1 : 0 },
            set: { value in
                selected.remove(key); excluded.remove(key)
                if value == 1 { selected.insert(key) }
                if value == 2 { excluded.insert(key) }
            }
        )
    }

    private func toggleExpanded(_ row: TreeEditorRow) {
        if expanded.contains(row.id) { expanded.remove(row.id) }
        else {
            expanded.insert(row.id)
            if followsExpansion && openedBranches.insert(row.id).inserted {
                hierarchy = TreeSelectionHierarchy(nodes, spec: spec, openedBranches: openedBranches)
            }
            loadChildren(row)
        }
    }

    private func loadChildren(_ row: TreeEditorRow) {
        guard allTask == nil else { return }
        guard let binding = spec.lazyChildren, let parent = row.parentInput else { return }
        if case .loaded = branches[row.id] { return }
        guard branchTasks[row.id] == nil else { return }
        branches[row.id] = .loading
        branchTasks[row.id] = Task { @MainActor in
            do {
                let result = try await runtime.readTreeEditorChildren(windowID: window.windowID, rootRef: dataSourceRef,
                                                                      binding: binding, parent: parent, dialog: dialogPresentation)
                guard !Task.isCancelled else { return }
                branches[row.id] = .loaded(result)
                nodes = mergeBranches(roots)
                if spec.usesTreeSelectionPolicy { hierarchy = TreeSelectionHierarchy(nodes, spec: spec) }
            } catch {
                guard !Task.isCancelled else { return }
                branches[row.id] = error is CancellationError ? nil : .failed(error.localizedDescription)
            }
            branchTasks[row.id] = nil
        }
    }

    private func clearBranches() {
        guard spec.lazyChildren != nil else { return }
        for task in branchTasks.values { task.cancel() }
        branchTasks.removeAll()
        branches.removeAll()
        expanded.removeAll()
        nodes = roots
        if spec.usesTreeSelectionPolicy { hierarchy = TreeSelectionHierarchy(roots, spec: spec) }
    }

    private func mergeBranches(_ rows: [[String: JSONValue]], ancestors: Set<String> = []) -> [[String: JSONValue]] {
        guard !branches.isEmpty else { return rows }
        return rows.compactMap { row -> [String: JSONValue]? in
            guard let id = treeIdentity(row, spec: spec) else { return row }
            guard !ancestors.contains(id) else { return nil }
            let children: [[String: JSONValue]]
            if case .loaded(let loaded) = branches[id] { children = loaded }
            else {
                children = treeChildren(row, spec: spec)
                guard !children.isEmpty else { return row }
            }
            let items = mergeBranches(children, ancestors: ancestors.union([id]))
            return SelectorUtil.setting(.array(items.map(JSONValue.object)), in: .object(row),
                                        selector: spec.childrenField ?? "children")?.objectValue ?? row
        }
    }

    @MainActor
    private func observeChildScope() async {
        guard let binding = spec.lazyChildren else { return }
        clearBranches()
        var scope = await runtime.treeChildrenParameters(windowID: window.windowID, rootRef: dataSourceRef, binding: binding)
        let updates = await runtime.windowFormUpdates(windowID: window.windowID)
        for await _ in updates {
            let next = await runtime.treeChildrenParameters(windowID: window.windowID, rootRef: dataSourceRef, binding: binding)
            guard !Task.isCancelled else { return }
            if next != scope { allTask?.cancel(); clearBranches(); scope = next }
        }
    }

    @MainActor
    private func observeRootScope() async {
        guard spec.lazyChildren != nil || searchFilterField != nil else { return }
        rootInput = await runtime.dataSourceInputState(windowID: window.windowID, dataSourceRef: dataSourceRef)
        let inputs = await runtime.dataSourceInputUpdates(windowID: window.windowID, dataSourceRef: dataSourceRef)
        for await next in inputs {
            guard !Task.isCancelled else { return }
            if next.parameters != rootInput.parameters || next.filter != rootInput.filter {
                allTask?.cancel(); clearBranches()
                if followsExpansion { hydrateTreeState(resetExpansion: true) }
            }
            rootInput = next
        }
    }

    @MainActor
    private func observeSearchControl() async {
        guard searchFilterField != nil else { return }
        for await next in await runtime.dataSourceControlUpdates(windowID: window.windowID, dataSourceRef: dataSourceRef) {
            guard !Task.isCancelled else { return }
            rootControl = next
        }
    }

    @MainActor
    private func observeAuthorization() async {
        guard spec.lazyChildren != nil else { return }
        var authorization = await runtime.windowMetadata(id: window.windowID)?.authorizationSnapshot
        let revisions = await runtime.windowMetadataUpdates(id: window.windowID)
        for await metadata in revisions {
            guard !Task.isCancelled else { return }
            if metadata?.authorizationSnapshot != authorization {
                allTask?.cancel()
                clearBranches()
                authorization = metadata?.authorizationSnapshot
            }
        }
    }

    @MainActor
    private func observeNodes() async {
        roots = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: dataSourceRef)
        if roots.isEmpty && container.fetchData != false {
            await runtime.automaticallyRefreshDataSourceCollection(windowID: window.windowID, dataSourceRef: dataSourceRef)
            roots = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: dataSourceRef)
        }
        nodes = roots
        hydrateTreeState(resetExpansion: true)
        let stream = await runtime.dataSourceCollectionUpdates(windowID: window.windowID, dataSourceRef: dataSourceRef)
        for await next in stream {
            if next != roots {
                allTask?.cancel(); roots = next; nodes = next; clearBranches()
                hydrateTreeState(resetExpansion: true)
            } else if !followsExpansion { hydrateTreeState() }
        }
    }

    private func hydrateTreeState(resetExpansion: Bool = false) {
        var initialExpanded: Set<String> = []
        var initialSelected: Set<String> = []
        var initialExcluded: Set<String> = []
        walkTree(nodes, spec: spec) { row, depth in
            guard let key = treeIdentity(row, spec: spec) else { return }
            if (followsExpansion && !search.isEmpty) || spec.isTreeRowInitiallyExpanded(row, depth: depth) { initialExpanded.insert(key) }
            if let field = spec.selectedField, row[field]?.boolValue == true { initialSelected.insert(key) }
            if let field = spec.excludedField, row[field]?.boolValue == true { initialExcluded.insert(key) }
        }
        if followsExpansion && resetExpansion {
            expanded = initialExpanded
            openedBranches = initialExpanded
        } else if !followsExpansion && spec.lazyChildren == nil && expanded.isEmpty { expanded = initialExpanded }
        hierarchy = spec.usesTreeSelectionPolicy ? TreeSelectionHierarchy(nodes, spec: spec, openedBranches: followsExpansion ? openedBranches : nil) : nil
        if hierarchy != nil && spec.selectionPolicy?.bindDraft == true { return }
        if selected.isEmpty { selected = initialSelected }
        if excluded.isEmpty { excluded = initialExcluded }
    }
}

private enum TreeEditorBranch {
    case loading
    case loaded([[String: JSONValue]])
    case failed(String)
}

private struct TreeEditorRow: Identifiable {
    let id: String
    let label: String
    let depth: Int
    let hasChildren: Bool
    let matchesSearch: Bool
    let parentInput: JSONValue?
}

private func flattenTree(_ nodes: [[String: JSONValue]], spec: TreeEditorSpec, expanded: Set<String>, search: String) -> [TreeEditorRow] {
    var result: [TreeEditorRow] = []
    let leafSelection = spec.selectionPolicy?.leafSelection != nil
    let query = leafSelection ? search.trimmingCharacters(in: .whitespacesAndNewlines) : search
    func visit(_ rows: [[String: JSONValue]], depth: Int) {
        for row in rows {
            guard let id = treeIdentity(row, spec: spec) else { continue }
            let label = treeLabel(row, spec: spec)
            let children = treeChildren(row, spec: spec)
            let matches = spec.matchesTreeSearch(row, label: label, query: query)
            let parentInput = spec.lazyChildren.flatMap { binding -> JSONValue? in
                guard resourceResolveValue(.object(row), path: binding.hasChildrenField)?.boolValue == true else { return nil }
                return resourceResolveValue(.object(row), path: spec.identityField ?? "id")
            }
            let position = result.count
            if matches || leafSelection {
                result.append(TreeEditorRow(id: id, label: label, depth: depth, hasChildren: !children.isEmpty, matchesSearch: matches, parentInput: parentInput))
            }
            if expanded.contains(id) || !query.isEmpty || (leafSelection && spec.collapsible == false) {
                visit(children, depth: depth + 1)
            }
            if leafSelection && !matches && result.count == position + 1 { result.removeLast() }
        }
    }
    visit(nodes, depth: 0)
    return result
}

private func walkTree(_ nodes: [[String: JSONValue]], spec: TreeEditorSpec, visit: ([String: JSONValue], Int) -> Void, depth: Int = 0) {
    for node in nodes { visit(node, depth); walkTree(treeChildren(node, spec: spec), spec: spec, visit: visit, depth: depth + 1) }
}

private func treeChildren(_ row: [String: JSONValue], spec: TreeEditorSpec) -> [[String: JSONValue]] {
    TreeSelectionHierarchy.children(row, spec: spec)
}

private func treeIdentity(_ row: [String: JSONValue], spec: TreeEditorSpec) -> String? {
    TreeSelectionHierarchy.identity(row, spec: spec)
}

private func treeLabel(_ row: [String: JSONValue], spec: TreeEditorSpec) -> String {
    if spec.selectionPolicy?.leafSelection != nil || spec.lazyChildren != nil {
        return SelectorUtil.resolve(JSONValue.object(row), selector: spec.labelField ?? "name") as? String
            ?? treeIdentity(row, spec: spec) ?? "Item"
    }
    return row[spec.labelField ?? "label"]?.stringValue ?? treeIdentity(row, spec: spec) ?? "Item"
}
