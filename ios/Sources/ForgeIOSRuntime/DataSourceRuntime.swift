import Foundation

typealias DataSourceRowReceipt = Result<[JSONValue], Error>

struct FormFileSelection: Equatable, Sendable {
    let revision: UUID
    let reading: Bool
    let completed: Bool
}

// The picker records intent synchronously before scheduling I/O. The receipt
// and form actors consult the same revisions; file bytes are never stored here.
final class FormFileSelections: @unchecked Sendable {
    private let lock = NSLock()
    private struct Field {
        var revision: UUID
        let presentation: UUID?
        var pending: [String: UUID] = [:]
        var completed = false
    }
    private var entries: [String: [String: Field]] = [:]

    private func topLevel(_ path: String) -> String { String(path.prefix { $0 != "." }) }

    func begin(_ id: String, field: String, presentation: UUID?) -> UUID {
        lock.withLock {
            let revision = UUID()
            let key = topLevel(field)
            var choice = entries[id]?[key]
            if choice == nil || choice?.presentation != presentation { choice = Field(revision: revision, presentation: presentation) }
            choice?.revision = revision
            choice?.completed = false
            choice?.pending[field] = revision
            entries[id, default: [:]][key] = choice
            return revision
        }
    }

    func whileCurrent(_ id: String, field: String, revision: UUID, _ apply: () -> Bool) -> Bool {
        lock.withLock {
            guard entries[id]?[topLevel(field)]?.pending[field] == revision else { return false }
            return apply()
        }
    }

    func finish(_ id: String, field: String, revision: UUID, completed: Bool) {
        lock.withLock {
            let key = topLevel(field)
            if entries[id]?[key]?.pending[field] == revision {
                entries[id]?[key]?.pending[field] = nil
                if entries[id]?[key]?.revision == revision { entries[id]?[key]?.completed = completed }
            }
        }
    }

    func snapshot(_ id: String, fields: Set<String>, presentation: UUID?) -> [String: FormFileSelection] {
        withSnapshot(id, fields: fields, presentation: presentation) { $0 }
    }

    func withSnapshot<T>(_ id: String, fields: Set<String>, presentation: UUID?, _ apply: ([String: FormFileSelection]) -> T) -> T {
        lock.withLock {
            var snapshot: [String: FormFileSelection] = [:]
            if let selections = entries[id] {
                for field in fields {
                    guard let selection = selections[field], selection.presentation == nil || presentation == nil || selection.presentation == presentation else { continue }
                    snapshot[field] = FormFileSelection(revision: selection.revision, reading: !selection.pending.isEmpty, completed: selection.completed)
                }
            }
            return apply(snapshot)
        }
    }

    func detach(windowID: String) {
        lock.withLock {
            for id in entries.keys where id.hasPrefix(windowID + "DS") { entries[id] = nil }
        }
    }
}

// Button predicates use the same paths as MutationScope. Only the indexed
// row fields and control properties of an in-flight action need revisions.
enum ButtonPredicateInput: Hashable, Sendable {
    case control(String)
    case formStatus
    case collection([String])
    case reviewed(String, [String])
    case input

    static func dependencies(_ conditions: [DashboardConditionDef?], context: ExecutionContext) -> [String: Set<Self>] {
        let identity = WindowIdentity(windowID: context.windowID)
        var inputs: [String: Set<Self>] = [:]
        func visit(_ node: DashboardConditionDef?) {
            guard let node else { return }
            node.all.forEach(visit)
            node.any.forEach(visit)
            visit(node.not)
            let path = node.field ?? node.selector ?? node.key ?? ""
            let input: Self
            switch node.source?.lowercased() {
            case "control": input = .control(path)
            case "formstatus": input = .formStatus
            case "collection": input = .collection(path.split(separator: ".").map(String.init))
            default: return
            }
            let ref = node.dataSourceRef ?? context.dataSourceRef
            inputs[identity.dataSourceID(ref: ref), default: []].insert(input)
        }
        conditions.forEach(visit)
        return inputs
    }

    func value(in snapshot: RegisteredDataSourceSnapshot?) -> JSONValue? {
        switch self {
        case .input:
            return .object(ParameterResolver.inputObject(snapshot?.input ?? .init()))
        case .reviewed(let source, let path):
            return snapshot?.reviewedValue(source, path: path[...])
        case .formStatus:
            return .bool(snapshot?.formDirty ?? false)
        case .control(let field):
            return snapshot?.projectedControl.objectValue?[field]
        case .collection(let path):
            // An unqualified collection supports presence tests without enumerating rows.
            if path.isEmpty { return .bool(snapshot?.collection?.isEmpty != false) }
            return snapshot?.collectionValue(at: path)
        }
    }
}

struct ButtonInputRevision: Sendable {
    var users = 0
    var revision: UInt64 = 0
}

public actor DataSourceRuntime {
    nonisolated let fileSelections = FormFileSelections()
    private struct CollectionInput: Sendable {
        let input: InputState
        var parentRead: ParentCollectionRead?
    }
    private var collectionInputs: [String: CollectionInput] = [:]
    private var buttonInputs: [String: [ButtonPredicateInput: ButtonInputRevision]] = [:]
    private var collectionInfo: [String: [String: JSONValue]] = [:]
    private var collectionValues: [String: [[String: JSONValue]]] = [:]
    // Keep change identity with the form itself so snapshot readers see the
    // matching revision, including compare-and-set commits and restorations.
    private struct FormState: Sendable {
        var fields: [String: JSONValue] = [:]
        var revision: UInt64 = 0
        var draft = NativeDraftState(baseline: [:])
    }
    private var formValues: [String: FormState] = [:]
    private enum DialogSelection {
        case keys(identityPath: [String], keys: [String])
        case exact(SelectionState)

        func matches(_ selection: SelectionState) -> Bool {
            switch self {
            case let .keys(path, keys): return selection.preparedSelectionKeys(identityPath: path) == keys
            case let .exact(expected): return selection == expected
            }
        }
    }
    private var dialogSelectionFences: [String: [UUID: DialogSelection]] = [:]
    private var selectionValues: [String: SelectionState] = [:]
    private var inputValues: [String: InputState] = [:]
    private var controlValues: [String: ControlState] = [:]
    private var metricsValues: [String: [String: JSONValue]] = [:]

    private var formObservers: [String: [UUID: AsyncStream<[String: JSONValue]>.Continuation]] = [:]

    public init() {}

    func retainButtonInputs(_ inputs: [String: Set<ButtonPredicateInput>]) {
        for (id, fields) in inputs {
            for field in fields { buttonInputs[id, default: [:]][field, default: .init()].users += 1 }
        }
    }

    func releaseButtonInputs(_ inputs: [String: Set<ButtonPredicateInput>]) {
        for (id, fields) in inputs {
            for field in fields {
                buttonInputs[id]?[field]?.users -= 1
                if buttonInputs[id]?[field]?.users == 0 { buttonInputs[id]?[field] = nil }
            }
            if buttonInputs[id]?.isEmpty == true { buttonInputs[id] = nil }
        }
    }

    private func updatingButtonInputs(_ id: String, _ update: () -> Void) {
        guard let fields = buttonInputs[id] else { update(); return }
        let before = snapshotReader()(id)
        update()
        let after = snapshotReader()(id)
        for field in fields.keys {
            let old = field.value(in: before), new = field.value(in: after)
            if case .reviewed = field, let old, let new {
                guard !reviewedEqual(old, new) else { continue }
            } else if old == new { continue }
            buttonInputs[id]?[field]?.revision &+= 1
        }
    }

    // MARK: - Accessors

    public func collection(dataSourceID: String) -> [[String: JSONValue]] {
        collectionValues[dataSourceID] ?? []
    }

    public func setCollection(dataSourceID: String, rows: [[String: JSONValue]], forInput: InputState? = nil) {
        setCollection(dataSourceID: dataSourceID, rows: rows, forInput: forInput, parentRead: nil)
    }

    func setCollection(dataSourceID: String, rows: [[String: JSONValue]], forInput: InputState?, parentRead: ParentCollectionRead?) {
        updatingButtonInputs(dataSourceID) {
            collectionInputs[dataSourceID] = CollectionInput(input: forInput ?? inputValues[dataSourceID] ?? InputState(), parentRead: parentRead)
            collectionValues[dataSourceID] = rows
        }
    }

    // The returned input preserves the old collection's provenance if signal
    // observers invalidate the presentation during publication.
    func installDialogRead(_ id: String, previous: RegisteredDataSourceSnapshot, input: InputState,
                           rows: [[String: JSONValue]], scope: MutationScope, owner: String) -> InputState? {
        let ownerID = scope.identity.dataSourceID(ref: owner)
        guard !Task.isCancelled, self.input(dataSourceID: id) == previous.input,
              control(dataSourceID: id) == previous.control, collectionValues[id] == previous.collection,
              let expected = scope.snapshot(owner), self.input(dataSourceID: ownerID) == expected.input,
              control(dataSourceID: ownerID) == expected.control, collectionValues[ownerID] == expected.collection
        else { return nil }
        let prior = collectionInputs[id]?.input ?? previous.input
        setInput(dataSourceID: id, input: input)
        setCollection(dataSourceID: id, rows: rows, forInput: input)
        setControl(dataSourceID: id, control: ControlState())
        setCollectionInfo(dataSourceID: id, values: [:])
        setMetrics(dataSourceID: id, values: [:])
        return prior
    }

    func restoreDialogRead(_ id: String, previous: RegisteredDataSourceSnapshot, prior: InputState,
                           input: InputState, rows: [[String: JSONValue]]) -> Bool {
        guard self.input(dataSourceID: id) == input, collectionValues[id] == rows,
              control(dataSourceID: id) == ControlState() else { return false }
        setInput(dataSourceID: id, input: previous.input)
        updatingButtonInputs(id) {
            collectionValues[id] = previous.collection
            collectionInputs[id] = previous.collection == nil ? nil : CollectionInput(input: prior, parentRead: previous.parentRead)
        }
        setControl(dataSourceID: id, control: previous.control)
        setCollectionInfo(dataSourceID: id, values: previous.dataInfo)
        setMetrics(dataSourceID: id, values: previous.metrics)
        return true
    }

    public func form(dataSourceID: String) -> [String: JSONValue] {
        formValues[dataSourceID]?.fields ?? [:]
    }

    func publishFormFile(_ id: String, field: String, revision: UUID, value: JSONValue) -> Bool {
        fileSelections.whileCurrent(id, field: field, revision: revision) {
            guard let updated = SelectorUtil.setting(value, in: .object(formValues[id]?.fields ?? [:]), selector: field)?.objectValue else { return false }
            setForm(dataSourceID: id, values: updated)
            return true
        }
    }

    func clearSubmittedFormFields(dataSourceID: String, submitted: [String: JSONValue], files: [String: FormFileSelection], presentation: UUID?) -> [String: JSONValue] {
        fileSelections.withSnapshot(dataSourceID, fields: Set(submitted.keys), presentation: presentation) { choices in
            let eligible = submitted.filter { choices[$0.key] == files[$0.key] }
            guard let updated = clearingSubmittedFields(form(dataSourceID: dataSourceID), submitted: eligible) else { return [:] }
            setForm(dataSourceID: dataSourceID, values: updated)
            return eligible
        }
    }

    func applySubmittedFormPatch(dataSourceID: String, submitted: [String: JSONValue], patch: [String: JSONValue],
                                 files: [String: FormFileSelection], guardedFields: Set<String>, guardedValueFields: Set<String>,
                                 presentation: UUID?, receiptLifetime: DialogReceiptLifetime?,
                                 receiptSelection: (state: SelectionState, fence: DialogSelectionFence?)?) -> SubmittedFormPatchDisposition {
        if let receiptSelection,
           selection(dataSourceID: dataSourceID) != receiptSelection.state || !dialogSelectionIsCurrent(receiptSelection.fence) {
            return .unchanged
        }
        func apply() -> SubmittedFormPatchDisposition {
            fileSelections.withSnapshot(dataSourceID, fields: guardedFields, presentation: presentation) { choices in
                guard choices == files else { return .conflict }
                let decision = submittedFormPatchDisposition(formValues[dataSourceID]?.fields ?? [:], submitted: submitted, patch: patch, guardedValueFields: guardedValueFields)
                if decision == .apply {
                    // The disposition already checked that at least one field changed.
                    updatingButtonInputs(dataSourceID) {
                        formValues[dataSourceID, default: FormState()].fields.merge(patch) { _, value in value }
                        formValues[dataSourceID]?.revision &+= 1
                    }
                    publishForm(dataSourceID)
                }
                return decision
            }
        }
        return receiptLifetime?.whileCurrent(apply) ?? apply()
    }

    func restoreForm(dataSourceID: String, ifCurrent current: [String:JSONValue], previous: [String:JSONValue]) -> Bool {
        guard form(dataSourceID: dataSourceID) == current else { return false }
        setForm(dataSourceID: dataSourceID, values: previous)
        return true
    }

    public func setForm(dataSourceID: String, values: [String: JSONValue]) {
        setForm(dataSourceID: dataSourceID, values: values, accepting: false)
    }

    func setForm(dataSourceID: String, values: [String: JSONValue], accepting: Bool) {
        var state = formValues[dataSourceID] ?? FormState()
        if state.fields != values { state.revision &+= 1 }
        state.fields = values
        if accepting { state.draft.baseline = values }
        updatingButtonInputs(dataSourceID) { formValues[dataSourceID] = state }
        publishForm(dataSourceID)
    }

    func formIsDirty(_ id: String) -> Bool {
        guard let state = formValues[id] else { return false }
        return state.draft.dirty(state.fields)
    }

    // An awaited hook can only accept the form it observed, never a newer edit.
    func acceptForm(_ id: String, expected: [String: JSONValue]) {
        guard formValues[id]?.fields == expected, formIsDirty(id) else { return }
        updatingButtonInputs(id) { formValues[id]?.draft.baseline = expected }
        publishForm(id)
    }

    private func publishForm(_ dataSourceID: String) {
        let current = formValues[dataSourceID]?.fields ?? [:]
        for observer in formObservers[dataSourceID]?.values ?? [:].values { observer.yield(current) }
    }

    public func compareAndSetReportForm(dataSourceID: String, expected: [String: JSONValue], updated: [String: JSONValue]) -> Bool {
        commitReportFormSnapshot(dataSourceID: dataSourceID, expected: expected, updated: updated) != nil
    }

    public func commitReportFormSnapshot(dataSourceID: String, expected: [String: JSONValue], updated: [String: JSONValue]) -> [String: JSONValue]? {
        let current = formValues[dataSourceID]?.fields ?? [:]
        guard reportPreparationAuthorInputs(current) == reportPreparationAuthorInputs(expected) else { return nil }
        var next = current
        for (key, value) in reportPreparationAuthorInputs(updated) { next[key] = value }
        if next != current { setForm(dataSourceID: dataSourceID, values: next) }
        return next
    }

    public func formUpdates(dataSourceID: String) -> AsyncStream<[String: JSONValue]> {
        let id = UUID()
        return AsyncStream { continuation in
            formObservers[dataSourceID, default: [:]][id] = continuation
            continuation.yield(formValues[dataSourceID]?.fields ?? [:])
            continuation.onTermination = { _ in Task { await self.removeFormObserver(dataSourceID: dataSourceID, id: id) } }
        }
    }

    private func removeFormObserver(dataSourceID: String, id: UUID) { formObservers[dataSourceID]?[id] = nil }

    public func selection(dataSourceID: String) -> SelectionState {
        selectionValues[dataSourceID] ?? SelectionState()
    }

    public func setSelection(dataSourceID: String, selection: SelectionState) {
        updatingButtonInputs(dataSourceID) { selectionValues[dataSourceID] = selection }
        guard let active = dialogSelectionFences[dataSourceID] else { return }
        let remaining = active.filter { _, guardState in
            guardState.matches(selection)
        }
        dialogSelectionFences[dataSourceID] = remaining.isEmpty ? nil : remaining
    }

    // A reviewed reset can clear the caller itself. Advance only that
    // presentation's still-live implicit fence to the exact cleared state.
    func clearReviewedSelection(_ id: String, fence: DialogSelectionFence?, lifetime: DialogReceiptLifetime) -> Bool {
        guard !Task.isCancelled else { return false }
        return lifetime.whileCurrent {
            let empty = SelectionState()
            if let fence, fence.dataSourceID == id {
                guard dialogSelectionIsCurrent(fence) else { return false }
                dialogSelectionFences[id]?[fence.token] = .exact(empty)
            }
            setSelection(dataSourceID: id, selection: empty)
            setForm(dataSourceID: id, values: [:], accepting: true)
            return true
        }
    }

    func toggleMultiSelection(dataSourceID: String, row: [String: JSONValue], rowIndex: Int,
                              uniqueKey: [DataSourceUniqueKeyDef]) -> SelectionState? {
        guard let identity = dataSourceSelectionIdentity(row, uniqueKey: uniqueKey) else { return nil }
        var rows = selection(dataSourceID: dataSourceID).selection
        let selected = rows.firstIndex { dataSourceSelectionIdentity($0, uniqueKey: uniqueKey) == identity }
        if let selected {
            rows.remove(at: selected)
        } else {
            rows.append(row)
        }
        let state = SelectionState(selection: rows, rowIndex: rows.isEmpty ? -1 : rowIndex)
        setSelection(dataSourceID: dataSourceID, selection: state)
        setForm(dataSourceID: dataSourceID, values: rows.last ?? [:], accepting: true)
        return state
    }

    func guardDialogSelection(dataSourceID: String, identityField: String, keys: [String]) -> DialogSelectionFence? {
        let path = identityField.components(separatedBy: ".")
        guard selection(dataSourceID: dataSourceID).preparedSelectionKeys(identityPath: path) == keys else { return nil }
        let fence = DialogSelectionFence(dataSourceID: dataSourceID)
        dialogSelectionFences[dataSourceID, default: [:]][fence.token] = .keys(identityPath: path, keys: keys)
        return fence
    }

    func guardDialogSelection(dataSourceID: String, expected: SelectionState) -> DialogSelectionFence? {
        guard selection(dataSourceID: dataSourceID) == expected else { return nil }
        let fence = DialogSelectionFence(dataSourceID: dataSourceID)
        dialogSelectionFences[dataSourceID, default: [:]][fence.token] = .exact(expected)
        return fence
    }

    func dialogSelectionIsCurrent(_ fence: DialogSelectionFence?) -> Bool {
        guard let fence else { return true }
        return dialogSelectionFences[fence.dataSourceID]?[fence.token] != nil
    }

    func releaseDialogSelection(_ fence: DialogSelectionFence) {
        dialogSelectionFences[fence.dataSourceID]?.removeValue(forKey: fence.token)
        if dialogSelectionFences[fence.dataSourceID]?.isEmpty == true {
            dialogSelectionFences.removeValue(forKey: fence.dataSourceID)
        }
    }

    public func input(dataSourceID: String) -> InputState {
        inputValues[dataSourceID] ?? InputState()
    }

    public func setInput(dataSourceID: String, input: InputState) {
        updatingButtonInputs(dataSourceID) { inputValues[dataSourceID] = input }
    }

    public func setInputParameters(dataSourceID: String, parameters: [String: JSONValue], fetch: Bool = false, preservePendingFetch: Bool = true) {
        _ = installInputParameters(dataSourceID: dataSourceID, parameters: parameters, fetch: fetch, preservePendingFetch: preservePendingFetch)
    }

    func installInputParameters(dataSourceID: String, parameters: [String:JSONValue], fetch: Bool, preservePendingFetch: Bool) -> InputState {
        let current = inputValues[dataSourceID] ?? InputState()
        let query = parameters["input"]?.objectValue?["query"]?.objectValue ?? [:]
        let mergedFilter = current.filter.merging(query) { _, new in new }
        let submitted = InputState(
            filter: mergedFilter,
            parameters: parameters,
            page: current.page,
            fetch: fetch || (preservePendingFetch && current.fetch),
            refresh: preservePendingFetch && current.refresh
        )
        setInput(dataSourceID: dataSourceID, input: submitted)
        return submitted
    }

    /// A parameter edit is atomic with respect to sibling controls on the same datasource.
    func editInputParameter(dataSourceID: String, selector: String, value: JSONValue) -> InputState? {
        let updated: JSONValue?
        if selector == "parameters" {
            updated = value
        } else {
            let prefix = "parameters."
            guard selector.hasPrefix(prefix) else { return nil }
            let path = String(selector.dropFirst(prefix.count))
            updated = SelectorUtil.setting(value, in: .object(input(dataSourceID: dataSourceID).parameters), selector: path)
        }
        guard let parameters = updated?.objectValue else { return nil }
        setInputParameters(dataSourceID: dataSourceID, parameters: parameters, fetch: false, preservePendingFetch: false)
        return input(dataSourceID: dataSourceID)
    }

    public func control(dataSourceID: String) -> ControlState {
        controlValues[dataSourceID] ?? ControlState()
    }

    public func setControl(dataSourceID: String, control: ControlState) {
        if control.loading || control.inactive || control.error != nil, collectionInputs[dataSourceID]?.parentRead != nil {
            collectionInputs[dataSourceID]?.parentRead = nil
        }
        updatingButtonInputs(dataSourceID) { controlValues[dataSourceID] = control }
    }

    public func metrics(dataSourceID: String) -> [String: JSONValue] {
        metricsValues[dataSourceID] ?? [:]
    }

    /// Staging report inputs registers a real, unresolved context without IO.
    /// Changed inputs must not be paired with rows from an older request.
    public func registerReportInput(dataSourceID: String, parameters: [String: JSONValue]) -> Bool {
        if inputValues[dataSourceID]?.parameters == parameters { return false }
        updatingButtonInputs(dataSourceID) {
            inputValues[dataSourceID] = InputState(parameters: parameters)
            collectionValues.removeValue(forKey: dataSourceID)
            collectionInputs.removeValue(forKey: dataSourceID)
            collectionInfo.removeValue(forKey: dataSourceID)
            formValues.removeValue(forKey: dataSourceID)
            metricsValues.removeValue(forKey: dataSourceID)
            selectionValues.removeValue(forKey: dataSourceID)
            dialogSelectionFences.removeValue(forKey: dataSourceID)
            controlValues[dataSourceID] = ControlState(inactive: true)
        }
        return true
    }

    // Copy-on-write storage gives one operation a consistent indexed view without
    // walking the window catalog or materializing unused forms and collections.
    func snapshotReader() -> @Sendable (String) -> RegisteredDataSourceSnapshot? {
        { [inputValues, controlValues, formValues, selectionValues, collectionValues, metricsValues, collectionInputs, collectionInfo, buttonInputs] id in
            guard inputValues[id] != nil || controlValues[id] != nil || formValues[id] != nil
                    || selectionValues[id] != nil || collectionValues[id] != nil || metricsValues[id] != nil else { return nil }
            let input = inputValues[id] ?? InputState(), loaded = collectionInputs[id]
            let stale = (loaded?.input).map { $0.parameters != input.parameters || $0.filter != input.filter || $0.page != input.page } ?? false
            return RegisteredDataSourceSnapshot(input: input, control: controlValues[id] ?? ControlState(),
                form: formValues[id]?.fields ?? [:], selection: selectionValues[id] ?? SelectionState(), collection: collectionValues[id], metrics: metricsValues[id] ?? [:], dataInfo: collectionInfo[id] ?? [:], stale: stale, parentRead: loaded?.parentRead,
                formRevision: formValues[id]?.revision ?? 0, draft: formValues[id]?.draft ?? NativeDraftState(), buttonInputs: buttonInputs[id] ?? [:])
        }
    }

    func snapshotReader(resolving fences: [DialogSelectionFence])
        -> (read: @Sendable (String) -> RegisteredDataSourceSnapshot?, active: Set<UUID>) {
        (snapshotReader(), Set(fences.filter { dialogSelectionIsCurrent($0) }.map(\.token)))
    }

    public func registeredSnapshot(dataSourceID: String) -> RegisteredDataSourceSnapshot? {
        snapshotReader()(dataSourceID)
    }

    func setCollectionInfo(dataSourceID: String, values: [String: JSONValue]) {
        collectionInfo[dataSourceID] = values
    }

    public func setMetrics(dataSourceID: String, values: [String: JSONValue]) {
        updatingButtonInputs(dataSourceID) { metricsValues[dataSourceID] = values }
    }

    // MARK: - Mutation helpers (used by built-in handlers)

    public func triggerFetch(dataSourceID: String) {
        let input = inputValues[dataSourceID] ?? InputState()
        setInput(dataSourceID: dataSourceID, input: InputState(
            filter: input.filter, parameters: input.parameters,
            page: input.page, fetch: true, refresh: input.refresh))
    }

    public func setFilter(dataSourceID: String, filter: [String: JSONValue]) {
        replaceFilter(dataSourceID: dataSourceID, filter: filter, resetPage: false)
    }

    func replaceFilter(dataSourceID: String, filter: [String: JSONValue], resetPage: Bool, fetch: Bool = true) {
        let input = inputValues[dataSourceID] ?? InputState()
        setInput(dataSourceID: dataSourceID, input: InputState(
            filter: filter, parameters: input.parameters,
            page: resetPage ? 1 : input.page, fetch: fetch, refresh: input.refresh))
    }

    public func setPage(dataSourceID: String, page: Int?) {
        setPage(dataSourceID: dataSourceID, page: page, fetch: true)
    }

    func setPage(dataSourceID: String, page: Int?, fetch: Bool) {
        let input = inputValues[dataSourceID] ?? InputState()
        setInput(dataSourceID: dataSourceID, input: InputState(
            filter: input.filter,
            parameters: input.parameters,
            page: page,
            fetch: fetch,
            refresh: input.refresh
        ))
    }

    // MARK: - REST collection fetch

    /// Fetch a collection from a REST endpoint and normalize the response.
    /// Mirrors Android DataSourceRuntime.fetchCollection() normalization logic.
    public func fetchCollection(
        dataSourceID: String,
        baseURL: String,
        path: String,
        method: String = "GET",
        staticParameters: [String: String] = [:],
        inputParameters: [String: JSONValue] = [:],
        selectors: DataSourceSelectorDef? = nil,
        paging: DataSourcePagingDef? = nil,
        additionalHeaders: [String: String] = [:],
        session: URLSession = .shared
    ) async {
        _ = await fetchCollectionRows(dataSourceID: dataSourceID, baseURL: baseURL, path: path, method: method, staticParameters: staticParameters, inputParameters: inputParameters, selectors: selectors, paging: paging, additionalHeaders: additionalHeaders, session: session)
    }

    func fetchCollectionRows(
        dataSourceID: String,
        baseURL: String,
        path: String,
        method: String = "GET",
        staticParameters: [String: String] = [:],
        inputParameters: [String: JSONValue] = [:],
        selectors: DataSourceSelectorDef? = nil,
        paging: DataSourcePagingDef? = nil,
        requireInvocationRecords: Bool = false,
        preserveFailureCause: Bool = false,
        additionalHeaders: [String: String] = [:],
        session: URLSession = .shared,
        bypassCache: Bool = false,
        invocationId: String? = nil,
        current: (@Sendable () async -> Bool)? = nil,
        admitTransport: (@Sendable () async -> Bool)? = nil,
        submittedInput: InputState? = nil
    ) async -> DataSourceRowReceipt? {
        if let current, await !current() { return nil }
        setControl(dataSourceID: dataSourceID, control: ControlState(loading: true))
        do {
            let input = submittedInput ?? inputValues[dataSourceID] ?? InputState()
            let raw = try await requestCollection(input: input, baseURL: baseURL, path: path, method: method, staticParameters: staticParameters,
                                                  inputParameters: inputParameters, paging: paging, additionalHeaders: additionalHeaders,
                                                  session: session, bypassCache: bypassCache, invocationId: invocationId, admitTransport: admitTransport)
            if let current, await !current() { return nil }
            var invocationRecords: [JSONValue]?
            if requireInvocationRecords {
                guard let items = invocationRecordsFromResponse(raw, selector: selectors?.data) else {
                    setControl(dataSourceID: dataSourceID, control: ControlState(error: "Writer invocation records are unavailable."))
                    return nil
                }
                invocationRecords = items
            }
            let rows = normalizeCollection(raw, selector: selectors?.data)
            setCollection(dataSourceID: dataSourceID, rows: rows, forInput: input)
            let receipt = Self.collectionMetadata(raw, selectors: selectors, paging: paging)
            setCollectionInfo(dataSourceID: dataSourceID, values: receipt.dataInfo)
            setMetrics(dataSourceID: dataSourceID, values: receipt.metrics)
            setControl(dataSourceID: dataSourceID, control: ControlState())
            return .success(invocationRecords ?? rows.map(JSONValue.object))
        } catch let error as ReviewedScopeChanged {
            return .failure(error)
        } catch {
            if let current, await !current() { return nil }
            if Task.isCancelled || (error as? URLError)?.code == .cancelled || error is CancellationError {
                setControl(dataSourceID: dataSourceID, control: ControlState())
                return preserveFailureCause ? .failure(error) : nil
            }
            setControl(dataSourceID: dataSourceID,
                       control: ControlState(error: error.localizedDescription))
            return .failure(error)
        }
    }

    /// The transport has no signal side effects. Normal collection fetches
    /// publish the returned payload, while selection preparations consume it locally.
    func requestCollection(input: InputState, baseURL: String, path: String, method: String, staticParameters: [String: String],
                           inputParameters: [String: JSONValue], paging: DataSourcePagingDef?, additionalHeaders: [String: String],
                           session: URLSession, bypassCache: Bool = false, invocationId: String? = nil,
                           admitTransport: (@Sendable () async -> Bool)? = nil) async throws -> JSONValue {
        let resolvedMethod = method.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let requestMethod = resolvedMethod.isEmpty ? "GET" : resolvedMethod
        guard var components = URLComponents(string: baseURL + path) else { throw URLError(.badURL) }
        let fetchInputs = buildDatasourceFetchInputs(
            input: input,
            staticParameters: staticParameters,
            inputParameters: inputParameters,
            paging: paging
        )
        if requestMethod == "GET" {
            let queryItems = fetchInputs.compactMap { key, value -> URLQueryItem? in
                guard let stringValue = requestString(value) else { return nil }
                return URLQueryItem(name: key, value: stringValue)
            }
            if !queryItems.isEmpty { components.queryItems = queryItems }
        }

        guard let url = components.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = requestMethod
        if bypassCache {
            request.cachePolicy = .reloadIgnoringLocalCacheData
            request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        }
        for (k, v) in additionalHeaders { request.setValue(v, forHTTPHeaderField: k) }
        if requestMethod != "GET" {
            let payload: JSONValue
            if isDatasourceFetchRoute(path) {
                var envelope: [String: JSONValue] = ["inputs": .object(fetchInputs)]
                if bypassCache { envelope["cache"] = .object(["bypassCache": .bool(true)]) }
                if let invocationId { envelope["invocationId"] = .string(invocationId) }
                payload = .object(envelope)
            } else {
                payload = .object(inputParameters)
            }
            request.httpBody = try JSONEncoder().encode(payload)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        if let admitTransport, await !admitTransport() { throw ReviewedScopeChanged() }
        let (data, response) = try await session.data(for: request)
        if let response = response as? HTTPURLResponse,
           !(200..<300).contains(response.statusCode) {
            throw NSError(
                domain: "Forge.DataSource.HTTP",
                code: response.statusCode,
                userInfo: [NSLocalizedDescriptionKey: "Unable to load data (HTTP \(response.statusCode)). Please retry."]
            )
        }
        return try JSONDecoder().decode(JSONValue.self, from: data)
    }

    func invocationRecordsFromResponse(_ raw: JSONValue, selector: String?, allowObjectResult: Bool = false) -> [JSONValue]? {
        let path = selector?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let value = path.isEmpty
            ? raw.objectValue?["data"] ?? raw.objectValue?["entries"] ?? raw.objectValue?["Rows"] ?? raw.objectValue?["rows"] ?? raw
            : SelectorUtil.resolveJSON(raw, selector: path)
        if allowObjectResult, let value, value.objectValue != nil { return [value] }
        return value?.arrayValue
    }

    private func buildDatasourceFetchInputs(
        input: InputState,
        staticParameters: [String: String],
        inputParameters: [String: JSONValue],
        paging: DataSourcePagingDef?
    ) -> [String: JSONValue] {
        var values = staticParameters.mapValues { JSONValue.string($0) }
        for (key, value) in inputParameters {
            values[key] = value
        }
        Self.applyPaging(to: &values, page: input.page, paging: paging)
        for (key, value) in input.filter {
            values[key] = value
        }
        return values
    }

    static func applyPaging(to values: inout [String: JSONValue], page: Int?, paging: DataSourcePagingDef?) {
        guard paging?.enabled != false, page != nil || paging?.enabled == true else { return }
        let parameters = paging?.parameters ?? [:]
        let name = parameters["page"] ?? "page"
        let mode = paging?.mode?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        let offset = mode == "offset" || (mode.isEmpty && name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "offset")
        if page != nil || values[name] == nil {
            let number = page ?? 1
            values[name] = .number(offset ? Double(max(number, 1) - 1) * Double(max(0, paging?.size ?? 0)) : Double(number))
        }
        let sizeName = parameters["size"] ?? "size"
        if let size = paging?.size, size > 0, page != nil || values[sizeName] == nil {
            values[sizeName] = .number(Double(size))
        }
    }

    private func requestString(_ value: JSONValue) -> String? {
        switch value {
        case .string(let value): return value
        case .number(let value):
            if value.rounded() == value {
                return String(Int(value))
            }
            return String(value)
        case .bool(let value): return value ? "true" : "false"
        case .null: return nil
        case .array, .object: return nil
        }
    }

    private func isDatasourceFetchRoute(_ path: String) -> Bool {
        let pattern = #"(^|/)v1/api/datasources/[^/]+/fetch(\?.*)?$"#
        return path.range(of: pattern, options: .regularExpression) != nil
    }

    /// Mirrors Android normalizeCollection() fallback chain:
    /// data → entries → Rows → rows → bare array/object
    private func normalizeCollection(_ value: JSONValue, selector: String? = nil) -> [[String: JSONValue]] {
        let selected = SelectorUtil.resolveJSON(value, selector: selector)
        let object = value.objectValue
        let candidates: [JSONValue?]
        if selector?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false {
            candidates = [
                selected,
                object?["data"],
                object?["entries"],
                object?["Rows"],
                object?["rows"]
            ]
        } else {
            candidates = [
                object?["data"],
                object?["entries"],
                object?["Rows"],
                object?["rows"],
                value
            ]
        }
        for candidate in candidates.compactMap({ $0 }) {
            switch candidate {
            case .array(let items): return items.compactMap { $0.objectValue }
            case .object(let dict): return [dict]
            default: continue
            }
        }
        return []
    }

    // Shared by collection loads and detached reads. Never project the whole
    // HTTP body as metadata, even when a selector resolves to the root.
    static func collectionMetadata(_ value: JSONValue, selectors: DataSourceSelectorDef?, paging: DataSourcePagingDef?)
        -> (dataInfo: [String: JSONValue], metrics: [String: JSONValue]) {
        func selected(_ path: String?, in source: JSONValue) -> JSONValue? {
            guard let path, path.contains(where: { $0 != "." && !$0.isWhitespace }) else { return nil }
            return SelectorUtil.resolveJSON(source, selector: path)
        }
        let envelope = value.objectValue
        let summary = envelope?["dataInfo"]?.objectValue ?? selected(selectors?.dataInfo, in: value)?.objectValue
        let metrics = envelope?["metrics"]?.objectValue ?? selected(selectors?.metrics, in: value)?.objectValue
        let page = summary ?? envelope?["info"]?.objectValue ?? envelope?["Info"]?.objectValue ?? [:]
        var info = summary ?? [:]
        for (name, path) in paging?.dataInfoSelectors ?? [:] where info[name] == nil {
            info[name] = selected(path, in: .object(page)) ?? selected(path, in: value)
        }
        for key in ["pageCount", "totalCount", "nextCursor", "prevCursor", "hasMore", "cursor"] where info[key] == nil {
            info[key] = page[key] ?? envelope?[key]
        }
        if info["totalCount"] == nil { info["totalCount"] = page["recordCount"] ?? envelope?["recordCount"] }
        // Preserve Swift's summary fallback only when there is no metrics map.
        return (info, metrics ?? summary ?? info)
    }

    // MARK: - Window cleanup

    public func detachWindow(_ windowID: String) {
        fileSelections.detach(windowID: windowID)
        buttonInputs.keys.filter { $0.hasPrefix(windowID) }.forEach { buttonInputs.removeValue(forKey: $0) }
        let keys = Set(collectionValues.keys.filter { $0.hasPrefix(windowID) })
            .union(formValues.keys.filter { $0.hasPrefix(windowID) })
            .union(selectionValues.keys.filter { $0.hasPrefix(windowID) })
            .union(inputValues.keys.filter { $0.hasPrefix(windowID) })
            .union(controlValues.keys.filter { $0.hasPrefix(windowID) })
            .union(metricsValues.keys.filter { $0.hasPrefix(windowID) })
        dialogSelectionFences.keys.filter { $0.hasPrefix(windowID) }.forEach { dialogSelectionFences.removeValue(forKey: $0) }
        for key in keys {
            collectionValues.removeValue(forKey: key)
            collectionInputs.removeValue(forKey: key)
            collectionInfo.removeValue(forKey: key)
            formValues.removeValue(forKey: key)
            selectionValues.removeValue(forKey: key)
            dialogSelectionFences.removeValue(forKey: key)
            inputValues.removeValue(forKey: key)
            controlValues.removeValue(forKey: key)
            metricsValues.removeValue(forKey: key)
        }
    }
}

enum SubmittedFormPatchDisposition: Sendable { case apply, unchanged, conflict }

// Missing dictionary entries and explicit JSON null are distinct submitted values.
func submittedFormPatchDisposition(_ form: [String: JSONValue], submitted: [String: JSONValue], patch: [String: JSONValue], guardedValueFields: Set<String>) -> SubmittedFormPatchDisposition {
    guard guardedValueFields.allSatisfy({ form[$0] == submitted[$0] }) else { return .conflict }
    var changed = false
    for (key, value) in patch {
        guard form[key] == submitted[key] else { return .conflict }
        if form[key] != value { changed = true }
    }
    return changed ? .apply : .unchanged
}

/// Release only values still owned by the completed submission. Each form
/// owner applies the same comparison, so a later editor's signal is preserved.
private func clearingSubmittedFields(_ current: [String: JSONValue], submitted: [String: JSONValue]) -> [String: JSONValue]? {
    var next = current
    var changed = false
    for (field, original) in submitted where current[field] == original {
        let cleared: JSONValue = original.arrayValue == nil ? .null : .array([])
        if original != cleared {
            next[field] = cleared
            changed = true
        }
    }
    return changed ? next : nil
}

extension Signal where Value == [String: JSONValue] {
    func clearSubmittedFormFields(_ submitted: [String: JSONValue], id: String, files: FormFileSelections, original: [String: FormFileSelection], presentation: UUID?) {
        files.withSnapshot(id, fields: Set(submitted.keys), presentation: presentation) { choices in
            let eligible = submitted.filter { choices[$0.key] == original[$0.key] }
            if let updated = clearingSubmittedFields(peek(), submitted: eligible) { set(updated) }
        }
    }
}
