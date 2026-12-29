import SwiftUI
import UniformTypeIdentifiers
import ForgeIOSRuntime

private let hostedWorkspaceDidOpenNotification = Notification.Name("forgeHostedWorkspaceDidOpen")

internal func tableCSVFilename(_ toolbar: ToolbarDef?) -> String {
    let raw = toolbar?.items.first { $0.type?.lowercased() == "tableexport" }?.properties["filename"]?.stringValue ?? "table"
    let name = raw.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters))
        .joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines)
    let safe = name.isEmpty || name == "." || name == ".." ? "table" : name
    return safe.lowercased().hasSuffix(".csv") ? safe : safe + ".csv"
}

private struct TableCSVDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.commaSeparatedText] }
    var text: String
    init(text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws {
        text = String(decoding: configuration.file.regularFileContents ?? Data(), as: UTF8.self)
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}

internal func tableShouldAutoFetch(
    fetchData: Bool?,
    usesProvidedRows: Bool,
    rowsAreEmpty: Bool
) -> Bool {
    fetchData != false && !usesProvidedRows && rowsAreEmpty
}

extension ToolbarItemDef {
    func commitTableSearch(_ text: String, field: String, runtime: ForgeRuntime, context: ExecutionContext) async {
        let value = JSONValue.string(text)
        let target = JSONValue.object(["value": value])
        if scope?.lowercased() == "windowform" {
            await runtime.setWindowFormValue(windowID: context.windowID, values: [field: value])
        }
        for execution in on where execution.event == "onChange" {
            guard !Task.isCancelled else { return }
            await runtime.execute(execution, context: context, args: [
                "target": target, "event": .object(["target": target]), "value": value
            ])
        }
    }
}

public struct TableRenderer: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.forgeEmbeddedNonScrolling) private var forgeEmbeddedNonScrolling
    @ScaledMetric(relativeTo: .body) private var tableTextScale: CGFloat = 1
    @ScaledMetric(relativeTo: .body) private var gridRowHeight: CGFloat = 48
    @ScaledMetric(relativeTo: .caption) private var gridHeaderHeight: CGFloat = 40

    private let runtime: ForgeRuntime?
    private let window: WindowContext?
    private let container: ContainerDef
    private let table: TableDef
    private let providedRows: [[String: JSONValue]]?
    private let hasDisplayHooks: Bool
    private let authoredSelectionColumn: ColumnDef?
    private let selectionPredicateIdentity: [Data?]
    @State private var rows: [[String: JSONValue]] = []
    @State private var gridViewportWidth: CGFloat = 0
    @State private var projectionRevision = 0
    @State private var projectedSourceRows: [[String: JSONValue]] = []
    @State private var projectedValues: [[String: JSONValue]] = []
    @State private var metrics: [String: JSONValue] = [:]
    @State private var input: InputState = InputState()
    @State private var paging: DataSourcePagingDef? = nil
    @State private var clientPaging = false
    @State private var clientPage = 1
    @State private var clientFiltering = false
    @State private var filterDefinition: DataSourceDef?
    @State private var appliedFields: [TableFilterFieldDef] = []
    @State private var activeFilters: [String: JSONValue] = [:]
    @State private var filterDraft: TableFilterDraft?
    @State private var searchText = ""
    @State private var authoredSearchDraft = ""
    @State private var authoredSearchSubmission: String?
    @FocusState private var authoredSearchFocused: Bool
    @State private var exportingCSV = false
    @State private var exportError: String?
    @State private var hiddenColumnKeys: Set<String> = []
    @State private var selectedRowIndex: Int? = nil
    @State private var controlState = ControlState()
    @State private var sortColumnKey: String? = nil
    @State private var sortAscending = true
    @State private var plannerSelectedRowIndexes: Set<Int> = []
    @State private var plannerSelectionTouched = false
    @State private var plannerSubmitState: PlannerSubmitState = .idle
    @State private var isRefreshing = false
    @State private var authorizationSnapshot: [String: JSONValue] = [:]
    @State private var toolbarForm: [String: JSONValue] = [:]
    @State private var toolbarWindowForm: [String: JSONValue] = [:]
    @State private var toolbarSelection = SelectionState()
    @State private var selectionContext: TableSelectionContext?

    public init(
        runtime: ForgeRuntime? = nil,
        window: WindowContext? = nil,
        container: ContainerDef,
        table: TableDef,
        rows: [[String: JSONValue]]? = nil
    ) {
        self.runtime = runtime
        self.window = window
        self.container = container
        self.table = table
        self.providedRows = rows
        hasDisplayHooks = table.columns.contains { $0.on.contains { $0.event?.lowercased() == "onvalue" } }
        authoredSelectionColumn = table.columns.first { $0.multiSelect == true }
        if let authoredSelectionColumn {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            selectionPredicateIdentity = [
                table.selectionVisibleWhen.flatMap { try? encoder.encode($0) },
                authoredSelectionColumn.selectionDisabledWhen.flatMap { try? encoder.encode($0) },
                Data([table.selectionEnabled == false ? 0 : 1])
            ]
        } else {
            selectionPredicateIdentity = []
        }
    }

    public var body: some View {
        let filteredRows = filteredSortedRows
        let visibleRows = visiblePage(filteredRows)
        return VStack(alignment: .leading, spacing: 8) {
            if let title = resolvedTableTitle {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary.opacity(0.9))
            }
            if let toolbar = table.toolbar {
                let items = toolbar.items.filter { item in
                    let empty = rows.isEmpty && table.emptyState != nil
                    let explicitlyHidden = rows.isEmpty && table.emptyState?.hideToolbarItems.contains(item.id ?? "") == true
                    return (!empty || authoredSearchField(item) != nil) && !explicitlyHidden && toolbarItemIsVisible(item)
                }
                if !items.isEmpty {
                    tableToolbar(ToolbarDef(items: items), filteredRows: filteredRows)
                }
            }
            if !(rows.isEmpty && table.emptyState != nil),
               table.toolbar == nil,
               !tableToolbarHasRefreshAction,
               tableRefreshControlVisible(dataSourceRef: resolvedDataSourceRef, usesProvidedRows: providedRows != nil) {
                tableRefreshControl
            }
            if let refreshMessage = currentTableRefreshFeedback.message {
                Text(refreshMessage)
                    .font(.caption)
                    .foregroundStyle(.red)
            }
            if isPlannerTable && !rows.isEmpty {
                plannerToolbar
            }
            if rows.isEmpty {
                if currentTableRefreshFeedback.busy {
                    tableLoadingState
                } else if currentTableRefreshFeedback.message == nil {
                    if let emptyState = table.emptyState {
                        metadataEmptyTableState(emptyState)
                    } else {
                        emptyTableState
                    }
                }
                if !(rows.isEmpty && table.emptyState != nil) {
                    paginationFooter(rowCount: filteredRows.count)
                }
            } else {
                contentTable(visibleRows: visibleRows, rowCount: filteredRows.count)
            }
        }
        .padding(10)
        .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 18))
        .overlay(
            RoundedRectangle(cornerRadius: 18)
                .stroke(Color.black.opacity(0.05), lineWidth: 1)
                .allowsHitTesting(false)
        )
        .task(id: tableTaskKey) {
            await loadRows()
        }
        .onChange(of: rows) { _, _ in invalidateDisplayValues() }
        .onChange(of: toolbarWindowForm) { _, _ in invalidateDisplayValues() }
        .onChange(of: toolbarForm) { _, _ in invalidateDisplayValues() }
        .onChange(of: toolbarSelection) { _, _ in invalidateDisplayValues() }
        .onChange(of: authorizationSnapshot) { _, _ in filterDraft = nil; invalidateDisplayValues() }
        .onChange(of: input) { _, _ in invalidateDisplayValues() }
        .onChange(of: metrics) { _, _ in invalidateDisplayValues() }
        .onChange(of: controlState) { _, _ in invalidateDisplayValues() }
        .task(id: "\(tableTaskKey):projection:\(projectionRevision)") {
            await projectDisplayValues()
        }
        .fileExporter(isPresented: $exportingCSV, document: TableCSVDocument(text: visiblePageCSV(visibleRows)), contentType: .commaSeparatedText, defaultFilename: tableCSVFilename(table.toolbar)) { result in
            if case .failure = result { exportError = "The CSV could not be exported." }
        }
        .sheet(item: $filterDraft) { draft in
            TableFilterSheet(draft: draft, runtime: runtime, context: window.map {
                ExecutionContext(windowID: $0.windowID, dataSourceRef: resolvedDataSourceRef)
            }) { set, values in
                guard let item = table.toolbar?.items.first(where: { $0.id?.lowercased() == "filterlist" }),
                      toolbarItemIsVisible(item), !toolbarItemIsDisabled(item), draft.authorization == authorizationSnapshot,
                      tableToolbarConditionAllows(set.visibleWhen, set.hiddenWhen) else { return }
                let fields = set.template ?? []
                if clientFiltering {
                    appliedFields = fields
                    activeFilters = values
                    clientPage = 1
                } else if let runtime, let window {
                    let source = resolvedDataSourceRef
                    Task {
                        await runtime.applyTableFilters(windowID: window.windowID, source: source, fields: fields,
                            values: values, authorization: draft.authorization, on: table.on)
                    }
                }
            }
        }
        .alert("Export failed", isPresented: Binding(get: { exportError != nil }, set: { if !$0 { exportError = nil } })) {
            Button("OK") { exportError = nil }
        } message: { Text(exportError ?? "") }
        .task(id: subscriptionTaskKey) {
            await observeRows()
        }
        .task(id: metricsTaskKey) {
            await observeMetrics()
        }
        .task(id: inputTaskKey) {
            await observeInput()
        }
        .task(id: controlTaskKey) {
            await observeControl()
        }
        .task(id: pagingTaskKey) {
            await loadPaging()
        }
        .task(id: authorizationTaskKey) {
            await observeAuthorization()
        }
        .task(id: "\(subscriptionTaskKey):toolbar-context") {
            await observeToolbarConditionContext()
        }
        .task(id: selectionTaskKey) {
            await observeTableSelectionPredicates()
        }
    }

    private var resolvedTableTitle: String? {
        let tableTitle = table.title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let containerTitle = container.title?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let tableTitle, !tableTitle.isEmpty else {
            return nil
        }
        if let containerTitle, !containerTitle.isEmpty,
           tableTitle.compare(containerTitle, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame {
            return nil
        }
        return tableTitle
    }

    private var tableTaskKey: String {
        [
            window?.windowID ?? "",
            container.id ?? "",
            container.dataSourceRef ?? "",
            table.title ?? "",
            table.columns.map(\.identityKey).joined(separator: "|"),
            providedRows.map { "provided:\(String(describing: $0).hashValue)" } ?? "runtime"
        ].joined(separator: ":")
    }

    private var subscriptionTaskKey: String {
        [window?.windowID ?? "", container.dataSourceRef ?? ""].joined(separator: ":")
    }

    private var metricsTaskKey: String {
        [window?.windowID ?? "", resolvedDataSourceRef, "metrics"].joined(separator: ":")
    }

    private var inputTaskKey: String {
        [window?.windowID ?? "", resolvedDataSourceRef, "input"].joined(separator: ":")
    }

    private var controlTaskKey: String {
        [window?.windowID ?? "", resolvedDataSourceRef, "control"].joined(separator: ":")
    }

    private var pagingTaskKey: String {
        [window?.windowID ?? "", resolvedDataSourceRef, "paging"].joined(separator: ":")
    }

    private var authorizationTaskKey: String {
        [window?.windowID ?? "", "authorization"].joined(separator: ":")
    }

    private var resolvedDataSourceRef: String {
        container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank ?? ""
    }

    private var isPlannerTable: Bool {
        container.kind?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "planner.table"
    }

    private var plannerSelectionField: String {
        plannerTableSelectionField(table)
    }

    private var plannerDisabledField: String {
        plannerTableDisabledField(table)
    }

    private var plannerRowsWithSelection: [[String: JSONValue]] {
        plannerTableRowsWithSelection(
            rows: rows,
            selectedRowIndexes: plannerSelectedRowIndexes,
            selectionField: plannerSelectionField
        )
    }

    private var plannerCSVText: String {
        plannerTableCSV(
            columns: displayColumns,
            rows: plannerRowsWithSelection,
            selectionField: plannerSelectionField
        )
    }

    private var plannerSubmitExecution: ExecutionDef? {
        table.on.first
    }

    private var plannerSelectedRowCount: Int {
        plannerSelectedRowIndexes.filter { index in
            rows.indices.contains(index) && !plannerTableRowDisabled(rows[index], disabledField: plannerDisabledField)
        }.count
    }

    private var plannerSubmitFeedback: PlannerTableSubmitFeedback {
        plannerTableSubmitFeedback(
            status: plannerSubmitState.feedbackStatus,
            selectedCount: plannerSelectedRowCount,
            selectableCount: plannerTableSelectableRowCount(rows: rows, disabledField: plannerDisabledField),
            failureMessage: plannerSubmitState.failureMessage
        )
    }

    @ViewBuilder
    private var tableRefreshControl: some View {
        let feedback = currentTableRefreshFeedback
        HStack {
            Button {
                refreshRows()
            } label: {
                if feedback.busy {
                    ProgressView()
                        .controlSize(.small)
                        .frame(width: 18, height: 18)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 18, height: 18)
                }
            }
            .frame(width: 44, height: 44)
            .buttonStyle(.plain)
            .controlSize(.small)
            .disabled(feedback.busy)
            .accessibilityLabel(feedback.busy ? "Refreshing table" : "Refresh table")
        }
    }

    private var currentTableRefreshFeedback: TableRefreshFeedback {
        tableRefreshFeedback(control: controlState, isRefreshing: isRefreshing)
    }

    @ViewBuilder
    private var plannerToolbar: some View {
        HStack(spacing: 8) {
            ShareLink(
                item: plannerCSVText,
                preview: SharePreview("\(container.id ?? "planner-table").csv")
            ) {
                Label("CSV", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(.bordered)
            .controlSize(.small)

            if plannerSubmitExecution != nil || table.callback != nil {
                let feedback = plannerSubmitFeedback
                Button {
                    submitPlannerTable()
                } label: {
                    if feedback.busy {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Label(feedback.buttonLabel, systemImage: feedback.systemImage)
                    }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(feedback.busy)
            }

            if let message = plannerSubmitFeedback.message {
                Text(message)
                    .font(.caption)
                    .foregroundStyle(plannerSubmitFeedback.messageColor)
            }
        }
    }

    private func refreshRows() {
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty, providedRows == nil else {
            return
        }
        isRefreshing = true
        Task {
            await runtime.refreshDataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            let refreshedRows = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            await MainActor.run {
                rows = refreshedRows
                seedPlannerSelectionIfNeeded(refreshedRows)
                isRefreshing = false
            }
        }
    }

    private var sourceBinding: TableSourceBinding? {
        TableSourceBinding(container, inherited: nil)
    }

    private func loadRows() async {
        if let providedRows {
            rows = providedRows
            seedPlannerSelectionIfNeeded(providedRows)
            return
        }
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            rows = []
            return
        }
        let mapped = sourceBinding != nil
        if mapped {
            let snapshot = await runtime.registeredDataSourceSnapshot(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            guard !Task.isCancelled else { return }
            rows = snapshot?.stale == true ? [] : snapshot?.collection ?? []
            seedPlannerSelectionIfNeeded(rows)
            // A confirmed empty page is warm too. A rejected request waits for explicit retry.
            if let snapshot, snapshot.control.loading || snapshot.control.inactive || snapshot.control.error != nil ||
                (snapshot.collection != nil && !snapshot.stale) { return }
        } else {
            rows = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            seedPlannerSelectionIfNeeded(rows)
            guard rows.isEmpty else { return }
        }
        let initialization = table.on.filter { $0.event == "onInit" }
        if !initialization.isEmpty {
            let snapshot = await runtime.registeredDataSourceSnapshot(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            guard !Task.isCancelled, snapshot?.collection == nil || (mapped && snapshot?.stale == true), snapshot?.control.loading != true,
                  snapshot?.control.inactive != true, snapshot?.control.error == nil else { return }
            let context = ExecutionContext(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            for execution in initialization {
                guard !Task.isCancelled else { return }
                await runtime.execute(execution, context: context)
            }
            rows = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            seedPlannerSelectionIfNeeded(rows)
            return
        }
        // A visible data-state boundary owns the initial read, including empty results.
        if container.dataStateBoundary == nil, tableShouldAutoFetch(
            fetchData: container.fetchData,
            usesProvidedRows: providedRows != nil,
            rowsAreEmpty: rows.isEmpty
        ) {
            await runtime.automaticallyRefreshDataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef,
                                                                   fetchData: container.fetchData)
            let fetchedRows = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            if !fetchedRows.isEmpty {
                rows = fetchedRows
                seedPlannerSelectionIfNeeded(fetchedRows)
                return
            }
        }
        // Dynamic tables already observe this reader's collection signal.
        guard !mapped else { return }
        // Hosted mobile windows can be presented immediately after bridge open,
        // before the async datasource refresh has populated local collection
        // state. Retry a few times so the first visible render can pick up the
        // incoming rows without requiring a second manual open.
        for _ in 0..<5 {
            try? await Task.sleep(for: .milliseconds(200))
            let refreshedRows = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
            if !refreshedRows.isEmpty {
                rows = refreshedRows
                seedPlannerSelectionIfNeeded(refreshedRows)
                break
            }
        }
    }

    private func invalidateDisplayValues() {
        guard hasDisplayHooks else { return }
        projectedSourceRows = []
        projectedValues = []
        projectionRevision += 1
    }

    private func projectDisplayValues() async {
        guard hasDisplayHooks, let runtime, let window, !rows.isEmpty, !Task.isCancelled else { return }
        let source = rows, revision = projectionRevision
        do {
            guard let batch = try await TableValueProjection.project(runtime: runtime, windowID: window.windowID,
                source: resolvedDataSourceRef, rows: source, columns: table.columns),
                !Task.isCancelled, revision == projectionRevision, source == rows else { return }
            if !batch.failures.isEmpty {
                print("Forge table display hooks failed for columns: \(batch.failures.joined(separator: ", "))")
            }
            projectedSourceRows = source
            projectedValues = batch.values
        } catch {
            // Preserve raw cell values. JavaScript exceptions can contain record values.
            print("Forge table display projection failed for \(resolvedDataSourceRef).")
        }
    }

    private func projectedValue(at index: Int, column: ColumnDef) -> JSONValue? {
        guard !column.on.isEmpty, projectedValues.indices.contains(index) else { return nil }
        return projectedValues[index][columnKey(column)]
    }

    private func observeRows() async {
        guard providedRows == nil else {
            return
        }
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            return
        }
        let stream = await runtime.dataSourceCollectionUpdates(
            windowID: window.windowID,
            dataSourceRef: resolvedDataSourceRef
        )
        for await next in stream {
            guard !Task.isCancelled else { return }
            if sourceBinding != nil,
               await runtime.registeredDataSourceSnapshot(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)?.stale == true {
                continue
            }
            await MainActor.run {
                rows = next
                seedPlannerSelectionIfNeeded(next)
            }
        }
    }

    private func observeMetrics() async {
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            return
        }
        let initialMetrics = await runtime.dataSourceMetrics(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        await MainActor.run {
            metrics = initialMetrics
        }
        let stream = await runtime.dataSourceMetricsUpdates(
            windowID: window.windowID,
            dataSourceRef: resolvedDataSourceRef
        )
        for await next in stream {
            await MainActor.run {
                metrics = next
            }
        }
    }

    private func observeInput() async {
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            return
        }
        input = await runtime.dataSourceInputState(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        let stream = await runtime.dataSourceInputUpdates(
            windowID: window.windowID,
            dataSourceRef: resolvedDataSourceRef
        )
        for await next in stream {
            await MainActor.run {
                input = next
            }
        }
    }

    private func observeControl() async {
        guard providedRows == nil else {
            return
        }
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            return
        }
        let initialControl = await runtime.dataSourceControl(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        await MainActor.run {
            controlState = initialControl
        }
        let stream = await runtime.dataSourceControlUpdates(
            windowID: window.windowID,
            dataSourceRef: resolvedDataSourceRef
        )
        for await next in stream {
            await MainActor.run {
                controlState = next
            }
        }
    }

    private func observeAuthorization() async {
        guard let runtime, let window else { return }
        authorizationSnapshot = await runtime.windowMetadata(id: window.windowID)?.authorizationSnapshot ?? [:]
        let updates = await runtime.windowMetadataUpdates(id: window.windowID)
        for await metadata in updates {
            guard !Task.isCancelled else { return }
            await MainActor.run { authorizationSnapshot = metadata?.authorizationSnapshot ?? [:] }
        }
    }

    private func observeToolbarConditionContext() async {
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else { return }
        toolbarForm = await runtime.dataSourceForm(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        toolbarWindowForm = await runtime.windowFormJSONValue(windowID: window.windowID)
        toolbarSelection = await runtime.dataSourceSelectionState(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                for await next in await runtime.dataSourceFormUpdates(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef) {
                    guard !Task.isCancelled else { return }
                    await MainActor.run { toolbarForm = next }
                }
            }
            group.addTask {
                for await next in await runtime.windowFormUpdates(windowID: window.windowID) {
                    guard !Task.isCancelled else { return }
                    await MainActor.run { toolbarWindowForm = next }
                }
            }
            group.addTask {
                for await next in await runtime.dataSourceSelectionUpdates(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef) {
                    guard !Task.isCancelled else { return }
                    await MainActor.run { toolbarSelection = next }
                }
            }
        }
    }

    private var selectionTaskKey: [Data?] {
        [Data(tableTaskKey.utf8)] + selectionPredicateIdentity
    }

    private func observeTableSelectionPredicates() async {
        selectionContext = nil
        guard let runtime, let window, let column = authoredSelectionColumn,
              !resolvedDataSourceRef.isEmpty, !isPlannerTable else { return }
        let source = resolvedDataSourceRef
        let conditions = [table.selectionVisibleWhen, column.selectionDisabledWhen]
        let sources = workflowPredicateSources(conditions, source: source)
        let refs = Set(sources.keys)
        await observeWorkflowPredicateSources(runtime: runtime, windowID: window.windowID, sources: sources, observeMetadata: true) {
            let context = await runtime.tableSelectionContext(windowID: window.windowID, dataSourceRef: source, referencedDataSources: refs)
            guard !Task.isCancelled else { return }
            await MainActor.run { selectionContext = context }
        }
    }

    private func loadPaging() async {
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            paging = nil
            return
        }
        let metadata = await runtime.windowMetadata(id: window.windowID)
        await MainActor.run {
            paging = metadata?.dataSources[resolvedDataSourceRef]?.paging
            clientPaging = metadata?.dataSources[resolvedDataSourceRef]?.paginationMode?.lowercased() == "client"
            clientFiltering = metadata?.dataSources[resolvedDataSourceRef]?.filterMode?.lowercased() == "client"
            filterDefinition = metadata?.dataSources[resolvedDataSourceRef]
        }
    }

    private var presentationMode: TablePresentationMode {
        if ["phone", "mobile"].contains(runtime?.targetContext.formFactor.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? "") {
            return .regularGrid
        }
        if table.presentation?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "tabular" {
            return .regularGrid
        }
        return Self.resolvePresentationMode(
            targetContext: nil,
            horizontalSizeClass: horizontalSizeClass,
            containerKind: container.kind,
            hasProvidedRows: providedRows != nil
        )
    }

    private var filteredSortedRows: [IndexedTableRow] {
        let sorted = sortedTableRows(rows: rows, sortColumnKey: sortColumnKey, ascending: sortAscending)
        let search = clientFiltering ? table.toolbar?.items.first { $0.type?.lowercased() == "quicksearch" } : nil
        let visibleSearch = search?.properties["searchVisibleColumns"]?.boolValue == true
        let terms = visibleSearch ? searchText.uppercased().split(whereSeparator: \.isWhitespace).map(String.init) : []
        let columns = terms.isEmpty ? [] : displayColumns.filter { !["checkbox", "radio", "switch", "button", "icon"].contains($0.type?.lowercased() ?? "") }
        let extraFields = search?.properties["alwaysSearchFields"]?.arrayValue?.compactMap(\.stringValue) ?? []
        let projection = !terms.isEmpty && projectedSourceRows == rows ? projectedValues : []
        return sorted.filter { indexed in
            guard matchesSearch(indexed.row, index: indexed.originalIndex, visibleSearch: visibleSearch) else { return false }
            guard !terms.isEmpty else { return true }
            let override = projection.indices.contains(indexed.originalIndex) ? projection[indexed.originalIndex] : [:]
            return columns.contains { column in
                let value = tableSortValue(row: indexed.row, key: columnKey(column))
                let text = tableCellPresentation(value, column: column, override: override[columnKey(column)])
                if tableTextMatchesOrderedWords(text, terms: terms) { return true }
                let badges = listBadgeLabels(row: indexed.row, column: column)
                return !badges.isEmpty && tableTextMatchesOrderedWords(([text] + badges).joined(separator: " "), terms: terms)
            } || extraFields.contains { key in
                tableTextMatchesOrderedWords(NativeWidgetContract.text(tableSortValue(row: indexed.row, key: key)), terms: terms)
            }
        }
    }

    private func visiblePage(_ filteredRows: [IndexedTableRow]) -> [IndexedTableRow] {
        guard clientPaging, paging?.enabled != false else { return filteredRows }
        return clientTablePage(filteredRows, page: boundedClientPage(rowCount: filteredRows.count), size: paging?.size ?? 10)
    }

    private func boundedClientPage(rowCount: Int) -> Int {
        let size = max(1, paging?.size ?? 10)
        let pages = max(1, rowCount / size + (rowCount % size == 0 ? 0 : 1))
        return min(max(1, clientPage), pages)
    }

    private func matchesSearch(_ row: [String: JSONValue], index: Int, visibleSearch: Bool) -> Bool {
        if clientFiltering {
            for definition in appliedFields {
                guard let expected = activeFilters[definition.id] else { continue }
                let field = definition.field ?? definition.id
                let actual = row[field] ?? row.first { $0.key.caseInsensitiveCompare(field) == .orderedSame }?.value
                guard (try? ClientFilterRuntime.matches(actual, expected: expected, operation: definition.operator ?? "equal")) == true else { return false }
            }
        }
        if visibleSearch { return true }
        guard clientFiltering, !searchText.isEmpty,
              let search = table.toolbar?.items.first(where: { $0.type?.lowercased() == "quicksearch" }),
              let identifier = search.properties["field"]?.stringValue else { return true }
        let field = filterDefinition?.filterField(for: identifier) ?? identifier
        let key = row.keys.first { $0.caseInsensitiveCompare(field) == .orderedSame } ?? field
        if let column = displayColumns.first(where: { columnKey($0).caseInsensitiveCompare(field) == .orderedSame }) {
            return displayValue(projectedValue(at: index, column: column) ?? row[key], column: column)
                .localizedCaseInsensitiveContains(searchText)
        }
        return NativeWidgetContract.text(row[key]).localizedCaseInsensitiveContains(searchText)
    }

    private func metadataEmptyTableState(_ emptyState: TableEmptyStateDef) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Image(systemName: emptyState.icon == "plus" ? "plus.circle.fill" : "clock.badge.checkmark")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(Color.accentColor)
            if let kicker = emptyState.kicker, !kicker.isEmpty {
                Text(kicker.uppercased())
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
            }
            Text(emptyState.title ?? "Nothing here yet")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.primary)
            if let body = emptyState.body, !body.isEmpty {
                Text(body).font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(Array(emptyState.steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .top, spacing: 10) {
                    Text(String(step.number ?? index + 1))
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color(red: 0.15, green: 0.39, blue: 0.78))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.title ?? "Step").font(.subheadline.weight(.semibold))
                        if let body = step.body, !body.isEmpty {
                            Text(body).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(Color(red: 0.97, green: 0.98, blue: 0.99), in: RoundedRectangle(cornerRadius: 12))
            }
            if let action = emptyState.action {
                Button {
                    guard let runtime, let window else { return }
                    Task {
                        for execution in action.on where execution.event == "onClick" {
                            _ = await runtime.execute(
                                execution,
                                context: ExecutionContext(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
                            )
                        }
                    }
                } label: {
                    Label(action.label ?? "Create new", systemImage: action.icon == "plus" ? "plus" : "arrow.right")
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
    }

    private func contentTable(visibleRows: [IndexedTableRow], rowCount: Int) -> some View {
        Group {
            if clientFiltering && !searchText.isEmpty && rowCount == 0 {
                Text("No rows match your search.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 16)
            }
            switch presentationMode {
            case .compactCards:
                VStack(spacing: 8) {
                    compactCardTable(sortedRows: visibleRows)
                    paginationFooter(rowCount: rowCount)
                }
            case .regularGrid:
                VStack(spacing: 0) {
                    regularGridTable(sortedRows: visibleRows)
                    paginationFooter(rowCount: rowCount)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(Color.forgeSecondarySystemBackground)
                        .overlay(alignment: .top) { Divider() }
                }
                .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.black.opacity(0.05), lineWidth: 1).allowsHitTesting(false))
                .clipShape(RoundedRectangle(cornerRadius: 16))
            }
        }
    }

    private var tableLoadingState: some View {
        HStack(spacing: 10) {
            ProgressView()
                .controlSize(.small)
            Text("Loading table")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 18)
        .padding(.vertical, 24)
    }

    private var emptyTableState: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(tableEmptyStateTitle(dataSourceRef: resolvedDataSourceRef))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary.opacity(0.84))
            Text("Try refreshing or changing the active filters.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 18)
        .padding(.vertical, 24)
    }

    private func compactCardTable(sortedRows: [IndexedTableRow]) -> some View {
        Group {
            if forgeEmbeddedNonScrolling {
                VStack(alignment: .leading, spacing: 12) {
                    compactSortControls
                    ForEach(sortedRows) { indexed in
                        compactRowCard(row: indexed.row, rowIndex: indexed.originalIndex)
                    }
                }
            } else {
                LazyVStack(alignment: .leading, spacing: 12) {
                    compactSortControls
                    ForEach(sortedRows) { indexed in
                        compactRowCard(row: indexed.row, rowIndex: indexed.originalIndex)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func compactRowCard(row: [String: JSONValue], rowIndex: Int) -> some View {
        let content = VStack(alignment: .leading, spacing: 10) {
            if isPlannerTable {
                plannerSelectionControl(row: row, rowIndex: rowIndex)
            }
            if let primary = displayColumns.first {
                VStack(alignment: .leading, spacing: 3) {
                    Text(primary.displayLabel)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    valueLabel(row: row, column: primary, selectionRowIndex: rowIndex, fallback: primary.displayLabel, font: .headline, color: .primary)
                }
            }
            ForEach(Array(displayColumns.dropFirst()), id: \.identityKey) { column in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(column.displayLabel)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    valueLabel(row: row, column: column, selectionRowIndex: rowIndex, font: .body, color: .primary)
                        .multilineTextAlignment(.trailing)
                }
                if column.identityKey != displayColumns.last?.identityKey {
                    Divider()
                        .overlay(Color.black.opacity(0.04))
                }
            }
            if !actionColumns.isEmpty {
                HStack(spacing: 8) {
                    actionButtons(row: row, rowIndex: rowIndex, compact: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
        .background(Color.forgeSecondarySystemBackground, in: RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(isRowSelected(row, index: rowIndex) ? Color.accentColor.opacity(0.30) : Color.black.opacity(0.06), lineWidth: isRowSelected(row, index: rowIndex) ? 1.5 : 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: actionColumns.isEmpty && !authoredMultiSelection ? .combine : .contain)
        .accessibilityLabel(rowAccessibilityLabel(row: row, index: rowIndex))
        .accessibilityAddTraits(actionColumns.isEmpty && !authoredMultiSelection ? .isButton : [])

        if !isPlannerTable && !authoredMultiSelection && actionColumns.isEmpty && !rowHasInteractiveLinks(row) {
            Button {
                handleRowSelection(row: row, rowIndex: rowIndex)
            } label: {
                content
            }
            .buttonStyle(.plain)
        } else if authoredMultiSelection {
            content
        } else {
            content
                .onTapGesture {
                    handleRowSelection(row: row, rowIndex: rowIndex)
                }
        }
    }

    @ViewBuilder
    private func regularGridTable(sortedRows: [IndexedTableRow]) -> some View {
        if isPlannerTable {
            legacyRegularGridTable(sortedRows: sortedRows)
        } else {
            frozenGridTable(sortedRows: sortedRows)
        }
    }

    private func frozenGridTable(sortedRows: [IndexedTableRow]) -> some View {
        let frozen = frozenIdentityColumn
        let scrollingColumns = frozen.map { identity in
            displayColumns.filter { $0.identityKey != identity.identityKey }
        } ?? displayColumns
        let frozenWidth = frozen.map { min(190, max(Self.columnWidth(for: $0) + 20, Self.columnWidth(for: $0) * tableTextScale)) } ?? 0
        let naturalWidth = frozenWidth + scrollingColumns.reduce(0) { $0 + Self.columnWidth(for: $1) + 20 } + (actionColumns.isEmpty ? 0 : 180)
        let extraWidth = table.fillRemainingWidth == true && !scrollingColumns.isEmpty
            ? max(0, gridViewportWidth - naturalWidth) / CGFloat(scrollingColumns.count) : 0
        return HStack(alignment: .top, spacing: 0) {
            if let frozen {
                frozenColumnRows(column: frozen, width: frozenWidth, sortedRows: sortedRows)
                    .frame(width: frozenWidth)
                    .background(Color.forgeSystemBackground)
                    .overlay(alignment: .trailing) { Divider() }
                    .zIndex(1)
            }
            ScrollView(.horizontal, showsIndicators: true) {
                gridRows(sortedRows: sortedRows, columns: scrollingColumns, extraWidth: extraWidth)
            }
        }
        .background(Color.forgeSystemBackground)
        .background {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { gridViewportWidth = proxy.size.width }
                    .onChange(of: proxy.size.width) { _, width in gridViewportWidth = width }
            }
        }
    }

    private func gridRows(sortedRows: [IndexedTableRow], columns: [ColumnDef], extraWidth: CGFloat = 0) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            headerRow(columns: columns, extraWidth: extraWidth)
            Divider().overlay(Color.black.opacity(0.05))
            ForEach(Array(sortedRows.enumerated()), id: \.element.id) { displayIndex, indexed in
                dataRow(row: indexed.row, index: indexed.originalIndex, displayIndex: displayIndex, columns: columns, extraWidth: extraWidth)
                if displayIndex != sortedRows.indices.last { Divider().overlay(Color.black.opacity(0.05)) }
            }
        }
    }

    private func frozenColumnRows(column: ColumnDef, width: CGFloat, sortedRows: [IndexedTableRow]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            gridHeaderCell(column: column, width: max(44, width - 20))
            Divider().overlay(Color.black.opacity(0.05))
            ForEach(Array(sortedRows.enumerated()), id: \.element.id) { displayIndex, indexed in
                valueLabel(row: indexed.row, column: column, selectionRowIndex: indexed.originalIndex, font: .subheadline, color: .primary)
                    .frame(width: max(44, width - 20), height: gridRowHeight, alignment: .leading)
                    .padding(.horizontal, 10)
                    .background(displayIndex.isMultiple(of: 2) ? Color.clear : Color.black.opacity(0.014))
                if displayIndex != sortedRows.indices.last { Divider().overlay(Color.black.opacity(0.05)) }
            }
        }
    }

    private var frozenIdentityColumn: ColumnDef? {
        displayColumns.first
    }

    private func headerRow(columns: [ColumnDef], extraWidth: CGFloat = 0) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(columns, id: \.identityKey) { column in
                gridHeaderCell(column: column, width: Self.columnWidth(for: column) + extraWidth)
            }
            if !actionColumns.isEmpty {
                Text("Actions").font(.caption2.weight(.semibold)).foregroundStyle(.secondary).textCase(.uppercase)
                    .frame(width: 160, height: gridHeaderHeight, alignment: .trailing).padding(.horizontal, 10)
            }
        }
        .background(Color.forgeSecondarySystemBackground)
    }

    private func gridHeaderCell(column: ColumnDef, width: CGFloat) -> some View {
        let label = Text(sortedHeaderLabel(for: column, key: columnKey(column)))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
                .lineLimit(2)
                .frame(width: width, height: gridHeaderHeight, alignment: .leading)
                .padding(.horizontal, 10)
        return Group {
            if column.sortable == true {
                Button { toggleSort(columnKey: columnKey(column)) } label: { label }
                    .buttonStyle(.plain)
            } else {
                label
            }
        }
        .background(Color.forgeSecondarySystemBackground)
    }

    @ViewBuilder
    private func dataRow(row: [String: JSONValue], index: Int, displayIndex: Int, columns: [ColumnDef], extraWidth: CGFloat = 0) -> some View {
        let content = HStack(alignment: .top, spacing: 0) {
            ForEach(columns, id: \.identityKey) { column in
                valueLabel(row: row, column: column, selectionRowIndex: index, font: .subheadline, color: .primary)
                    .frame(width: Self.columnWidth(for: column) + extraWidth, height: gridRowHeight, alignment: .leading)
                    .padding(.horizontal, 10)
            }
            if !actionColumns.isEmpty {
                HStack(spacing: 6) { actionButtons(row: row, rowIndex: index, compact: false) }
                    .frame(width: 160, height: gridRowHeight, alignment: .trailing).padding(.horizontal, 10)
            }
        }
        .background(isRowSelected(row, index: index) ? Color.accentColor.opacity(0.08) : (displayIndex.isMultiple(of: 2) ? Color.clear : Color.black.opacity(0.014)))
        .contentShape(Rectangle())
        .accessibilityElement(children: actionColumns.isEmpty && !authoredMultiSelection ? .combine : .contain)
        .accessibilityLabel(rowAccessibilityLabel(row: row, index: index))

        if !isPlannerTable && !authoredMultiSelection && actionColumns.isEmpty && !rowHasInteractiveLinks(row) {
            Button { handleRowSelection(row: row, rowIndex: index) } label: { content }.buttonStyle(.plain)
        } else if authoredMultiSelection {
            content
        } else {
            content.onTapGesture { handleRowSelection(row: row, rowIndex: index) }
        }
    }

    private func legacyRegularGridTable(sortedRows: [IndexedTableRow]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                headerRow
                Divider()
                    .overlay(Color.black.opacity(0.05))
                ForEach(Array(sortedRows.enumerated()), id: \.element.id) { displayIndex, indexed in
                    dataRow(row: indexed.row, index: indexed.originalIndex, displayIndex: displayIndex)
                    if displayIndex != sortedRows.indices.last {
                        Divider()
                            .overlay(Color.black.opacity(0.05))
                    }
                }
            }
            .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(Color.black.opacity(0.05), lineWidth: 1)
            )
        }
    }

    private var headerRow: some View {
        HStack(alignment: .top, spacing: 0) {
            if isPlannerTable {
                Text("Selected")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
                    .frame(width: 96, alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
            ForEach(displayColumns, id: \.identityKey) { column in
                headerCell(column: column)
            }
            if !actionColumns.isEmpty {
                Text("Actions")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
                    .frame(width: 160, alignment: .trailing)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
        }
        .background(Color.forgeSecondarySystemBackground)
    }

    @ViewBuilder
    private func dataRow(row: [String: JSONValue], index: Int, displayIndex: Int) -> some View {
        let content = HStack(alignment: .top, spacing: 0) {
            if isPlannerTable {
                plannerSelectionControl(row: row, rowIndex: index)
                    .frame(width: 96, alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
            ForEach(displayColumns, id: \.identityKey) { column in
                valueLabel(row: row, column: column, selectionRowIndex: index, font: .subheadline, color: .primary)
                    .frame(width: Self.columnWidth(for: column), alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 10)
            }
            if !actionColumns.isEmpty {
                HStack(spacing: 6) {
                    actionButtons(row: row, rowIndex: index, compact: false)
                }
                .frame(width: 160, alignment: .trailing)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
            }
        }
        .background(
            isRowSelected(row, index: index)
                ? Color.accentColor.opacity(0.08)
                : (displayIndex.isMultiple(of: 2) ? Color.clear : Color.black.opacity(0.014))
        )
        .contentShape(Rectangle())
        .accessibilityElement(children: actionColumns.isEmpty && !authoredMultiSelection ? .combine : .contain)
        .accessibilityLabel(rowAccessibilityLabel(row: row, index: index))
        .accessibilityAddTraits(actionColumns.isEmpty && !authoredMultiSelection ? .isButton : [])

        if !isPlannerTable && !authoredMultiSelection && actionColumns.isEmpty && !rowHasInteractiveLinks(row) {
            Button {
                handleRowSelection(row: row, rowIndex: index)
            } label: {
                content
            }
            .buttonStyle(.plain)
        } else if authoredMultiSelection {
            content
        } else {
            content
                .onTapGesture {
                    handleRowSelection(row: row, rowIndex: index)
                }
        }
    }

    @ViewBuilder
    private func headerCell(column: ColumnDef) -> some View {
        let key = columnKey(column)
        let label = sortedHeaderLabel(for: column, key: key)
        if column.sortable == true, !key.isEmpty {
            Button {
                toggleSort(columnKey: key)
            } label: {
                Text(label)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
                    .frame(width: Self.columnWidth(for: column), alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
            .buttonStyle(.plain)
        } else {
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
                .frame(width: Self.columnWidth(for: column), alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
        }
    }

    private func toggleSort(columnKey: String) {
        clientPage = 1
        if sortColumnKey == columnKey {
            sortAscending.toggle()
        } else {
            sortColumnKey = columnKey
            sortAscending = true
        }
    }

    private func sortedHeaderLabel(for column: ColumnDef, key: String) -> String {
        guard column.sortable == true, !key.isEmpty, sortColumnKey == key else {
            return column.displayLabel
        }
        return "\(column.displayLabel) \(sortAscending ? "^" : "v")"
    }

    @ViewBuilder
    private func paginationFooter(rowCount: Int) -> some View {
        if let state = tablePaginationState(paging: paging,
                                            metrics: clientPaging ? ["totalCount": .number(Double(rowCount))] : metrics,
                                            input: clientPaging ? InputState(page: boundedClientPage(rowCount: rowCount)) : input) {
            HStack(spacing: 8) {
                Button {
                    setPage(1)
                } label: {
                    Image(systemName: "backward.end.fill")
                        .frame(width: 44, height: 44)
                }
                .disabled(!state.canGoPrevious)
                .accessibilityLabel("First page")

                Button {
                    setPage(max(1, state.currentPage - 1))
                } label: {
                    Image(systemName: "chevron.left")
                        .frame(width: 44, height: 44)
                }
                .disabled(!state.canGoPrevious)
                .accessibilityLabel("Previous page")

                Text(state.label)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: 44)

                Button {
                    setPage(state.currentPage + 1)
                } label: {
                    Image(systemName: "chevron.right")
                        .frame(width: 44, height: 44)
                }
                .disabled(!state.canGoNext)
                .accessibilityLabel("Next page")

                Button {
                    if let totalPages = state.totalPages {
                        setPage(totalPages)
                    }
                } label: {
                    Image(systemName: "forward.end.fill")
                        .frame(width: 44, height: 44)
                }
                .disabled(!state.canGoLast)
                .accessibilityLabel("Last page")
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 8)
            .padding(.top, 2)
        }
    }

    private func setPage(_ page: Int) {
        if clientPaging {
            let size = max(1, paging?.size ?? 10)
            clientPage = min(max(1, page), max(1, (rows.count + size - 1) / size))
            return
        }
        guard let runtime, let window, !resolvedDataSourceRef.isEmpty else {
            return
        }
        Task {
            await runtime.setDataSourcePage(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef, page: page)
        }
    }

    @ViewBuilder
    private var compactSortControls: some View {
        let columns = displayColumns.filter { ($0.sortable == true) && !columnKey($0).isEmpty }
        if !columns.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(columns, id: \.identityKey) { column in
                        let key = columnKey(column)
                        Button {
                            toggleSort(columnKey: key)
                        } label: {
                            Text(sortedHeaderLabel(for: column, key: key))
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(
                                    key == sortColumnKey ? Color.accentColor.opacity(0.14) : Color.forgeSecondarySystemBackground,
                                    in: Capsule()
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func tableToolbar(_ toolbar: ToolbarDef, filteredRows: [IndexedTableRow]) -> some View {
        HStack(spacing: 4) {
        if let filterItem = toolbar.items.first(where: { $0.id?.lowercased() == "filterlist" }),
           (table.filterSets == nil || !filterItem.on.contains(where: { $0.event == "onClick" })), hasFilterFields {
            Button {
                guard toolbarItemIsVisible(filterItem), !toolbarItemIsDisabled(filterItem) else { return }
                let sets = availableFilters
                guard !sets.isEmpty else { return }
                filterDraft = TableFilterDraft(sets: sets, values: clientFiltering ? activeFilters : input.filter,
                                               authorization: authorizationSnapshot)
            } label: {
                Image(systemName: hasAppliedFilters ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                    .frame(width: 44, height: 44)
            }.accessibilityLabel("Filter rows").disabled(toolbarItemIsDisabled(filterItem))
        }
        if clientFiltering, let search = toolbar.items.first(where: { $0.type?.lowercased() == "quicksearch" }) {
            TextField(search.properties["label"]?.stringValue ?? "Search", text: $searchText)
                .modifier(ForgeThemeInputModifier())
                .frame(maxWidth: .infinity)
                .accessibilityLabel(search.properties["label"]?.stringValue ?? "Search table")
                .disabled(toolbarItemIsDisabled(search))
                .onChange(of: searchText) { _, _ in clientPage = 1 }
        } else if let search = toolbar.items.first(where: { authoredSearchField($0) != nil }),
                  let field = authoredSearchField(search) {
            authoredQuickSearch(search, field: field)
        } else {
            Spacer(minLength: 0)
        }
        if let settings = toolbar.items.first(where: { $0.id?.lowercased() == "settings" }) {
            Menu {
                ForEach(table.columns.filter { $0.multiSelect != true && !["button", "icon"].contains($0.type?.lowercased() ?? "") }, id: \.identityKey) { column in
                    Toggle(column.displayLabel, isOn: Binding(
                        get: { !hiddenColumnKeys.contains(column.identityKey) },
                        set: { visible in
                            if visible { hiddenColumnKeys.remove(column.identityKey) }
                            else { hiddenColumnKeys.insert(column.identityKey) }
                        }
                    ))
                    .disabled(column.identityKey == firstIdentityColumnKey)
                }
                Button("Show all columns") { hiddenColumnKeys.removeAll() }
            } label: {
                Image(systemName: "slider.horizontal.3").frame(width: 44, height: 44)
            }
            .accessibilityLabel("Customize columns")
            .disabled(toolbarItemIsDisabled(settings))
        }
        if let export = toolbar.items.first(where: { $0.type?.lowercased() == "tableexport" }) {
            Button { exportingCSV = true } label: {
                Image(systemName: "square.and.arrow.up")
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Export CSV")
            .disabled(toolbarItemIsDisabled(export))
        }
        if !(rows.isEmpty && table.emptyState != nil), !tableToolbarHasRefreshAction,
           tableRefreshControlVisible(dataSourceRef: resolvedDataSourceRef, usesProvidedRows: providedRows != nil) {
            tableRefreshControl
        }
        }
        .font(.subheadline)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(toolbar.items.filter { $0.type?.lowercased() == "select" && $0.scope?.lowercased() == "windowform" }) { item in
                    TableWindowFormSelector(item: item, runtime: runtime, window: window, dataSourceRef: resolvedDataSourceRef,
                                            externallyDisabled: toolbarItemIsDisabled(item), sourceBinding: sourceBinding)
                }
                ForEach(toolbar.items.filter(tableToolbarActionItem)) { item in
                    if item.hasMenuItems {
                        ToolbarActionMenu(item: item, runtime: runtime, context: window.map {
                            ExecutionContext(windowID: $0.windowID, dataSourceRef: resolvedDataSourceRef)
                        }, windowForm: toolbarWindowForm, state: [.object(toolbarForm), .object(authorizationSnapshot),
                            .number(Double(selectedRowIndex ?? -1)),
                            .array(toolbarSelection.selection.map(JSONValue.object))], matches: toolbarMenuCondition, symbol: tableToolbarSymbol, selection: toolbarSelection)
                    } else {
                        TableToolbarActionButton(
                            item: item,
                            runtime: runtime,
                            context: window.map {
                                ExecutionContext(windowID: $0.windowID, dataSourceRef: container.dataSourceRef ?? "")
                            },
                            stateKey: selectedRowIndex.map(String.init) ?? "none",
                            externallyDisabled: toolbarItemIsDisabled(item),
                            actionArguments: {
                                item.properties["includeFilteredRows"]?.boolValue == true
                                    ? ["filteredRows": .array(filteredRows.map { .object($0.row) })] : [:]
                            }
                        )
                    }
                }
            }
        }
    }

    private func authoredSearchField(_ item: ToolbarItemDef) -> String? {
        guard runtime != nil, window != nil, !resolvedDataSourceRef.isEmpty, !clientFiltering,
              item.type?.lowercased() == "quicksearch", toolbarItemIsVisible(item),
              item.scope?.lowercased() == "windowform" || filterDefinition != nil,
              item.on.contains(where: { $0.event == "onChange" }) else { return nil }
        let field = (item.dataField ?? item.properties["field"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return field.isEmpty ? nil : field
    }

    private func authoredQuickSearch(_ item: ToolbarItemDef, field: String) -> some View {
        let values = item.scope?.lowercased() == "windowform" ? toolbarWindowForm : input.filter
        let committed = values[field]?.stringValue ?? ""
        let label = item.properties["label"]?.stringValue ?? "Search"
        return TextField(item.properties["placeholder"]?.stringValue ?? label, text: $authoredSearchDraft)
            .modifier(ForgeThemeInputModifier())
            .frame(maxWidth: .infinity)
            .accessibilityLabel(item.ariaLabel ?? label)
            .disabled(controlState.inactive || toolbarItemIsDisabled(item))
            .focused($authoredSearchFocused)
            .onSubmit { submitAuthoredSearch(item, committed: committed) }
            .onChange(of: authoredSearchFocused) { _, focused in
                if !focused { submitAuthoredSearch(item, committed: committed) }
            }
            .onChange(of: authoredSearchDraft) { _, _ in
                if item.properties["requestTrigger"]?.stringValue == "change" {
                    submitAuthoredSearch(item, committed: committed)
                }
            }
            .onChange(of: committed, initial: true) { _, value in
                if authoredSearchSubmission == nil || authoredSearchSubmission == value {
                    authoredSearchDraft = value
                    authoredSearchSubmission = nil
                }
            }
    }

    private func submitAuthoredSearch(_ item: ToolbarItemDef, committed: String) {
        let next = authoredSearchDraft
        guard next != (authoredSearchSubmission ?? committed), !controlState.inactive,
              let field = authoredSearchField(item), !toolbarItemIsDisabled(item), let runtime, let window else { return }
        authoredSearchSubmission = next
        let context = ExecutionContext(windowID: window.windowID, dataSourceRef: resolvedDataSourceRef)
        Task {
            await item.commitTableSearch(next, field: field, runtime: runtime, context: context)
            if authoredSearchSubmission == next { authoredSearchSubmission = nil }
        }
    }

    private var tableToolbarHasRefreshAction: Bool {
        table.toolbar?.items.contains { item in
            item.id?.lowercased() == "refresh" && item.on.contains { $0.event == "onClick" }
        } == true
    }

    private func visiblePageCSV(_ visibleRows: [IndexedTableRow]) -> String {
        let header = displayColumns.map { plannerCSVCell($0.displayLabel) }.joined(separator: ",")
        let records = visibleRows.map { indexed in
            displayColumns.map { column in
                plannerCSVCell(displayValue(projectedValue(at: indexed.originalIndex, column: column) ?? indexed.row[columnKey(column)], column: column))
            }.joined(separator: ",")
        }
        return ([header] + records).joined(separator: "\r\n")
    }

    private func tableToolbarActionItem(_ item: ToolbarItemDef) -> Bool {
        let id = item.id?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        guard !["pagination", "quickfilter", "quickfilterinputs"].contains(id) else { return false }
        return item.hasMenuItems || item.on.contains { $0.event == "onClick" }
    }

    private func toolbarMenuCondition(_ condition: DashboardConditionDef?) -> Bool {
        guard let condition else { return true }
        return DashboardRuntime.evaluateDashboardCondition(
            condition,
            metrics: metrics.mapValues(tableConditionAnyValue),
            filters: input.filter.mapValues(tableConditionAnyValue),
            form: toolbarForm.mapValues(tableConditionAnyValue),
            windowForm: toolbarWindowForm.mapValues(tableConditionAnyValue),
            collection: rows.map { $0.mapValues(tableConditionAnyValue) },
            selectionValues: tableSelectionConditionValues(toolbarSelection),
            authorization: authorizationSnapshot.mapValues(tableConditionAnyValue)
        )
    }

    private func tableToolbarConditionAllows(_ visible: DashboardConditionDef?, _ hidden: DashboardConditionDef?) -> Bool {
        toolbarMenuCondition(visible) && !(hidden.map(toolbarMenuCondition) ?? false)
    }

    private var hasAppliedFilters: Bool {
        if clientFiltering { return !activeFilters.isEmpty }
        return table.filterSets?.contains { set in
            set.template?.contains { input.filter[$0.id] != nil } == true
        } == true
    }

    private var hasFilterFields: Bool {
        guard let sets = table.filterSets else {
            return clientFiltering && filterDefinition?.selectedFilterFields.isEmpty == false
        }
        return sets.contains { set in
            tableToolbarConditionAllows(set.visibleWhen, set.hiddenWhen) &&
            set.template?.contains { tableToolbarConditionAllows($0.visibleWhen, $0.hiddenWhen) } == true
        }
    }

    private var availableFilters: [TableFilterSetDef] {
        guard let sets = table.filterSets else {
            guard clientFiltering, let fields = filterDefinition?.selectedFilterFields, !fields.isEmpty else { return [] }
            return [.legacy(fields)]
        }
        return sets.compactMap { definition in
            guard tableToolbarConditionAllows(definition.visibleWhen, definition.hiddenWhen) else { return nil }
            var set = definition
            set.template = definition.template?.compactMap { field in
                guard tableToolbarConditionAllows(field.visibleWhen, field.hiddenWhen) else { return nil }
                guard let options = field.options, !options.isEmpty else { return field }
                var result = field
                result.options = NativeWidgetContract.visibleOptions(options, evaluate: toolbarMenuCondition)
                return result.options?.isEmpty == false ? result : nil
            }
            return set.template?.isEmpty == false ? set : nil
        }
    }

    private func toolbarItemIsVisible(_ item: ToolbarItemDef) -> Bool {
        toolbarMenuCondition(item.visibleWhen)
    }

    private func toolbarItemIsDisabled(_ item: ToolbarItemDef) -> Bool {
        item.disabled == true || item.enabled == false ||
            (item.disabledWhen.map { toolbarMenuCondition($0) } ?? false)
    }

    @ViewBuilder
    private func actionButtons(row: [String: JSONValue], rowIndex: Int, compact: Bool) -> some View {
        ForEach(Array(actionColumns.enumerated()), id: \.element.identityKey) { _, column in
            if compact {
                Button {
                    executeRowAction(column: column, row: row, rowIndex: rowIndex)
                } label: {
                    rowActionLabel(column)
                }
                .buttonStyle(BorderedProminentButtonStyle())
                .controlSize(.small)
            } else {
                Button {
                    executeRowAction(column: column, row: row, rowIndex: rowIndex)
                } label: {
                    rowActionLabel(column)
                }
                .buttonStyle(BorderedButtonStyle())
                .controlSize(.small)
            }
        }
    }

    private var displayColumns: [ColumnDef] {
        table.columns.filter { column in
            let type = (column.type ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if column.multiSelect == true && !isPlannerTable {
                return authoredMultiSelection && selectionPresentationVisible
            }
            return type != "button" && type != "icon" && !hiddenColumnKeys.contains(column.identityKey)
        }
    }

    @ViewBuilder
    private func rowActionLabel(_ column: ColumnDef) -> some View {
        if column.icon == "star-empty" || column.icon == "star" {
            Image(systemName: column.icon == "star-empty" ? "star" : "star.fill")
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel(column.label ?? "Toggle favorite")
        } else {
            Text(actionLabel(for: column)).frame(minHeight: 44)
        }
    }

    private var firstIdentityColumnKey: String? {
        table.columns.first { !["button", "icon"].contains($0.type?.lowercased() ?? "") }?.identityKey
    }

    private var actionColumns: [ColumnDef] {
        table.columns.filter { column in
            let type = (column.type ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return (type == "button" || type == "icon") && !column.on.isEmpty
        }
    }

    @ViewBuilder
    private func plannerSelectionControl(row: [String: JSONValue], rowIndex: Int) -> some View {
        let disabled = plannerTableRowDisabled(row, disabledField: plannerDisabledField)
        let selected = plannerSelectedRowIndexes.contains(rowIndex)
        Button {
            togglePlannerRow(rowIndex: rowIndex)
        } label: {
            Label(
                selected ? "Selected" : "Not selected",
                systemImage: selected ? "checkmark.square.fill" : "square"
            )
            .font(.caption.weight(.semibold))
            .foregroundStyle(disabled ? Color.secondary : (selected ? Color.accentColor : Color.primary))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.55 : 1)
        .accessibilityLabel(selected ? "Selected row" : "Unselected row")
    }

    private func seedPlannerSelectionIfNeeded(_ rows: [[String: JSONValue]]) {
        guard isPlannerTable else { return }
        if plannerSelectionTouched {
            plannerSelectedRowIndexes = plannerSelectedRowIndexes.filter { $0 >= 0 && $0 < rows.count }
            return
        }
        plannerSelectedRowIndexes = plannerTableDefaultSelectedIndexes(
            rows: rows,
            selectionField: plannerSelectionField,
            disabledField: plannerDisabledField
        )
    }

    private func togglePlannerRow(rowIndex: Int) {
        guard rows.indices.contains(rowIndex) else { return }
        guard !plannerTableRowDisabled(rows[rowIndex], disabledField: plannerDisabledField) else { return }
        plannerSelectionTouched = true
        if plannerSelectedRowIndexes.contains(rowIndex) {
            plannerSelectedRowIndexes.remove(rowIndex)
        } else {
            plannerSelectedRowIndexes.insert(rowIndex)
        }
        plannerSubmitState = .idle
        publishPlannerSelection(rowIndex: rowIndex)
    }

    private func publishPlannerSelection(rowIndex: Int = -1) {
        guard let runtime, let window, let dataSourceRef = container.dataSourceRef, !dataSourceRef.isEmpty else {
            return
        }
        let selectedRows = plannerTableRowsWithSelection(
            rows: rows,
            selectedRowIndexes: plannerSelectedRowIndexes,
            selectionField: plannerSelectionField
        ).enumerated().compactMap { index, row in
            plannerSelectedRowIndexes.contains(index) ? row : nil
        }
        Task {
            await runtime.setDataSourceSelectionState(
                windowID: window.windowID,
                dataSourceRef: dataSourceRef,
                selection: SelectionState(selection: selectedRows, rowIndex: rowIndex)
            )
        }
    }

    private func submitPlannerTable() {
        guard let runtime, let window else { return }
        let dataSourceRef = container.dataSourceRef ?? ""
        let payload = plannerTableCallbackPayload(
            table: table,
            dataSourceRef: dataSourceRef,
            rows: rows,
            selectedRowIndexes: plannerSelectedRowIndexes
        )
        let csv = plannerTableCSV(
            columns: displayColumns,
            rows: plannerTableRowsWithSelection(
                rows: rows,
                selectedRowIndexes: plannerSelectedRowIndexes,
                selectionField: plannerSelectionField
            ),
            selectionField: plannerSelectionField
        )
        plannerSubmitState = .submitting
        guard let execution = plannerSubmitExecution else {
            plannerSubmitState = table.callback == nil ? .failure("No submit action configured.") : .success
            return
        }
        Task {
            guard await runtime.canExecute(execution) else {
                await MainActor.run {
                    plannerSubmitState = .failure("No submit handler configured.")
                }
                return
            }
            _ = await runtime.execute(
                execution,
                context: ExecutionContext(windowID: window.windowID, dataSourceRef: dataSourceRef),
                args: [
                    "payload": .object(payload),
                    "callback": payload["callback"] ?? .null,
                    "selectedRows": payload["selectedRows"] ?? .array([]),
                    "unselectedRows": payload["unselectedRows"] ?? .array([]),
                    "disabledRows": payload["disabledRows"] ?? .array([]),
                    "selectionField": payload["selectionField"] ?? .string(plannerSelectionField),
                    "csv": .string(csv)
                ]
            )
            await MainActor.run {
                plannerSubmitState = .success
            }
        }
    }

    private func columnKey(_ column: ColumnDef) -> String {
        column.id ?? column.name ?? column.key ?? column.label ?? ""
    }

    private var authoredMultiSelection: Bool {
        !isPlannerTable && authoredSelectionColumn != nil
            && selectionContext?.mode == "multi"
    }

    private var selectionPresentationVisible: Bool {
        table.selectionEnabled != false && selectionConditionAllows(table.selectionVisibleWhen)
    }

    private func selectionConditionAllows(_ condition: DashboardConditionDef?, row: [String: JSONValue]? = nil) -> Bool {
        guard let condition else { return true }
        return selectionContext?.allows(condition, row) ?? false
    }

    private func canSelect(_ row: [String: JSONValue]) -> Bool {
        selectionPresentationVisible
            && dataSourceSelectionIdentity(row, uniqueKey: selectionContext?.uniqueKey ?? []) != nil
            && (authoredSelectionColumn?.selectionDisabledWhen.map {
                selectionContext?.allows($0, row) == false
            } ?? true)
    }

    private func isRowSelected(_ row: [String: JSONValue], index: Int) -> Bool {
        guard authoredMultiSelection else { return selectedRowIndex == index }
        let key = selectionContext?.uniqueKey ?? []
        guard let identity = dataSourceSelectionIdentity(row, uniqueKey: key) else { return false }
        return toolbarSelection.selection.contains { dataSourceSelectionIdentity($0, uniqueKey: key) == identity }
    }

    private func multiSelectionControl(row: [String: JSONValue], index: Int) -> some View {
        let selected = isRowSelected(row, index: index)
        return Button {
            handleRowSelection(row: row, rowIndex: index)
        } label: {
            Image(systemName: selected ? "checkmark.square.fill" : "square")
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canSelect(row))
        .accessibilityLabel("Select row, \(rowAccessibilityLabel(row: row, index: index))")
        .accessibilityValue(selected ? "Selected" : "Not selected")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func handleRowSelection(row: [String: JSONValue], rowIndex: Int) {
        if isPlannerTable {
            togglePlannerRow(rowIndex: rowIndex)
            return
        }
        if authoredMultiSelection {
            guard canSelect(row), let runtime, let window, !resolvedDataSourceRef.isEmpty else { return }
            Task {
                await runtime.toggleDataSourceMultiSelection(
                    windowID: window.windowID, dataSourceRef: resolvedDataSourceRef, row: row, rowIndex: rowIndex
                )
            }
            return
        }
        guard authoredSelectionColumn == nil || (selectionContext != nil && selectionPresentationVisible) else { return }
        let nextSelectedRowIndex = selectedRowIndex == rowIndex ? nil : rowIndex
        guard let runtime, let window, let dataSourceRef = container.dataSourceRef, !dataSourceRef.isEmpty else {
            selectedRowIndex = nextSelectedRowIndex
            return
        }
        Task {
            _ = await runtime.execute(
                ExecutionDef(action: "dataSource.toggleSelection"),
                context: ExecutionContext(windowID: window.windowID, dataSourceRef: dataSourceRef),
                args: [
                    "row": .object(row),
                    "rowIndex": .number(Double(rowIndex))
                ]
            )
            await MainActor.run {
                selectedRowIndex = nextSelectedRowIndex
            }
        }
    }

    private func executeRowAction(column: ColumnDef, row: [String: JSONValue], rowIndex: Int) {
        guard let runtime, let window else { return }
        guard let execution = column.on.first else { return }
        Task {
            _ = await runtime.execute(
                execution,
                context: ExecutionContext(windowID: window.windowID, dataSourceRef: container.dataSourceRef ?? ""),
                args: [
                    "row": .object(row),
                    "rowIndex": .number(Double(rowIndex))
                ]
            )
        }
    }

    private func actionLabel(for column: ColumnDef) -> String {
        if let label = column.label, !label.isEmpty { return label }
        if let icon = column.icon, !icon.isEmpty { return icon }
        if let id = column.id, !id.isEmpty { return id }
        if let name = column.name, !name.isEmpty { return name }
        return "Action"
    }

    private func rowAccessibilityLabel(row: [String: JSONValue], index: Int) -> String {
        tableRowAccessibilityLabel(columns: displayColumns.filter { $0.multiSelect != true }, row: row) { presentedCellText(row: row, index: index, column: $0) }
    }

    private func presentedCellText(row: [String: JSONValue], index: Int?, column: ColumnDef, fallback: String? = nil) -> String {
        let key = columnKey(column)
        let override = index.flatMap { projectedValue(at: $0, column: column) }
        return tableCellPresentation(row[key], column: column, override: override, fallback: fallback)
    }

    private func rowHasInteractiveLinks(_ row: [String: JSONValue]) -> Bool {
        displayColumns.contains { resolvedLinkTarget(for: $0, row: row) != nil }
    }

    private func displayValue(_ value: JSONValue?, column: ColumnDef? = nil, fallback: String? = nil) -> String {
        if let value {
            if let format = column?.format?.trimmingCharacters(in: .whitespacesAndNewlines),
               !format.isEmpty {
                return DashboardRuntime.formatDashboardValue(value.anyValueValue, format: format)
            }
            return value.displayString
        }
        if let emptyText = column?.emptyText?.trimmingCharacters(in: .whitespacesAndNewlines),
           !emptyText.isEmpty {
            return emptyText
        }
        if let fallback, !fallback.isEmpty {
            return fallback
        }
        return "—"
    }

    @ViewBuilder
    private func valueLabel(row: [String: JSONValue], column: ColumnDef, selectionRowIndex: Int? = nil, fallback: String? = nil, font: Font, color: Color) -> some View {
        let text = presentedCellText(row: row, index: selectionRowIndex, column: column, fallback: fallback)
        let badges = listBadgeLabels(row: row, column: column)
        if authoredMultiSelection, column.multiSelect == true, let selectionRowIndex {
            multiSelectionControl(row: row, index: selectionRowIndex)
        } else if badges.isEmpty {
            cellLabel(text, row: row, column: column, font: font, color: color)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                cellLabel(text, row: row, column: column, font: font, color: color)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 4) { cellBadges(badges) }.fixedSize(horizontal: true, vertical: false)
                    VStack(alignment: .leading, spacing: 4) { cellBadges(badges) }
                }
            }
        }
    }

    private func listBadgeLabels(row: [String: JSONValue], column: ColumnDef) -> [String] {
        column.listBadgeLabels(row: row) { condition in
            workflowConditionAllows(condition, row: row, form: toolbarForm, metrics: metrics,
                                    windowForm: toolbarWindowForm, collection: rows, authorization: authorizationSnapshot)
        }
    }

    private func cellBadges(_ labels: [String]) -> some View {
        ForEach(labels.indices, id: \.self) { index in
            Text(labels[index])
                .font(.caption2.weight(.medium))
                .foregroundStyle(.primary)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Color.secondary.opacity(0.12), in: Capsule())
        }
    }

    @ViewBuilder
    private func cellLabel(_ text: String, row: [String: JSONValue], column: ColumnDef, font: Font, color: Color) -> some View {
        if let fraction = dataBarFraction(row: row, column: column) {
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 9)
                    .fill(Color.secondary.opacity(0.06))
                GeometryReader { proxy in
                    RoundedRectangle(cornerRadius: 9)
                        .fill(dataBarGradient(column: column))
                        .frame(width: max(3, proxy.size.width * fraction))
                }
                Text(text)
                    .font(font.weight(.semibold))
                    .foregroundStyle(color)
                    .lineLimit(1)
                    .padding(.horizontal, 8)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 30)
            .accessibilityLabel(text)
        } else if let resolved = resolvedLinkTarget(for: column, row: row) {
            switch resolved {
            case .external(let destination):
                Link(text, destination: destination)
                    .font(font)
                    .foregroundStyle(.tint)
                    .lineLimit(2)
            case .dialog(let id, let parameters, let awaitResult):
                Button {
                    guard let runtime, let window else { return }
                    Task {
                        _ = await runtime.activateTableDialog(windowID: window.windowID, source: resolvedDataSourceRef,
                            container: container, row: row, dialogID: id, parameters: parameters, awaitResult: awaitResult)
                    }
                } label: {
                    Text(text).font(font).foregroundStyle(.tint).lineLimit(2)
                }
                .buttonStyle(.plain)
            case .window(let link):
                Button {
                    Task {
                        await openWindowLink(link)
                    }
                } label: {
                    Text(text)
                        .font(font)
                        .foregroundStyle(.tint)
                        .lineLimit(2)
                }
                .buttonStyle(.plain)
            }
        } else {
            Text(text)
                .font(font)
                .foregroundStyle(color)
                .lineLimit(2)
        }
    }

    private func dataBarFraction(row: [String: JSONValue], column: ColumnDef) -> CGFloat? {
        guard let visual = column.cellVisual?.objectValue,
              visual["kind"]?.stringValue?.lowercased() == "databar" else {
            return nil
        }
        let valueField = visual["valueField"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = valueField?.isEmpty == false ? valueField! : columnKey(column)
        guard let value = tableNumericValue(row[key]) else { return nil }
        let maximum = rows.compactMap { tableNumericValue($0[key]).map(abs) }.max() ?? 0
        guard maximum > 0 else { return 0 }
        return CGFloat(min(1, max(0, abs(value) / maximum)))
    }

    private func dataBarGradient(column: ColumnDef) -> LinearGradient {
        let palette = column.cellVisual?.objectValue?["palette"]?.arrayValue?
            .compactMap(\.stringValue)
            .compactMap(tableColor) ?? []
        let colors = palette.isEmpty
            ? [Color.blue.opacity(0.18), Color.blue.opacity(0.82)]
            : palette
        return LinearGradient(colors: colors, startPoint: .leading, endPoint: .trailing)
    }

    private func resolvedLinkTarget(for column: ColumnDef, row: [String: JSONValue]) -> ResolvedLinkTarget? {
        resolveColumnLinkTargetFromContext(
            column: column,
            context: LinkResolutionContext(
                row: row,
                value: row[columnKey(column)], form: toolbarForm, metrics: metrics, windowForm: toolbarWindowForm
            )
        )
    }

    private func openWindowLink(_ link: WindowLinkTarget) async {
        guard let runtime, let window else {
            return
        }
        let state = await openResolvedWindowLink(runtime: runtime, window: window, link: link)
        await MainActor.run {
            NotificationCenter.default.post(
                name: hostedWorkspaceDidOpenNotification,
                object: nil,
                userInfo: ["state": state]
            )
        }
    }

}

private struct TableToolbarActionButton: View {
    let item: ToolbarItemDef
    let runtime: ForgeRuntime?
    let context: ExecutionContext?
    let stateKey: String
    let externallyDisabled: Bool
    let actionArguments: () -> [String: JSONValue]

    @State private var isVisible: Bool

    init(item: ToolbarItemDef, runtime: ForgeRuntime?, context: ExecutionContext?, stateKey: String, externallyDisabled: Bool = false, actionArguments: @escaping () -> [String: JSONValue] = { [:] }) {
        self.item = item
        self.runtime = runtime
        self.context = context
        self.stateKey = stateKey
        self.externallyDisabled = externallyDisabled
        self.actionArguments = actionArguments
        _isVisible = State(initialValue: !item.on.contains { $0.event == "onVisible" })
    }

    var body: some View {
        ZStack {
            if isVisible {
                Button {
                    guard let runtime, !externallyDisabled else { return }
                    let arguments = actionArguments()
                    Task {
                        for execution in item.on where execution.event == "onClick" {
                            _ = await runtime.execute(execution, context: context, args: arguments)
                        }
                    }
                } label: {
                    if let label = item.label?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
                        Label(label, systemImage: tableToolbarSymbol(item.icon))
                    } else {
                        Image(systemName: tableToolbarSymbol(item.icon))
                            .font(.system(size: 16, weight: .semibold))
                            .frame(width: 38, height: 38)
                            .background(tableToolbarBackground(item), in: Circle())
                            .foregroundStyle(tableToolbarForeground(item))
                            .overlay(
                                Circle().stroke(tableToolbarBorder(item), lineWidth: 1)
                            )
                    }
                }
                .buttonStyle(.plain)
                .disabled(externallyDisabled || item.disabled == true || item.enabled == false)
                .accessibilityLabel(item.ariaLabel ?? item.tooltip ?? item.label ?? item.id ?? "Action")
            } else {
                Color.clear.frame(width: 0, height: 0)
            }
        }
        .task(id: stateKey) {
            let conditions = item.on.filter { $0.event == "onVisible" }
            guard !conditions.isEmpty, let runtime else {
                isVisible = true
                return
            }
            var visible = true
            for execution in conditions {
                if case .bool(let value)? = await runtime.execute(execution, context: context) {
                    visible = visible && value
                }
            }
            isVisible = visible
        }
    }
}

private func tableConditionAnyValue(_ value: JSONValue) -> Any {
    switch value {
    case .null: return NSNull()
    case .bool(let value): return value
    case .number(let value): return value
    case .string(let value): return value
    case .array(let values): return values.map(tableConditionAnyValue)
    case .object(let values): return values.mapValues(tableConditionAnyValue)
    }
}

private func tableSelectionConditionValues(_ selection: SelectionState) -> [String: Any] {
    var values: [String: Any] = [
        "selection": selection.selection.map { $0.mapValues(tableConditionAnyValue) },
        "rowIndex": selection.rowIndex
    ]
    if let selected = selection.selected {
        values["selected"] = selected.mapValues(tableConditionAnyValue)
    }
    return values
}

func tableToolbarSymbol(_ icon: String?) -> String {
    switch icon?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "floppy-disk", "save": return "tray.and.arrow.down.fill"
    case "arrow-left", "back": return "chevron.left"
    case "plus", "add", "new-object": return "plus"
    case "refresh": return "arrow.clockwise"
    case "history", "time": return "clock.arrow.circlepath"
    case "edit": return "pencil"
    case "play", "run": return "play.fill"
    case "trash", "delete": return "trash"
    case "pdf", "document-pdf": return "doc.richtext"
    default: return "circle"
    }
}

private func tableToolbarForeground(_ item: ToolbarItemDef) -> Color {
    item.style["color"]?.stringValue.flatMap(tableColor) ?? .accentColor
}

private func tableToolbarBackground(_ item: ToolbarItemDef) -> Color {
    item.style["backgroundColor"]?.stringValue.flatMap(tableColor) ?? tableToolbarForeground(item).opacity(0.12)
}

private func tableToolbarBorder(_ item: ToolbarItemDef) -> Color {
    item.style["borderColor"]?.stringValue.flatMap(tableColor) ?? tableToolbarForeground(item).opacity(0.18)
}

extension TableRenderer {
    static func resolvePresentationMode(
        targetContext: ForgeTargetContext?,
        horizontalSizeClass: UserInterfaceSizeClass?,
        containerKind: String? = nil,
        hasProvidedRows: Bool = false
    ) -> TablePresentationMode {
        if hasProvidedRows,
           containerKind?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "dashboard.table" {
            return .regularGrid
        }
        if let formFactor = targetContext?.formFactor.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !formFactor.isEmpty {
            if formFactor == "tablet" || formFactor == "desktop" {
                return .regularGrid
            }
            return .compactCards
        }
        if horizontalSizeClass == .regular {
            return .regularGrid
        }
        return .compactCards
    }

    static func columnWidth(for column: ColumnDef) -> CGFloat {
        if let explicit = column.width, explicit > 0 {
            return CGFloat(explicit)
        }
        let base = max(120, min(260, column.displayLabel.count * 11))
        return CGFloat(base)
    }
}

private func tableNumericValue(_ value: JSONValue?) -> Double? {
    switch value {
    case .number(let number):
        return number
    case .string(let text):
        return Double(text.trimmingCharacters(in: .whitespacesAndNewlines))
    default:
        return nil
    }
}

private func tableColor(_ rawValue: String) -> Color? {
    var value = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.hasPrefix("#") { value.removeFirst() }
    guard value.count == 6, let integer = UInt64(value, radix: 16) else { return nil }
    return Color(
        red: Double((integer >> 16) & 0xff) / 255,
        green: Double((integer >> 8) & 0xff) / 255,
        blue: Double(integer & 0xff) / 255
    )
}

enum TablePresentationMode: Equatable {
    case compactCards
    case regularGrid
}

enum PlannerSubmitState: Equatable {
    case idle
    case submitting
    case success
    case failure(String)

    var feedbackStatus: PlannerTableSubmitStatus {
        switch self {
        case .idle:
            return .idle
        case .submitting:
            return .submitting
        case .success:
            return .submitted
        case .failure:
            return .failure
        }
    }

    var failureMessage: String? {
        if case .failure(let message) = self {
            return message
        }
        return nil
    }
}

enum PlannerTableSubmitStatus: Equatable {
    case idle
    case submitting
    case submitted
    case failure
}

struct PlannerTableSubmitFeedback: Equatable {
    let buttonLabel: String
    let systemImage: String
    let message: String?
    let busy: Bool

    var messageColor: Color {
        switch self {
        case let feedback where feedback.busy:
            return .secondary
        case let feedback where feedback.buttonLabel == "Submitted":
            return .green
        case let feedback where feedback.buttonLabel == "Retry":
            return .red
        default:
            return .secondary
        }
    }
}

func clientTablePage<T>(_ rows: [T], page: Int, size: Int) -> [T] {
    let size = max(1, size)
    let lastPage = max(1, rows.count / size + (rows.count % size == 0 ? 0 : 1))
    let offset = (min(max(1, page), lastPage) - 1) * size
    return Array(rows.dropFirst(offset).prefix(size))
}

struct TablePaginationState: Equatable {
    let currentPage: Int
    let totalPages: Int?
    let totalCount: Int?
    let hasMore: Bool

    var canGoPrevious: Bool { currentPage > 1 }
    var canGoNext: Bool { totalPages.map { currentPage < $0 } ?? hasMore }
    var canGoLast: Bool { totalPages.map { currentPage < $0 } ?? false }

    var label: String {
        var text = totalPages.map { "Page \(currentPage) of \($0)" } ?? "Page \(currentPage)"
        if let totalCount {
            text += " (\(totalCount))"
        }
        return text
    }
}

func tablePaginationState(
    paging: DataSourcePagingDef?,
    metrics: [String: JSONValue],
    input: InputState
) -> TablePaginationState? {
    let enabledByPaging = paging?.enabled == true || (paging?.size ?? 0) > 0
    let totalCount = nonNegativeInt(metrics["totalCount"])
    let inferredPageCount: Int? = {
        guard let totalCount, let size = paging?.size, size > 0 else { return nil }
        return max(1, totalCount / size + (totalCount % size == 0 ? 0 : 1))
    }()
    let pageCount = positiveInt(metrics["pageCount"]) ?? inferredPageCount
    let hasMore = boolValue(metrics["hasMore"]) ?? false
    guard enabledByPaging || pageCount != nil || hasMore || totalCount != nil else {
        return nil
    }
    let currentPage = max(1, input.page ?? positiveInt(metrics["page"]) ?? 1)
    return TablePaginationState(
        currentPage: currentPage,
        totalPages: pageCount,
        totalCount: totalCount,
        hasMore: hasMore
    )
}

func tableRefreshControlVisible(dataSourceRef: String, usesProvidedRows: Bool) -> Bool {
    !usesProvidedRows && !dataSourceRef.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
}

func tableEmptyStateTitle(dataSourceRef: String) -> String {
    let subject = dataSourceRef
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: "_", with: " ")
        .replacingOccurrences(of: "-", with: " ")
        .lowercased()
    return "No \(subject.isEmpty ? "rows" : subject) available"
}

struct TableRefreshFeedback: Equatable {
    let busy: Bool
    let message: String?
}

func tableRefreshFeedback(control: ControlState, isRefreshing: Bool) -> TableRefreshFeedback {
    TableRefreshFeedback(
        busy: isRefreshing || control.loading,
        message: control.error?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank
    )
}

func tableRowAccessibilityLabel(
    columns: [ColumnDef],
    row: [String: JSONValue],
    limit: Int = 3,
    display: ((ColumnDef) -> String)? = nil
) -> String {
    columns
        .prefix(max(limit, 0))
        .map { column in
            let key = tableAccessibilityColumnKey(column)
            let value = display?(column) ?? tableCellPresentation(row[key], column: column)
            return "\(column.displayLabel) \(value)"
        }
        .joined(separator: ", ")
}

private func tableAccessibilityColumnKey(_ column: ColumnDef) -> String {
    column.id ?? column.name ?? column.key ?? column.label ?? ""
}

func tableCellPresentation(_ source: JSONValue?, column: ColumnDef, override: JSONValue? = nil, fallback: String? = nil) -> String {
    if override == nil, let mapped = mappedPresentationValue(source, in: column.valueMap) { return mapped.displayString }
    let value = override ?? source
    if let empty = column.emptyText, value == nil || value == .null || value == .string("") { return empty }
    if let value {
        if let format = column.format?.trimmingCharacters(in: .whitespacesAndNewlines),
           !format.isEmpty {
            return DashboardRuntime.formatDashboardValue(value.anyValueValue, format: format)
        }
        return value.displayString
    }
    if let emptyText = column.emptyText?.trimmingCharacters(in: .whitespacesAndNewlines),
       !emptyText.isEmpty {
        return emptyText
    }
    return fallback?.nilIfBlank ?? "—"
}

private func positiveInt(_ value: JSONValue?) -> Int? {
    guard let int = nonNegativeInt(value), int > 0 else {
        return nil
    }
    return int
}

private func nonNegativeInt(_ value: JSONValue?) -> Int? {
    switch value {
    case .number(let number):
        let int = Int(number)
        return int >= 0 ? int : nil
    case .string(let string):
        guard let int = Int(string.trimmingCharacters(in: .whitespacesAndNewlines)), int >= 0 else {
            return nil
        }
        return int
    default:
        return nil
    }
}

private func boolValue(_ value: JSONValue?) -> Bool? {
    switch value {
    case .bool(let bool):
        return bool
    case .number(let number):
        return number != 0
    case .string(let string):
        let normalized = string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if ["true", "yes", "1"].contains(normalized) {
            return true
        }
        if ["false", "no", "0"].contains(normalized) {
            return false
        }
        return nil
    default:
        return nil
    }
}

struct IndexedTableRow: Identifiable, Equatable {
    let originalIndex: Int
    let row: [String: JSONValue]

    var id: Int { originalIndex }
}

func tableTextMatchesOrderedWords(_ text: String, terms: [String]) -> Bool {
    let normalized = text.uppercased()
    var start = normalized.startIndex
    for term in terms {
        guard let range = normalized.range(of: term, options: .literal, range: start..<normalized.endIndex) else { return false }
        start = range.upperBound
    }
    return true
}

func sortedTableRows(
    rows: [[String: JSONValue]],
    sortColumnKey: String?,
    ascending: Bool
) -> [IndexedTableRow] {
    let indexed = rows.enumerated().map { IndexedTableRow(originalIndex: $0.offset, row: $0.element) }
    guard let sortColumnKey,
          !sortColumnKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else {
        return indexed
    }
    return indexed.sorted { left, right in
        compareTableSortValues(
            left: tableSortValue(row: left.row, key: sortColumnKey),
            right: tableSortValue(row: right.row, key: sortColumnKey),
            ascending: ascending
        )
    }
}

private func tableSortValue(row: [String: JSONValue], key: String) -> JSONValue? {
    let parts = key.split(separator: ".").map(String.init)
    guard !parts.isEmpty else {
        return nil
    }
    var current: JSONValue? = .object(row)
    for part in parts {
        switch current {
        case .object(let object):
            current = object[part]
        case .array(let array):
            guard let index = Int(part), array.indices.contains(index) else {
                return nil
            }
            current = array[index]
        default:
            return nil
        }
    }
    return current
}

private func compareTableSortValues(left: JSONValue?, right: JSONValue?, ascending: Bool) -> Bool {
    let result: ComparisonResult
    switch (left, right) {
    case (.none, .none), (.null?, .null?):
        result = .orderedSame
    case (.none, _), (.null?, _):
        result = .orderedAscending
    case (_, .none), (_, .null?):
        result = .orderedDescending
    case (.number(let leftNumber)?, .number(let rightNumber)?):
        result = leftNumber == rightNumber ? .orderedSame : (leftNumber < rightNumber ? .orderedAscending : .orderedDescending)
    case (.string(let leftString)?, .string(let rightString)?):
        result = leftString.localizedCaseInsensitiveCompare(rightString)
    default:
        result = tableSortDisplayString(left).localizedCaseInsensitiveCompare(tableSortDisplayString(right))
    }
    if ascending {
        return result == .orderedAscending
    }
    return result == .orderedDescending
}

private func tableSortDisplayString(_ value: JSONValue?) -> String {
    switch value {
    case .string(let string):
        return string
    case .number(let number):
        if number.rounded(.towardZero) == number {
            return String(Int(number))
        }
        return String(number)
    case .bool(let bool):
        return bool ? "true" : "false"
    case .array(let array):
        return array.map { tableSortDisplayString($0) }.joined(separator: ", ")
    case .object(let object):
        return object.keys.sorted().map { "\($0): \(tableSortDisplayString(object[$0]))" }.joined(separator: ", ")
    case .null, .none:
        return ""
    }
}

func plannerTableSelectionField(_ table: TableDef) -> String {
    table.selectionField?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank ?? "selected"
}

func plannerTableDisabledField(_ table: TableDef) -> String {
    table.disabledField?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank ?? "disabled"
}

func plannerTableDefaultSelectedIndexes(
    rows: [[String: JSONValue]],
    selectionField: String,
    disabledField: String
) -> Set<Int> {
    Set(rows.enumerated().compactMap { index, row in
        if plannerTableRowDisabled(row, disabledField: disabledField) {
            return nil
        }
        return plannerTableBool(row[selectionField]) == false ? nil : index
    })
}

func plannerTableRowsWithSelection(
    rows: [[String: JSONValue]],
    selectedRowIndexes: Set<Int>,
    selectionField: String
) -> [[String: JSONValue]] {
    rows.enumerated().map { index, row in
        var next = row
        next[selectionField] = .bool(selectedRowIndexes.contains(index))
        return next
    }
}

func plannerTableSelectableRowCount(rows: [[String: JSONValue]], disabledField: String) -> Int {
    rows.filter { !plannerTableRowDisabled($0, disabledField: disabledField) }.count
}

func plannerTableSubmitFeedback(
    status: PlannerTableSubmitStatus,
    selectedCount: Int = 0,
    selectableCount: Int = 0,
    failureMessage: String? = nil
) -> PlannerTableSubmitFeedback {
    switch status {
    case .idle:
        return PlannerTableSubmitFeedback(
            buttonLabel: "Submit",
            systemImage: "paperplane",
            message: nil,
            busy: false
        )
    case .submitting:
        return PlannerTableSubmitFeedback(
            buttonLabel: "Submitting...",
            systemImage: "paperplane",
            message: plannerTableSelectionSummary(
                prefix: "Submitting",
                selectedCount: selectedCount,
                selectableCount: selectableCount
            ),
            busy: true
        )
    case .submitted:
        return PlannerTableSubmitFeedback(
            buttonLabel: "Submitted",
            systemImage: "checkmark.circle.fill",
            message: plannerTableSelectionSummary(
                prefix: "Submitted",
                selectedCount: selectedCount,
                selectableCount: selectableCount
            ),
            busy: false
        )
    case .failure:
        return PlannerTableSubmitFeedback(
            buttonLabel: "Retry",
            systemImage: "exclamationmark.triangle",
            message: failureMessage?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank ?? "Submit action failed.",
            busy: false
        )
    }
}

func plannerTableCallbackPayload(
    table: TableDef,
    dataSourceRef: String,
    rows: [[String: JSONValue]],
    selectedRowIndexes: Set<Int>
) -> [String: JSONValue] {
    let selectionField = plannerTableSelectionField(table)
    let disabledField = plannerTableDisabledField(table)
    let rowsWithSelection = plannerTableRowsWithSelection(
        rows: rows,
        selectedRowIndexes: selectedRowIndexes,
        selectionField: selectionField
    )
    let disabledRows = rowsWithSelection.filter {
        plannerTableRowDisabled($0, disabledField: disabledField)
    }
    let activeRows = rowsWithSelection.filter {
        !plannerTableRowDisabled($0, disabledField: disabledField)
    }
    return [
        "callback": table.callback ?? .null,
        "dataSourceRef": .string(dataSourceRef),
        "selectedRows": .array(activeRows.enumerated().compactMap { index, row in
            plannerTableBool(row[selectionField]) == true ? .object(row) : nil
        }),
        "unselectedRows": .array(activeRows.enumerated().compactMap { _, row in
            plannerTableBool(row[selectionField]) == true ? nil : .object(row)
        }),
        "disabledRows": .array(disabledRows.map { .object($0) }),
        "selectionField": .string(selectionField)
    ]
}

func plannerTableCSV(
    columns: [ColumnDef],
    rows: [[String: JSONValue]],
    selectionField: String
) -> String {
    var exportColumns = columns
    if !exportColumns.contains(where: { plannerTableColumnKey($0) == selectionField }) {
        exportColumns.append(ColumnDef(id: selectionField, name: selectionField, label: selectionField))
    }
    let headers = exportColumns.map { plannerCSVCell($0.displayLabel) }
    let body = rows.map { row in
        exportColumns.map { column in
            plannerCSVCell(row[plannerTableColumnKey(column)]?.displayString ?? "")
        }.joined(separator: ",")
    }
    return ([headers.joined(separator: ",")] + body).joined(separator: "\n")
}

func plannerTableRowDisabled(_ row: [String: JSONValue], disabledField: String) -> Bool {
    if plannerTableBool(row[disabledField]) == true {
        return true
    }
    if disabledField != "disabled", plannerTableBool(row["disabled"]) == true {
        return true
    }
    return plannerTableBool(row["isDisabled"]) == true
}

private func plannerTableSelectionSummary(prefix: String, selectedCount: Int, selectableCount: Int) -> String {
    let boundedSelected = max(0, selectedCount)
    let boundedSelectable = max(0, selectableCount)
    if boundedSelectable > 0 {
        let rowLabel = boundedSelectable == 1 ? "row" : "rows"
        return "\(prefix) \(boundedSelected) of \(boundedSelectable) selectable \(rowLabel)."
    }
    let rowLabel = boundedSelected == 1 ? "row" : "rows"
    return "\(prefix) \(boundedSelected) selected \(rowLabel)."
}

private func plannerTableBool(_ value: JSONValue?) -> Bool? {
    switch value {
    case .bool(let value):
        return value
    case .number(let value):
        return value != 0
    case .string(let value):
        let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if ["true", "yes", "1", "selected", "enabled"].contains(normalized) {
            return true
        }
        if ["false", "no", "0", "unselected", "disabled"].contains(normalized) {
            return false
        }
        return nil
    default:
        return nil
    }
}

private func plannerTableColumnKey(_ column: ColumnDef) -> String {
    column.id ?? column.name ?? column.key ?? column.label ?? ""
}

private func plannerCSVCell(_ value: String) -> String {
    if value.contains("\"") || value.contains(",") || value.contains("\n") || value.contains("\r") {
        return "\"\(value.replacingOccurrences(of: "\"", with: "\"\""))\""
    }
    return value
}

private extension ColumnDef {
    var identityKey: String {
        id ?? name ?? key ?? label ?? UUID().uuidString
    }

    var displayLabel: String {
        label ?? name ?? id ?? key ?? "Column"
    }
}

private extension JSONValue {
    var anyValueValue: Any? {
        switch self {
        case .string(let value):
            return value
        case .number(let value):
            return value
        case .bool(let value):
            return value
        case .array(let value):
            return value.map(\.anyValueValue)
        case .object(let value):
            return value.mapValues(\.anyValueValue)
        case .null:
            return nil
        }
    }

    var displayString: String {
        switch self {
        case .string(let value):
            return value
        case .number(let value):
            return Int(exactly: value).map(String.init) ?? String(value)
        case .bool(let value):
            return value ? "true" : "false"
        case .array(let value):
            return value.map(\.displayString).joined(separator: ", ")
        case .object(let value):
            return value.map { "\($0.key): \($0.value.displayString)" }.joined(separator: ", ")
        case .null:
            return "—"
        }
    }
}

private extension String {
    var nilIfBlank: String? {
        isEmpty ? nil : self
    }
}
