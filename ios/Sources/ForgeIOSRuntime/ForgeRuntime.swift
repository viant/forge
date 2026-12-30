import Foundation

public actor ForgeRuntime {
    public struct DataSourceFetchRequest: Sendable {
        public let windowID: String
        public let dataSourceRef: String
        public let dataSource: DataSourceDef
        public let input: InputState
        public let resolvedInputs: [String: JSONValue]
        public let conversationID: String?
        public let bypassCache: Bool
        public let invocationId: String?

        public init(
            windowID: String,
            dataSourceRef: String,
            dataSource: DataSourceDef,
            input: InputState,
            resolvedInputs: [String: JSONValue] = [:],
            conversationID: String? = nil,
            bypassCache: Bool = false,
            invocationId: String? = nil
        ) {
            self.windowID = windowID
            self.dataSourceRef = dataSourceRef
            self.dataSource = dataSource
            self.input = input
            var values = resolvedInputs
            if let paging = dataSource.paging {
                DataSourceRuntime.applyPaging(to: &values, page: input.page, paging: paging)
            }
            self.resolvedInputs = values
            self.conversationID = conversationID
            self.bypassCache = bypassCache
            self.invocationId = invocationId
        }
    }

    public struct DataSourceFetchResult: Sendable {
        public let rows: [[String: JSONValue]]
        public let dataInfo: [String: JSONValue]
        public let metrics: [String: JSONValue]
        public let form: [String: JSONValue]?
        public let selection: [String: JSONValue]?
        public let rowIndex: Int?

        public init(
            rows: [[String: JSONValue]] = [],
            metrics: [String: JSONValue] = [:],
            dataInfo: [String: JSONValue] = [:],
            form: [String: JSONValue]? = nil,
            selection: [String: JSONValue]? = nil,
            rowIndex: Int? = nil
        ) {
            self.rows = rows
            self.dataInfo = dataInfo
            self.metrics = metrics
            self.form = form
            self.selection = selection
            self.rowIndex = rowIndex
        }
    }

    public struct WindowState: Sendable, Identifiable {
        // A hosted region may reuse its public ID while a previous load is suspended.
        fileprivate let instance = UUID()
        public let id: String
        public let key: String
        public let title: String
        public fileprivate(set) var metadata: WindowMetadata?
        public let inTab: Bool
        public let parameters: [String: JSONValue]
        public let conversationID: String?
        public let presentation: String?
        public let region: String?
        public let workspaceSharePct: Int?
        public let workspaceMinHeight: Int?
        public let parentKey: String?
        public let isModal: Bool

        public init(
            id: String = UUID().uuidString,
            key: String,
            title: String,
            metadata: WindowMetadata?,
            inTab: Bool = true,
            parameters: [String: JSONValue] = [:],
            conversationID: String? = nil,
            presentation: String? = nil,
            region: String? = nil,
            workspaceSharePct: Int? = nil,
            workspaceMinHeight: Int? = nil,
            parentKey: String? = nil,
            isModal: Bool = false
        ) {
            self.id = id
            self.key = key
            self.title = title
            self.metadata = metadata
            self.inTab = inTab
            self.parameters = parameters
            self.conversationID = conversationID
            self.presentation = presentation
            self.region = region
            self.workspaceSharePct = workspaceSharePct
            self.workspaceMinHeight = workspaceMinHeight
            self.parentKey = parentKey
            self.isModal = isModal
        }
    }

    public private(set) var windows: [WindowState] = []
    var fieldVerifications: [String: [String: FieldVerificationEntry]] = [:]
    var preparedReportRequests: [String: PreparedReportRequest] = [:]
    var preparedPrimaryFetches: [String: PreparedPrimaryFetch] = [:]
    var acknowledgedReportInitialIntents: [String: String] = [:]
    var nativeReportAccountGeneration = 0
    var frozenNativeReportPublishedSignatures: [String: String] = [:]
    var frozenNativeReportAdmissions: [String: NativeReportFrozenAdmission] = [:]
    var completedNativeReportCaches: [String: NativeReportCompletedCache] = [:]
    public let nativeReportLifecycle = NativeReportLifecycle()
    var nativeReportActiveRequestIDs: [String: String] = [:]
    var nativeReportActiveRequestGenerations: [String: Int] = [:]
    var nativeReportMaterializations: [String: Task<NativeReportMaterializedRun, Error>] = [:]
    var nativeReportDatasetResults: [String: DataSourceFetchResult] = [:]
    var nativeReportDispatches: [String: NativeReportDatasetDispatch] = [:]
    var nativeReportAuthoredPreparations: [String: PreparedReportIdentity] = [:]
    public func markNativeReportAuthoredPreparation(windowID: String, identity: PreparedReportIdentity?) { nativeReportAuthoredPreparations[windowID] = identity }
    public nonisolated let targetContext: ForgeTargetContext
    let signals: SignalRegistry
    let dataSourceRuntime: DataSourceRuntime
    private(set) var dataSourceFetchGenerations: [String: UInt64] = [:]
    private var windowMetadataEndpoint: URL?
    private var defaultDataSourceBaseURL: URL?
    private let session: URLSession
    private(set) var dataSourceTransportRevision = UUID()
    private var dataSourceLoader: (@Sendable (DataSourceFetchRequest) async throws -> DataSourceFetchResult?)?
    private var windowMetadataLoader: (@Sendable (String) async throws -> WindowMetadata?)?
    private var windowMetadataRequestLoader: (@Sendable (WindowMetadataRequest) async throws -> WindowMetadata?)?
    private var feedPatchHandler: (@Sendable (String, FeedPatchOperation) async throws -> Bool)?
    private var interactionObserver: (@Sendable (ForgeInteraction) async -> Void)?
    private var externalURLHandler: (@Sendable (URL) async -> Void)?
    var mutationCommandStates: [String: MutationCommandBinding] = [:]
    var guardedMutationCommands: Set<String> = []
    var acknowledgedDialogMutations: [String: AcknowledgedDialogMutation] = [:]
    var recoverableDialogMutations: [String: RecoverableDialogMutation] = [:]
    var mutationSerializationOwners: [String: String] = [:]
    var mutationTransportOwners: [String: String] = [:]

    var handlers: [String: ForgeHandler] = [:]
    private struct DeferredDialogRefresh {
        let spec: RefreshSpec
        let current: @Sendable (ForgeRuntime, ReviewedDialogPresentation) async -> Bool
    }
    private struct DialogPresentation {
        var review: ReviewedDialogPresentation?
        var receiptLifetime: DialogReceiptLifetime?
        var pendingRetirement: Task<Void,Never>?
        var id: UUID?
        var outbound: PendingDialog?
        var multipleLookup = false
        var openingWindow = false
        var onClose: (@Sendable ([String: JSONValue]) async -> Void)?
        var selectionFence: DialogSelectionFence?
        var waiter: CheckedContinuation<[String: JSONValue]?, Never>?
        var refreshes: [String: [String: DeferredDialogRefresh]] = [:]
    }
    private var pendingDialogs: [String: DialogPresentation] = [:]
    var selectionPreparationOwners: [String: UUID] = [:]
    private var pendingWindows: [String: PendingWindow] = [:]

    public init(
        targetContext: ForgeTargetContext = ForgeTargetContext(),
        windowMetadataBaseURL: URL? = nil,
        windowMetadataBasePath: String = "/v1/api/forge/window",
        session: URLSession = .shared
    ) {
        self.targetContext = targetContext
        self.signals = SignalRegistry()
        self.dataSourceRuntime = DataSourceRuntime()
        self.session = session
        self.defaultDataSourceBaseURL = windowMetadataBaseURL
        self.windowMetadataEndpoint = Self.makeWindowMetadataEndpoint(
            baseURL: windowMetadataBaseURL,
            path: windowMetadataBasePath
        )
    }

    public func registerInteractionObserver(
        _ observer: (@Sendable (ForgeInteraction) async -> Void)?
    ) {
        interactionObserver = observer
    }

    public func registerExternalURLHandler(_ handler: (@Sendable (URL) async -> Void)?) {
        externalURLHandler = handler
    }

    public func emitInteraction(
        kind: String,
        windowID: String,
        dataSourceRef: String? = nil,
        detail: [String: JSONValue] = [:]
    ) async {
        guard let interactionObserver else { return }
        await interactionObserver(
            ForgeInteraction(
                kind: kind,
                windowID: windowID,
                windowKey: windows.first { $0.id == windowID }?.key,
                dataSourceRef: dataSourceRef,
                detail: detail
            )
        )
    }

    // MARK: - Window lifecycle

    @discardableResult
    public func openWindowInline(
        key: String,
        title: String,
        metadata: WindowMetadata,
        conversationID: String? = nil,
        presentation: String? = nil
    ) async -> WindowState {
        let resolved = MetadataResolver.resolve(metadata, for: targetContext).preparingParentReaders()
        let state = WindowState(
            key: key,
            title: title,
            metadata: resolved,
            conversationID: conversationID,
            presentation: presentation
        )
        windows.append(state)
        let signal = await signals.metadata(windowID: state.id)
        await signal.set(resolved)
        await reconcileWindowForm(windowID: state.id, metadata: resolved, parameters: [:])
        return state
    }

    /// Replaces the metadata for an existing inline window without allocating a
    /// second window during streamed transcript updates.
    @discardableResult
    public func updateWindowInline(
        id: String,
        title: String,
        metadata: WindowMetadata,
        resolveMetadata: Bool = true
    ) async -> WindowState? {
        guard let index = windows.firstIndex(where: { $0.id == id }) else { return nil }
        let current = windows[index]
        let resolved = (resolveMetadata ? MetadataResolver.resolve(metadata, for: targetContext) : metadata).preparingParentReaders()
        let state = WindowState(
            id: current.id,
            key: current.key,
            title: title,
            metadata: resolved,
            inTab: current.inTab,
            parameters: current.parameters,
            conversationID: current.conversationID,
            presentation: current.presentation,
            region: current.region,
            workspaceSharePct: current.workspaceSharePct,
            workspaceMinHeight: current.workspaceMinHeight,
            parentKey: current.parentKey,
            isModal: current.isModal
        )
        windows[index] = state
        let signal = await signals.metadata(windowID: id)
        await signal.set(resolved)
        await reconcileWindowForm(windowID: id, metadata: resolved, parameters: current.parameters)
        return state
    }

    @discardableResult
    public func openWindow(
        key: String,
        title: String,
        id: String? = nil,
        inTab: Bool = true,
        parameters: [String: JSONValue] = [:],
        conversationID: String? = nil,
        presentation: String? = nil,
        region: String? = nil,
        workspaceSharePct: Int? = nil,
        workspaceMinHeight: Int? = nil,
        parentKey: String? = nil,
        isModal: Bool = false
    ) async -> WindowState {
        let state = WindowState(
            id: id ?? UUID().uuidString,
            key: key,
            title: title,
            metadata: nil,
            inTab: inTab,
            parameters: parameters,
            conversationID: conversationID,
            presentation: presentation,
            region: region,
            workspaceSharePct: workspaceSharePct,
            workspaceMinHeight: workspaceMinHeight,
            parentKey: parentKey,
            isModal: isModal
        )
        return await openWindow(state)
    }

    private func openWindow(_ state: WindowState, admit: (() async -> Bool)? = nil) async -> WindowState {
        if let existingIndex = windows.firstIndex(where: { $0.id == state.id }) {
            windows[existingIndex] = state
            if let owner = pendingWindows[state.id]?.result {
                pendingWindows.removeValue(forKey: state.id)
                await releaseResultOwner(owner)
            }
        } else {
            windows.append(state)
        }
        await loadWindowMetadata(for: state, forceReload: true, admit: admit)
        return windows.first(where: { $0.id == state.id }) ?? state
    }

    public func closeWindow(id: String) async {
        await finishWindow(id: id, payload: nil)
    }

    func finishWindow(id: String, payload: [String: JSONValue]?, reason: String = "window_closed") async {
        // Claim the completion before the first suspension, including direct host closes.
        let pending = pendingWindows.removeValue(forKey: id)
        let childRevision = windowState(id: id)?.metadata?.parentReaders?.revision
        let orphans = pendingWindows.filter { $0.value.callerWindowID == id && $0.value.result != nil }
        for key in orphans.keys { pendingWindows.removeValue(forKey: key) }
        if let pending, pending.result == nil, let payload {
            await applyOutbound(pending.outbound, payload: payload, callerWindowID: pending.callerWindowID,
                                callerDSRef: pending.callerDataSourceRef)
        }
        for entry in fieldVerifications.removeValue(forKey: id)?.values ?? [:].values { entry.cancel() }
        mutationCommandStates = mutationCommandStates.filter { !$0.key.hasPrefix(id + "::") }
        recoverableDialogMutations = recoverableDialogMutations.filter { $0.value.operation.windowID != id }
        for (key, acknowledged) in acknowledgedDialogMutations where acknowledged.operation.windowID == id {
            acknowledgedDialogMutations.removeValue(forKey: key)
            guardedMutationCommands.remove(key)
            mutationSerializationOwners = mutationSerializationOwners.filter { $0.value != key }
        }
        for key in pendingDialogs.keys.filter({ $0.hasPrefix("\(id)Dialog") }) {
            pendingDialogs[key]?.receiptLifetime?.retire()
            pendingDialogs.removeValue(forKey:key)?.waiter?.resume(returning:nil)
        }
        frozenNativeReportAdmissions.removeValue(forKey: id)
        frozenNativeReportPublishedSignatures.removeValue(forKey: id)
        completedNativeReportCaches.removeValue(forKey: id)
        preparedPrimaryFetches.removeValue(forKey: id)?.task.cancel()
        acknowledgedReportInitialIntents.removeValue(forKey: id)
        windows.removeAll { $0.id == id }
        Task {
            await signals.removeWindow(windowID: id)
            await dataSourceRuntime.detachWindow(id)
        }
        for (childID, orphan) in orphans {
            guard let owner = orphan.result else { continue }
            // A child still loading has no independent presentation to keep.
            if owner.childRevision == nil, let child = windowState(id: childID), child.metadata == nil {
                await closeWindow(id: childID)
            }
            await releaseResultOwner(owner)
        }
        if let pending, let owner = pending.result {
            if owner.childRevision == childRevision, payload == nil || childRevision != nil {
                let result: JSONValue = payload.map { .object(["status": .string("committed"), "payload": .object($0)]) }
                    ?? .object(["status": .string("canceled"), "canceled": .bool(true), "reason": .string(reason)])
                let context = ExecutionContext(windowID: pending.callerWindowID, dataSourceRef: pending.callerDataSourceRef)
                _ = await executeProjectedMetadataAction(ExecutionDef(action: owner.handler, event: "onResult"), context: context,
                    args: ["result": result], applyEffects: true, current: { [weak self] in
                        await self?.ownsWindowResult(owner, context: context) == true
                    })
            }
            await releaseResultOwner(owner)
        }
    }

    public func windowContext(id: String) -> WindowContext {
        let parameters = (windows.first(where: { $0.id == id })?.parameters ?? [:]).reduce(into: [String: String]()) { result, entry in
            switch entry.value {
            case .string(let value):
                result[entry.key] = value
            case .number(let value):
                result[entry.key] = String(value)
            case .bool(let value):
                result[entry.key] = value ? "true" : "false"
            default:
                break
            }
        }
        return WindowContext(windowID: id, parameters: parameters)
    }

    public func windowState(id: String) -> WindowState? {
        windows.first(where: { $0.id == id })
    }

    internal func buildParameterResolutionContext(
        windowID: String,
        metadata: WindowMetadata?,
        identityDataSourceRef: String,
        preferredInput: InputState? = nil
    ) async -> ParameterResolver.ResolutionContext {
        let windowForm = await windowFormJSONValue(windowID: windowID)
        let reader = await dataSourceRuntime.snapshotReader()
        let identity = WindowIdentity(windowID: windowID)
        var context = ParameterResolver.ResolutionContext(identityDataSourceRef: identityDataSourceRef, windowForm: windowForm, metadata: metadata)
        context.lookup = { ref in
            guard ref == identityDataSourceRef || metadata?.dataSources[ref] != nil else { return nil }
            let value = reader(identity.dataSourceID(ref: ref))
            return .init(selectionMode: metadata?.dataSources[ref]?.selectionMode, form: value?.form ?? [:], metrics: value?.metrics ?? [:], collection: value?.collection,
                selection: value?.selection ?? .init(), input: (ref == identityDataSourceRef ? preferredInput : nil) ?? value?.input ?? .init())
        }
        return context
    }

    public func windowMetadata(id: String) async -> WindowMetadata? {
        let signal = await signals.metadata(windowID: id)
        return await signal.peek()
    }

    public func windowMetadataUpdates(id: String) async -> AsyncStream<WindowMetadata?> {
        let signal = await signals.metadata(windowID: id)
        return await signal.stream()
    }

    public func configureWindowMetadata(baseURL: URL?, path: String = "/v1/api/forge/window") {
        if defaultDataSourceBaseURL != baseURL { dataSourceTransportRevision = UUID() }
        defaultDataSourceBaseURL = baseURL
        windowMetadataEndpoint = Self.makeWindowMetadataEndpoint(baseURL: baseURL, path: path)
    }

    public func registerDataSourceLoader(
        _ loader: @escaping @Sendable (DataSourceFetchRequest) async throws -> DataSourceFetchResult?
    ) {
        dataSourceTransportRevision = UUID()
        dataSourceLoader = loader
    }

    public func registerWindowMetadataLoader(
        _ loader: @escaping @Sendable (String) async throws -> WindowMetadata?
    ) {
        windowMetadataLoader = loader
    }

    public func registerWindowMetadataRequestLoader(
        _ loader: @escaping @Sendable (WindowMetadataRequest) async throws -> WindowMetadata?
    ) {
        windowMetadataRequestLoader = loader
    }

    public func registerFeedPatchHandler(
        _ handler: @escaping @Sendable (String, FeedPatchOperation) async throws -> Bool
    ) {
        feedPatchHandler = handler
    }

    public func dispatchFeedPatch(windowID: String, operation: FeedPatchOperation) async throws -> Bool {
        try await feedPatchHandler?(windowID, operation) == true
    }

    // MARK: - Form values

    public func setFormValue(windowID: String, dataSourceRef: String, values: [String: String]) async {
        let payload = values.mapValues { JSONValue.string($0) }
        await setFormValue(windowID: windowID, dataSourceRef: dataSourceRef, values: payload)
    }

    public func setFormValue(windowID: String, dataSourceRef: String, values: [String: JSONValue]) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: values)
    }

    public func formValue(windowID: String, dataSourceRef: String) async -> [String: String] {
        let values = await formJSONValue(windowID: windowID, dataSourceRef: dataSourceRef)
        return values.reduce(into: [:]) { r, e in r[e.key] = e.value.stringValue ?? "" }
    }

    public func formJSONValue(windowID: String, dataSourceRef: String) async -> [String: JSONValue] {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        return await dataSourceRuntime.form(dataSourceID: dataSourceID)
    }

    public func setDataSourceCollection(windowID: String, dataSourceRef: String, rows: [[String: JSONValue]]) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setCollection(dataSourceID: dataSourceID, rows: rows)
        let signal = await signals.collection(dataSourceID: dataSourceID)
        await signal.set(rows)
    }

    public func setDataSourceForm(windowID: String, dataSourceRef: String, values: [String: JSONValue]) async {
        await setDataSourceForm(windowID: windowID, dataSourceRef: dataSourceRef, values: values, accepting: false)
    }

    package func setDataSourceForm(windowID: String, dataSourceRef: String, values: [String: JSONValue], accepting: Bool) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: values, accepting: accepting)
        let signal = await signals.form(dataSourceID: dataSourceID)
        await signal.set(values)
    }

    private func applyProjectedForm(_ kind: String, windowID: String, ref: String, values: [String: JSONValue]) async {
        if kind == "resetFormDirty" {
            let id = WindowIdentity(windowID: windowID).dataSourceID(ref: ref)
            await dataSourceRuntime.acceptForm(id, expected: values)
        } else {
            await setDataSourceForm(windowID: windowID, dataSourceRef: ref, values: values, accepting: kind == "seedForm")
        }
    }

    public func setDataSourceSelection(
        windowID: String,
        dataSourceRef: String,
        selected: [String: JSONValue]?,
        rowIndex: Int = -1
    ) async {
        let selectionState: SelectionState
        if let selected {
            let metadataSignal = await signals.metadata(windowID: windowID)
            let metadata = await metadataSignal.peek()
            let preparedSelection = applySelectionHook(
                metadata: metadata,
                row: selected,
                rowIndex: rowIndex
            )
            selectionState = SelectionState(selected: preparedSelection, rowIndex: rowIndex)
        } else {
            selectionState = SelectionState(rowIndex: rowIndex)
        }
        await setDataSourceSelectionState(
            windowID: windowID,
            dataSourceRef: dataSourceRef,
            selection: selectionState
        )
    }

    public func setDataSourceSelectionState(
        windowID: String,
        dataSourceRef: String,
        selection: SelectionState
    ) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        let selected = selection.selected
            ?? selection.selection.last
        let form = selected ?? [:]
        await dataSourceRuntime.setSelection(
            dataSourceID: dataSourceID,
            selection: selection
        )
        await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: form, accepting: true)
        let selectionSignal = await signals.selection(dataSourceID: dataSourceID)
        await selectionSignal.set(selection)
        let formSignal = await signals.form(dataSourceID: dataSourceID)
        await formSignal.set(form)
    }

    public func toggleDataSourceSelection(
        windowID: String,
        dataSourceRef: String,
        row: [String: JSONValue],
        rowIndex: Int = -1
    ) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        let metadataSignal = await signals.metadata(windowID: windowID)
        let metadata = await metadataSignal.peek()
        let preparedSelection = applySelectionHook(
            metadata: metadata,
            row: row,
            rowIndex: rowIndex
        )
        let current = await dataSourceRuntime.selection(dataSourceID: dataSourceID)
        if current.selected == preparedSelection {
            await setDataSourceSelection(
                windowID: windowID,
                dataSourceRef: dataSourceRef,
                selected: nil,
                rowIndex: -1
            )
        } else {
            await setDataSourceSelection(
                windowID: windowID,
                dataSourceRef: dataSourceRef,
                selected: row,
                rowIndex: rowIndex
            )
        }
    }

    package func tableSelectionContext(
        windowID: String, dataSourceRef: String, referencedDataSources: Set<String>
    ) async -> TableSelectionContext? {
        guard let scope = await workflowPredicateScope(windowID: windowID, source: dataSourceRef,
                                                       referencedDataSources: referencedDataSources),
              let source = scope.metadata.dataSources[dataSourceRef] else { return nil }
        return TableSelectionContext(mode: source.selectionMode?.lowercased(), uniqueKey: source.uniqueKey,
                                     allows: { (condition, row) in scope.allows(condition, row: row) })
    }

    // Retain only the declared signal owners. Observing a predicate must never
    // register a reader or request a collection.
    package func workflowPredicateScope(windowID: String, source dataSourceRef: String,
                                        referencedDataSources: Set<String>) async -> MutationScope? {
        guard let metadata = await windowMetadata(id: windowID) else { return nil }
        let identity = WindowIdentity(windowID: windowID)
        let read = await dataSourceRuntime.snapshotReader()
        let snapshots = referencedDataSources.union([dataSourceRef]).reduce(into: [String: RegisteredDataSourceSnapshot]()) {
            guard metadata.dataSources[$1] != nil else { return }
            let id = identity.dataSourceID(ref: $1)
            $0[id] = read(id)
        }
        return MutationScope(windowKey: metadata.windowKey ?? "", identity: identity, source: dataSourceRef,
                             metadata: metadata, windowForm: read(identity.windowFormID())?.form ?? [:],
                             read: { snapshots[$0] })
    }

    package func toggleDataSourceMultiSelection(
        windowID: String,
        dataSourceRef: String,
        row: [String: JSONValue],
        rowIndex: Int
    ) async {
        let metadata = await (await signals.metadata(windowID: windowID)).peek()
        guard let source = metadata?.dataSources[dataSourceRef],
              source.selectionMode?.lowercased() == "multi" else { return }
        let id = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        let selectionSignal = await signals.selection(dataSourceID: id)
        let formSignal = await signals.form(dataSourceID: id)
        guard let state = await dataSourceRuntime.toggleMultiSelection(
            dataSourceID: id, row: row, rowIndex: rowIndex, uniqueKey: source.uniqueKey
        ) else { return }
        await selectionSignal.set(state)
        await formSignal.set(state.selection.last ?? [:])
    }

    public func dataSourceCollection(windowID: String, dataSourceRef: String) async -> [[String: JSONValue]] {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        return await dataSourceRuntime.collection(dataSourceID: dataSourceID)
    }

    public func dataSourceControl(windowID: String, dataSourceRef: String) async -> ControlState {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        return await dataSourceRuntime.control(dataSourceID: dataSourceID)
    }

    public func setDataSourceControl(windowID: String, dataSourceRef: String, control: ControlState) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: control)
        await (await signals.control(dataSourceID: dataSourceID)).set(control)
    }

    /// Loads one logical report dataset into an isolated instance while using
    /// the declared datasource transport. Authored reports commonly reference
    /// several date-window datasets backed by the same cube; storing them under
    /// the declaration id prevents one response from overwriting another.
    public func fetchDataSourceInstance(
        windowID: String,
        instanceRef: String,
        dataSourceRef: String,
        parameters: [String: JSONValue],
        nativeCompletionID: String? = nil
    ) async {
        let preparationFence: PreparedReportFetchFence
        do { preparationFence = try await validatedReportFetchFence(windowID: windowID, dataSourceRef: dataSourceRef, instanceRef: instanceRef, parameters: parameters, nativeCompletionID: nativeCompletionID) }
        catch {
            let id = WindowIdentity(windowID: windowID).dataSourceID(ref: instanceRef)
            let control = ControlState(loading: false, error: error.localizedDescription)
            await dataSourceRuntime.setControl(dataSourceID: id, control: control)
            await (await signals.control(dataSourceID: id)).set(control)
            return
        }
        let metadataSignal = await signals.metadata(windowID: windowID)
        guard let metadata = await metadataSignal.peek() else { return }
        guard let dataSource = metadata.dataSources[dataSourceRef] else {
            return
        }
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: instanceRef)
        await dataSourceRuntime.setInputParameters(
            dataSourceID: dataSourceID,
            parameters: parameters,
            fetch: true
        )
        let input = await dataSourceRuntime.input(dataSourceID: dataSourceID)
        let generation = (dataSourceFetchGenerations[dataSourceID] ?? 0) &+ 1
        dataSourceFetchGenerations[dataSourceID] = generation
        let loading = ControlState(loading: true)
        await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: loading)
        await (await signals.control(dataSourceID: dataSourceID)).set(loading)

        guard let dataSourceLoader else {
            let error = ControlState(error: "A datasource loader is unavailable.")
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: error)
            await (await signals.control(dataSourceID: dataSourceID)).set(error)
            return
        }
        do {
            guard await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return }
            let result = try await dataSourceLoader(
                DataSourceFetchRequest(
                    windowID: windowID,
                    dataSourceRef: dataSourceRef,
                    dataSource: dataSource,
                    input: input,
                    resolvedInputs: parameters,
                    conversationID: windows.first { $0.id == windowID }?.conversationID
                )
            )
            guard dataSourceFetchGenerations[dataSourceID] == generation, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return }
            if result == nil && nativeCompletionID != nil { throw ReportPreparationError(reason: "missing-dataset-response") }
            let rows = applyCollectionHook(metadata: metadata, rows: try unmarshalResourceRows(result?.rows ?? [], dataSource: dataSource, metadata: metadata))
            if let nativeCompletionID { nativeReportDatasetResults[nativeCompletionID] = DataSourceFetchResult(rows: rows, metrics: result?.metrics ?? [:]) }
            let control = ControlState()
            await dataSourceRuntime.setCollection(dataSourceID: dataSourceID, rows: rows)
            await dataSourceRuntime.setMetrics(dataSourceID: dataSourceID, values: result?.metrics ?? [:])
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: control)
            await (await signals.collection(dataSourceID: dataSourceID)).set(rows)
            await (await signals.metrics(dataSourceID: dataSourceID)).set(result?.metrics ?? [:])
            await (await signals.control(dataSourceID: dataSourceID)).set(control)
        } catch {
            guard dataSourceFetchGenerations[dataSourceID] == generation, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return }
            let control = Task.isCancelled || isForgeCancellationError(error)
                ? ControlState()
                : ControlState(error: error.localizedDescription)
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: control)
            await (await signals.control(dataSourceID: dataSourceID)).set(control)
        }
    }

    func restorePreparedForm(windowID: String, draft: String, submitted: [String:JSONValue], previous: [String:JSONValue]) async {
        let id = WindowIdentity(windowID:windowID).dataSourceID(ref:draft), signal = await signals.form(dataSourceID: id)
        if await dataSourceRuntime.restoreForm(dataSourceID:id,ifCurrent:submitted,previous:previous) {
            await signal.replace(submitted,with:previous)
        }
    }

    func readPreparedSelection(windowID: String, metadata: WindowMetadata, ref: String, parameters: [String: JSONValue], invocationId: String?, useExactParameters: Bool = false, allowObjectResult: Bool = false, mutationPreparation: Bool = false,
                               hookInput: InputState? = nil, pageSize: Int? = nil, bypassCache: Bool = true, current: (@Sendable () async -> Bool)? = nil) async throws -> [[String: JSONValue]] {
        try await readDetachedDataSource(windowID: windowID, metadata: metadata, ref: ref, parameters: parameters,
            invocationId: invocationId, useExactParameters: useExactParameters, allowObjectResult: allowObjectResult,
            mutationPreparation: mutationPreparation, hookInput: hookInput, pageSize: pageSize, bypassCache: bypassCache, current: current).rows
    }

    private func readDetachedDataSource(windowID: String, metadata: WindowMetadata, ref: String,
                                        parameters: [String: JSONValue], invocationId: String?,
                                        useExactParameters: Bool = false, allowObjectResult: Bool = false,
                                        mutationPreparation: Bool = false, hookInput: InputState? = nil,
                                        pageSize: Int? = nil, bypassCache: Bool, current: (@Sendable () async -> Bool)?) async throws -> DataSourceFetchResult {
        guard var source = metadata.dataSources[ref] else { throw SelectionPreparationError("Selection reader is unavailable.") }
        if let pageSize, pageSize != source.paging?.size {
            let paging = source.paging
            source.paging = DataSourcePagingDef(mode: paging?.mode, size: pageSize, enabled: paging?.enabled,
                parameters: paging?.parameters ?? [:], dataInfoSelectors: paging?.dataInfoSelectors ?? [:])
        }
        let method = source.service?.method ?? source.method ?? "GET"
        let verb = method.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if mutationPreparation, !["GET", "POST"].contains(verb.isEmpty ? "GET" : verb) {
            throw SelectionPreparationError("The command preparation datasource must be a reader.")
        }
        let input = hookInput ?? InputState(parameters: parameters)
        let inputs: [String: JSONValue]
        if useExactParameters || mutationPreparation || hookInput != nil {
            inputs = parameters
        } else {
            let resolution = await buildParameterResolutionContext(windowID: windowID, metadata: metadata, identityDataSourceRef: ref, preferredInput: input)
            let bound = ParameterResolver.resolve(parameters: source.parameters, context: resolution)
            inputs = bound.isEmpty ? parameters : bound
        }
        let fence = try await validatedReportFetchFence(windowID:windowID,dataSourceRef:ref,parameters:parameters)
        guard await reportFetchFenceIsCurrent(fence,windowID:windowID) else {
            if mutationPreparation { throw ReviewedScopeChanged() }
            throw SelectionPreparationError("The selection read is no longer authorized.")
        }
        if !mutationPreparation, await current?() == false {
            throw SelectionPreparationError("The selection read is no longer authorized.")
        }
        if let dataSourceLoader {
            if mutationPreparation, await current?() == false { throw ReviewedScopeChanged() }
            let request = DataSourceFetchRequest(windowID:windowID, dataSourceRef:ref, dataSource:source, input:input,
                                                 resolvedInputs:inputs, conversationID:windows.first { $0.id == windowID }?.conversationID, bypassCache:bypassCache, invocationId:invocationId)
            guard let result = try await dataSourceLoader(request) else {
                throw SelectionPreparationError("Selection reader did not return records.")
            }
            guard await reportFetchFenceIsCurrent(fence,windowID:windowID) else {
                if mutationPreparation { throw ReviewedScopeChanged() }
                throw SelectionPreparationError("The selection read is no longer authorized.")
            }
            if !mutationPreparation, await current?() == false {
                throw SelectionPreparationError("The selection read is no longer authorized.")
            }
            return result
        }
        guard !fence.required else { throw SelectionPreparationError("A prepared report requires its native datasource loader.") }
        guard let baseURL = defaultDataSourceBaseURL, let path = source.service?.uri ?? source.uri else { throw URLError(.resourceUnavailable) }
        if useExactParameters, !mutationPreparation {
            guard verb == "POST" else {
                throw SelectionPreparationError("The scoped HTTP reader requires POST to send its exact parameters.")
            }
        }
        let response = try await dataSourceRuntime.requestCollection(input: input, baseURL: baseURL.absoluteString, path: path,
            method: method, staticParameters: useExactParameters ? [:] : source.params,
            inputParameters: inputs, paging: useExactParameters || mutationPreparation ? nil : source.paging,
            additionalHeaders: [:], session: session, bypassCache: bypassCache, invocationId: invocationId, admitTransport: allowObjectResult || mutationPreparation ? current : nil)
        if mutationPreparation, await !reportFetchFenceIsCurrent(fence, windowID: windowID) { throw ReviewedScopeChanged() }
        if useExactParameters {
            guard await reportFetchFenceIsCurrent(fence, windowID: windowID), await current?() != false else {
                throw SelectionPreparationError("The scoped read is no longer authorized.")
            }
        }
        if hookInput != nil, await !reportFetchFenceIsCurrent(fence, windowID: windowID) { throw ReviewedScopeChanged() }
        guard let records = await dataSourceRuntime.invocationRecordsFromResponse(response, selector: source.selectors?.data, allowObjectResult: allowObjectResult),
              records.allSatisfy({ $0.objectValue != nil }) else { throw SelectionPreparationError("Selection reader returned invalid records.") }
        let rows = records.compactMap(\.objectValue)
        guard hookInput != nil else { return .init(rows: rows) }
        let receipt = DataSourceRuntime.collectionMetadata(response, selectors: source.selectors, paging: source.paging)
        return .init(rows: rows, metrics: receipt.metrics, dataInfo: receipt.dataInfo)
    }

    public func setDataSourceMetrics(windowID: String, dataSourceRef: String, values: [String: JSONValue]) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setMetrics(dataSourceID: dataSourceID, values: values)
        let signal = await signals.metrics(dataSourceID: dataSourceID)
        await signal.set(values)
    }

    public func dataSourceMetrics(windowID: String, dataSourceRef: String) async -> [String: JSONValue] {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        return await dataSourceRuntime.metrics(dataSourceID: dataSourceID)
    }

    public func setDataSourceInputParameters(
        windowID: String,
        dataSourceRef: String,
        parameters: [String: JSONValue],
        fetch: Bool = false,
        preservePendingFetch: Bool = true
    ) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setInputParameters(dataSourceID: dataSourceID, parameters: parameters, fetch: fetch, preservePendingFetch: preservePendingFetch)
        let signal = await signals.input(dataSourceID: dataSourceID)
        let next = await dataSourceRuntime.input(dataSourceID: dataSourceID)
        await signal.set(next)
        if next.fetch {
            await refreshDataSourceCollection(windowID: windowID, dataSourceRef: dataSourceRef)
        }
    }

    public func setDataSourcePage(windowID: String, dataSourceRef: String, page: Int?) async {
        await setDataSourcePage(windowID: windowID, dataSourceRef: dataSourceRef, page: page, fetch: true)
    }

    func setDataSourcePage(windowID: String, dataSourceRef: String, page: Int?, fetch: Bool) async {
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        await dataSourceRuntime.setPage(dataSourceID: dataSourceID, page: page, fetch: fetch)
        let signal = await signals.input(dataSourceID: dataSourceID)
        let next = await dataSourceRuntime.input(dataSourceID: dataSourceID)
        await signal.set(next)
        if next.fetch {
            await refreshDataSourceCollection(windowID: windowID, dataSourceRef: dataSourceRef)
        }
    }

    public func refreshDataSourceCollection(
        windowID: String,
        dataSourceRef: String,
        baseURL: String = "",
        additionalHeaders: [String: String] = [:],
        lifecyclePath: [String] = []
    ) async {
        _ = await refreshDataSourceRows(windowID: windowID, dataSourceRef: dataSourceRef, baseURL: baseURL, additionalHeaders: additionalHeaders, lifecyclePath: lifecyclePath, checkRefreshDependencies: true)
    }

    func refreshDataSourceRows(
        windowID: String,
        dataSourceRef: String,
        baseURL: String = "",
        additionalHeaders: [String: String] = [:],
        lifecyclePath: [String] = [],
        requireInvocationRecords: Bool = false,
        preserveFailureCause: Bool = false,
        bypassCache: Bool = false,
        invocationId: String? = nil,
        current: (@Sendable () async -> Bool)? = nil,
        admitTransport: (@Sendable () async -> Bool)? = nil,
        submittedInput: InputState? = nil,
        checkRefreshDependencies: Bool = false,
        projectedFormRevision: UInt64? = nil,
        preserveSelection: Bool = false
    ) async -> DataSourceRowReceipt? {
        if let current, await !current() { return nil }
        let signal = await signals.metadata(windowID: windowID)
        guard let metadata = await signal.peek() else { return nil }
        guard let dataSource = metadata.dataSources[dataSourceRef] else {
            print("ForgeRuntime datasource missing from metadata for \(dataSourceRef) on window \(windowID)")
            return nil
        }
        let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        let input = if let submittedInput { submittedInput } else { await dataSourceRuntime.input(dataSourceID: dataSourceID) }
        func resolveInputs() async -> [String: JSONValue] {
            ParameterResolver.resolve(parameters: dataSource.parameters, context: await buildParameterResolutionContext(
                windowID: windowID, metadata: metadata, identityDataSourceRef: dataSourceRef, preferredInput: input))
        }
        var checkedInputs: [String: JSONValue]?
        if checkRefreshDependencies, dataSource.parameters.contains(where: { $0.required == true }) {
            let values = await resolveInputs()
            guard ParameterResolver.requiredRefreshInputsReady(dataSource.parameters, values: values, source: dataSourceRef) else { return nil }
            checkedInputs = values
        }
        let transportRevision = dataSourceTransportRevision
        let originalControl = if current != nil || admitTransport != nil { await dataSourceRuntime.control(dataSourceID: dataSourceID) } else { ControlState() }
        func parentRead(_ rows: [[String: JSONValue]], raw: [[String: JSONValue]], _ resolvedInputs: [String: JSONValue]) -> ParentCollectionRead? {
            guard rows.count == 1, let readers = metadata.parentReaders, readers.refs.contains(dataSourceRef), rows == raw else { return nil }
            return ParentCollectionRead(metadataRevision: readers.revision, transportRevision: transportRevision, effectiveParameters: input.parameters.merging(resolvedInputs) { _, resolved in resolved })
        }
        let preparationFence: PreparedReportFetchFence
        do { preparationFence = try await validatedReportFetchFence(windowID: windowID, dataSourceRef: dataSourceRef, parameters: input.parameters) }
        catch {
            if let current, await !current() { return nil }
            let control = ControlState(loading: false, error: error.localizedDescription)
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: control)
            await (await signals.control(dataSourceID: dataSourceID)).set(control)
            return .failure(error)
        }
        if let current, await !current() { return nil }
        let fetchGeneration = (dataSourceFetchGenerations[dataSourceID] ?? 0) &+ 1
        dataSourceFetchGenerations[dataSourceID] = fetchGeneration

        func restoreOriginalControl() async {
            guard dataSourceFetchGenerations[dataSourceID] == fetchGeneration else { return }
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: originalControl)
            let signal = await signals.control(dataSourceID: dataSourceID)
            if dataSourceFetchGenerations[dataSourceID] == fetchGeneration { await signal.set(originalControl) }
        }

        // The incoming request owns the form until its response is admitted.
        // Its own onFetch hook may then publish a new form value.
        let requestCurrent: (@Sendable () async -> Bool)?
        if let projectedFormRevision {
            let formID = WindowIdentity(windowID: windowID).windowFormID()
            requestCurrent = { [weak self] in
                guard let self, await current?() != false,
                      await self.dataSourceFetchGenerations[dataSourceID] == fetchGeneration else { return false }
                let read = await self.dataSourceRuntime.snapshotReader()
                return (read(formID)?.formRevision ?? 0) == projectedFormRevision &&
                    (read(dataSourceID)?.input ?? InputState()) == input
            }
        } else {
            requestCurrent = current
        }

        func stillCurrent(afterHook: Bool = false) async -> Bool {
            guard let check = afterHook ? current : requestCurrent else { return true }
            if await check() { return true }
            await restoreOriginalControl()
            return false
        }

        if let dataSourceLoader {
            let loadingControl = ControlState(loading: true)
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: loadingControl)
            let loadingSignal = await signals.control(dataSourceID: dataSourceID)
            await loadingSignal.set(loadingControl)
            do {
                guard await stillCurrent(), await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return nil }
                let resolvedInputs = if let checkedInputs { checkedInputs } else { await resolveInputs() }
                if let admitTransport, await !admitTransport() {
                    await restoreOriginalControl()
                    return .failure(ReviewedScopeChanged())
                }
                if let result = try await dataSourceLoader(
                    DataSourceFetchRequest(
                        windowID: windowID,
                        dataSourceRef: dataSourceRef,
                        dataSource: dataSource,
                        input: input,
                        resolvedInputs: resolvedInputs,
                        conversationID: windows.first { $0.id == windowID }?.conversationID,
                        bypassCache: bypassCache,
                        invocationId: invocationId
                    )
                ) {
                    guard await stillCurrent(), dataSourceFetchGenerations[dataSourceID] == fetchGeneration, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else {
                        return nil
                    }
                    let baseRows = applyCollectionHook(metadata: metadata, rows: try unmarshalResourceRows(result.rows, dataSource: dataSource, metadata: metadata))
                    let hookedRows = await applyDataSourceFetchHooks(
                        windowID: windowID, dataSourceRef: dataSourceRef, metadata: metadata,
                        rows: baseRows, generation: fetchGeneration, path: lifecyclePath + [dataSourceRef], current: current
                    )
                    guard await stillCurrent(afterHook: true), dataSourceFetchGenerations[dataSourceID] == fetchGeneration, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return nil }
                    await dataSourceRuntime.setCollection(dataSourceID: dataSourceID, rows: hookedRows, forInput: input,
                        parentRead: parentRead(hookedRows, raw: result.rows, resolvedInputs))
                    await dataSourceRuntime.setCollectionInfo(dataSourceID: dataSourceID, values: result.dataInfo)
                    await dataSourceRuntime.setMetrics(dataSourceID: dataSourceID, values: result.metrics)
                    await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: ControlState())
                    let collectionSignal = await signals.collection(dataSourceID: dataSourceID)
                    await collectionSignal.set(hookedRows)
                    let metricsSignal = await signals.metrics(dataSourceID: dataSourceID)
                    await metricsSignal.set(result.metrics)
                    let controlSignal = await signals.control(dataSourceID: dataSourceID)
                    await controlSignal.set(ControlState())
                    if let form = result.form {
                        await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: form, accepting: true)
                        let formSignal = await signals.form(dataSourceID: dataSourceID)
                        await formSignal.set(form)
                    }
                    if let selection = result.selection {
                        let preparedSelection = applySelectionHook(
                            metadata: metadata,
                            row: selection,
                            rowIndex: result.rowIndex ?? -1
                        )
                        await dataSourceRuntime.setSelection(
                            dataSourceID: dataSourceID,
                            selection: SelectionState(selected: preparedSelection, rowIndex: result.rowIndex ?? -1)
                        )
                        let selectionSignal = await signals.selection(dataSourceID: dataSourceID)
                        await selectionSignal.set(SelectionState(selected: preparedSelection, rowIndex: result.rowIndex ?? -1))
                        if result.form == nil {
                            await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: preparedSelection, accepting: true)
                            let formSignal = await signals.form(dataSourceID: dataSourceID)
                            await formSignal.set(preparedSelection)
                        }
                    }
                    await applyDataSourceLifecycleHooks(
                        windowID: windowID, dataSourceRef: dataSourceRef, metadata: metadata,
                        event: "onSuccess", rows: hookedRows, generation: fetchGeneration,
                        path: lifecyclePath + [dataSourceRef], current: current
                    )
                    return .success(hookedRows.map(JSONValue.object))
                }
            } catch {
                guard await stillCurrent() else { return nil }
                // SwiftUI restarts report tasks as restored filters and presets settle.
                // URLSession reports the superseded request as cancelled; that is not
                // a datasource failure and must not replace the next request's state
                // with a visible error.
                if Task.isCancelled || isForgeCancellationError(error) {
                    if dataSourceFetchGenerations[dataSourceID] == fetchGeneration {
                        let idleControl = ControlState()
                        await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: idleControl)
                        let controlSignal = await signals.control(dataSourceID: dataSourceID)
                        await controlSignal.set(idleControl)
                    }
                    return preserveFailureCause ? .failure(error) : nil
                }
                guard await stillCurrent(), dataSourceFetchGenerations[dataSourceID] == fetchGeneration, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else {
                    return nil
                }
                print("ForgeRuntime datasource load failed for \(dataSourceRef) (\(type(of: error)), code \((error as NSError).code)).")
                await dataSourceRuntime.setControl(
                    dataSourceID: dataSourceID,
                    control: ControlState(error: error.localizedDescription)
                )
                let controlSignal = await signals.control(dataSourceID: dataSourceID)
                await controlSignal.set(ControlState(error: error.localizedDescription))
                await applyDataSourceLifecycleHooks(
                    windowID: windowID, dataSourceRef: dataSourceRef, metadata: metadata,
                    event: "onError", rows: [], generation: fetchGeneration, failure: error,
                    path: lifecyclePath + [dataSourceRef], current: current
                )
                return .failure(error)
            }
        }

        if preparationFence.required {
            let control = ControlState(loading: false, error: "A prepared report requires its native datasource loader. No request was sent.")
            await dataSourceRuntime.setControl(dataSourceID: dataSourceID, control: control)
            await (await signals.control(dataSourceID: dataSourceID)).set(control)
            return nil
        }
        let resolvedPath = dataSource.service?.uri ?? dataSource.uri
        guard let path = resolvedPath, !path.isEmpty else { return .failure(URLError(.resourceUnavailable)) }
        let resolvedMethod = dataSource.service?.method ?? dataSource.method ?? "GET"
        let resolvedInputs = if let checkedInputs { checkedInputs } else { await resolveInputs() }
        let resolvedBaseURL: String
        if !baseURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            resolvedBaseURL = baseURL
        } else if let defaultDataSourceBaseURL {
            resolvedBaseURL = defaultDataSourceBaseURL.absoluteString
        } else {
            return .failure(URLError(.badURL))
        }
        let receipt = await dataSourceRuntime.fetchCollectionRows(
            dataSourceID: dataSourceID,
            baseURL: resolvedBaseURL,
            path: path,
            method: resolvedMethod,
            staticParameters: dataSource.params,
            inputParameters: resolvedInputs,
            selectors: dataSource.selectors,
            paging: dataSource.paging,
            requireInvocationRecords: requireInvocationRecords,
            preserveFailureCause: preserveFailureCause,
            additionalHeaders: additionalHeaders,
            session: session,
            bypassCache: bypassCache,
            invocationId: invocationId,
            current: requestCurrent, admitTransport: admitTransport, submittedInput: submittedInput
        )
        if case .failure(let error) = receipt, error is ReviewedScopeChanged || (preserveFailureCause && isForgeCancellationError(error)) {
            await restoreOriginalControl()
            return receipt
        }
        guard await stillCurrent(), dataSourceFetchGenerations[dataSourceID] == fetchGeneration, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return nil }
        // A cancelled HTTP load has no receipt. Retained rows and metrics
        // belong to the last completed request, not a new success callback.
        if receipt == nil, await dataSourceRuntime.control(dataSourceID: dataSourceID).error == nil {
            return nil
        }
        let fetchedRows: [[String: JSONValue]]
        if case let .success(rows) = receipt { fetchedRows = rows.compactMap(\.objectValue) }
        else { fetchedRows = await dataSourceRuntime.collection(dataSourceID: dataSourceID) }
        let hookedRows = await applyDataSourceFetchHooks(
            windowID: windowID, dataSourceRef: dataSourceRef, metadata: metadata,
            rows: fetchedRows, generation: fetchGeneration, path: lifecyclePath + [dataSourceRef], current: current
        )
        guard await stillCurrent(afterHook: true), dataSourceFetchGenerations[dataSourceID] == fetchGeneration, await reportFetchFenceIsCurrent(preparationFence, windowID: windowID) else { return nil }
        if case .success = receipt, baseURL.isEmpty, additionalHeaders.isEmpty, let proof = parentRead(hookedRows, raw: fetchedRows, resolvedInputs) {
            await dataSourceRuntime.setCollection(dataSourceID: dataSourceID, rows: hookedRows, forInput: input, parentRead: proof)
        } else {
            await dataSourceRuntime.setCollection(dataSourceID: dataSourceID, rows: hookedRows)
        }
        if !preserveSelection, dataSource.autoSelect != false,
           let first = hookedRows.first,
           await dataSourceRuntime.selection(dataSourceID: dataSourceID).selected == nil {
            let prepared = applySelectionHook(metadata: metadata, row: first, rowIndex: 0)
            let selection = SelectionState(selected: prepared, rowIndex: 0)
            await dataSourceRuntime.setSelection(dataSourceID: dataSourceID, selection: selection)
            await dataSourceRuntime.setForm(dataSourceID: dataSourceID, values: prepared, accepting: true)
        }
        let collectionSignal = await signals.collection(dataSourceID: dataSourceID)
        await collectionSignal.set(hookedRows)
        let metricsSignal = await signals.metrics(dataSourceID: dataSourceID)
        await metricsSignal.set(await dataSourceRuntime.metrics(dataSourceID: dataSourceID))
        let formSignal = await signals.form(dataSourceID: dataSourceID)
        await formSignal.set(await dataSourceRuntime.form(dataSourceID: dataSourceID))
        let selectionSignal = await signals.selection(dataSourceID: dataSourceID)
        await selectionSignal.set(await dataSourceRuntime.selection(dataSourceID: dataSourceID))
        let controlSignal = await signals.control(dataSourceID: dataSourceID)
        await controlSignal.set(await dataSourceRuntime.control(dataSourceID: dataSourceID))
        let control = await dataSourceRuntime.control(dataSourceID: dataSourceID)
        let failure: Error?
        if case .failure(let error) = receipt { failure = error } else { failure = nil }
        await applyDataSourceLifecycleHooks(
            windowID: windowID, dataSourceRef: dataSourceRef, metadata: metadata,
            event: control.error == nil ? "onSuccess" : "onError", rows: hookedRows,
            generation: fetchGeneration, failure: failure, path: lifecyclePath + [dataSourceRef], current: current
        )
        // Grid signals contain objects. A command may also receive a scalar
        // acknowledgement from its producer, which must keep its JSON type.
        return receipt?.map { records in
            records.contains { $0.objectValue == nil } ? records : hookedRows.map(JSONValue.object)
        }
    }

    // A dependent read is detached from the destination's collection. The caller
    // owns the eventual effects, including the original request generation.
    private func hookReadIsCurrent(_ scope: MutationScope, transport: UUID, generation: UInt64?,
                                   buttonInputs: [String: Set<ButtonPredicateInput>]) async -> Bool {
        let windowID = scope.identity.windowID
        let id = scope.identity.dataSourceID(ref: scope.source)
        let formID = scope.identity.windowFormID()
        guard !Task.isCancelled, let live = await mutationScope(windowID: windowID, source: scope.source),
              windowState(id: windowID) != nil, transport == dataSourceTransportRevision,
              live.metadata.parentReaders?.revision == scope.metadata.parentReaders?.revision,
              live.metadata.authorizationSnapshot == scope.metadata.authorizationSnapshot,
              live.read(formID)?.formRevision == scope.read(formID)?.formRevision,
              live.windowForm == scope.windowForm, dataSourceFetchGenerations[id] == generation,
              let source = scope.snapshot(scope.source), let latest = live.snapshot(scope.source),
              source.input == latest.input, source.collection == latest.collection, source.form == latest.form,
              source.metrics == latest.metrics, source.dataInfo == latest.dataInfo,
              source.formRevision == latest.formRevision,
              source.selection == latest.selection, !latest.stale, !Task.isCancelled else { return false }
        for (id, fields) in buttonInputs {
            let original = scope.read(id)?.buttonInputs
            let current = live.read(id)?.buttonInputs
            guard fields.allSatisfy({ original?[$0]?.revision == current?[$0]?.revision }) else { return false }
        }
        return true
    }

    func dependentReader(scope: MutationScope, current: (@Sendable () async -> Bool)? = nil,
                         dialog: (key: String, presentation: UUID?)? = nil,
                         buttonInputs: [String: Set<ButtonPredicateInput>] = [:])
        -> (read: ActionHookRuntime.Reader, admitted: @Sendable () async -> Bool) {
        let id = scope.identity.dataSourceID(ref: scope.source)
        let transport = dataSourceTransportRevision, generation = dataSourceFetchGenerations[id]
        let admitted: @Sendable () async -> Bool = { [weak self] in
            guard !Task.isCancelled, let self, await current?() != false else { return false }
            if let dialog, await self.pendingDialogScope(dialog.key).id != dialog.presentation { return false }
            return await self.hookReadIsCurrent(scope, transport: transport, generation: generation, buttonInputs: buttonInputs)
        }
        let read: ActionHookRuntime.Reader = { [weak self] ref, options in
            guard let self, let target = scope.metadata.dataSources[ref],
                  let parameters = options["parameters"]?.objectValue, let filter = options["filter"]?.objectValue,
                  ForgeRuntime.safeAssignmentKeys(.object(parameters), topLevel: false),
                  ForgeRuntime.safeAssignmentKeys(.object(filter), topLevel: false) else {
                throw ActionHookRuntimeError.unsupportedResult("The requested datasource or inputs are unavailable.")
            }
            let page = options["page"]?.intValue
            if let requested = options["page"], requested != .null, page == nil {
                throw ActionHookRuntimeError.unsupportedResult("The read requires an integer page.")
            }
            if let size = options["pageSize"], size != .null {
                guard let number = size.intValue, number > 0, target.paging?.enabled != false, page != nil else {
                    throw ActionHookRuntimeError.unsupportedResult("A pageSize override requires a positive integer and a paged read.")
                }
            }
            let input = InputState(filter: filter, parameters: parameters, page: page)
            guard await admitted() else { throw CancellationError() }
            do {
                let load: @Sendable () async throws -> DataSourceFetchResult = {
                    try await self.readDetachedDataSource(windowID: scope.identity.windowID, metadata: scope.metadata, ref: ref,
                        parameters: parameters, invocationId: options["invocationId"]?.stringValue, allowObjectResult: true,
                        hookInput: input, pageSize: options["pageSize"]?.intValue,
                        bypassCache: options["cache"]?.objectValue?["bypassCache"] == .bool(true), current: admitted)
                }
                let result = try await options["abortable"] == .bool(true)
                    ? self.readUntilSuperseded(scope: scope, dialog: dialog?.key, current: admitted, load: load)
                    : load()
                guard await admitted() else { throw CancellationError() }
                return .object(["rows": .array(result.rows.map(JSONValue.object)),
                                "dataInfo": .object(result.dataInfo), "metrics": .object(result.metrics)])
            } catch {
                guard !isForgeCancellationError(error), !Task.isCancelled else { throw error }
                guard await admitted() else { throw CancellationError() }
                throw error
            }
        }
        return (read, admitted)
    }

    private func applyDataSourceLifecycleHooks(windowID: String, dataSourceRef: String,
                                               metadata: WindowMetadata, event: String,
                                               rows: [[String: JSONValue]], generation: UInt64,
                                               failure: Error? = nil, path: [String], current: (@Sendable () async -> Bool)? = nil) async {
        let hooks = metadata.dataSources[dataSourceRef]?.on.filter { $0.event == event } ?? []
        guard !hooks.isEmpty else { return }
        let httpStatus = (failure as NSError?).flatMap { error in
            error.domain == "Forge.DataSource.HTTP" && (100...599).contains(error.code) ? error.code : nil
        }
        let sourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        for hook in hooks {
            if FieldVerificationOperation(rawValue: hook.action) != nil {
                guard await current?() != false, dataSourceFetchGenerations[sourceID] == generation, !Task.isCancelled else { return }
                _ = await execute(hook, context: ExecutionContext(windowID: windowID, dataSourceRef: dataSourceRef))
                continue
            }
            guard let code = metadata.actions?.code,
                  let scope = await mutationScope(windowID: windowID, source: dataSourceRef),
                  scope.metadata.authorizationSnapshot == metadata.authorizationSnapshot else { continue }
            guard await current?() != false, dataSourceFetchGenerations[sourceID] == generation, !Task.isCancelled else { return }
            do {
                let projection: DataSourceHookProjectionResult
                var admitRead: (@Sendable () async -> Bool)?
                if event == "onSuccess" {
                    let reader = dependentReader(scope: scope, current: current)
                    projection = try await DataSourceHookProjection.invokeReading(code: code, function: hook.action, scope: scope,
                        collection: rows, read: reader.read)
                    if projection.usedReader { admitRead = reader.admitted }
                } else {
                    projection = try DataSourceHookProjection.invoke(code: code, function: hook.action,
                        namespace: metadata.actionNamespace(for: hook.action), source: dataSourceRef, snapshots: [:], collection: rows,
                        windowForm: scope.windowForm, authorization: metadata.authorizationSnapshot, aliases: metadata.actionNamespaces,
                        httpStatus: httpStatus, snapshot: { scope.actionState($0, includeFetchFlags: true) })
                }
                await applyDataSourceLifecycleEffects(
                    projection.effects, windowID: windowID, metadata: metadata,
                    sourceID: sourceID, generation: generation, path: path, current: current, admitRead: admitRead
                )
            } catch {
                if Task.isCancelled || isForgeCancellationError(error) { return }
                print("Forge datasource lifecycle hook failed [\(hook.action)] (\(type(of: error))).")
            }
        }
    }

    private func applyDataSourceFetchHooks(
        windowID: String, dataSourceRef: String, metadata: WindowMetadata,
        rows: [[String: JSONValue]], generation: UInt64, path: [String], current: (@Sendable () async -> Bool)? = nil
    ) async -> [[String: JSONValue]] {
        let hooks = metadata.dataSources[dataSourceRef]?.on.filter { $0.event == "onFetch" } ?? []
        guard !hooks.isEmpty, let code = metadata.actions?.code else { return rows }
        let sourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: dataSourceRef)
        var transformedRows = rows
        for hook in hooks {
            guard await current?() != false, dataSourceFetchGenerations[sourceID] == generation, !Task.isCancelled else { return rows }
            guard let scope = await mutationScope(windowID: windowID, source: dataSourceRef),
                  scope.metadata.authorizationSnapshot == metadata.authorizationSnapshot else { return rows }
            do {
                let projection = try DataSourceHookProjection.invoke(
                    code: code, function: hook.action, namespace: metadata.actionNamespace(for: hook.action),
                    source: dataSourceRef, snapshots: [:], collection: transformedRows,
                    windowForm: scope.windowForm, authorization: metadata.authorizationSnapshot, aliases: metadata.actionNamespaces,
                    snapshot: { scope.actionState($0, includeFetchFlags: true) }
                )
                guard await current?() != false, dataSourceFetchGenerations[sourceID] == generation, !Task.isCancelled else { return rows }
                await applyDataSourceLifecycleEffects(
                    projection.effects, windowID: windowID, metadata: metadata,
                    sourceID: sourceID, generation: generation, path: path, current: current
                )
                if let transformed = projection.result?.arrayValue {
                    transformedRows = transformed.compactMap(\.objectValue)
                }
            } catch {
                print("Forge datasource onFetch hook failed [\(hook.action)]: \(error.localizedDescription)")
            }
        }
        return transformedRows
    }

    private func applyDataSourceLifecycleEffects(
        _ effects: [JSONValue], windowID: String, metadata: WindowMetadata,
        sourceID: String, generation: UInt64, path: [String], current: (@Sendable () async -> Bool)? = nil,
        admitRead: (@Sendable () async -> Bool)? = nil
    ) async {
        for (index, effect) in effects.enumerated() {
            guard await current?() != false, dataSourceFetchGenerations[sourceID] == generation, !Task.isCancelled else { return }
            if index == 0, await admitRead?() == false { return }
            guard let object = effect.objectValue else { continue }
            if object["kind"]?.stringValue == "windowFormPatch" {
                guard let values = object["value"]?.objectValue else { continue }
                let applied = await updateWindowFormValue(windowID: windowID, values: values, admit: { [weak self] in
                    guard let self, await current?() != false, !Task.isCancelled else { return false }
                    return await self.ownsLifecycleWindowForm(windowID: windowID, sourceID: sourceID,
                                                              generation: generation, authorization: metadata.authorizationSnapshot)
                })
                if !applied { return }
                continue
            }
            guard let ref = object["ref"]?.stringValue,
                  metadata.dataSources[ref] != nil else { continue }
            switch object["kind"]?.stringValue {
            case "selection", "collection", "form", "seedForm", "resetFormDirty":
                let source = ExecutionContext(windowID: windowID, dataSourceRef: ref)
                guard await applyProjectedUIEffects([effect], context: source, metadata: metadata, current: { [weak self] in
                    guard let self, await current?() != false else { return false }
                    return await self.ownsLifecycleWindowForm(windowID: windowID, sourceID: sourceID,
                                                               generation: generation, authorization: metadata.authorizationSnapshot)
                }) else { return }
            case "input":
                if let value = object["value"]?.objectValue {
                    await setDataSourceInputParameters(windowID: windowID, dataSourceRef: ref, parameters: value, preservePendingFetch: false)
                }
            case "fetch":
                guard !path.contains(ref), path.count < 16 else {
                    print("Forge datasource hook cycle rejected: \(path) -> \(ref)")
                    continue
                }
                await fetchProjectedCollection(object, windowID: windowID, ref: ref, metadata: metadata, path: path) { [weak self] in
                    guard let self, await current?() != false else { return false }
                    return await self.ownsLifecycleWindowForm(windowID: windowID, sourceID: sourceID,
                                                              generation: generation, authorization: metadata.authorizationSnapshot)
                }
            default: break
            }
        }
    }

    @discardableResult
    private func fetchProjectedCollection(
        _ effect: [String: JSONValue], windowID: String, ref: String, metadata: WindowMetadata,
        path: [String] = [], required: Bool = false, current: (@Sendable () async -> Bool)?
    ) async -> DataSourceRowReceipt? {
        guard let source = metadata.dataSources[ref], !Task.isCancelled else { return nil }
        let publication = required ? await signals.metadata(windowID: windowID).metadataSnapshot().publication : nil
        if case .number(let page) = effect["page"], let number = Int(exactly: page) {
            await setDataSourcePage(windowID: windowID, dataSourceRef: ref, page: number, fetch: false)
            if effect["implicitPage"] == .bool(true), source.paginationMode?.lowercased() == "client" { return nil }
        }
        let bypass = effect["value"]?.objectValue?["cache"]?.objectValue?["bypassCache"] == .bool(true)
        let formID = WindowIdentity(windowID: windowID).windowFormID()
        let revision = await dataSourceRuntime.registeredSnapshot(dataSourceID: formID)?.formRevision
        let transport = dataSourceTransportRevision
        return await refreshDataSourceRows(windowID: windowID, dataSourceRef: ref, lifecyclePath: path,
            preserveFailureCause: required, bypassCache: bypass, current: { [weak self] in
                guard let self, !Task.isCancelled, await current?() != false else { return false }
                let snapshot = await self.signals.metadata(windowID: windowID).metadataSnapshot()
                guard let live = snapshot.value, publication == nil || snapshot.publication == publication,
                      live.authorizationSnapshot == metadata.authorizationSnapshot,
                      live.parentReaders?.revision == metadata.parentReaders?.revision,
                      await self.dataSourceTransportRevision == transport,
                      await self.windowState(id: windowID) != nil else { return false }
                return true
            }, checkRefreshDependencies: true, projectedFormRevision: revision ?? 0)
    }

    private func ownsLifecycleWindowForm(windowID: String, sourceID: String, generation: UInt64,
                                         authorization: [String: JSONValue]) async -> Bool {
        let metadata = await windowMetadata(id: windowID)
        return !Task.isCancelled && windowState(id: windowID) != nil &&
            dataSourceFetchGenerations[sourceID] == generation && metadata?.authorizationSnapshot == authorization
    }

    // MARK: - Handler registry

    public func registerHandler(_ name: String, _ handler: @escaping ForgeHandler) {
        handlers[name] = handler
    }

    public func canExecute(_ execution: ExecutionDef) -> Bool {
        if handlers[execution.action] == nil {
            registerBuiltInHandlers()
        }
        return handlers[execution.action] != nil
    }

    func registeredHandler(named name: String) -> ForgeHandler? {
        handlers[name]
    }

    @discardableResult
    public func execute(
        _ execution: ExecutionDef,
        context: ExecutionContext? = nil,
        args: [String: JSONValue] = [:]
    ) async -> JSONValue? {
        if handlers[execution.action] == nil {
            registerBuiltInHandlers()
        }
        let execArgs = ExecutionArgs(execution: execution, context: context, args: args)
        if let handler = handlers[execution.action] {
            return await handler(execArgs)
        }
        if let context {
            let readOnlyEvent = ["onVisible", "onReadonly", "onDisabled"].contains(execution.event ?? "")
            return await executeProjectedMetadataAction(execution, context: context, args: args, applyEffects: !readOnlyEvent)
        }
        return nil
    }

    // Only native UI button closures receive this capability. It is never part
    // of ExecutionDef, arguments, metadata, the handler registry or child actions.
    package typealias ClipboardWriter = @MainActor @Sendable (String) -> Bool

    package func activateUserButton(_ item: ItemDef, context: ExecutionContext,
                                    dialog: (id: String, presentation: UUID)?,
                                    writeText: @escaping ClipboardWriter) async -> JSONValue? {
        guard NativeWidgetContract.kind(item) == "button", !NativeWidgetContract.presentationDisabled(item),
              let disabled = NativeWidgetContract.disabledConditions(item),
              let event = item.on.first(where: { $0.event == "onClick" }) else { return .bool(false) }
        return await executeUserAction(event, context: context, args: [:], dialog: dialog,
                                       visible: item.visibleWhen, disabled: disabled, writeText: writeText)
    }

    func executeUserAction(_ execution: ExecutionDef, context: ExecutionContext, args: [String: JSONValue],
                           dialog: (id: String, presentation: UUID)?, visible: DashboardConditionDef?,
                           disabled: [DashboardConditionDef], writeText: @escaping ClipboardWriter) async -> JSONValue? {
        guard !Task.isCancelled else { return .bool(false) }
        if visible != nil || !disabled.isEmpty {
            guard let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
                  scope.allows(visible), !disabled.contains(where: { scope.allows($0) }) else { return .bool(false) }
        }
        if let dialog, pendingDialogScope("\(context.windowID)Dialog\(dialog.id)").id != dialog.presentation { return .bool(false) }
        if handlers[execution.action] == nil { registerBuiltInHandlers() }
        guard handlers[execution.action] == nil, execution.event == "onClick", execution.async != true,
              targetContext.surface != "preview", windowState(id: context.windowID)?.presentation != "preview" else {
            return await execute(execution, context: context, args: args)
        }
        // Clipboard admission is local to this one write. It must not veto other
        // effects merely because the action has already changed its own form.
        let write: ActionHookRuntime.WriteText = { [weak self] value in
            guard let self, !Task.isCancelled, await self.windowState(id: context.windowID) != nil else {
                throw CancellationError()
            }
            if visible != nil || !disabled.isEmpty {
                guard let live = await self.mutationScope(windowID: context.windowID, source: context.dataSourceRef),
                      live.allows(visible), !disabled.contains(where: { live.allows($0) }) else { throw CancellationError() }
            }
            let lifetime: DialogReceiptLifetime?
            if let dialog {
                lifetime = await self.dialogReceiptLifetime("\(context.windowID)Dialog\(dialog.id)", id: dialog.presentation)
                guard lifetime != nil else { throw CancellationError() }
            } else { lifetime = nil }
            try await MainActor.run {
                try Task.checkCancellation()
                let written = lifetime?.whileCurrent { writeText(value) } ?? writeText(value)
                if !written { throw ActionHookRuntimeError.unsupportedResult("Clipboard write unavailable.") }
            }
        }
        let inputs = ButtonPredicateInput.dependencies([visible] + disabled, context: context)
        if !inputs.isEmpty { await dataSourceRuntime.retainButtonInputs(inputs) }
        let result = await executeProjectedMetadataAction(execution, context: context, args: args, applyEffects: true,
                                                          userWrite: write, buttonInputs: inputs,
                                                          dialog: dialog.map { ("\(context.windowID)Dialog\($0.id)", $0.presentation) })
        if !inputs.isEmpty { await dataSourceRuntime.releaseButtonInputs(inputs) }
        return result
    }

    package func executeControlBlur(_ item: ItemDef, context: ExecutionContext) async {
        for execution in item.on where execution.event == "onBlur" {
            _ = await execute(execution, context: context)
        }
    }

    package func openSelectionOnlyLookup(
        windowID: String, source: String, dialogID: String, parameters: [ParameterDef], valueField: String?,
        parent: (id: String, presentation: UUID)?, callback: ExecutionDef, multiple: Bool = false, item: ItemDef? = nil
    ) async {
        let key = "\(windowID)Dialog\(dialogID)"
        guard parent?.id != dialogID, selectionPreparationOwners[key] == nil,
              let metadata = await windowMetadata(id: windowID),
              let dialog = metadata.dialogs.first(where: { $0.id == dialogID }),
              metadata.dataSources[source] != nil, selectionPreparationOwners[key] == nil else { return }
        let token = UUID()
        selectionPreparationOwners[key] = token
        defer { selectionPreparationOwners.removeValue(forKey: key) }

        let authorization = metadata.authorizationSnapshot
        let revision = metadata.parentReaders?.revision
        let current: @Sendable () async -> Bool = {
            await self.selectionOnlyLookupIsCurrent(windowID: windowID, parent: parent, authorization: authorization,
                revision: revision, key: key, token: token)
        }
        guard await current(), await dialogState(windowID: windowID, dialogID: dialogID).open == false,
              let scope = await mutationScope(windowID: windowID, source: source),
              scope.metadata.authorizationSnapshot == authorization, scope.metadata.parentReaders?.revision == revision else { return }
        if let item {
            guard !NativeWidgetContract.disabled(item), let disabled = NativeWidgetContract.disabledConditions(item),
                  scope.allows(item.visibleWhen), !disabled.contains(where: { scope.allows($0) }) else { return }
        }
        let destination = dialog.content?.dataSourceRef ?? dialog.dataSourceRef ?? source
        let input = scope.resolvedParameters(parameters, target: destination)
        let origin = multiple ? scope.snapshot(source).map { (source: $0, windowForm: scope.windowForm) } : nil
        guard let payload = await openDialogAwaitResult(windowID: windowID, dialogID: dialogID, parameters: input,
            selectionMode: multiple ? "multi" : "single", multipleLookup: multiple), await current() else { return }
        let args: [String: JSONValue]
        if multiple {
            // A dialog can also return its focused row. Only the ordered selection belongs to this callback.
            guard payload["cancelled"] != .bool(true), payload["canceled"] != .bool(true),
                  let rows = payload["selection"]?.arrayValue, !rows.isEmpty,
                  rows.allSatisfy({ $0.objectValue?.isEmpty == false }), origin != nil else { return }
            args = ["records": .array(rows)]
        } else {
            guard let record = payload["selected"]?.objectValue ?? payload["selection"]?.arrayValue?.first?.objectValue ?? (payload.isEmpty ? nil : payload),
                  await applyOutbound(parameters, payload: record, callerWindowID: windowID, callerDSRef: source, current: current) else { return }
            let value = await formJSONValue(windowID: windowID, dataSourceRef: source)
            args = ["record": .object(record), "value": valueField.flatMap { resourceResolveValue(.object(value), path: $0) } ?? .null]
        }
        let execution = ExecutionContext(windowID: windowID, dataSourceRef: source)
        _ = await executeProjectedMetadataAction(callback, context: execution, args: args, applyEffects: true,
                                                 current: current, lookupOrigin: origin)
    }

    private func selectionOnlyLookupIsCurrent(windowID: String, parent: (id: String, presentation: UUID)?,
                                             authorization: [String: JSONValue], revision: UUID?, key: String, token: UUID) async -> Bool {
        guard !Task.isCancelled, let metadata = await windowMetadata(id: windowID),
              metadata.authorizationSnapshot == authorization, metadata.parentReaders?.revision == revision,
              windowState(id: windowID) != nil, selectionPreparationOwners[key] == token else { return false }
        guard let parent else { return true }
        return pendingDialogScope("\(windowID)Dialog\(parent.id)").id == parent.presentation
    }

    func executeProjectedMetadataAction(
        _ execution: ExecutionDef, context: ExecutionContext,
        args: [String: JSONValue], applyEffects: Bool, current: (@Sendable () async -> Bool)? = nil,
        lookupOrigin: (source: RegisteredDataSourceSnapshot, windowForm: [String: JSONValue])? = nil,
        userWrite: ActionHookRuntime.WriteText? = nil, buttonInputs: [String: Set<ButtonPredicateInput>] = [:],
        dialog: (key: String, presentation: UUID?)? = nil
    ) async -> JSONValue? {
        // Capture presentation identity before the action can suspend. This is a
        // copy-on-write snapshot, looked up only for an opted-in window target.
        let dialogs = pendingDialogs
        guard await current?() != false, windowState(id: context.windowID) != nil,
              let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              let code = scope.metadata.actions?.code, !code.isEmpty,
              let namespace = scope.metadata.actionNamespace(for: execution.action) else { return nil }
        let metadata = scope.metadata
        let executionValue = (try? JSONEncoder().encode(execution)).flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) } ?? .object([:])
        if let current {
            guard await current() else { return nil }
        } else {
            guard await windowMetadata(id: context.windowID)?.authorizationSnapshot == metadata.authorizationSnapshot,
                  windowState(id: context.windowID) != nil else { return nil }
        }
        // Check the exact snapshot being delivered, once. Authored effects can then update the draft.
        if let lookupOrigin {
            guard let source = scope.snapshot(context.dataSourceRef), scope.windowForm == lookupOrigin.windowForm,
                  source.input == lookupOrigin.source.input, source.form == lookupOrigin.source.form,
                  source.selection == lookupOrigin.source.selection else { return nil }
        }
        do {
            let props = args.merging(["execution": executionValue]) { current, _ in current }
            let projection: UIActionProjectionResult
            if applyEffects {
                let reader = dependentReader(scope: scope, current: current, dialog: dialog, buttonInputs: buttonInputs)
                let write: ActionHookRuntime.WriteText?
                if let userWrite {
                    write = { text in
                        guard await reader.admitted(), !Task.isCancelled else { throw CancellationError() }
                        try await userWrite(text)
                    }
                } else { write = nil }
                projection = try await UIActionProjection.invokeReading(code: code, function: execution.action,
                    namespace: namespace, scope: scope, props: props, read: reader.read, writeText: write)
                guard !Task.isCancelled, await applyProjectedUIEffects(projection.effects, context: context,
                    metadata: metadata, current: current, admitRead: projection.usedReader ? reader.admitted : nil,
                    windowResult: current != nil && execution.event == "onResult",
                    origin: .init(dialogs: dialogs, scope: scope, admitted: reader.admitted)) else { return .bool(false) }
            } else {
                projection = try UIActionProjection.invoke(code: code, function: execution.action, namespace: namespace,
                    source: context.dataSourceRef, snapshots: [:], windowForm: scope.windowForm, props: props,
                    authorization: metadata.authorizationSnapshot, windowKey: scope.windowKey, aliases: metadata.actionNamespaces,
                    snapshot: { scope.actionSnapshot($0, includeFetchFlags: true) })
            }
            return projection.result
        } catch {
            if !isForgeCancellationError(error) && !Task.isCancelled {
                print("Forge UI action failed [\(execution.action)] (\(type(of: error))).")
            }
            // A void action may complete a footer. A thrown action must stop it.
            return applyEffects ? .bool(false) : nil
        }
    }

    private struct WindowTargetOrigin {
        let dialogs: [String: DialogPresentation]
        let scope: MutationScope
        let admitted: @Sendable () async -> Bool
    }

    private func applyProjectedUIEffects(_ effects: [JSONValue], context: ExecutionContext, metadata: WindowMetadata,
                                         current: (@Sendable () async -> Bool)? = nil,
                                         admitRead: (@Sendable () async -> Bool)? = nil,
                                         windowResult: Bool = false, origin: WindowTargetOrigin? = nil) async -> Bool {
        if effects.isEmpty, await admitRead?() == false { return false }
        for (index, effect) in effects.enumerated() {
            if let current {
                guard await current() else { return false }
            } else {
                guard await windowMetadata(id: context.windowID)?.authorizationSnapshot == metadata.authorizationSnapshot,
                      windowState(id: context.windowID) != nil else { return false }
            }
            if index == 0, await admitRead?() == false { return false }
            guard !Task.isCancelled else { return false }
            guard let object = effect.objectValue, let kind = object["kind"]?.stringValue else { continue }
            let ref = object["ref"]?.stringValue
            let value = object["value"]
            switch kind {
            case "form", "seedForm", "resetFormDirty":
                if let ref, let values = value?.objectValue {
                    await applyProjectedForm(kind, windowID: context.windowID, ref: ref, values: values)
                }
            case "collection":
                if let ref, metadata.dataSources[ref] != nil, let rows = value?.arrayValue?.compactMap(\.objectValue) {
                    let id = WindowIdentity(windowID: context.windowID).dataSourceID(ref: ref)
                    await dataSourceRuntime.setCollection(dataSourceID: id, rows: rows)
                    let signal = await signals.collection(dataSourceID: id)
                    await signal.set(rows)
                }
            case "selection":
                if let ref, metadata.dataSources[ref] != nil, let payload = value?.objectValue {
                    let rows = payload["selection"]?.arrayValue?.compactMap(\.objectValue) ?? []
                    let selected = payload["selected"]?.objectValue ?? rows.last
                    let selection = SelectionState(selected: selected, selection: rows, rowIndex: Int(payload["rowIndex"]?.widgetNumber ?? -1))
                    let id = WindowIdentity(windowID: context.windowID).dataSourceID(ref: ref)
                    await dataSourceRuntime.setSelection(dataSourceID: id, selection: selection)
                    let signal = await signals.selection(dataSourceID: id)
                    await signal.set(selection)
                }
            case "windowForm": if let values = value?.objectValue { await setWindowFormValue(windowID: context.windowID, values: values, bumpPrefillRevision: false) }
            case "windowFormPatch": if let values = value?.objectValue { await setWindowFormValue(windowID: context.windowID, values: values, bumpPrefillRevision: false) }
            case "input":
                if let ref, metadata.dataSources[ref] != nil, let values = value?.objectValue {
                    await setDataSourceInputParameters(windowID: context.windowID, dataSourceRef: ref, parameters: values, preservePendingFetch: false)
                }
            case "filter":
                if let ref, let values = value?.objectValue {
                    let resetPage = object["resetPage"] == .bool(true)
                    let fetch = !resetPage || metadata.dataSources[ref]?.filterMode?.lowercased() != "client"
                    await replaceDataSourceFilter(windowID: context.windowID, dataSourceRef: ref, filter: values, resetPage: resetPage, fetch: fetch)
                }
            case "fetch":
                guard let ref else { if windowResult { return false }; continue }
                let receipt = await fetchProjectedCollection(object, windowID: context.windowID, ref: ref,
                                                             metadata: metadata, required: windowResult, current: current)
                // A returned child may navigate only after the parent actually refreshed.
                // Empty rows are successful. A skipped or superseded refresh has no receipt.
                if windowResult { guard case .success = receipt else { return false } }
            case "resetSelection":
                if let ref, metadata.dataSources[ref] != nil {
                    let id = WindowIdentity(windowID: context.windowID).dataSourceID(ref: ref)
                    let selection = SelectionState()
                    await dataSourceRuntime.setSelection(dataSourceID: id, selection: selection)
                    let signal = await signals.selection(dataSourceID: id)
                    await signal.set(selection)
                }
            case "configuredVerification":
                if let action = value?.objectValue?["action"]?.stringValue,
                   let key = value?.objectValue?["key"]?.stringValue {
                    _ = await execute(ExecutionDef(action: action, args: [key]), context: context)
                }
            case "openDialog": await applyProjectedOpenDialog(value, context: context, metadata: metadata)
            case "closeDialog": if let dialogID = value?.objectValue?["dialogId"]?.stringValue { await closeDialog(windowID: context.windowID, dialogID: dialogID) }
            case "openWindow": await applyProjectedOpenWindow(value)
            case "openTarget":
                guard await applyProjectedOpenTarget(value, context: context, metadata: metadata, origin: origin) else { return false }
            case "closeWindow", "commitWindow":
                guard windowState(id: context.windowID)?.metadata?.parentReaders?.revision == metadata.parentReaders?.revision else { return false }
                let args = value.map { ["payload": $0] } ?? [:]
                _ = await execute(ExecutionDef(action: "window." + kind), context: context, args: args)
                return true
            case "openURL":
                if let href = value?.objectValue?["href"]?.stringValue,
                   let url = URL(string: href),
                   ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
                    await externalURLHandler?(url)
                }
            default: break
            }
        }
        return true
    }

    private func applyProjectedOpenDialog(_ value: JSONValue?, context: ExecutionContext, metadata: WindowMetadata) async {
        guard let payload = value?.objectValue else { return }
        let nested = payload["execution"]?.objectValue
        let arguments = nested?["args"]?.arrayValue?.compactMap(\.stringValue) ?? []
        guard let dialogID = payload["dialogId"]?.stringValue ?? arguments.first else { return }
        guard metadata.dialogs.contains(where: { $0.id == dialogID }) else { return }
        await openDialog(windowID: context.windowID, dialogID: dialogID, parameters: payload["parameters"]?.objectValue ?? [:])
    }

    @discardableResult
    private func applyProjectedOpenWindow(_ value: JSONValue?, origin: WindowTargetOrigin? = nil) async -> Bool {
        guard let payload = value?.objectValue else { return true }
        let nested = payload["execution"]?.objectValue
        let arguments = nested?["args"]?.arrayValue?.compactMap(\.stringValue) ?? []
        let dialogID = origin == nil ? nil : payload["closeDialogOnOpen"]?.stringValue
        guard let key = payload["windowKey"]?.stringValue ?? arguments.first else { return dialogID == nil }
        let title = payload["windowTitle"]?.stringValue ?? payload["title"]?.stringValue ?? arguments.dropFirst().first ?? key
        let parentWindow = dialogID?.isEmpty == false ? origin.flatMap { windowState(id: $0.scope.identity.windowID) } : nil
        let child = WindowState(key: key, title: title, metadata: nil, inTab: payload["inTab"]?.boolValue != false,
                                parameters: payload["parameters"]?.objectValue ?? [:], conversationID: parentWindow?.conversationID,
                                parentKey: parentWindow?.key)
        guard let origin, let dialogID, !dialogID.isEmpty else {
            _ = await openWindow(child)
            return true
        }

        let scope = origin.scope
        let parent = scope.identity.windowID
        let owner = "\(parent)Dialog\(dialogID)"
        guard !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let presentation = origin.dialogs[owner]?.id, origin.dialogs[owner]?.openingWindow == false,
              pendingDialogs[owner]?.id == presentation, pendingDialogs[owner]?.openingWindow == false else { return false }
        pendingDialogs[owner]?.openingWindow = true
        defer {
            if pendingDialogs[owner]?.id == presentation { pendingDialogs[owner]?.openingWindow = false }
        }

        let source = scope.identity.dataSourceID(ref: scope.source)
        guard let selection = scope.snapshot(scope.source)?.selection,
              let fence = await dataSourceRuntime.guardDialogSelection(dataSourceID: source, expected: selection) else { return false }
        func admitted() async -> Bool {
            guard pendingDialogs[owner]?.id == presentation, await origin.admitted(),
                  await dataSourceRuntime.dialogSelectionIsCurrent(fence),
                  !Task.isCancelled, pendingDialogs[owner]?.id == presentation,
                  windowState(id: parent)?.metadata?.parentReaders?.revision == scope.metadata.parentReaders?.revision else { return false }
            return windowState(id: child.id)?.instance == child.instance
        }
        let loaded = await openWindow(child, admit: admitted)
        let closed = loaded.metadata != nil && loaded.instance == child.instance
            ? await closeDialog(windowID: parent, dialogID: dialogID, presentationID: presentation, admit: admitted)
            : false
        if !closed, windowState(id: child.id)?.instance == child.instance {
            await closeWindow(id: child.id)
        }
        await dataSourceRuntime.releaseDialogSelection(fence)
        return closed
    }

    private func applyProjectedOpenTarget(_ value: JSONValue?, context: ExecutionContext, metadata: WindowMetadata,
                                          origin: WindowTargetOrigin?) async -> Bool {
        guard let payload = value?.objectValue else { return true }
        let target = payload["target"]?.objectValue ?? payload
        if target["onResult"] != nil { return await openResultWindow(target, context: context, metadata: metadata) }
        switch target["kind"]?.stringValue?.lowercased() {
        case "dialog": await applyProjectedOpenDialog(.object(target), context: context, metadata: metadata)
        case "window": return await applyProjectedOpenWindow(.object(target), origin: origin)
        case "external", "url", "link":
            let href = target["href"]?.stringValue ?? target["url"]?.stringValue
            if let href, let url = URL(string: href), ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
                await externalURLHandler?(url)
            }
        default: break
        }
        return true
    }

    // MARK: - Pending state

    func registerPendingDialog(_ key: String, _ pending: PendingDialog) {
        pendingDialogs[key, default: DialogPresentation()].outbound = pending
    }

    func ownReviewedPending(_ operation: MutationOperation, before: [String:JSONValue], after: [String:JSONValue]) -> Bool {
        guard let dialogID = operation.dialogID, let id = operation.presentationID else { return false }
        let key = "\(operation.windowID)Dialog\(dialogID)"
        guard pendingDialogs[key]?.id == id, let sequence = pendingDialogs[key]?.review?.pendingSequence,
              pendingDialogs[key]?.pendingRetirement == nil else { return false }
        pendingDialogs[key]?.review?.pendingSequence = sequence &+ 1
        pendingDialogs[key]?.review?.pending[operation.id] = ReviewedPendingPatch(sequence: sequence, keys: operation.root.pendingState.keys, before: before, after: after)
        return true
    }

    func finishReviewedPending(_ operation: MutationOperation, stale: Bool) async {
        guard operation.root.reviewedScope != nil, let dialog = operation.dialogID, let id = operation.presentationID else { return }
        let key = "\(operation.windowID)Dialog\(dialog)"
        guard let session = pendingDialogs[key], session.id == id else { return }
        if let retirement = session.pendingRetirement { await retirement.value; return }
        if stale {
            await releasePendingPatch(windowID: operation.windowID, key: key, presentation: id, invocation: operation.id)?.value
        } else if pendingDialogs[key]?.review?.pending[operation.id]?.release == nil {
            pendingDialogs[key]?.review?.pending.removeValue(forKey: operation.id)
        }
    }

    private func releasePendingPatch(windowID: String, key: String, presentation: UUID, invocation: String) -> Task<Void,Never>? {
        guard let session = pendingDialogs[key], session.id == presentation, let review = session.review,
              let patch = review.pending[invocation] else { return nil }
        if let release = patch.release { return release }
        let actor = review.actor
        let release = Task {
            await releaseReviewedPending(patch, actor: actor, windowID: windowID, owner: key, presentation: presentation)
            if pendingDialogs[key]?.id == presentation { pendingDialogs[key]?.review?.pending.removeValue(forKey: invocation) }
        }
        pendingDialogs[key]?.review?.pending[invocation]?.release = release
        return release
    }

    /// Keep the original presentation installed until its outstanding releases finish.
    private func retirePendingFields(windowID: String, key: String, presentationID: UUID) async {
        guard let session = pendingDialogs[key], session.id == presentationID else { return }
        if let retirement = session.pendingRetirement { await retirement.value; return }
        guard let pending = session.review?.pending, !pending.isEmpty else { return }
        // Overlapping pending fields restore in reverse publication order.
        let invocations = pending.sorted { $0.value.sequence > $1.value.sequence }.map(\.key)
        let retirement = Task {
            for invocation in invocations {
                await releasePendingPatch(windowID: windowID, key: key, presentation: presentationID, invocation: invocation)?.value
            }
        }
        pendingDialogs[key]?.pendingRetirement = retirement
        await retirement.value
    }

    func admitsDialogReview(key: String, presentationID: UUID, command: MutationCommandDef, scope: MutationScope) -> Bool {
        let name = command.commandId ?? command.dataSourceRef
        guard let rules = command.reviewedScope, let session = pendingDialogs[key], session.id == presentationID, session.pendingRetirement == nil,
              let review = session.review, review.plans[name] == rules, !review.invalidated.contains(name) else { return false }
        if scope.admitsReviewed(rules, review: review) { return true }
        pendingDialogs[key]?.review?.invalidated.insert(name)
        return false
    }

    func pendingDialogScope(_ key: String) -> (id: UUID?, outbound: PendingDialog?, selectionFence: DialogSelectionFence?, multipleLookup: Bool) {
        let dialog = pendingDialogs[key]
        return (dialog?.id, dialog?.outbound, dialog?.selectionFence, dialog?.multipleLookup == true)
    }

    func dialogReceiptLifetime(_ key: String, id: UUID) -> DialogReceiptLifetime? {
        guard pendingDialogs[key]?.id == id, pendingDialogs[key]?.pendingRetirement == nil else { return nil }
        if let lifetime = pendingDialogs[key]?.receiptLifetime { return lifetime }
        let lifetime = DialogReceiptLifetime()
        pendingDialogs[key]?.receiptLifetime = lifetime
        return lifetime
    }

    func armVerifiedDialogRefresh(key: String, presentationID: UUID, spec: RefreshSpec,
                                  current: @escaping @Sendable (ForgeRuntime, ReviewedDialogPresentation) async -> Bool) {
        guard let action = spec.afterDialogAction, pendingDialogs[key]?.id == presentationID,
              pendingDialogs[key]?.review != nil else { return }
        pendingDialogs[key]?.refreshes[action, default: [:]][spec.dataSourceRef] = .init(spec: spec, current: current)
    }

    func waitForDialog(_ key: String) async -> [String: JSONValue]? {
        return await withCheckedContinuation { continuation in
            pendingDialogs[key]?.waiter?.resume(returning: nil)
            pendingDialogs[key, default: DialogPresentation()].waiter = continuation
        }
    }

    func registerPendingWindow(_ id: String, _ pending: PendingWindow) {
        pendingWindows[id] = pending
    }

    func pendingWindow(_ id: String) -> PendingWindow? { pendingWindows[id] }

    func allowsWindowCompletion(_ id: String, from origin: String?) -> Bool {
        guard origin != id else { return true }
        return pendingWindows[id]?.result == nil && origin.flatMap { pendingWindows[$0]?.result } == nil
    }



    // MARK: - Dialog lifecycle

    @discardableResult
    func openDialog(
        windowID: String,
        dialogID: String,
        parameters: [String: JSONValue],
        selectionMode: String? = nil,
        outbound: PendingDialog? = nil,
        waiter: CheckedContinuation<[String: JSONValue]?, Never>? = nil,
        multipleLookup: Bool = false,
        selectionFence: DialogSelectionFence? = nil,
        expected: DialogState? = nil,
        reviewArguments: [String: JSONValue]? = nil,
        admit: (@Sendable () async -> Bool)? = nil
    ) async -> UUID? {
        let key = "\(windowID)Dialog\(dialogID)"
        let sig = await signals.dialog(dialogID: key)
        let metadataSignal = await signals.metadata(windowID: windowID)
        let (metadata, publication) = await metadataSignal.metadataSnapshot()
        let dialog = metadata?.dialogs.first { $0.id == dialogID }
        if let admit, await !admit() { waiter?.resume(returning: nil); return nil }
        if !parameters.isEmpty, let dialog,
           let ref = dialog.content?.dataSourceRef ?? dialog.dataSourceRef, !ref.isEmpty {
            let scoped = parameters[ref]?.objectValue
            await setDataSourceInputParameters(windowID: windowID, dataSourceRef: ref,
                parameters: scoped?.isEmpty == false ? scoped! : parameters, preservePendingFetch: false)
        }
        if let admit, await !admit() { waiter?.resume(returning: nil); return nil }
        if let selectionFence, await !dataSourceRuntime.dialogSelectionIsCurrent(selectionFence) { return nil }
        if let expected, await sig.peek() != expected || pendingDialogs[key]?.id != nil { return nil }
        if let previous = pendingDialogs[key], let previousID = previous.id,
           previous.pendingRetirement != nil || previous.review?.pending.isEmpty == false {
            await retirePendingFields(windowID: windowID, key: key, presentationID: previousID)
            if let live = pendingDialogs[key]?.id, live != previousID { waiter?.resume(returning: nil); return nil }
            if let selectionFence, await !dataSourceRuntime.dialogSelectionIsCurrent(selectionFence) {
                if pendingDialogs[key]?.id == previousID { pendingDialogs[key]?.pendingRetirement = nil }
                waiter?.resume(returning: nil)
                return nil
            }
        }
        var presentation = DialogState(open: true, selectionMode: selectionMode, props: parameters, args: parameters)
        let id = UUID()
        presentation.presentationID = id
        var session = pendingDialogs[key] ?? DialogPresentation()
        let replacedID = session.id
        let replacedSelectionFence = session.selectionFence
        if session.id != nil {
            session.receiptLifetime?.retire()
            session.waiter?.resume(returning: nil)
            session = DialogPresentation()
        }
        session.id = id
        if let dialog, dialog.on.contains(where: { $0.event == "onClose" }),
           let metadata, let revision = metadata.parentReaders?.revision,
           let window = windowState(id: windowID), window.metadata?.parentReaders?.revision == revision {
            // Dismissal detaches the session. Its close hooks still belong to the
            // original window and only the most recently dismissed presentation.
            let instance = window.instance
            let current: @Sendable () async -> Bool = { [weak self] in
                guard !Task.isCancelled, let self, await metadataSignal.isCurrentMetadata(publication),
                      await self.windowState(id: windowID)?.instance == instance else { return false }
                let closed = await sig.peek()
                guard !closed.open, closed.lastClosedPresentationID == id else { return false }
                return await self.pendingDialogScope(key).id == nil
            }
            session.onClose = { [weak self] args in
                await self?.dispatchDialogLifecycle("onClose", windowID: windowID, dialogID: dialogID, dialog: dialog,
                                                    parameters: args, presentation: nil, current: current)
            }
        }
        if let dialog, !dialog.reviewedPlans.isEmpty, let metadata {
            session.review = ReviewedDialogPresentation(dialog.reviewedPlans, authorization: metadata.authorizationSnapshot, arguments: reviewArguments ?? parameters)
        }
        session.selectionFence = selectionFence
        session.multipleLookup = multipleLookup
        if let waiter {
            session.waiter?.resume(returning: nil)
            session.waiter = waiter
        }
        if let outbound { session.outbound = outbound }
        pendingDialogs[key] = session
        let previous = await sig.exchange(presentation)
        if let replacedSelectionFence { await dataSourceRuntime.releaseDialogSelection(replacedSelectionFence) }
        if let replacedID { await releaseAcknowledgedDialogMutations(windowID: windowID, presentationID: replacedID) }
        if !previous.open, pendingDialogs[key]?.id == id, let dialog, let metadata {
            await dispatchDialogLifecycle("onOpen", windowID: windowID, dialogID: dialogID, dialog: dialog,
                                          parameters: parameters, presentation: id) { [weak self] in
                guard !Task.isCancelled, let self,
                      await self.windowMetadata(id: windowID)?.authorizationSnapshot == metadata.authorizationSnapshot else { return false }
                return await self.pendingDialogScope(key).id == id
            }
        }
        return id
    }

    @discardableResult
    func closeDialog(windowID: String, dialogID: String, presentationID: UUID? = nil, payload: [String: JSONValue]? = nil,
                     footerAction: String? = nil, admit: (() async -> Bool)? = nil) async -> Bool {
        let key = "\(windowID)Dialog\(dialogID)"
        let sig = await signals.dialog(dialogID: key)
        if let presentationID, pendingDialogs[key]?.id != presentationID { return false }
        // Detach the accepted presentation before yielding to its signal. A new
        // presentation at the same key owns its own caller and result waiter.
        if let previous = pendingDialogs[key], let previousID = previous.id,
           previous.pendingRetirement != nil || previous.review?.pending.isEmpty == false {
            await retirePendingFields(windowID: windowID, key: key, presentationID: previousID)
            guard pendingDialogs[key]?.id == previousID else { return false }
        }
        if let admit {
            guard await admit(), pendingDialogs[key]?.id == presentationID else { return false }
        }
        pendingDialogs[key]?.receiptLifetime?.retire()
        let session = pendingDialogs.removeValue(forKey: key)
        let previous = await sig.dismiss(presentationID: session?.id)
        if let selectionFence = session?.selectionFence { await dataSourceRuntime.releaseDialogSelection(selectionFence) }
        if let id = session?.id { await releaseAcknowledgedDialogMutations(windowID: windowID, presentationID: id) }
        session?.waiter?.resume(returning: payload)
        if let previous, previous.open, pendingDialogs[key]?.id == nil {
            await session?.onClose?(previous.args)
        }
        if let footerAction, let presentationID, previous?.presentationID == presentationID,
           let review = session?.review, let refreshes = session?.refreshes[footerAction] {
            for refresh in refreshes.values {
                let current: @Sendable () async -> Bool = {
                    guard await refresh.current(self, review) else { return false }
                    let closed = await sig.peek()
                    return !closed.open && closed.lastClosedPresentationID == presentationID
                }
                guard await current() else { break }
                _ = await refreshDataSourceRows(windowID: windowID, dataSourceRef: refresh.spec.dataSourceRef,
                    bypassCache: refresh.spec.bypassCache, current: current, checkRefreshDependencies: true)
            }
        }
        return previous?.open == true
    }

    private func dispatchDialogLifecycle(_ event: String, windowID: String, dialogID: String, dialog: DialogDef,
                                         parameters: [String: JSONValue], presentation: UUID?,
                                         current: @escaping @Sendable () async -> Bool) async {
        let ref = dialog.content?.dataSourceRef ?? dialog.dataSourceRef ?? ""
        let context = ExecutionContext(windowID: windowID, dataSourceRef: ref)
        let args: [String: JSONValue] = ["dialogId": .string(dialogID), "windowId": .string(windowID), "parameters": .object(parameters)]
        let owner = "\(windowID)Dialog\(dialogID)"
        for execution in dialog.on where execution.event == event {
            guard await current() else { return }
            if handlers[execution.action] == nil { registerBuiltInHandlers() }
            if handlers[execution.action] != nil {
                await execute(execution, context: context, args: args)
            } else {
                _ = await executeProjectedMetadataAction(execution, context: context, args: args, applyEffects: true,
                                                          current: current, dialog: (owner, presentation))
            }
        }
    }

    // MARK: - Outbound parameter application

    @discardableResult
    func applyOutbound(
        _ outbound: [ParameterDef],
        payload: [String: JSONValue],
        callerWindowID: String,
        callerDSRef: String,
        current: (@Sendable () async -> Bool)? = nil
    ) async -> Bool {
        let dsID = WindowIdentity(windowID: callerWindowID).dataSourceID(ref: callerDSRef)
        var form = await dataSourceRuntime.form(dataSourceID: dsID)
        for param in outbound where param.direction == "out" || param.direction == "inout" {
            let targetName = param.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !targetName.isEmpty else { continue }
            let sourceName = param.location?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let sourceName, !sourceName.isEmpty,
               let val = Self.jsonValue(any: SelectorUtil.resolve(Self.jsonObjectAny(payload), selector: sourceName)) {
                form[targetName] = val
            } else if let val = payload[targetName] {
                form[targetName] = val
            }
        }
        if let current {
            guard await current() else { return false }
            await setDataSourceForm(windowID: callerWindowID, dataSourceRef: callerDSRef, values: form)
        } else {
            await dataSourceRuntime.setForm(dataSourceID: dsID, values: form)
        }
        return true
    }

    func resolveOutbound(_ parameters: [ParameterDef]) -> [ParameterDef] {
        parameters.filter { $0.direction == "out" || $0.direction == "inout" }
    }

    private func loadWindowMetadata(for state: WindowState, forceReload: Bool = false, admit: (() async -> Bool)? = nil) async {
        let named = pendingWindows[state.id]?.result != nil
        let signal = await signals.metadata(windowID: state.id)
        func current() -> Bool {
            windowState(id: state.id)?.instance == state.instance && (!named || pendingWindows[state.id]?.result != nil)
        }
        guard current(), !Task.isCancelled else { return }
        let started = admit == nil ? nil : ContinuousClock.now
        func reportTargetFailure(_ phase: String, _ cause: String) {
            guard let started, current(), !Task.isCancelled else { return }
            print("ForgeRuntime target metadata [\(state.id)] \(phase) failed after \(started.duration(to: .now)): \(cause)")
        }
        func publish(_ resolved: WindowMetadata) async {
            guard admit == nil || Self.isMeaningfulWindowMetadata(resolved),
                  await admit?() != false, !Task.isCancelled, current(),
                  let index = windows.firstIndex(where: { $0.id == state.id }) else { return }
            windows[index].metadata = resolved
            pendingWindows[state.id]?.result?.childRevision = resolved.parentReaders?.revision
            await signal.set(resolved)
            guard windowState(id: state.id)?.metadata?.parentReaders?.revision == resolved.parentReaders?.revision else { return }
            await reconcileWindowForm(windowID: state.id, metadata: resolved, parameters: state.parameters)
        }
        if !forceReload, await signal.peek() != nil {
            return
        }
        if forceReload {
            await signal.set(nil)
        }
        guard await admit?() != false, current(), !Task.isCancelled else { return }
        if windowMetadataRequestLoader != nil || windowMetadataLoader != nil {
            do {
                let resolved: WindowMetadata?
                if let windowMetadataRequestLoader {
                    resolved = try await windowMetadataRequestLoader(
                        WindowMetadataRequest(
                            windowID: state.id,
                            windowKey: state.key,
                            parameters: state.parameters,
                            conversationID: state.conversationID
                        )
                    )
                } else if let windowMetadataLoader {
                    resolved = try await windowMetadataLoader(state.key)
                } else {
                    resolved = nil
                }
                if let resolved = resolved?.preparingParentReaders() {
                    await publish(resolved)
                    return
                }
            } catch {
                if admit == nil {
                    print("ForgeRuntime metadata loader failed for \(state.key): \(error)")
                } else if !isForgeCancellationError(error) {
                    reportTargetFailure("loader", "\(type(of: error)), code \((error as NSError).code)")
                }
            }
            // An owned target must not retry a denied or empty host response through a second transport.
            if admit != nil { return }
        }
        guard current(), !Task.isCancelled else { return }
        guard let endpoint = metadataURL(for: state.key) else {
            await signal.set(nil)
            return
        }
        do {
            let (data, response) = try await session.data(from: endpoint)
            if admit != nil, let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                reportTargetFailure("request", "HTTP \(http.statusCode)")
                return
            }
            let resolved = try Self.decodeWindowMetadata(from: data, targetContext: targetContext).preparingParentReaders()
            await publish(resolved)
        } catch {
            guard current() else { return }
            if admit == nil {
                print("ForgeRuntime metadata load failed for \(state.key): \(error)")
                await signal.set(nil)
            } else if !isForgeCancellationError(error) {
                reportTargetFailure("request", "\(type(of: error)), code \((error as NSError).code)")
            }
        }
    }

    public struct WindowMetadataRequest: Sendable {
        public let windowID: String
        public let windowKey: String
        public let parameters: [String: JSONValue]
        public let conversationID: String?

        public init(
            windowID: String,
            windowKey: String,
            parameters: [String: JSONValue] = [:],
            conversationID: String? = nil
        ) {
            self.windowID = windowID
            self.windowKey = windowKey
            self.parameters = parameters
            self.conversationID = conversationID
        }
    }

    private func metadataURL(for key: String) -> URL? {
        guard let endpoint = windowMetadataEndpoint else { return nil }
        return endpoint.appendingPathComponent(key)
    }

    private static func makeWindowMetadataEndpoint(baseURL: URL?, path: String) -> URL? {
        guard let baseURL else { return nil }
        let trimmedPath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return trimmedPath.isEmpty ? baseURL : baseURL.appendingPathComponent(trimmedPath)
    }

    private static func decodeWindowMetadata(
        from data: Data,
        targetContext: ForgeTargetContext
    ) throws -> WindowMetadata {
        let decoder = JSONDecoder()
        if let direct = try? decoder.decode(WindowMetadata.self, from: data),
           isMeaningfulWindowMetadata(direct) {
            return MetadataResolver.resolve(direct, for: targetContext)
        }
        let wrapped = try decoder.decode(WindowMetadataEnvelope.self, from: data)
        guard let metadata = wrapped.data else {
            throw URLError(.cannotDecodeContentData)
        }
        return MetadataResolver.resolve(metadata, for: targetContext)
    }

    private static func isMeaningfulWindowMetadata(_ metadata: WindowMetadata) -> Bool {
        metadata.namespace != nil
            || metadata.view != nil
            || !metadata.dataSources.isEmpty
    }

    private func applyCollectionHook(
        metadata: WindowMetadata,
        rows: [[String: JSONValue]]
    ) -> [[String: JSONValue]] {
        guard let code = metadata.actions?.code?.trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty else {
            return rows
        }
        let props: JSONValue = .object([
            "collection": .array(rows.map { .object($0) })
        ])
        guard let result = try? ActionHookRuntime.invoke(
            code: code,
            functionName: "prepareCollection",
            props: props
        ) else {
            return rows
        }
        guard case .array(let transformedRows) = result else {
            return rows
        }
        return transformedRows.compactMap(\.objectValue)
    }

    private func applySelectionHook(
        metadata: WindowMetadata?,
        row: [String: JSONValue],
        rowIndex: Int
    ) -> [String: JSONValue] {
        guard let code = metadata?.actions?.code?.trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty else {
            return row
        }
        let props: JSONValue = .object([
            "selected": .object(row),
            "rowIndex": .number(Double(rowIndex))
        ])
        guard let result = try? ActionHookRuntime.invoke(
            code: code,
            functionName: "prepareSelection",
            props: props
        ) else {
            return row
        }
        return result.objectValue ?? row
    }

    private static func jsonObjectAny(_ value: [String: JSONValue]) -> [String: Any] {
        value.mapValues(jsonAnyValue)
    }

    private static func jsonAnyValue(_ value: JSONValue) -> Any {
        switch value {
        case .string(let string):
            return string
        case .number(let number):
            return number
        case .bool(let bool):
            return bool
        case .array(let values):
            return values.map(jsonAnyValue)
        case .object(let object):
            return jsonObjectAny(object)
        case .null:
            return NSNull()
        }
    }

    private static func jsonValue(any value: Any?) -> JSONValue? {
        guard let value else { return nil }
        if let json = value as? JSONValue {
            return json
        }
        if let string = value as? String {
            return .string(string)
        }
        if let bool = value as? Bool {
            return .bool(bool)
        }
        if let int = value as? Int {
            return .number(Double(int))
        }
        if let double = value as? Double {
            return .number(double)
        }
        if let number = value as? NSNumber {
            return .number(number.doubleValue)
        }
        if let object = value as? [String: JSONValue] {
            return .object(object)
        }
        if let object = value as? [String: Any] {
            return .object(object.compactMapValues { jsonValue(any: $0) })
        }
        if let array = value as? [JSONValue] {
            return .array(array)
        }
        if let array = value as? [Any] {
            return .array(array.compactMap { jsonValue(any: $0) })
        }
        return nil
    }
}

internal func isForgeCancellationError(_ error: Error) -> Bool {
    if error is CancellationError {
        return true
    }
    let nsError = error as NSError
    return nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled
}

private struct WindowMetadataEnvelope: Decodable {
    let data: WindowMetadata?
}

/// Retained by the pending child only. The parent supplies the action and its
/// scope. A child can return a payload, never a destination or a handler.
struct WindowResultOwner: Sendable {
    let handler: String
    let parentRevision: UUID
    let transport: UUID
    let selection: DialogSelectionFence
    let review: ReviewedDialogPresentation?
    let inputs: [String: Set<ButtonPredicateInput>]
    let revisions: [String: [ButtonPredicateInput: UInt64]]
    var childRevision: UUID?
}

private extension ForgeRuntime {
    func releaseResultOwner(_ owner: WindowResultOwner) async {
        await dataSourceRuntime.releaseDialogSelection(owner.selection)
        if !owner.inputs.isEmpty { await dataSourceRuntime.releaseButtonInputs(owner.inputs) }
    }

    func ownsWindowResult(_ owner: WindowResultOwner, context: ExecutionContext) async -> Bool {
        guard !Task.isCancelled, windowState(id: context.windowID)?.metadata?.parentReaders?.revision == owner.parentRevision,
              await dataSourceRuntime.dialogSelectionIsCurrent(owner.selection),
              let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              scope.metadata.parentReaders?.revision == owner.parentRevision,
              owner.transport == dataSourceTransportRevision else { return false }
        if let review = owner.review, let rules = review.plans[owner.handler],
           !scope.admitsReviewed(rules, review: review) { return false }
        for (id, fields) in owner.revisions {
            let live = scope.read(id)?.buttonInputs
            // A declared form starts clean before its first mount. The retained
            // predicate still observes the first edit, including an edit then reset.
            if live == nil, fields.count == 1, fields[.formStatus] == 0 { continue }
            guard fields.allSatisfy({ live?[$0.key]?.revision == $0.value }) else { return false }
        }
        return true
    }

    func openResultWindow(_ target: [String: JSONValue], context: ExecutionContext, metadata: WindowMetadata) async -> Bool {
        guard target["kind"] == .string("window"), target["awaitResult"] != .bool(true), target["outbound"] == nil,
              let key = target["windowKey"]?.stringValue, !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let handler = target["onResult"]?.stringValue, metadata.actionNamespace(for: handler) != nil,
              let revision = metadata.parentReaders?.revision,
              let parent = windowState(id: context.windowID), parent.metadata?.parentReaders?.revision == revision else { return false }

        let parameters = target["parameters"]?.objectValue ?? [:]
        let identity = WindowIdentity(windowID: context.windowID)
        var review: ReviewedDialogPresentation?
        var inputs: [String: Set<ButtonPredicateInput>] = [:]
        if let raw = target["reviewedScope"] {
            guard let rules = try? JSONDecoder().decode([MutationReviewedScopeDef].self, from: JSONEncoder().encode(raw)),
                  !rules.isEmpty, rules.allSatisfy(\.valid),
                  let proof = ReviewedDialogPresentation([handler: rules], authorization: metadata.authorizationSnapshot,
                                                         arguments: parameters) else { return false }
            review = proof
            for rule in rules {
                let id = rule.source == "windowForm" ? identity.windowFormID() : identity.dataSourceID(ref: rule.dataSourceRef ?? "")
                inputs[id, default: []].insert(rule.observedInput)
            }
        }
        let transport = dataSourceTransportRevision
        let sourceID = identity.dataSourceID(ref: context.dataSourceRef)
        let selection = await dataSourceRuntime.selection(dataSourceID: sourceID)
        guard let fence = await dataSourceRuntime.guardDialogSelection(dataSourceID: sourceID, expected: selection) else { return false }
        var revisions: [String: [ButtonPredicateInput: UInt64]] = [:]
        if !inputs.isEmpty {
            await dataSourceRuntime.retainButtonInputs(inputs)
            let read = await dataSourceRuntime.snapshotReader()
            for (id, fields) in inputs {
                let state = read(id)?.buttonInputs ?? [:]
                revisions[id] = Dictionary(uniqueKeysWithValues: fields.map { ($0, state[$0]?.revision ?? 0) })
            }
        }
        let owner = WindowResultOwner(handler: handler, parentRevision: revision, transport: transport,
                                      selection: fence, review: review, inputs: inputs, revisions: revisions)
        guard await ownsWindowResult(owner, context: context) else {
            await releaseResultOwner(owner)
            return false
        }
        let childID = UUID().uuidString
        registerPendingWindow(childID, .init(callerWindowID: context.windowID, callerDataSourceRef: context.dataSourceRef,
                                              outbound: [], result: owner))
        let state = await openWindow(key: key, title: target["windowTitle"]?.stringValue ?? target["title"]?.stringValue ?? key,
                                     id: childID, inTab: target["inTab"]?.boolValue != false, parameters: parameters,
                                     conversationID: parent.conversationID, parentKey: parent.key)
        if state.metadata == nil, pendingWindows[childID]?.result != nil {
            await finishWindow(id: childID, payload: nil, reason: "load_failed")
        }
        return true
    }
}
