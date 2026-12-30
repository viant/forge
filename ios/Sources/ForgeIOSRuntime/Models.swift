import Foundation

public struct WindowMetadata: Codable, Sendable {
    /// In-memory authored input for portable hooks; never an encoded metadata field.
    public var runtimeAuthoring: JSONValue?
    var parentReaders: ParentPreparationReaders?
    var exportedFailureHandlers = Set<String>()
    public let windowKey: String?
    public let namespace: String?
    public let actionAliases: [String]?
    let actionNamespaces: [String]
    public let view: ViewDef?
    public let dialogs: [DialogDef]
    public let dataSources: [String: DataSourceDef]
    public let window: WindowDef?
    public let actions: ActionsDef?
    public let on: [EventExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]
    public let authorizationSnapshot: [String: JSONValue]
    public let schemas: [String: ResourceSchemaDef]
    public let resourceModels: [String: ResourceModelDef]
    let configuredFields: [String: FieldVerificationSpec]
    let verificationAuthority: [String: JSONValue]

    public let resourceMappings: [String: ResourceMappingDef]?

    public func actionNamespace(for handler: String) -> String? {
        actionNamespaces.first { handler.hasPrefix($0 + ".") }
    }

    private static func declaredActionNamespaces(_ namespace: String?, aliases: [String]?) -> [String] {
        ([namespace].compactMap { $0 } + (aliases ?? [])).filter { !$0.isEmpty }
    }

    enum CodingKeys: String, CodingKey {
        case windowKey, namespace
        case actionAliases
        case view
        case dialogs
        case dataSources
        case window
        case actions
        case on
        case target
        case targetOverrides
        case authorizationSnapshot
        case schemas
        case resourceModels
        case resourceMappings
    }

    enum LegacyCodingKeys: String, CodingKey {
        case dataSource
        case reportBuilder
    }

    public init(
        namespace: String? = nil,
        view: ViewDef? = nil,
        dialogs: [DialogDef] = [],
        dataSources: [String: DataSourceDef] = [:],
        window: WindowDef? = nil,
        actions: ActionsDef? = nil,
        on: [EventExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:],
        authorizationSnapshot: [String: JSONValue] = [:],
        schemas: [String: ResourceSchemaDef] = [:],
        resourceModels: [String: ResourceModelDef] = [:],
        resourceMappings: [String: ResourceMappingDef]? = nil,
        actionAliases: [String]? = nil,
        windowKey: String? = nil
    ) {
        self.runtimeAuthoring = nil
        self.namespace = namespace
        self.windowKey = windowKey
        self.actionAliases = actionAliases
        self.actionNamespaces = Self.declaredActionNamespaces(namespace, aliases: actionAliases)
        self.view = view
        self.dialogs = dialogs
        self.dataSources = dataSources
        self.window = window
        self.actions = actions
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
        self.authorizationSnapshot = authorizationSnapshot
        self.schemas = schemas
        self.resourceModels = resourceModels
        configuredFields = FieldVerificationSpec.prepare(resourceModels, sources: dataSources, code: actions?.code)
        verificationAuthority = configuredFields.isEmpty ? [:] : FieldVerificationSpec.authority(authorizationSnapshot)
        self.resourceMappings = resourceMappings
    }

    public init(from decoder: Decoder) throws {
        runtimeAuthoring = try? JSONValue(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let legacyContainer = try decoder.container(keyedBy: LegacyCodingKeys.self)
        actionAliases = try container.decodeIfPresent([String].self, forKey: .actionAliases)
        windowKey = try container.decodeIfPresent(String.self, forKey: .windowKey)
        namespace = try container.decodeIfPresent(String.self, forKey: .namespace)
        actionNamespaces = Self.declaredActionNamespaces(namespace, aliases: actionAliases)
        let decodedView = try container.decodeIfPresent(ViewDef.self, forKey: .view)
        dialogs = try container.decodeIfPresent([DialogDef].self, forKey: .dialogs) ?? []
        dataSources = try container.decodeIfPresent([String: DataSourceDef].self, forKey: .dataSources)
            ?? legacyContainer.decodeIfPresent([String: DataSourceDef].self, forKey: .dataSource)
            ?? [:]
        window = try container.decodeIfPresent(WindowDef.self, forKey: .window)
        actions = try container.decodeIfPresent(ActionsDef.self, forKey: .actions)
        on = try container.decodeIfPresent([EventExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
        authorizationSnapshot = try container.decodeIfPresent([String: JSONValue].self, forKey: .authorizationSnapshot) ?? [:]
        schemas = try container.decodeIfPresent([String: ResourceSchemaDef].self, forKey: .schemas) ?? [:]
        resourceMappings = try container.decodeIfPresent([String: ResourceMappingDef].self, forKey: .resourceMappings)
        resourceModels = try container.decodeIfPresent([String: ResourceModelDef].self, forKey: .resourceModels) ?? [:]
        configuredFields = FieldVerificationSpec.prepare(resourceModels, sources: dataSources, code: actions?.code)
        verificationAuthority = configuredFields.isEmpty ? [:] : FieldVerificationSpec.authority(authorizationSnapshot)
        if let decodedView,
           Self.isMeaningfulView(decodedView) {
            view = decodedView
        } else if !Self.hasTopLevelContainerKeys(decoder),
                  let publishedReportBuilder = try legacyContainer.decodeIfPresent(
            DashboardReportBuilderDef.self,
            forKey: .reportBuilder
        ) {
            let reference = try? legacyContainer.decode(
                PublishedReportBuilderMetadata.self,
                forKey: .reportBuilder
            )
            let contentReference = try? container.decode(
                PublishedViewReference.self,
                forKey: .view
            )
            let builderRef = reference?.builderRef?.trimmingCharacters(in: .whitespacesAndNewlines)
            let primaryDataSourceRef = publishedReportBuilder.dataSources.first(where: {
                $0.id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "primary"
            })?.dataSourceRef
            let contentID = contentReference?.contentId?.trimmingCharacters(in: .whitespacesAndNewlines)
            let root = ContainerDef(
                id: contentID?.isEmpty == false ? contentID : "reportBuilder",
                kind: "dashboard.reportBuilder",
                dataSourceRef: primaryDataSourceRef,
                dashboard: DashboardDef(
                    reportBuilderRef: builderRef?.isEmpty == false ? builderRef : nil,
                    reportBuilder: publishedReportBuilder
                ),
                reportBuilderRef: builderRef?.isEmpty == false ? builderRef : nil
            )
            view = ViewDef(content: ContentDef(containers: [root]))
        } else {
            do {
                let topLevelContainer = try ContainerDef(from: decoder)
                if Self.isMeaningfulTopLevelContainer(topLevelContainer) {
                    view = ViewDef(
                        content: ContentDef(
                            containers: [topLevelContainer]
                        )
                    )
                } else {
                    view = nil
                }
            } catch {
                if Self.hasTopLevelContainerKeys(decoder) {
                    throw error
                }
                view = nil
            }
        }
    }

    private static func hasTopLevelContainerKeys(_ decoder: Decoder) -> Bool {
        guard let container = try? decoder.container(keyedBy: TopLevelContainerCodingKeys.self) else {
            return false
        }
        return TopLevelContainerCodingKeys.allCases.contains { container.contains($0) }
    }

    enum TopLevelContainerCodingKeys: String, CodingKey, CaseIterable {
        case kind
        case title
        case subtitle
        case dashboard
        case chart
        case table
        case fileBrowser
        case schemaBasedForm
        case tabs
        case items
        case containers
        case dataSourceRef
        case layout
        case treeBrowser
        case editor
        case terminal
        case chat
        case reportRuntime
    }

    private static func isMeaningfulTopLevelContainer(_ container: ContainerDef) -> Bool {
        container.kind?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || container.title?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || container.dashboard != nil
            || container.chart != nil
            || container.table != nil
            || container.fileBrowser != nil
            || container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || container.card != nil
            || container.section != nil
            || container.toolbar != nil
            || container.schemaBasedForm != nil
            || container.tabs != nil
            || container.dataStateBoundary != nil
            || container.relationDrill != nil
            || container.notificationRules != nil
            || container.metricSummary != nil
            || container.detailView != nil
            || container.masterDetail != nil
            || container.mutationCommand != nil
            || container.editableCollection != nil
            || container.assignmentPicker != nil
            || container.statusWorkflow != nil
            || container.treeEditor != nil
            || container.wizard != nil
            || container.uploadCollection != nil
            || container.derivedDataSource != nil
            || container.permissionBoundary != nil
            || container.responsiveDataGrid != nil
            || container.historyDiff != nil
            || container.scheduleEditor != nil
            || container.draftForm != nil
            || container.queryToolbar != nil
            || container.stableTabs != nil
            || container.resourceHeader != nil
            || container.chat != nil
            || container.terminal != nil
            || !container.actions.isEmpty
            || !container.on.isEmpty
            || !container.items.isEmpty
            || !container.containers.isEmpty
            || container.layout != nil
            || container.treeBrowser != nil
            || container.editor != nil
            || container.reportRuntime != nil
    }

    private static func isMeaningfulView(_ view: ViewDef) -> Bool {
        !(view.content?.containers.isEmpty ?? true)
    }

    private struct PublishedReportBuilderMetadata: Decodable {
        let builderRef: String?
    }

    private struct PublishedViewReference: Decodable {
        let contentId: String?
    }
}

public struct ActionsDef: Codable, Sendable {
    public let code: String?

    public init(code: String? = nil) {
        self.code = code
    }
}

public struct WindowDef: Codable, Sendable {
    public let on: [EventExecutionDef]
    public let footer: FooterDef?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case on
        case footer
        case target
        case targetOverrides
    }

    public init(
        on: [EventExecutionDef] = [],
        footer: FooterDef? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.on = on
        self.footer = footer
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        on = try container.decodeIfPresent([EventExecutionDef].self, forKey: .on) ?? []
        footer = try container.decodeIfPresent(FooterDef.self, forKey: .footer)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct FooterDef: Codable, Sendable {
    public let hide: Bool?

    public init(hide: Bool? = nil) {
        self.hide = hide
    }
}

public struct DialogDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let title: String?
    public let dataSourceRef: String?
    public let selectionMode: String?
    public let fetchOnOpen: Bool?
    public var shouldFetchOnOpen: Bool { fetchOnOpen ?? (content?.fetchData != false) }
    public let content: ContainerDef?
    public let on: [ExecutionDef]
    let reviewedPlans: [String:[MutationReviewedScopeDef]]

    private static func reviewedPlans(_ actions: [ActionDef], content: ContainerDef?) -> [String:[MutationReviewedScopeDef]] {
        var plans: [String:[MutationReviewedScopeDef]] = [:]
        func collect(_ container: ContainerDef) {
            if let command = container.mutationCommand, command.settledFormPatchSource == "receipt",
               let rules = command.reviewedScope {
                plans[command.commandId ?? command.dataSourceRef] = rules
            }
            for child in container.containers { collect(child) }
        }
        if let content { collect(content) }
        for action in actions {
            guard let command = action.mutationCommand, let rules = command.reviewedScope else { continue }
            let name = command.commandId?.isEmpty == false ? command.commandId : action.id
            plans[name ?? command.dataSourceRef] = rules
        }
        return plans
    }

    public let actions: [ActionDef]
    public let properties: [String: JSONValue]
    public let style: [String: String]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    public init(
        id: String? = nil,
        title: String? = nil,
        dataSourceRef: String? = nil,
        selectionMode: String? = nil,
        fetchOnOpen: Bool? = nil,
        content: ContainerDef? = nil,
        on: [ExecutionDef] = [],
        actions: [ActionDef] = [],
        properties: [String: JSONValue] = [:],
        style: [String: String] = [:],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.title = title
        self.dataSourceRef = dataSourceRef
        self.selectionMode = selectionMode
        self.fetchOnOpen = fetchOnOpen
        self.content = content
        self.on = on
        reviewedPlans = Self.reviewedPlans(actions, content: content)
        self.actions = actions
        self.properties = properties
        self.style = style
        self.target = target
        self.targetOverrides = targetOverrides
    }

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case dataSourceRef
        case selectionMode, fetchOnOpen
        case content
        case on
        case actions
        case properties
        case style
        case target
        case targetOverrides
    }

    enum UnsupportedAliasCodingKeys: String, CodingKey {
        case dataSource
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let unsupportedContainer = try decoder.container(keyedBy: UnsupportedAliasCodingKeys.self)
        if unsupportedContainer.contains(.dataSource) {
            throw DecodingError.dataCorruptedError(
                forKey: .dataSource,
                in: unsupportedContainer,
                debugDescription: "dataSource is not supported on Forge dialogs; use dataSourceRef"
            )
        }
        id = try container.decodeIfPresent(String.self, forKey: .id)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        fetchOnOpen = try container.decodeIfPresent(Bool.self, forKey: .fetchOnOpen)
        selectionMode = try container.decodeIfPresent(String.self, forKey: .selectionMode)
        content = try container.decodeIfPresent(ContainerDef.self, forKey: .content)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        actions = try container.decodeIfPresent([ActionDef].self, forKey: .actions) ?? []
        reviewedPlans = Self.reviewedPlans(actions, content: content)
        properties = try container.decodeIfPresent([String: JSONValue].self, forKey: .properties) ?? [:]
        style = try container.decodeIfPresent([String: String].self, forKey: .style) ?? [:]
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

}

public struct ActionDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let icon: String?
    public let mutationCommand: MutationCommandDef?
    public let visibleWhen: DashboardConditionDef?
    public let disabledWhen: DashboardConditionDef?
    public let close: Bool
    public let hideLabel: Bool
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    public init(
        id: String? = nil,
        label: String? = nil,
        icon: String? = nil,
        on: [ExecutionDef] = [],
        mutationCommand: MutationCommandDef? = nil,
        visibleWhen: DashboardConditionDef? = nil,
        disabledWhen: DashboardConditionDef? = nil,
        close: Bool = false,
        hideLabel: Bool = false,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.label = label
        self.icon = icon
        self.on = on
        self.mutationCommand = mutationCommand
        self.visibleWhen = visibleWhen
        self.disabledWhen = disabledWhen
        self.close = close
        self.hideLabel = hideLabel
        self.target = target
        self.targetOverrides = targetOverrides
    }

    enum CodingKeys: String, CodingKey {
        case id
        case label
        case icon
        case on, mutationCommand, visibleWhen, disabledWhen, close, hideLabel
        case target
        case targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        mutationCommand = try container.decodeIfPresent(MutationCommandDef.self, forKey: .mutationCommand)
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        disabledWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .disabledWhen)
        close = try container.decodeIfPresent(Bool.self, forKey: .close) ?? false
        hideLabel = try container.decodeIfPresent(Bool.self, forKey: .hideLabel) ?? false
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

}

public struct CardDef: Codable, Sendable {
    public let elevation: Int?
    public let className: String?
    public let style: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case elevation
        case className
        case style
    }

    public init(elevation: Int? = nil, className: String? = nil, style: [String: JSONValue] = [:]) {
        self.elevation = elevation
        self.className = className
        self.style = style
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        elevation = try container.decodeIfPresent(Int.self, forKey: .elevation)
        className = try container.decodeIfPresent(String.self, forKey: .className)
        style = try container.decodeIfPresent([String: JSONValue].self, forKey: .style) ?? [:]
    }
}

public struct SectionDef: Codable, Sendable {
    public let properties: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case properties
    }

    public init(properties: [String: JSONValue] = [:]) {
        self.properties = properties
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        properties = try container.decodeIfPresent([String: JSONValue].self, forKey: .properties) ?? [:]
    }
}

public struct EventExecutionDef: Codable, Sendable {
    public let event: String?
    public let handler: String?
    public let args: [String]
    public let parameters: [ParameterDef]
    public let prepareRead: DialogPrepareReadDef?

    enum CodingKeys: String, CodingKey {
        case event
        case handler
        case action
        case args
        case parameters
        case prepareRead
    }

    public init(
        event: String? = nil,
        handler: String? = nil,
        args: [String] = [],
        parameters: [ParameterDef] = [],
        prepareRead: DialogPrepareReadDef? = nil
    ) {
        self.event = event
        self.handler = handler
        self.args = args
        self.parameters = parameters
        self.prepareRead = prepareRead
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        event = try container.decodeIfPresent(String.self, forKey: .event)
        handler = try container.decodeIfPresent(String.self, forKey: .handler)
            ?? container.decodeIfPresent(String.self, forKey: .action)
        args = try container.decodeIfPresent([String].self, forKey: .args) ?? []
        parameters = try container.decodeIfPresent([ParameterDef].self, forKey: .parameters) ?? []
        self.prepareRead = try container.decodeIfPresent(DialogPrepareReadDef.self, forKey: .prepareRead)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(event, forKey: .event)
        try container.encodeIfPresent(handler, forKey: .handler)
        try container.encode(args, forKey: .args)
        try container.encode(parameters, forKey: .parameters)
        try container.encodeIfPresent(prepareRead, forKey: .prepareRead)
    }

    public var executionDef: ExecutionDef? {
        guard let handler, !handler.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return ExecutionDef(action: handler, event: event, args: args, parameters: parameters, prepareRead: prepareRead)
    }
}

public struct ViewDef: Codable, Sendable {
    public let content: ContentDef?
    package var dataSourceRef: String?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case content
        case dataSourceRef
        case target
        case targetOverrides
    }

    public init(content: ContentDef? = nil, target: JSONValue? = nil, targetOverrides: [String: JSONValue] = [:]) {
        self.content = content
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        content = try container.decodeIfPresent(ContentDef.self, forKey: .content)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ContentDef: Codable, Sendable {
    public let id: String?
    public let layout: LayoutDef?
    public let containers: [ContainerDef]
    package var dataSourceRef: String?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case id
        case layout
        case containers
        case dataSourceRef
        case target
        case targetOverrides
    }

    public init(
        id: String? = nil,
        layout: LayoutDef? = nil,
        containers: [ContainerDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.layout = layout
        self.containers = containers
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let decodedContainers = try container.decodeIfPresent([ContainerDef].self, forKey: .containers) ?? []
        id = try container.decodeIfPresent(String.self, forKey: .id)
        layout = try container.decodeIfPresent(LayoutDef.self, forKey: .layout)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
        if !decodedContainers.isEmpty {
            containers = decodedContainers
        } else if let topLevelContainer = try? ContainerDef(from: decoder),
                  Self.isMeaningfulTopLevelContainer(topLevelContainer) {
            containers = [topLevelContainer]
        } else {
            containers = []
        }
    }

    private static func isMeaningfulTopLevelContainer(_ container: ContainerDef) -> Bool {
        container.kind?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || container.title?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || container.dashboard != nil
            || container.chart != nil
            || container.table != nil
            || container.fileBrowser != nil
            || container.card != nil
            || container.section != nil
            || container.toolbar != nil
            || container.schemaBasedForm != nil
            || container.tabs != nil
            || container.dataStateBoundary != nil
            || container.relationDrill != nil
            || container.notificationRules != nil
            || container.metricSummary != nil
            || container.detailView != nil
            || container.masterDetail != nil
            || container.mutationCommand != nil
            || container.editableCollection != nil
            || container.assignmentPicker != nil
            || container.statusWorkflow != nil
            || container.treeEditor != nil
            || container.wizard != nil
            || container.uploadCollection != nil
            || container.derivedDataSource != nil
            || container.permissionBoundary != nil
            || container.responsiveDataGrid != nil
            || container.historyDiff != nil
            || container.scheduleEditor != nil
            || container.draftForm != nil
            || container.queryToolbar != nil
            || container.stableTabs != nil
            || container.resourceHeader != nil
            || container.chat != nil
            || container.terminal != nil
            || !container.actions.isEmpty
            || !container.on.isEmpty
            || !container.items.isEmpty
            || !container.containers.isEmpty
    }
}

public struct ContainerDef: Codable, Sendable, Identifiable {
    public var className: String? = nil
    public var isHiddenBinding: Bool {
        className?.split(whereSeparator: { $0.isWhitespace }).contains("forge-container-hidden") == true
    }
    public internal(set) var id: String?
    public let title: String?
    public let subtitle: String?
    public let kind: String?
    public let scrollMode: String?
    public let role: String?
    public package(set) var dataSourceRef: String?
    package var dataSourceRefSelector: String?
    package var dataSourceRefSource: String?
    package var dataSourceRefs: [String: String]?
    // Other container contracts may declare a list instead of a selector map.
    private var otherDataSourceRefs: JSONValue?
    package var hasTableSourceBinding: Bool {
        table != nil && dataSourceRefs?.isEmpty == false &&
            dataSourceRefSelector?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    public let card: CardDef?
    public let section: SectionDef?
    public let toolbar: ToolbarDef?
    public let columnSpan: Int?
    public let rowSpan: Int?
    public let filterBindings: [String: String]
    public let selectionBindings: [String: String]
    public let visibleWhen: DashboardConditionDef?
    public let metrics: [DashboardMetricDef]
    public let checks: [DashboardStatusCheckDef]
    public let rows: [DashboardKPIRowDef]
    public let sections: [DashboardReportSectionDef]
    public let fields: DashboardFeedFieldsDef?
    public let dimension: DashboardFieldDef?
    public let metric: DashboardFieldDef?
    public let viewModes: [String]
    public let limit: Int?
    public let orderBy: String?
    public let categoryKey: String?
    public let valueKey: String?
    public let nameKey: String?
    public let format: String?
    public let legendLimit: Int?
    public let dateField: String?
    public let timeKey: String?
    public let chartType: String?
    public let series: JSONValue?
    public let containers: [ContainerDef]
    public let selectFirst: Bool?
    public let layout: LayoutDef?
    public let stateKey: String?
    public let schemaBasedForm: SchemaBasedFormDef?
    public let dashboard: DashboardDef?
    public let reportRuntime: JSONValue?
    public let tabs: TabsDef?
    public let dataStateBoundary: DataStateBoundarySpec?
    public internal(set) var relationDrill: RelationDrillSpec?
    public internal(set) var notificationRules: NotificationRulesSpec?
    public internal(set) var metricSummary: MetricSummarySpec?
    public internal(set) var detailView: DetailViewSpec?
    public let masterDetail: MasterDetailSpec?
    public internal(set) var mutationCommand: MutationCommandDef?
    public internal(set) var editableCollection: EditableCollectionSpec?
    public let assignmentPicker: AssignmentPickerSpec?
    public internal(set) var statusWorkflow: StatusWorkflowSpec?
    public let treeEditor: TreeEditorSpec?
    public let wizard: WizardSpec?
    public let uploadCollection: UploadCollectionSpec?
    public internal(set) var derivedDataSource: DerivedDataSourceSpec?
    public let permissionBoundary: PermissionBoundarySpec?
    public let responsiveDataGrid: ResponsiveDataGridSpec?
    public internal(set) var historyDiff: HistoryDiffSpec?
    public let scheduleEditor: ScheduleEditorSpec?
    public internal(set) var draftForm: DraftFormSpec?
    public internal(set) var queryToolbar: QueryToolbarSpec?
    public let stableTabs: StableTabsSpec?
    public internal(set) var resourceHeader: ResourceHeaderSpec?
    public let items: [ItemDef]
    public let chart: ChartDef?
    public let table: TableDef?
    public let columns: [ColumnDef]
    public let density: String?
    public let editableRows: Bool?
    public let quickFilter: Bool?
    public let allowAdd: Bool?
    public let allowRemove: Bool?
    public let addRow: JSONValue?
    public let removeRowLabel: String?
    public let lookup: JSONValue?
    public let geo: JSONValue?
    public let treeBrowser: TreeBrowserDef?
    public let fileBrowser: FileBrowserDef?
    public let editor: EditorDef?
    public let chat: ChatDef?
    public let terminal: TerminalDef?
    public let actions: [ActionDef]
    public let on: [ExecutionDef]
    public let reportBuilderRef: String?
    public let reportBuilders: [String: DashboardReportBuilderVariantDef]
    public internal(set) var fetchData: Bool?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case subtitle
        case kind
        case scrollMode
        case role
        case dataSourceRef
        case dataSourceRefSelector, dataSourceSelector, dataSourceRefSource, dataSourceRefs
        case card
        case section
        case toolbar
        case columnSpan
        case rowSpan
        case filterBindings
        case selectionBindings
        case visibleWhen
        case metrics
        case checks
        case rows
        case sections
        case fields
        case dimension
        case metric
        case viewModes
        case limit
        case orderBy
        case categoryKey
        case valueKey
        case nameKey
        case format
        case legendLimit
        case dateField
        case timeKey
        case chartType
        case series
        case containers
        case selectFirst
        case layout
        case stateKey
        case schemaBasedForm
        case dashboard
        case reportRuntime
        case summary
        case compare
        case kpiTable
        case filters
        case timeline
        case dimensions
        case messages
        case status
        case feed
        case badges
        case report
        case reportBuilder
        case detail
        case tabs
        case dataStateBoundary
        case relationDrill
        case notificationRules
        case metricSummary
        case detailView
        case masterDetail
        case mutationCommand
        case editableCollection, assignmentPicker, statusWorkflow, treeEditor, wizard, uploadCollection
        case derivedDataSource, permissionBoundary, responsiveDataGrid, historyDiff, scheduleEditor
        case draftForm, queryToolbar, stableTabs, resourceHeader
        case items
        case chart
        case table
        case columns
        case density
        case editableRows
        case quickFilter
        case allowAdd, allowRemove
        case addRow
        case removeRowLabel
        case lookup
        case geo
        case treeBrowser
        case fileBrowser
        case editor
        case chat
        case terminal
        case actions
        case on
        case className
        case reportBuilderRef
        case reportBuilders
        case fetchData
        case target
        case targetOverrides
    }

    enum UnsupportedAliasCodingKeys: String, CodingKey {
        case dataSource
    }

    public init(
        id: String? = nil,
        title: String? = nil,
        subtitle: String? = nil,
        kind: String? = nil,
        scrollMode: String? = nil,
        role: String? = nil,
        dataSourceRef: String? = nil,
        card: CardDef? = nil,
        section: SectionDef? = nil,
        toolbar: ToolbarDef? = nil,
        columnSpan: Int? = nil,
        rowSpan: Int? = nil,
        filterBindings: [String: String] = [:],
        selectionBindings: [String: String] = [:],
        visibleWhen: DashboardConditionDef? = nil,
        metrics: [DashboardMetricDef] = [],
        checks: [DashboardStatusCheckDef] = [],
        rows: [DashboardKPIRowDef] = [],
        sections: [DashboardReportSectionDef] = [],
        fields: DashboardFeedFieldsDef? = nil,
        dimension: DashboardFieldDef? = nil,
        metric: DashboardFieldDef? = nil,
        viewModes: [String] = [],
        limit: Int? = nil,
        orderBy: String? = nil,
        categoryKey: String? = nil,
        valueKey: String? = nil,
        nameKey: String? = nil,
        format: String? = nil,
        legendLimit: Int? = nil,
        dateField: String? = nil,
        timeKey: String? = nil,
        chartType: String? = nil,
        series: JSONValue? = nil,
        containers: [ContainerDef] = [],
        selectFirst: Bool? = nil,
        layout: LayoutDef? = nil,
        stateKey: String? = nil,
        schemaBasedForm: SchemaBasedFormDef? = nil,
        dashboard: DashboardDef? = nil,
        reportRuntime: JSONValue? = nil,
        tabs: TabsDef? = nil,
        dataStateBoundary: DataStateBoundarySpec? = nil,
        relationDrill: RelationDrillSpec? = nil,
        notificationRules: NotificationRulesSpec? = nil,
        metricSummary: MetricSummarySpec? = nil,
        detailView: DetailViewSpec? = nil,
        masterDetail: MasterDetailSpec? = nil,
        mutationCommand: MutationCommandDef? = nil,
        editableCollection: EditableCollectionSpec? = nil,
        assignmentPicker: AssignmentPickerSpec? = nil,
        statusWorkflow: StatusWorkflowSpec? = nil,
        treeEditor: TreeEditorSpec? = nil,
        wizard: WizardSpec? = nil,
        uploadCollection: UploadCollectionSpec? = nil,
        derivedDataSource: DerivedDataSourceSpec? = nil,
        permissionBoundary: PermissionBoundarySpec? = nil,
        responsiveDataGrid: ResponsiveDataGridSpec? = nil,
        historyDiff: HistoryDiffSpec? = nil,
        scheduleEditor: ScheduleEditorSpec? = nil,
        draftForm: DraftFormSpec? = nil,
        queryToolbar: QueryToolbarSpec? = nil,
        stableTabs: StableTabsSpec? = nil,
        resourceHeader: ResourceHeaderSpec? = nil,
        items: [ItemDef] = [],
        chart: ChartDef? = nil,
        table: TableDef? = nil,
        columns: [ColumnDef] = [],
        density: String? = nil,
        editableRows: Bool? = nil,
        quickFilter: Bool? = nil,
        allowAdd: Bool? = nil,
        allowRemove: Bool? = nil,
        addRow: JSONValue? = nil,
        removeRowLabel: String? = nil,
        lookup: JSONValue? = nil,
        geo: JSONValue? = nil,
        treeBrowser: TreeBrowserDef? = nil,
        fileBrowser: FileBrowserDef? = nil,
        editor: EditorDef? = nil,
        chat: ChatDef? = nil,
        terminal: TerminalDef? = nil,
        actions: [ActionDef] = [],
        on: [ExecutionDef] = [],
        reportBuilderRef: String? = nil,
        reportBuilders: [String: DashboardReportBuilderVariantDef] = [:],
        fetchData: Bool? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.kind = kind
        self.scrollMode = scrollMode
        self.role = role
        self.dataSourceRef = dataSourceRef
        self.card = card
        self.section = section
        self.toolbar = toolbar
        self.columnSpan = columnSpan
        self.rowSpan = rowSpan
        self.filterBindings = filterBindings
        self.selectionBindings = selectionBindings
        self.visibleWhen = visibleWhen
        self.metrics = metrics
        self.checks = checks
        self.rows = rows
        self.sections = sections
        self.fields = fields
        self.dimension = dimension
        self.metric = metric
        self.viewModes = viewModes
        self.limit = limit
        self.orderBy = orderBy
        self.categoryKey = categoryKey
        self.valueKey = valueKey
        self.nameKey = nameKey
        self.format = format
        self.legendLimit = legendLimit
        self.dateField = dateField
        self.timeKey = timeKey
        self.chartType = chartType
        self.series = series
        self.containers = containers
        self.selectFirst = selectFirst
        self.layout = layout
        self.stateKey = stateKey
        self.schemaBasedForm = schemaBasedForm
        self.dashboard = dashboard
        self.reportRuntime = reportRuntime
        self.tabs = tabs
        self.dataStateBoundary = dataStateBoundary
        self.relationDrill = relationDrill
        self.notificationRules = notificationRules
        self.metricSummary = metricSummary
        self.detailView = detailView
        self.masterDetail = masterDetail
        self.mutationCommand = mutationCommand
        self.editableCollection = editableCollection
        self.assignmentPicker = assignmentPicker
        self.statusWorkflow = statusWorkflow
        self.treeEditor = treeEditor
        self.wizard = wizard
        self.uploadCollection = uploadCollection
        self.derivedDataSource = derivedDataSource
        self.permissionBoundary = permissionBoundary
        self.responsiveDataGrid = responsiveDataGrid
        self.historyDiff = historyDiff
        self.scheduleEditor = scheduleEditor
        self.draftForm = draftForm
        self.queryToolbar = queryToolbar
        self.stableTabs = stableTabs
        self.resourceHeader = resourceHeader
        self.items = items
        self.chart = chart
        self.table = table
        self.columns = columns
        self.density = density
        self.editableRows = editableRows
        self.quickFilter = quickFilter
        self.allowAdd = allowAdd
        self.allowRemove = allowRemove
        self.addRow = addRow
        self.removeRowLabel = removeRowLabel
        self.lookup = lookup
        self.geo = geo
        self.treeBrowser = treeBrowser
        self.fileBrowser = fileBrowser
        self.editor = editor
        self.chat = chat
        self.terminal = terminal
        self.actions = actions
        self.on = on
        self.reportBuilderRef = reportBuilderRef
        self.reportBuilders = reportBuilders
        self.fetchData = fetchData
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let unsupportedContainer = try decoder.container(keyedBy: UnsupportedAliasCodingKeys.self)
        if unsupportedContainer.contains(.dataSource) {
            let rawDataSource = try? unsupportedContainer.decode(JSONValue.self, forKey: .dataSource)
            if !(decoder.codingPath.isEmpty && rawDataSource?.objectValue != nil) {
                throw DecodingError.dataCorruptedError(
                    forKey: .dataSource,
                    in: unsupportedContainer,
                    debugDescription: "dataSource is not supported on Forge containers; use dataSourceRef"
                )
            }
        }
        id = try container.decodeIfPresent(String.self, forKey: .id)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        subtitle = try container.decodeIfPresent(String.self, forKey: .subtitle)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        scrollMode = try container.decodeIfPresent(String.self, forKey: .scrollMode)
        role = try container.decodeIfPresent(String.self, forKey: .role)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        dataSourceRefSelector = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSelector)
        if dataSourceRefSelector?.isEmpty != false {
            dataSourceRefSelector = try container.decodeIfPresent(String.self, forKey: .dataSourceSelector)
        }
        dataSourceRefSource = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSource)
        if container.contains(.dataSourceRefs) {
            if let mapping = try? container.decode([String: String].self, forKey: .dataSourceRefs) {
                dataSourceRefs = mapping
            } else {
                otherDataSourceRefs = try container.decode(JSONValue.self, forKey: .dataSourceRefs)
            }
        }
        card = try container.decodeIfPresent(CardDef.self, forKey: .card)
        section = try container.decodeIfPresent(SectionDef.self, forKey: .section)
        toolbar = try container.decodeIfPresent(ToolbarDef.self, forKey: .toolbar)
        columnSpan = try container.decodeIfPresent(Int.self, forKey: .columnSpan)
        rowSpan = try container.decodeIfPresent(Int.self, forKey: .rowSpan)
        filterBindings = try container.decodeIfPresent([String: String].self, forKey: .filterBindings) ?? [:]
        selectionBindings = try container.decodeIfPresent([String: String].self, forKey: .selectionBindings) ?? [:]
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        metrics = try container.decodeIfPresent([DashboardMetricDef].self, forKey: .metrics) ?? []
        checks = try container.decodeIfPresent([DashboardStatusCheckDef].self, forKey: .checks) ?? []
        rows = try container.decodeIfPresent([DashboardKPIRowDef].self, forKey: .rows) ?? []
        sections = try container.decodeIfPresent([DashboardReportSectionDef].self, forKey: .sections) ?? []
        fields = try container.decodeIfPresent(DashboardFeedFieldsDef.self, forKey: .fields)
        dimension = try container.decodeIfPresent(DashboardFieldDef.self, forKey: .dimension)
        metric = try container.decodeIfPresent(DashboardFieldDef.self, forKey: .metric)
        viewModes = try container.decodeIfPresent([String].self, forKey: .viewModes) ?? []
        limit = try container.decodeIfPresent(Int.self, forKey: .limit)
        orderBy = try container.decodeIfPresent(String.self, forKey: .orderBy)
        categoryKey = try container.decodeIfPresent(String.self, forKey: .categoryKey)
        valueKey = try container.decodeIfPresent(String.self, forKey: .valueKey)
        nameKey = try container.decodeIfPresent(String.self, forKey: .nameKey)
        format = try container.decodeIfPresent(String.self, forKey: .format)
        legendLimit = try container.decodeIfPresent(Int.self, forKey: .legendLimit)
        dateField = try container.decodeIfPresent(String.self, forKey: .dateField)
        timeKey = try container.decodeIfPresent(String.self, forKey: .timeKey)
        chartType = try container.decodeIfPresent(String.self, forKey: .chartType)
        series = try container.decodeIfPresent(JSONValue.self, forKey: .series)
        containers = try container.decodeIfPresent([ContainerDef].self, forKey: .containers) ?? []
        selectFirst = try container.decodeIfPresent(Bool.self, forKey: .selectFirst)
        layout = try container.decodeIfPresent(LayoutDef.self, forKey: .layout)
        stateKey = try container.decodeIfPresent(String.self, forKey: .stateKey)
        schemaBasedForm = try container.decodeIfPresent(SchemaBasedFormDef.self, forKey: .schemaBasedForm)
        reportRuntime = try container.decodeIfPresent(JSONValue.self, forKey: .reportRuntime)
        dashboard = try container.decodeIfPresent(DashboardDef.self, forKey: .dashboard)
            ?? Self.synthesizedDashboard(from: container)
        tabs = try container.decodeIfPresent(TabsDef.self, forKey: .tabs)
        dataStateBoundary = try container.decodeIfPresent(DataStateBoundarySpec.self, forKey: .dataStateBoundary)
        relationDrill = try container.decodeIfPresent(RelationDrillSpec.self, forKey: .relationDrill)
        notificationRules = try container.decodeIfPresent(NotificationRulesSpec.self, forKey: .notificationRules)
        metricSummary = try container.decodeIfPresent(MetricSummarySpec.self, forKey: .metricSummary)
        detailView = try container.decodeIfPresent(DetailViewSpec.self, forKey: .detailView)
        masterDetail = try container.decodeIfPresent(MasterDetailSpec.self, forKey: .masterDetail)
        mutationCommand = try container.decodeIfPresent(MutationCommandDef.self, forKey: .mutationCommand)
        editableCollection = try container.decodeIfPresent(EditableCollectionSpec.self, forKey: .editableCollection)
        assignmentPicker = try container.decodeIfPresent(AssignmentPickerSpec.self, forKey: .assignmentPicker)
        statusWorkflow = try container.decodeIfPresent(StatusWorkflowSpec.self, forKey: .statusWorkflow)
        treeEditor = try container.decodeIfPresent(TreeEditorSpec.self, forKey: .treeEditor)
        wizard = try container.decodeIfPresent(WizardSpec.self, forKey: .wizard)
        uploadCollection = try container.decodeIfPresent(UploadCollectionSpec.self, forKey: .uploadCollection)
        derivedDataSource = try container.decodeIfPresent(DerivedDataSourceSpec.self, forKey: .derivedDataSource)
        permissionBoundary = try container.decodeIfPresent(PermissionBoundarySpec.self, forKey: .permissionBoundary)
        responsiveDataGrid = try container.decodeIfPresent(ResponsiveDataGridSpec.self, forKey: .responsiveDataGrid)
        historyDiff = try container.decodeIfPresent(HistoryDiffSpec.self, forKey: .historyDiff)
        scheduleEditor = try container.decodeIfPresent(ScheduleEditorSpec.self, forKey: .scheduleEditor)
        draftForm = try container.decodeIfPresent(DraftFormSpec.self, forKey: .draftForm)
        queryToolbar = try container.decodeIfPresent(QueryToolbarSpec.self, forKey: .queryToolbar)
        stableTabs = try container.decodeIfPresent(StableTabsSpec.self, forKey: .stableTabs)
        resourceHeader = try container.decodeIfPresent(ResourceHeaderSpec.self, forKey: .resourceHeader)
        items = try container.decodeIfPresent([ItemDef].self, forKey: .items) ?? []
        chart = try container.decodeIfPresent(ChartDef.self, forKey: .chart)
        table = try container.decodeIfPresent(TableDef.self, forKey: .table)
        columns = try container.decodeIfPresent([ColumnDef].self, forKey: .columns) ?? []
        density = try container.decodeIfPresent(String.self, forKey: .density)
        editableRows = try container.decodeIfPresent(Bool.self, forKey: .editableRows)
        quickFilter = try container.decodeIfPresent(Bool.self, forKey: .quickFilter)
        allowAdd = try container.decodeIfPresent(Bool.self, forKey: .allowAdd)
        allowRemove = try container.decodeIfPresent(Bool.self, forKey: .allowRemove)
        addRow = try container.decodeIfPresent(JSONValue.self, forKey: .addRow)
        removeRowLabel = try container.decodeIfPresent(String.self, forKey: .removeRowLabel)
        lookup = try container.decodeIfPresent(JSONValue.self, forKey: .lookup)
        geo = try container.decodeIfPresent(JSONValue.self, forKey: .geo)
        treeBrowser = try container.decodeIfPresent(TreeBrowserDef.self, forKey: .treeBrowser)
        fileBrowser = try container.decodeIfPresent(FileBrowserDef.self, forKey: .fileBrowser)
        editor = try container.decodeIfPresent(EditorDef.self, forKey: .editor)
        chat = try container.decodeIfPresent(ChatDef.self, forKey: .chat)
        terminal = try container.decodeIfPresent(TerminalDef.self, forKey: .terminal)
        actions = try container.decodeIfPresent([ActionDef].self, forKey: .actions) ?? []
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        reportBuilderRef = try container.decodeIfPresent(String.self, forKey: .reportBuilderRef)
        className = try container.decodeIfPresent(String.self, forKey: .className)
        reportBuilders = try container.decodeIfPresent([String: DashboardReportBuilderVariantDef].self, forKey: .reportBuilders) ?? [:]
        fetchData = try container.decodeIfPresent(Bool.self, forKey: .fetchData)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(subtitle, forKey: .subtitle)
        try container.encodeIfPresent(kind, forKey: .kind)
        try container.encodeIfPresent(scrollMode, forKey: .scrollMode)
        try container.encodeIfPresent(role, forKey: .role)
        try container.encodeIfPresent(dataSourceRef, forKey: .dataSourceRef)
        try container.encodeIfPresent(dataSourceRefSelector, forKey: .dataSourceRefSelector)
        try container.encodeIfPresent(dataSourceRefSource, forKey: .dataSourceRefSource)
        if let dataSourceRefs {
            try container.encode(dataSourceRefs, forKey: .dataSourceRefs)
        } else {
            try container.encodeIfPresent(otherDataSourceRefs, forKey: .dataSourceRefs)
        }
        try container.encodeIfPresent(card, forKey: .card)
        try container.encodeIfPresent(section, forKey: .section)
        try container.encodeIfPresent(toolbar, forKey: .toolbar)
        try container.encodeIfPresent(columnSpan, forKey: .columnSpan)
        try container.encodeIfPresent(rowSpan, forKey: .rowSpan)
        try container.encode(filterBindings, forKey: .filterBindings)
        try container.encode(selectionBindings, forKey: .selectionBindings)
        try container.encodeIfPresent(visibleWhen, forKey: .visibleWhen)
        try container.encode(metrics, forKey: .metrics)
        try container.encode(checks, forKey: .checks)
        try container.encode(rows, forKey: .rows)
        try container.encode(sections, forKey: .sections)
        try container.encodeIfPresent(fields, forKey: .fields)
        try container.encodeIfPresent(dimension, forKey: .dimension)
        try container.encodeIfPresent(metric, forKey: .metric)
        try container.encode(viewModes, forKey: .viewModes)
        try container.encodeIfPresent(limit, forKey: .limit)
        try container.encodeIfPresent(orderBy, forKey: .orderBy)
        try container.encodeIfPresent(categoryKey, forKey: .categoryKey)
        try container.encodeIfPresent(valueKey, forKey: .valueKey)
        try container.encodeIfPresent(nameKey, forKey: .nameKey)
        try container.encodeIfPresent(format, forKey: .format)
        try container.encodeIfPresent(legendLimit, forKey: .legendLimit)
        try container.encodeIfPresent(dateField, forKey: .dateField)
        try container.encodeIfPresent(timeKey, forKey: .timeKey)
        try container.encodeIfPresent(chartType, forKey: .chartType)
        try container.encodeIfPresent(series, forKey: .series)
        try container.encode(containers, forKey: .containers)
        try container.encodeIfPresent(selectFirst, forKey: .selectFirst)
        try container.encodeIfPresent(layout, forKey: .layout)
        try container.encodeIfPresent(stateKey, forKey: .stateKey)
        try container.encodeIfPresent(schemaBasedForm, forKey: .schemaBasedForm)
        try container.encodeIfPresent(dashboard, forKey: .dashboard)
        try container.encodeIfPresent(reportRuntime, forKey: .reportRuntime)
        try container.encodeIfPresent(tabs, forKey: .tabs)
        try container.encodeIfPresent(dataStateBoundary, forKey: .dataStateBoundary)
        try container.encodeIfPresent(relationDrill, forKey: .relationDrill)
        try container.encodeIfPresent(notificationRules, forKey: .notificationRules)
        try container.encodeIfPresent(metricSummary, forKey: .metricSummary)
        try container.encodeIfPresent(detailView, forKey: .detailView)
        try container.encodeIfPresent(masterDetail, forKey: .masterDetail)
        try container.encodeIfPresent(mutationCommand, forKey: .mutationCommand)
        try container.encodeIfPresent(editableCollection, forKey: .editableCollection)
        try container.encodeIfPresent(assignmentPicker, forKey: .assignmentPicker)
        try container.encodeIfPresent(statusWorkflow, forKey: .statusWorkflow)
        try container.encodeIfPresent(treeEditor, forKey: .treeEditor)
        try container.encodeIfPresent(wizard, forKey: .wizard)
        try container.encodeIfPresent(uploadCollection, forKey: .uploadCollection)
        try container.encodeIfPresent(derivedDataSource, forKey: .derivedDataSource)
        try container.encodeIfPresent(permissionBoundary, forKey: .permissionBoundary)
        try container.encodeIfPresent(responsiveDataGrid, forKey: .responsiveDataGrid)
        try container.encodeIfPresent(historyDiff, forKey: .historyDiff)
        try container.encodeIfPresent(scheduleEditor, forKey: .scheduleEditor)
        try container.encodeIfPresent(draftForm, forKey: .draftForm)
        try container.encodeIfPresent(queryToolbar, forKey: .queryToolbar)
        try container.encodeIfPresent(stableTabs, forKey: .stableTabs)
        try container.encodeIfPresent(resourceHeader, forKey: .resourceHeader)
        try container.encode(items, forKey: .items)
        try container.encodeIfPresent(chart, forKey: .chart)
        try container.encodeIfPresent(table, forKey: .table)
        try container.encode(columns, forKey: .columns)
        try container.encodeIfPresent(density, forKey: .density)
        try container.encodeIfPresent(editableRows, forKey: .editableRows)
        try container.encodeIfPresent(quickFilter, forKey: .quickFilter)
        try container.encodeIfPresent(allowAdd, forKey: .allowAdd)
        try container.encodeIfPresent(allowRemove, forKey: .allowRemove)
        try container.encodeIfPresent(addRow, forKey: .addRow)
        try container.encodeIfPresent(removeRowLabel, forKey: .removeRowLabel)
        try container.encodeIfPresent(lookup, forKey: .lookup)
        try container.encodeIfPresent(geo, forKey: .geo)
        try container.encodeIfPresent(treeBrowser, forKey: .treeBrowser)
        try container.encodeIfPresent(fileBrowser, forKey: .fileBrowser)
        try container.encodeIfPresent(editor, forKey: .editor)
        try container.encodeIfPresent(chat, forKey: .chat)
        try container.encodeIfPresent(terminal, forKey: .terminal)
        try container.encode(actions, forKey: .actions)
        try container.encode(on, forKey: .on)
        try container.encodeIfPresent(reportBuilderRef, forKey: .reportBuilderRef)
        try container.encodeIfPresent(className, forKey: .className)
        try container.encode(reportBuilders, forKey: .reportBuilders)
        try container.encodeIfPresent(fetchData, forKey: .fetchData)
        try container.encodeIfPresent(target, forKey: .target)
        try container.encode(targetOverrides, forKey: .targetOverrides)
    }

    private static func synthesizedDashboard(
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> DashboardDef? {
        let summary = try? container.decodeIfPresent(DashboardSummaryDef.self, forKey: .summary)
        let compare = try? container.decodeIfPresent(DashboardCompareDef.self, forKey: .compare)
        let kpiTable = try? container.decodeIfPresent(DashboardKPITableDef.self, forKey: .kpiTable)
        let filters = Self.dashboardFilters(from: container)
        let timeline = try? container.decodeIfPresent(DashboardTimelineDef.self, forKey: .timeline)
        let dimensions = try? container.decodeIfPresent(DashboardDimensionsDef.self, forKey: .dimensions)
        let messages = try? container.decodeIfPresent(DashboardMessagesDef.self, forKey: .messages)
        let status = try? container.decodeIfPresent(DashboardStatusDef.self, forKey: .status)
        let feed = try? container.decodeIfPresent(DashboardFeedDef.self, forKey: .feed)
        let badges = try? container.decodeIfPresent(DashboardBadgesDef.self, forKey: .badges)
        let report = try? container.decodeIfPresent(DashboardReportDef.self, forKey: .report)
        let reportBuilder = try? container.decodeIfPresent(DashboardReportBuilderDef.self, forKey: .reportBuilder)
        let reportRuntime = try? container.decodeIfPresent(JSONValue.self, forKey: .reportRuntime)
        let detail = try? container.decodeIfPresent(DashboardDetailDef.self, forKey: .detail)

        guard summary != nil
            || compare != nil
            || kpiTable != nil
            || filters != nil
            || timeline != nil
            || dimensions != nil
            || messages != nil
            || status != nil
            || feed != nil
            || badges != nil
            || report != nil
            || reportBuilder != nil
            || reportRuntime != nil
            || detail != nil else {
            return nil
        }

        return DashboardDef(
            summary: summary,
            compare: compare,
            kpiTable: kpiTable,
            filters: filters,
            timeline: timeline,
            dimensions: dimensions,
            messages: messages,
            status: status,
            feed: feed,
            badges: badges,
            report: report,
            reportBuilder: reportBuilder,
            reportRuntime: reportRuntime,
            detail: detail
        )
    }

    private static func dashboardFilters(
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> DashboardFiltersDef? {
        if let filters = try? container.decodeIfPresent(DashboardFiltersDef.self, forKey: .filters) {
            return filters
        }
        let kind = (try? container.decodeIfPresent(String.self, forKey: .kind))??.trimmingCharacters(in: .whitespacesAndNewlines)
        guard kind == "dashboard.filters",
              let items = try? container.decodeIfPresent([ItemDef].self, forKey: .items),
              !items.isEmpty else {
            return nil
        }
        return DashboardFiltersDef(
            items: items.map { item in
                DashboardFilterItemDef(
                    id: item.id,
                    label: item.label,
                    field: item.field,
                    multiple: item.multiple,
                    options: item.options.map { option in
                        DashboardFilterOptionDef(
                            label: option.label,
                            value: option.value,
                            defaultValue: option.default
                        )
                    }
                )
            }
        )
    }
}

public struct DataSourceDef: Codable, Sendable {
    public var filterSet: [JSONValue] = []
    public var quickFilterSet: String? = nil
    public var filterMode: String? = nil
    public var paginationMode: String? = nil
    public let service: DataSourceServiceDef?
    public let cardinality: String?
    public let selectionMode: String?
    public let autoSelect: Bool?
    public let autoFetch: Bool?
    public let uniqueKey: [DataSourceUniqueKeyDef]
    public let selectors: DataSourceSelectorDef?
    public internal(set) var paging: DataSourcePagingDef?
    public let params: [String: String]
    public let parameters: [ParameterDef]
    public let uri: String?
    public let method: String?
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]
    public let resourceModelRef: String?

    enum CodingKeys: String, CodingKey {
        case service
        case paginationMode
        case filterMode
        case filterSet, quickFilterSet
        case cardinality
        case selectionMode
        case autoSelect
        case autoFetch
        case uniqueKey
        case selectors
        case paging
        case params
        case parameters
        case uri
        case method
        case on
        case target
        case targetOverrides
        case resourceModelRef
    }

    public init(
        service: DataSourceServiceDef? = nil,
        cardinality: String? = nil,
        selectionMode: String? = nil,
        autoSelect: Bool? = nil,
        autoFetch: Bool? = nil,
        uniqueKey: [DataSourceUniqueKeyDef] = [],
        selectors: DataSourceSelectorDef? = nil,
        paging: DataSourcePagingDef? = nil,
        params: [String: String] = [:],
        parameters: [ParameterDef] = [],
        uri: String? = nil,
        method: String? = nil,
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:],
        resourceModelRef: String? = nil
    ) {
        self.service = service
        self.cardinality = cardinality
        self.selectionMode = selectionMode
        self.autoSelect = autoSelect
        self.autoFetch = autoFetch
        self.uniqueKey = uniqueKey
        self.selectors = selectors
        self.paging = paging
        self.params = params
        self.parameters = parameters
        self.uri = uri
        self.method = method
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
        self.resourceModelRef = resourceModelRef
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        service = try container.decodeIfPresent(DataSourceServiceDef.self, forKey: .service)
        paginationMode = try container.decodeIfPresent(String.self, forKey: .paginationMode)
        filterMode = try container.decodeIfPresent(String.self, forKey: .filterMode)
        filterSet = try container.decodeIfPresent([JSONValue].self, forKey: .filterSet) ?? []
        quickFilterSet = try container.decodeIfPresent(String.self, forKey: .quickFilterSet)
        cardinality = try container.decodeIfPresent(String.self, forKey: .cardinality)
        selectionMode = try container.decodeIfPresent(String.self, forKey: .selectionMode)
        autoSelect = try container.decodeIfPresent(Bool.self, forKey: .autoSelect)
        autoFetch = try container.decodeIfPresent(Bool.self, forKey: .autoFetch)
        uniqueKey = try container.decodeIfPresent([DataSourceUniqueKeyDef].self, forKey: .uniqueKey) ?? []
        selectors = try container.decodeIfPresent(DataSourceSelectorDef.self, forKey: .selectors)
        paging = try container.decodeIfPresent(DataSourcePagingDef.self, forKey: .paging)
        params = try container.decodeIfPresent([String: String].self, forKey: .params) ?? [:]
        parameters = try container.decodeIfPresent([ParameterDef].self, forKey: .parameters) ?? []
        uri = try container.decodeIfPresent(String.self, forKey: .uri)
        method = try container.decodeIfPresent(String.self, forKey: .method)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
        resourceModelRef = try container.decodeIfPresent(String.self, forKey: .resourceModelRef)
    }
}

public struct DataSourceUniqueKeyDef: Codable, Sendable, Equatable {
    public let field: String?
    public let parameter: String?

    public init(field: String? = nil, parameter: String? = nil) {
        self.field = field
        self.parameter = parameter
    }
}

public struct DataSourceServiceDef: Codable, Sendable {
    public let endpoint: String?
    public let uri: String?
    public let method: String?

    public init(
        endpoint: String? = nil,
        uri: String? = nil,
        method: String? = nil
    ) {
        self.endpoint = endpoint
        self.uri = uri
        self.method = method
    }
}

public struct DataSourceSelectorDef: Codable, Sendable {
    public let data: String?
    public let dataInfo: String?
    public let metrics: String?
}

public struct DataSourcePagingDef: Codable, Sendable {
    public let mode: String?
    public let size: Int?
    public let enabled: Bool?
    public let aggregate: Bool?
    public let maxPages: Int?
    public let parameters: [String: String]
    public let dataInfoSelectors: [String: String]

    public init(
        mode: String? = nil,
        size: Int? = nil,
        enabled: Bool? = nil,
        aggregate: Bool? = nil,
        maxPages: Int? = nil,
        parameters: [String: String] = [:],
        dataInfoSelectors: [String: String] = [:]
    ) {
        self.mode = mode
        self.size = size
        self.enabled = enabled
        self.aggregate = aggregate
        self.maxPages = maxPages
        self.parameters = parameters
        self.dataInfoSelectors = dataInfoSelectors
    }

    private enum CodingKeys: String, CodingKey {
        case mode
        case size
        case enabled
        case aggregate, maxPages
        case parameters
        case dataInfoSelectors
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        mode = try container.decodeIfPresent(String.self, forKey: .mode)
        size = try container.decodeIfPresent(Int.self, forKey: .size)
        enabled = try container.decodeIfPresent(Bool.self, forKey: .enabled)
        aggregate = try container.decodeIfPresent(Bool.self, forKey: .aggregate)
        maxPages = try container.decodeIfPresent(Int.self, forKey: .maxPages)
        parameters = try container.decodeIfPresent([String: String].self, forKey: .parameters) ?? [:]
        dataInfoSelectors = try container.decodeIfPresent([String: String].self, forKey: .dataInfoSelectors) ?? [:]
    }
}

public struct SchemaBasedFormDef: Codable, Sendable {
    public let id: String?
    public let dataBinding: String?
    public let dataSourceRef: String?
    public let fields: [FormFieldDef]
    public let schema: JSONValue?
    public let showSubmit: Bool?
    public let on: [EventExecutionDef]

    enum CodingKeys: String, CodingKey {
        case id
        case dataBinding
        case dataSourceRef
        case fields
        case schema
        case showSubmit
        case on
    }

    enum LegacyCodingKeys: String, CodingKey {
        case datasourceRef
    }

    public init(
        id: String? = nil,
        dataBinding: String? = nil,
        dataSourceRef: String? = nil,
        fields: [FormFieldDef] = [],
        schema: JSONValue? = nil,
        showSubmit: Bool? = nil,
        on: [EventExecutionDef] = []
    ) {
        self.id = id
        self.dataBinding = dataBinding
        self.dataSourceRef = dataSourceRef
        self.fields = fields
        self.schema = schema
        self.showSubmit = showSubmit
        self.on = on
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let legacyContainer = try decoder.container(keyedBy: LegacyCodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        dataBinding = try container.decodeIfPresent(String.self, forKey: .dataBinding)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
            ?? legacyContainer.decodeIfPresent(String.self, forKey: .datasourceRef)
        fields = try container.decodeIfPresent([FormFieldDef].self, forKey: .fields) ?? []
        schema = try container.decodeIfPresent(JSONValue.self, forKey: .schema)
        showSubmit = try container.decodeIfPresent(Bool.self, forKey: .showSubmit)
        on = try container.decodeIfPresent([EventExecutionDef].self, forKey: .on) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encodeIfPresent(dataBinding, forKey: .dataBinding)
        try container.encodeIfPresent(dataSourceRef, forKey: .dataSourceRef)
        try container.encode(fields, forKey: .fields)
        try container.encodeIfPresent(schema, forKey: .schema)
        try container.encodeIfPresent(showSubmit, forKey: .showSubmit)
        try container.encode(on, forKey: .on)
    }
}

public struct FormFieldDef: Codable, Sendable, Identifiable {
    public let name: String?
    public let label: String?
    public let type: String?
    public let required: Bool?
    public let enumValues: [String]
    public let defaultValue: JSONValue?
    public let widget: String?
    public let placeholder: String?
    public let lookup: JSONValue?

    enum CodingKeys: String, CodingKey {
        case name
        case label
        case type
        case required
        case enumValues = "enum"
        case defaultValue = "default"
        case widget
        case placeholder
        case lookup
    }

    public init(
        name: String? = nil,
        label: String? = nil,
        type: String? = nil,
        required: Bool? = nil,
        enumValues: [String] = [],
        defaultValue: JSONValue? = nil,
        widget: String? = nil,
        placeholder: String? = nil,
        lookup: JSONValue? = nil
    ) {
        self.name = name
        self.label = label
        self.type = type
        self.required = required
        self.enumValues = enumValues
        self.defaultValue = defaultValue
        self.widget = widget
        self.placeholder = placeholder
        self.lookup = lookup
    }

    public var id: String { name ?? label ?? UUID().uuidString }
}

public struct DashboardDef: Codable, Sendable {
    public let key: String?
    public let visibleWhen: DashboardConditionDef?
    public let summary: DashboardSummaryDef?
    public let compare: DashboardCompareDef?
    public let kpiTable: DashboardKPITableDef?
    public let filters: DashboardFiltersDef?
    public let timeline: DashboardTimelineDef?
    public let dimensions: DashboardDimensionsDef?
    public let messages: DashboardMessagesDef?
    public let status: DashboardStatusDef?
    public let feed: DashboardFeedDef?
    public let badges: DashboardBadgesDef?
    public let report: DashboardReportDef?
    public let reportBuilderRef: String?
    public let reportBuilders: [String: DashboardReportBuilderVariantDef]
    public let reportBuilder: DashboardReportBuilderDef?
    public let reportRuntime: JSONValue?
    public let detail: DashboardDetailDef?

    private enum CodingKeys: String, CodingKey {
        case key
        case visibleWhen
        case summary
        case compare
        case kpiTable
        case filters
        case timeline
        case dimensions
        case messages
        case status
        case feed
        case badges
        case report
        case reportBuilderRef
        case reportBuilders
        case reportBuilder
        case reportRuntime
        case detail
    }

    public init(
        key: String? = nil,
        visibleWhen: DashboardConditionDef? = nil,
        summary: DashboardSummaryDef? = nil,
        compare: DashboardCompareDef? = nil,
        kpiTable: DashboardKPITableDef? = nil,
        filters: DashboardFiltersDef? = nil,
        timeline: DashboardTimelineDef? = nil,
        dimensions: DashboardDimensionsDef? = nil,
        messages: DashboardMessagesDef? = nil,
        status: DashboardStatusDef? = nil,
        feed: DashboardFeedDef? = nil,
        badges: DashboardBadgesDef? = nil,
        report: DashboardReportDef? = nil,
        reportBuilderRef: String? = nil,
        reportBuilders: [String: DashboardReportBuilderVariantDef] = [:],
        reportBuilder: DashboardReportBuilderDef? = nil,
        reportRuntime: JSONValue? = nil,
        detail: DashboardDetailDef? = nil
    ) {
        self.key = key
        self.visibleWhen = visibleWhen
        self.summary = summary
        self.compare = compare
        self.kpiTable = kpiTable
        self.filters = filters
        self.timeline = timeline
        self.dimensions = dimensions
        self.messages = messages
        self.status = status
        self.feed = feed
        self.badges = badges
        self.report = report
        self.reportBuilderRef = reportBuilderRef
        self.reportBuilders = reportBuilders
        self.reportBuilder = reportBuilder
        self.reportRuntime = reportRuntime
        self.detail = detail
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        key = try container.decodeIfPresent(String.self, forKey: .key)
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        summary = try container.decodeIfPresent(DashboardSummaryDef.self, forKey: .summary)
        compare = try container.decodeIfPresent(DashboardCompareDef.self, forKey: .compare)
        kpiTable = try container.decodeIfPresent(DashboardKPITableDef.self, forKey: .kpiTable)
        filters = try container.decodeIfPresent(DashboardFiltersDef.self, forKey: .filters)
        timeline = try container.decodeIfPresent(DashboardTimelineDef.self, forKey: .timeline)
        dimensions = try container.decodeIfPresent(DashboardDimensionsDef.self, forKey: .dimensions)
        messages = try container.decodeIfPresent(DashboardMessagesDef.self, forKey: .messages)
        status = try container.decodeIfPresent(DashboardStatusDef.self, forKey: .status)
        feed = try container.decodeIfPresent(DashboardFeedDef.self, forKey: .feed)
        badges = try container.decodeIfPresent(DashboardBadgesDef.self, forKey: .badges)
        report = try container.decodeIfPresent(DashboardReportDef.self, forKey: .report)
        reportBuilderRef = try container.decodeIfPresent(String.self, forKey: .reportBuilderRef)
        reportBuilders = try container.decodeIfPresent([String: DashboardReportBuilderVariantDef].self, forKey: .reportBuilders) ?? [:]
        reportBuilder = try container.decodeIfPresent(DashboardReportBuilderDef.self, forKey: .reportBuilder)
        reportRuntime = try container.decodeIfPresent(JSONValue.self, forKey: .reportRuntime)
        detail = try container.decodeIfPresent(DashboardDetailDef.self, forKey: .detail)
    }
}

public struct DashboardReportBuilderDef: Codable, Sendable {
    public let reportOptions: [JSONValue]
    public let title: String?
    public let subtitle: String?
    public let hooks: ReportBuilderHooksDef?
    public let filterPresentation: String?
    public let showFilterCategoryBar: Bool?
    public let hiddenDynamicGroupIds: [String]
    public let notices: [ReportBuilderNoticeDef]
    public let dataSources: [ReportBuilderPublishedDataSourceDef]
    public let primaryMeasure: String?
    public let measureSections: [ReportBuilderMeasureSectionDef]
    public let measures: [ReportBuilderMeasureDef]
    public let computedMeasures: [ReportBuilderMeasureDef]
    public let dimensions: [ReportBuilderDimensionDef]
    public let staticFilters: [ReportBuilderStaticFilterDef]
    public let dynamicFilterGroups: [ReportBuilderDynamicFilterGroupDef]
    public let dynamicFilterFamilies: [ReportBuilderDynamicFilterFamilyDef]
    public let predicateBuckets: [ReportBuilderPredicateBucketDef]
    public let predicateGroups: [ReportBuilderPredicateGroupDef]
    public let predicates: [ReportBuilderPredicateDef]
    public let resultCategories: [String]
    public let groupBy: ReportBuilderGroupByDef?
    public let unifiedFamilyRows: Bool
    public let showResultHeader: Bool?
    public let result: ReportBuilderResultDef?

    enum CodingKeys: String, CodingKey {
        case reportOptions
        case title
        case subtitle
        case hooks
        case filterPresentation
        case showFilterCategoryBar
        case hiddenDynamicGroupIds
        case notices
        case dataSources
        case primaryMeasure
        case measureSections
        case measures
        case computedMeasures
        case dimensions
        case staticFilters
        case dynamicFilterGroups
        case dynamicFilterFamilies
        case predicateBuckets
        case predicateGroups
        case predicates
        case resultCategories
        case groupBy
        case unifiedFamilyRows
        case showResultHeader
        case result
    }

    private enum LegacyCodingKeys: String, CodingKey {
        case forecastCategories
    }

    public init(
        reportOptions: [JSONValue] = [],
        title: String? = nil,
        subtitle: String? = nil,
        hooks: ReportBuilderHooksDef? = nil,
        filterPresentation: String? = nil,
        showFilterCategoryBar: Bool? = nil,
        hiddenDynamicGroupIds: [String] = [],
        notices: [ReportBuilderNoticeDef] = [],
        dataSources: [ReportBuilderPublishedDataSourceDef] = [],
        primaryMeasure: String? = nil,
        measureSections: [ReportBuilderMeasureSectionDef] = [],
        measures: [ReportBuilderMeasureDef] = [],
        computedMeasures: [ReportBuilderMeasureDef] = [],
        dimensions: [ReportBuilderDimensionDef] = [],
        staticFilters: [ReportBuilderStaticFilterDef] = [],
        dynamicFilterGroups: [ReportBuilderDynamicFilterGroupDef] = [],
        dynamicFilterFamilies: [ReportBuilderDynamicFilterFamilyDef] = [],
        predicateBuckets: [ReportBuilderPredicateBucketDef] = [],
        predicateGroups: [ReportBuilderPredicateGroupDef] = [],
        predicates: [ReportBuilderPredicateDef] = [],
        resultCategories: [String] = [],
        groupBy: ReportBuilderGroupByDef? = nil,
        unifiedFamilyRows: Bool = false,
        showResultHeader: Bool? = nil,
        result: ReportBuilderResultDef? = nil
    ) {
        self.reportOptions = reportOptions
        self.title = title
        self.subtitle = subtitle
        self.hooks = hooks
        self.filterPresentation = filterPresentation
        self.showFilterCategoryBar = showFilterCategoryBar
        self.hiddenDynamicGroupIds = hiddenDynamicGroupIds
        self.notices = notices
        self.dataSources = dataSources
        self.primaryMeasure = primaryMeasure
        self.measureSections = measureSections
        self.measures = measures
        self.computedMeasures = computedMeasures
        self.dimensions = dimensions
        self.staticFilters = staticFilters
        self.dynamicFilterGroups = dynamicFilterGroups
        self.dynamicFilterFamilies = dynamicFilterFamilies
        self.predicateBuckets = predicateBuckets
        self.predicateGroups = predicateGroups
        self.predicates = predicates
        self.resultCategories = resultCategories
        self.groupBy = groupBy
        self.unifiedFamilyRows = unifiedFamilyRows
        self.showResultHeader = showResultHeader
        self.result = result
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        reportOptions = (try? container.decodeIfPresent([JSONValue].self, forKey: .reportOptions)) ?? []
        title = try container.decodeIfPresent(String.self, forKey: .title)
        subtitle = try container.decodeIfPresent(String.self, forKey: .subtitle)
        hooks = try container.decodeIfPresent(ReportBuilderHooksDef.self, forKey: .hooks)
        filterPresentation = try container.decodeIfPresent(String.self, forKey: .filterPresentation)
        showFilterCategoryBar = try container.decodeIfPresent(Bool.self, forKey: .showFilterCategoryBar)
        hiddenDynamicGroupIds = try container.decodeIfPresent([String].self, forKey: .hiddenDynamicGroupIds) ?? []
        notices = try container.decodeIfPresent([ReportBuilderNoticeDef].self, forKey: .notices) ?? []
        dataSources = try container.decodeIfPresent([ReportBuilderPublishedDataSourceDef].self, forKey: .dataSources) ?? []
        primaryMeasure = try container.decodeIfPresent(String.self, forKey: .primaryMeasure)
        measureSections = try container.decodeIfPresent([ReportBuilderMeasureSectionDef].self, forKey: .measureSections) ?? []
        measures = try container.decodeIfPresent([ReportBuilderMeasureDef].self, forKey: .measures) ?? []
        computedMeasures = try container.decodeIfPresent([ReportBuilderMeasureDef].self, forKey: .computedMeasures) ?? []
        dimensions = try container.decodeIfPresent([ReportBuilderDimensionDef].self, forKey: .dimensions) ?? []
        staticFilters = try container.decodeIfPresent([ReportBuilderStaticFilterDef].self, forKey: .staticFilters) ?? []
        dynamicFilterGroups = try container.decodeIfPresent([ReportBuilderDynamicFilterGroupDef].self, forKey: .dynamicFilterGroups) ?? []
        dynamicFilterFamilies = try container.decodeIfPresent([ReportBuilderDynamicFilterFamilyDef].self, forKey: .dynamicFilterFamilies) ?? []
        predicateBuckets = try container.decodeIfPresent([ReportBuilderPredicateBucketDef].self, forKey: .predicateBuckets) ?? []
        predicateGroups = try container.decodeIfPresent([ReportBuilderPredicateGroupDef].self, forKey: .predicateGroups) ?? []
        predicates = try container.decodeIfPresent([ReportBuilderPredicateDef].self, forKey: .predicates) ?? []
        let legacyContainer = try decoder.container(keyedBy: LegacyCodingKeys.self)
        resultCategories = try container.decodeIfPresent([String].self, forKey: .resultCategories)
            ?? legacyContainer.decodeIfPresent([String].self, forKey: .forecastCategories)
            ?? []
        groupBy = try container.decodeIfPresent(ReportBuilderGroupByDef.self, forKey: .groupBy)
        unifiedFamilyRows = try container.decodeIfPresent(Bool.self, forKey: .unifiedFamilyRows) ?? false
        showResultHeader = try container.decodeIfPresent(Bool.self, forKey: .showResultHeader)
        result = try container.decodeIfPresent(ReportBuilderResultDef.self, forKey: .result)
    }
}

public struct ReportBuilderPublishedDataSourceDef: Codable, Sendable, Equatable {
    public let id: String
    public let dataSourceRef: String
    public let request: [String: JSONValue]
    public let hasDeclaredRequest: Bool
    public let scope: [String: JSONValue]
    public let fields: [[String: JSONValue]]
    public let scopeParams: [[String: JSONValue]]
    public let scopeParamOptions: [[String: JSONValue]]
    public let source: [String: JSONValue]
    public let capabilities: [String: JSONValue]
    public let resultContract: [String: JSONValue]

    public init(
        id: String,
        dataSourceRef: String,
        request: [String: JSONValue]? = nil,
        scope: [String: JSONValue] = [:],
        fields: [[String: JSONValue]] = [],
        scopeParams: [[String: JSONValue]] = [],
        scopeParamOptions: [[String: JSONValue]] = [],
        source: [String: JSONValue] = [:], capabilities: [String: JSONValue] = [:], resultContract: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.dataSourceRef = dataSourceRef
        self.request = request ?? [:]
        self.hasDeclaredRequest = request != nil
        self.scope = scope
        self.fields = fields
        self.scopeParams = scopeParams
        self.scopeParamOptions = scopeParamOptions
        self.source = source; self.capabilities = capabilities; self.resultContract = resultContract
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case dataSourceRef
        case request
        case scope
        case fields
        case scopeParams, scopeParamOptions, source, capabilities, resultContract
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        dataSourceRef = try container.decode(String.self, forKey: .dataSourceRef)
        let declaredRequest = try container.decodeIfPresent([String: JSONValue].self, forKey: .request)
        request = declaredRequest ?? [:]
        hasDeclaredRequest = declaredRequest != nil
        scope = try container.decodeIfPresent([String: JSONValue].self, forKey: .scope) ?? [:]
        fields = try container.decodeIfPresent([[String: JSONValue]].self, forKey: .fields) ?? []
        scopeParams = try container.decodeIfPresent([[String: JSONValue]].self, forKey: .scopeParams) ?? []
        scopeParamOptions = try container.decodeIfPresent([[String: JSONValue]].self, forKey: .scopeParamOptions) ?? []
        source = try container.decodeIfPresent([String: JSONValue].self, forKey: .source) ?? [:]
        capabilities = try container.decodeIfPresent([String: JSONValue].self, forKey: .capabilities) ?? [:]
        resultContract = try container.decodeIfPresent([String: JSONValue].self, forKey: .resultContract) ?? [:]
    }
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id); try container.encode(dataSourceRef, forKey: .dataSourceRef)
        if hasDeclaredRequest { try container.encode(request, forKey: .request) }
        try container.encode(scope, forKey: .scope); try container.encode(fields, forKey: .fields)
        try container.encode(scopeParams, forKey: .scopeParams); try container.encode(scopeParamOptions, forKey: .scopeParamOptions)
        try container.encode(source, forKey: .source); try container.encode(capabilities, forKey: .capabilities); try container.encode(resultContract, forKey: .resultContract)
    }

}

public struct DashboardReportBuilderVariantDef: Codable, Sendable {
    public let label: String?
    public let dataSourceRef: String?
    public let reportBuilder: DashboardReportBuilderDef?
    public let targetOverrides: [String: JSONValue]

    private enum CodingKeys: String, CodingKey {
        case label
        case dataSourceRef
        case reportBuilder
        case targetOverrides
    }

    public init(
        label: String? = nil,
        dataSourceRef: String? = nil,
        reportBuilder: DashboardReportBuilderDef? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.label = label
        self.dataSourceRef = dataSourceRef
        self.reportBuilder = reportBuilder
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        reportBuilder = try container.decodeIfPresent(DashboardReportBuilderDef.self, forKey: .reportBuilder)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ReportBuilderHooksDef: Codable, Sendable {
    public let initializeState: String?
    public let buildRequest: String?
    public let resolveLookup: String?

    public init(
        initializeState: String? = nil,
        buildRequest: String? = nil,
        resolveLookup: String? = nil
    ) {
        self.initializeState = initializeState
        self.buildRequest = buildRequest
        self.resolveLookup = resolveLookup
    }
}

public struct ReportBuilderNoticeDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let level: String?
    public let title: String?
    public let description: String?
    public let sourcePath: String?

    public init(
        id: String? = nil,
        level: String? = nil,
        title: String? = nil,
        description: String? = nil,
        sourcePath: String? = nil
    ) {
        self.id = id
        self.level = level
        self.title = title
        self.description = description
        self.sourcePath = sourcePath
    }
}

public struct ReportBuilderMeasureSectionDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?

    public init(id: String? = nil, label: String? = nil) {
        self.id = id
        self.label = label
    }
}

public struct ReportBuilderGroupByDef: Codable, Sendable {
    public let defaultValue: String?
    public let options: [ReportBuilderGroupByOptionDef]

    enum CodingKeys: String, CodingKey {
        case defaultValue = "default"
        case options
    }

    public init(defaultValue: String? = nil, options: [ReportBuilderGroupByOptionDef] = []) {
        self.defaultValue = defaultValue
        self.options = options
    }
}

public struct ReportBuilderGroupByOptionDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let value: String?
    public let label: String?
    public let dimensionId: String?
    public let paramPath: String?
    public let paramValue: JSONValue?

    public init(
        id: String? = nil,
        value: String? = nil,
        label: String? = nil,
        dimensionId: String? = nil,
        paramPath: String? = nil,
        paramValue: JSONValue? = nil
    ) {
        self.id = id
        self.value = value
        self.label = label
        self.dimensionId = dimensionId
        self.paramPath = paramPath
        self.paramValue = paramValue
    }
}

public struct ReportBuilderMeasureDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let key: String?
    public let label: String?
    public let section: String?
    public let format: String?
    public let paramPath: String?
    public let defaultValue: Bool?
    public let color: String?
    public let hidden: Bool?
    public let dependencies: [String]
    public let compute: ReportBuilderComputeDef?

    enum CodingKeys: String, CodingKey {
        case id
        case key
        case label
        case section
        case format
        case paramPath
        case defaultValue = "default"
        case color
        case hidden
        case dependencies
        case compute
    }

    public init(
        id: String? = nil,
        key: String? = nil,
        label: String? = nil,
        section: String? = nil,
        format: String? = nil,
        paramPath: String? = nil,
        defaultValue: Bool? = nil,
        color: String? = nil,
        hidden: Bool? = nil,
        dependencies: [String] = [],
        compute: ReportBuilderComputeDef? = nil
    ) {
        self.id = id
        self.key = key
        self.label = label
        self.section = section
        self.format = format
        self.paramPath = paramPath
        self.defaultValue = defaultValue
        self.color = color
        self.hidden = hidden
        self.dependencies = dependencies
        self.compute = compute
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        key = try container.decodeIfPresent(String.self, forKey: .key)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        section = try container.decodeIfPresent(String.self, forKey: .section)
        format = try container.decodeIfPresent(String.self, forKey: .format)
        paramPath = try container.decodeIfPresent(String.self, forKey: .paramPath)
        defaultValue = try container.decodeIfPresent(Bool.self, forKey: .defaultValue)
        color = try container.decodeIfPresent(String.self, forKey: .color)
        hidden = try container.decodeIfPresent(Bool.self, forKey: .hidden)
        dependencies = try container.decodeIfPresent([String].self, forKey: .dependencies) ?? []
        compute = try container.decodeIfPresent(ReportBuilderComputeDef.self, forKey: .compute)
    }

    public var identityKey: String { key ?? id ?? UUID().uuidString }
}

public struct ReportBuilderComputeDef: Codable, Sendable {
    public let type: String?
    public let numerator: String?
    public let denominator: String?
    public let scale: Double?
    public let decimals: Int?

    public init(
        type: String? = nil,
        numerator: String? = nil,
        denominator: String? = nil,
        scale: Double? = nil,
        decimals: Int? = nil
    ) {
        self.type = type
        self.numerator = numerator
        self.denominator = denominator
        self.scale = scale
        self.decimals = decimals
    }
}

public struct ReportBuilderDimensionDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let key: String?
    public let displayKey: String?
    public let label: String?
    public let format: String?
    public let paramPath: String?
    public let defaultValue: Bool?
    public let chartAxis: Bool?
    public let hidden: Bool?
    public let runtimeFilter: ReportBuilderRuntimeFilterDef?

    enum CodingKeys: String, CodingKey {
        case id
        case key
        case displayKey
        case label
        case format
        case paramPath
        case defaultValue = "default"
        case chartAxis
        case hidden
        case runtimeFilter
    }

    public init(
        id: String? = nil,
        key: String? = nil,
        displayKey: String? = nil,
        label: String? = nil,
        format: String? = nil,
        paramPath: String? = nil,
        defaultValue: Bool? = nil,
        chartAxis: Bool? = nil,
        hidden: Bool? = nil,
        runtimeFilter: ReportBuilderRuntimeFilterDef? = nil
    ) {
        self.id = id
        self.key = key
        self.displayKey = displayKey
        self.label = label
        self.format = format
        self.paramPath = paramPath
        self.defaultValue = defaultValue
        self.chartAxis = chartAxis
        self.hidden = hidden
        self.runtimeFilter = runtimeFilter
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        key = try container.decodeIfPresent(String.self, forKey: .key)
        displayKey = try container.decodeIfPresent(String.self, forKey: .displayKey)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        format = try container.decodeIfPresent(String.self, forKey: .format)
        paramPath = try container.decodeIfPresent(String.self, forKey: .paramPath)
        defaultValue = try container.decodeIfPresent(Bool.self, forKey: .defaultValue)
        chartAxis = try container.decodeIfPresent(Bool.self, forKey: .chartAxis)
        hidden = try container.decodeIfPresent(Bool.self, forKey: .hidden)
        runtimeFilter = try container.decodeIfPresent(ReportBuilderRuntimeFilterDef.self, forKey: .runtimeFilter)
    }

    public var identityKey: String { key ?? id ?? UUID().uuidString }
}

public struct ReportBuilderRuntimeFilterDef: Codable, Sendable {
    public let includeParamPath: String?
    public let excludeParamPath: String?
    public let format: String?
    public let parentField: String?

    public init(
        includeParamPath: String? = nil,
        excludeParamPath: String? = nil,
        format: String? = nil,
        parentField: String? = nil
    ) {
        self.includeParamPath = includeParamPath
        self.excludeParamPath = excludeParamPath
        self.format = format
        self.parentField = parentField
    }
}

public struct ReportBuilderResultDef: Codable, Sendable {
    public let chartCreationMode: String?
    public let defaultMode: String?
    public let viewModes: [String]
    public let chartType: String?
    public let chartDataMode: String?
    public let chartRowLimit: Int?
    public let chartDataLimit: Int?
    public let chartWizard: ReportBuilderChartWizardDef?
    public let autoApplyDefaultChartOnResult: Bool?
    public let defaultChartSpecs: [ReportBuilderChartSpecDef]

    enum CodingKeys: String, CodingKey {
        case chartCreationMode
        case defaultMode
        case viewModes
        case chartType
        case chartDataMode
        case chartRowLimit
        case chartDataLimit
        case chartWizard
        case autoApplyDefaultChartOnResult
        case defaultChartSpecs
    }

    public init(
        chartCreationMode: String? = nil,
        defaultMode: String? = nil,
        viewModes: [String] = [],
        chartType: String? = nil,
        chartDataMode: String? = nil,
        chartRowLimit: Int? = nil,
        chartDataLimit: Int? = nil,
        chartWizard: ReportBuilderChartWizardDef? = nil,
        autoApplyDefaultChartOnResult: Bool? = nil,
        defaultChartSpecs: [ReportBuilderChartSpecDef] = []
    ) {
        self.chartCreationMode = chartCreationMode
        self.defaultMode = defaultMode
        self.viewModes = viewModes
        self.chartType = chartType
        self.chartDataMode = chartDataMode
        self.chartRowLimit = chartRowLimit
        self.chartDataLimit = chartDataLimit
        self.chartWizard = chartWizard
        self.autoApplyDefaultChartOnResult = autoApplyDefaultChartOnResult
        self.defaultChartSpecs = defaultChartSpecs
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        chartCreationMode = try container.decodeIfPresent(String.self, forKey: .chartCreationMode)
        defaultMode = try container.decodeIfPresent(String.self, forKey: .defaultMode)
        viewModes = try container.decodeIfPresent([String].self, forKey: .viewModes) ?? []
        chartType = try container.decodeIfPresent(String.self, forKey: .chartType)
        chartDataMode = try container.decodeIfPresent(String.self, forKey: .chartDataMode)
        chartRowLimit = try container.decodeFlexibleIntIfPresent(forKey: .chartRowLimit)
        chartDataLimit = try container.decodeFlexibleIntIfPresent(forKey: .chartDataLimit)
        chartWizard = try container.decodeIfPresent(ReportBuilderChartWizardDef.self, forKey: .chartWizard)
        autoApplyDefaultChartOnResult = try container.decodeIfPresent(Bool.self, forKey: .autoApplyDefaultChartOnResult)
        defaultChartSpecs = try container.decodeIfPresent([ReportBuilderChartSpecDef].self, forKey: .defaultChartSpecs) ?? []
    }
}

public struct ReportBuilderStaticFilterDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let type: String?
    public let required: Bool?
    public let multiple: Bool?
    public let paramPath: String?
    public let startParamPath: String?
    public let endParamPath: String?
    public let options: [ReportBuilderStaticFilterOptionDef]
    public let defaultValue: JSONValue?

    enum CodingKeys: String, CodingKey {
        case id
        case label
        case type
        case required
        case multiple
        case paramPath
        case startParamPath
        case endParamPath
        case options
        case defaultValue = "default"
    }

    public var identityKey: String { id ?? label ?? UUID().uuidString }

    public init(
        id: String? = nil,
        label: String? = nil,
        type: String? = nil,
        required: Bool? = nil,
        multiple: Bool? = nil,
        paramPath: String? = nil,
        startParamPath: String? = nil,
        endParamPath: String? = nil,
        options: [ReportBuilderStaticFilterOptionDef] = [],
        defaultValue: JSONValue? = nil
    ) {
        self.id = id
        self.label = label
        self.type = type
        self.required = required
        self.multiple = multiple
        self.paramPath = paramPath
        self.startParamPath = startParamPath
        self.endParamPath = endParamPath
        self.options = options
        self.defaultValue = defaultValue
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        required = try container.decodeIfPresent(Bool.self, forKey: .required)
        multiple = try container.decodeIfPresent(Bool.self, forKey: .multiple)
        paramPath = try container.decodeIfPresent(String.self, forKey: .paramPath)
        startParamPath = try container.decodeIfPresent(String.self, forKey: .startParamPath)
        endParamPath = try container.decodeIfPresent(String.self, forKey: .endParamPath)
        options = try container.decodeIfPresent([ReportBuilderStaticFilterOptionDef].self, forKey: .options) ?? []
        defaultValue = try container.decodeIfPresent(JSONValue.self, forKey: .defaultValue)
    }
}

public struct ReportBuilderStaticFilterOptionDef: Codable, Sendable, Identifiable {
    public let value: JSONValue?
    public let label: String?
    public let icon: String?
    public let defaultValue: Bool?

    enum CodingKeys: String, CodingKey {
        case value
        case label
        case icon
        case defaultValue = "default"
    }

    public var id: String { value?.stringValue ?? label ?? UUID().uuidString }
}

public struct ReportBuilderPredicateBucketDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let description: String?
    public let order: Double?

    public init(
        id: String? = nil,
        label: String? = nil,
        description: String? = nil,
        order: Double? = nil
    ) {
        self.id = id
        self.label = label
        self.description = description
        self.order = order
    }
}

public struct ReportBuilderPredicateGroupDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let description: String?
    public let icon: String?
    public let order: Double?

    public init(
        id: String? = nil,
        label: String? = nil,
        description: String? = nil,
        icon: String? = nil,
        order: Double? = nil
    ) {
        self.id = id
        self.label = label
        self.description = description
        self.icon = icon
        self.order = order
    }
}

public struct ReportBuilderPredicateDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let description: String?
    public let group: String?
    public let kind: String?
    public let pinned: Bool?
    public let required: Bool?
    public let multiple: Bool?
    public let presentation: String?
    public let semanticRef: String?
    public let options: [ReportBuilderStaticFilterOptionDef]
    public let defaultValue: JSONValue?
    public let paramPath: String?
    public let includeParamPath: String?
    public let excludeParamPath: String?
    public let startParamPath: String?
    public let endParamPath: String?
    public let bucket: String?
    public let include: JSONValue?
    public let exclude: JSONValue?
    public let dialogId: String?
    public let multipleEntry: Bool?
    public let emitArray: Bool?
    public let manualEntry: Bool?
    public let manualValueType: String?
    public let manualPlaceholder: String?
    public let placeholder: String?
    public let valueSelector: String?
    public let labelSelector: String?
    public let recordSelectors: [String]
    public let groupSelector: String?
    public let targetingFeatureKey: String?
    public let lookup: JSONValue?
    public let requestMapping: String?
    public let handledByHook: Bool?

    enum CodingKeys: String, CodingKey {
        case id
        case label
        case description
        case group
        case kind
        case pinned
        case required
        case multiple
        case presentation
        case semanticRef
        case options
        case defaultValue = "default"
        case paramPath
        case includeParamPath
        case excludeParamPath
        case startParamPath
        case endParamPath
        case bucket
        case include
        case exclude
        case dialogId
        case multipleEntry
        case emitArray
        case manualEntry
        case manualValueType
        case manualPlaceholder
        case placeholder
        case valueSelector
        case labelSelector
        case recordSelectors
        case groupSelector
        case targetingFeatureKey
        case lookup
        case requestMapping
        case handledByHook
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        description = try container.decodeIfPresent(String.self, forKey: .description)
        group = try container.decodeIfPresent(String.self, forKey: .group)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        pinned = try container.decodeIfPresent(Bool.self, forKey: .pinned)
        required = try container.decodeIfPresent(Bool.self, forKey: .required)
        multiple = try container.decodeIfPresent(Bool.self, forKey: .multiple)
        presentation = try container.decodeIfPresent(String.self, forKey: .presentation)
        semanticRef = try container.decodeIfPresent(String.self, forKey: .semanticRef)
        options = try container.decodeIfPresent([ReportBuilderStaticFilterOptionDef].self, forKey: .options) ?? []
        defaultValue = try container.decodeIfPresent(JSONValue.self, forKey: .defaultValue)
        paramPath = try container.decodeIfPresent(String.self, forKey: .paramPath)
        includeParamPath = try container.decodeIfPresent(String.self, forKey: .includeParamPath)
        excludeParamPath = try container.decodeIfPresent(String.self, forKey: .excludeParamPath)
        startParamPath = try container.decodeIfPresent(String.self, forKey: .startParamPath)
        endParamPath = try container.decodeIfPresent(String.self, forKey: .endParamPath)
        bucket = try container.decodeIfPresent(String.self, forKey: .bucket)
        include = try container.decodeIfPresent(JSONValue.self, forKey: .include)
        exclude = try container.decodeIfPresent(JSONValue.self, forKey: .exclude)
        dialogId = try container.decodeIfPresent(String.self, forKey: .dialogId)
        multipleEntry = try container.decodeIfPresent(Bool.self, forKey: .multipleEntry)
        emitArray = try container.decodeIfPresent(Bool.self, forKey: .emitArray)
        manualEntry = try container.decodeIfPresent(Bool.self, forKey: .manualEntry)
        manualValueType = try container.decodeIfPresent(String.self, forKey: .manualValueType)
        manualPlaceholder = try container.decodeIfPresent(String.self, forKey: .manualPlaceholder)
        placeholder = try container.decodeIfPresent(String.self, forKey: .placeholder)
        valueSelector = try container.decodeIfPresent(String.self, forKey: .valueSelector)
        labelSelector = try container.decodeIfPresent(String.self, forKey: .labelSelector)
        recordSelectors = try container.decodeIfPresent([String].self, forKey: .recordSelectors) ?? []
        groupSelector = try container.decodeIfPresent(String.self, forKey: .groupSelector)
        targetingFeatureKey = try container.decodeIfPresent(String.self, forKey: .targetingFeatureKey)
        lookup = try container.decodeIfPresent(JSONValue.self, forKey: .lookup)
        requestMapping = try container.decodeIfPresent(String.self, forKey: .requestMapping)
        handledByHook = try container.decodeIfPresent(Bool.self, forKey: .handledByHook)
    }
}

public struct ReportBuilderDynamicFilterGroupDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let icon: String?
    public let description: String?
    public let filters: [ReportBuilderDynamicFilterDef]

    enum CodingKeys: String, CodingKey {
        case id
        case label
        case icon
        case description
        case filters
    }

    public init(
        id: String? = nil,
        label: String? = nil,
        icon: String? = nil,
        description: String? = nil,
        filters: [ReportBuilderDynamicFilterDef] = []
    ) {
        self.id = id
        self.label = label
        self.icon = icon
        self.description = description
        self.filters = filters
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        description = try container.decodeIfPresent(String.self, forKey: .description)
        filters = try container.decodeIfPresent([ReportBuilderDynamicFilterDef].self, forKey: .filters) ?? []
    }

    public var identityKey: String { id ?? label ?? UUID().uuidString }
}

public struct ReportBuilderDynamicFilterDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let paramPath: String?
    public let multiple: Bool?
    public let emitArray: Bool?
    public let manualEntry: Bool?
    public let manualValueType: String?
    public let manualPlaceholder: String?
    public let dialogId: String?
    public let valueSelector: String?
    public let labelSelector: String?
    public let groupSelector: String?
    public let recordSelectors: [String]?
    public let requestMapping: String?
    public let targetingFeatureKey: String?

    public var identityKey: String { id ?? label ?? UUID().uuidString }
}

public struct ReportBuilderDynamicFilterFamilyDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let icon: String?
    public let description: String?
    public let includeFilterIds: [String]
    public let excludeFilterIds: [String]

    enum CodingKeys: String, CodingKey {
        case id
        case label
        case icon
        case description
        case includeFilterIds
        case excludeFilterIds
    }

    public init(
        id: String? = nil,
        label: String? = nil,
        icon: String? = nil,
        description: String? = nil,
        includeFilterIds: [String] = [],
        excludeFilterIds: [String] = []
    ) {
        self.id = id
        self.label = label
        self.icon = icon
        self.description = description
        self.includeFilterIds = includeFilterIds
        self.excludeFilterIds = excludeFilterIds
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        description = try container.decodeIfPresent(String.self, forKey: .description)
        includeFilterIds = try container.decodeIfPresent([String].self, forKey: .includeFilterIds) ?? []
        excludeFilterIds = try container.decodeIfPresent([String].self, forKey: .excludeFilterIds) ?? []
    }

    public var identityKey: String { id ?? label ?? UUID().uuidString }
}

public struct ReportBuilderChartWizardDef: Codable, Sendable {
    public let supportedTypes: [String]

    public init(supportedTypes: [String] = []) {
        self.supportedTypes = supportedTypes
    }

    enum CodingKeys: String, CodingKey {
        case supportedTypes
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        supportedTypes = try container.decodeIfPresent([String].self, forKey: .supportedTypes) ?? []
    }
}

public struct ReportBuilderChartSpecDef: Codable, Sendable, Identifiable {
    public let title: String?
    public let type: String?
    public let xField: String?
    public let yFields: [String]
    public let seriesField: String?

    enum CodingKeys: String, CodingKey {
        case title
        case type
        case xField
        case yFields
        case seriesField
    }

    public init(
        title: String? = nil,
        type: String? = nil,
        xField: String? = nil,
        yFields: [String] = [],
        seriesField: String? = nil
    ) {
        self.title = title
        self.type = type
        self.xField = xField
        self.yFields = yFields
        self.seriesField = seriesField
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        xField = try container.decodeIfPresent(String.self, forKey: .xField)
        yFields = try container.decodeIfPresent([String].self, forKey: .yFields) ?? []
        seriesField = try container.decodeIfPresent(String.self, forKey: .seriesField)
    }

    public var id: String { title ?? xField ?? UUID().uuidString }
}

public struct DashboardSummaryDef: Codable, Sendable {
    public let metrics: [DashboardMetricDef]
    public let items: [DashboardMetricDef]

    enum CodingKeys: String, CodingKey {
        case metrics
        case items
    }

    public init(metrics: [DashboardMetricDef] = [], items: [DashboardMetricDef] = []) {
        self.metrics = metrics
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        metrics = try container.decodeIfPresent([DashboardMetricDef].self, forKey: .metrics) ?? []
        items = try container.decodeIfPresent([DashboardMetricDef].self, forKey: .items) ?? []
    }
}

public struct DashboardMetricDef: Codable, Sendable {
    public let id: String?
    public let label: String?
    public let selector: String?
    public let field: String?
    public let key: String?
    public let valueField: String?
    public let format: String?
    public let tone: String?
    public let value: JSONValue?

    public init(
        id: String? = nil,
        label: String? = nil,
        selector: String? = nil,
        field: String? = nil,
        key: String? = nil,
        valueField: String? = nil,
        format: String? = nil,
        tone: String? = nil,
        value: JSONValue? = nil
    ) {
        self.id = id
        self.label = label
        self.selector = selector
        self.field = field
        self.key = key
        self.valueField = valueField
        self.format = format
        self.tone = tone
        self.value = value
    }

    public var resolvedSelector: String? {
        func clean(_ value: String?) -> String? {
            let text = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return text.isEmpty ? nil : text
        }
        return clean(selector) ?? clean(field) ?? clean(key) ?? clean(valueField)
    }
}

public struct DashboardCompareDef: Codable, Sendable {
    public let items: [DashboardCompareItemDef]

    enum CodingKeys: String, CodingKey {
        case items
    }

    public init(items: [DashboardCompareItemDef] = []) {
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decodeIfPresent([DashboardCompareItemDef].self, forKey: .items) ?? []
    }
}

public struct DashboardCompareItemDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let current: String?
    public let previous: String?
    public let format: String?
    public let deltaFormat: String?
    public let positiveIsUp: Bool?
    public let deltaLabel: String?
    public let currentLabel: String?
    public let previousLabel: String?

    public init(
        id: String? = nil,
        label: String? = nil,
        current: String? = nil,
        previous: String? = nil,
        format: String? = nil,
        deltaFormat: String? = nil,
        positiveIsUp: Bool? = nil,
        deltaLabel: String? = nil,
        currentLabel: String? = nil,
        previousLabel: String? = nil
    ) {
        self.id = id
        self.label = label
        self.current = current
        self.previous = previous
        self.format = format
        self.deltaFormat = deltaFormat
        self.positiveIsUp = positiveIsUp
        self.deltaLabel = deltaLabel
        self.currentLabel = currentLabel
        self.previousLabel = previousLabel
    }
}

public struct DashboardKPITableDef: Codable, Sendable {
    public let rows: [DashboardKPIRowDef]
    public let columns: [ColumnDef]

    enum CodingKeys: String, CodingKey {
        case rows
        case columns
    }

    public init(rows: [DashboardKPIRowDef] = [], columns: [ColumnDef] = []) {
        self.rows = rows
        self.columns = columns
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        rows = try container.decodeIfPresent([DashboardKPIRowDef].self, forKey: .rows) ?? []
        columns = try container.decodeIfPresent([ColumnDef].self, forKey: .columns) ?? []
    }
}

public struct DashboardKPIRowDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let value: String?
    public let format: String?
    public let context: String?
    public let contextTone: String?
}

public struct DashboardFiltersDef: Codable, Sendable {
    public let items: [DashboardFilterItemDef]

    enum CodingKeys: String, CodingKey {
        case items
    }

    public init(items: [DashboardFilterItemDef] = []) {
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decodeIfPresent([DashboardFilterItemDef].self, forKey: .items) ?? []
    }
}

public struct DashboardFilterItemDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let field: String?
    public let type: String?
    public let multiple: Bool?
    public let options: [DashboardFilterOptionDef]

    public init(
        id: String? = nil,
        label: String? = nil,
        field: String? = nil,
        type: String? = nil,
        multiple: Bool? = nil,
        options: [DashboardFilterOptionDef] = []
    ) {
        self.id = id
        self.label = label
        self.field = field
        self.type = type
        self.multiple = multiple
        self.options = options
    }
}

public struct DashboardFilterOptionDef: Codable, Sendable, Identifiable {
    public let label: String?
    public let value: String?
    public let defaultValue: Bool?

    enum CodingKeys: String, CodingKey {
        case label
        case value
        case defaultValue = "default"
    }

    public init(
        label: String? = nil,
        value: String? = nil,
        defaultValue: Bool? = nil
    ) {
        self.label = label
        self.value = value
        self.defaultValue = defaultValue
    }

    public var id: String { value ?? label ?? UUID().uuidString }
}

public struct DashboardTimelineDef: Codable, Sendable {
    public let viewModes: [String]
    public let annotations: DashboardAnnotationDef?

    enum CodingKeys: String, CodingKey {
        case viewModes
        case annotations
    }

    public init(viewModes: [String] = [], annotations: DashboardAnnotationDef? = nil) {
        self.viewModes = viewModes
        self.annotations = annotations
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        viewModes = try container.decodeIfPresent([String].self, forKey: .viewModes) ?? []
        annotations = try container.decodeIfPresent(DashboardAnnotationDef.self, forKey: .annotations)
    }
}

public struct DashboardAnnotationDef: Codable, Sendable {
    public let selector: String?
}

public struct DashboardDimensionsDef: Codable, Sendable {
    public let dimension: DashboardFieldDef?
    public let metric: DashboardFieldDef?
    public let viewModes: [String]
    public let limit: Int?
    public let orderBy: String?

    enum CodingKeys: String, CodingKey {
        case dimension
        case metric
        case viewModes
        case limit
        case orderBy
    }

    public init(
        dimension: DashboardFieldDef? = nil,
        metric: DashboardFieldDef? = nil,
        viewModes: [String] = [],
        limit: Int? = nil,
        orderBy: String? = nil
    ) {
        self.dimension = dimension
        self.metric = metric
        self.viewModes = viewModes
        self.limit = limit
        self.orderBy = orderBy
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        dimension = try container.decodeIfPresent(DashboardFieldDef.self, forKey: .dimension)
        metric = try container.decodeIfPresent(DashboardFieldDef.self, forKey: .metric)
        viewModes = try container.decodeIfPresent([String].self, forKey: .viewModes) ?? []
        limit = try container.decodeIfPresent(Int.self, forKey: .limit)
        orderBy = try container.decodeIfPresent(String.self, forKey: .orderBy)
    }
}

public struct DashboardFieldDef: Codable, Sendable {
    public let key: String?
    public let label: String?
    public let format: String?

    public init(key: String? = nil, label: String? = nil, format: String? = nil) {
        self.key = key
        self.label = label
        self.format = format
    }
}

public struct DashboardMessagesDef: Codable, Sendable {
    public let items: [DashboardMessageDef]

    enum CodingKeys: String, CodingKey {
        case items
    }

    public init(items: [DashboardMessageDef] = []) {
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decodeIfPresent([DashboardMessageDef].self, forKey: .items) ?? []
    }
}

public struct DashboardBadgesDef: Codable, Sendable {
    public let items: [DashboardBadgeDef]

    enum CodingKeys: String, CodingKey {
        case items
    }

    public init(items: [DashboardBadgeDef] = []) {
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decodeIfPresent([DashboardBadgeDef].self, forKey: .items) ?? []
    }
}

public struct DashboardBadgeDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let value: String?
    public let tone: String?
    public let severity: String?
    public let visibleWhen: DashboardConditionDef?

    public init(
        id: String? = nil,
        label: String? = nil,
        value: String? = nil,
        tone: String? = nil,
        severity: String? = nil,
        visibleWhen: DashboardConditionDef? = nil
    ) {
        self.id = id
        self.label = label
        self.value = value
        self.tone = tone
        self.severity = severity
        self.visibleWhen = visibleWhen
    }
}

public struct DashboardMessageDef: Codable, Sendable, Identifiable {
    public let severity: String?
    public let title: String?
    public let body: String?
    public let text: String?
    public let field: String?
    public let bodyField: String?
    public let rowIndex: Int?
    public let visibleWhen: DashboardConditionDef?

    public init(
        severity: String? = nil,
        title: String? = nil,
        body: String? = nil,
        text: String? = nil,
        field: String? = nil,
        bodyField: String? = nil,
        rowIndex: Int? = nil,
        visibleWhen: DashboardConditionDef? = nil
    ) {
        self.severity = severity
        self.title = title
        self.body = body
        self.text = text
        self.field = field
        self.bodyField = bodyField
        self.rowIndex = rowIndex
        self.visibleWhen = visibleWhen
    }

    public var id: String { title ?? body ?? text ?? field ?? bodyField ?? UUID().uuidString }
}

public struct DashboardStatusDef: Codable, Sendable {
    public let checks: [DashboardStatusCheckDef]

    enum CodingKeys: String, CodingKey {
        case checks
    }

    public init(checks: [DashboardStatusCheckDef] = []) {
        self.checks = checks
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        checks = try container.decodeIfPresent([DashboardStatusCheckDef].self, forKey: .checks) ?? []
    }
}

public struct DashboardStatusCheckDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let label: String?
    public let selector: String?
    public let format: String?
    public let tone: DashboardToneDef?
}

public struct DashboardToneDef: Codable, Sendable {
    public let warningAbove: Double?
    public let dangerAbove: Double?
    public let successAbove: Double?
    public let warningBelow: Double?
    public let dangerBelow: Double?
    public let successBelow: Double?
}

public struct DashboardFeedDef: Codable, Sendable {
    public let fields: DashboardFeedFieldsDef?
}

public struct DashboardFeedFieldsDef: Codable, Sendable {
    public let title: String?
    public let body: String?
    public let timestamp: String?
    public let severity: String?
}

public struct DashboardReportDef: Codable, Sendable {
    public let sections: [DashboardReportSectionDef]

    enum CodingKeys: String, CodingKey {
        case sections
    }

    public init(sections: [DashboardReportSectionDef] = []) {
        self.sections = sections
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        sections = try container.decodeIfPresent([DashboardReportSectionDef].self, forKey: .sections) ?? []
    }
}

public struct DashboardReportSectionDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let title: String?
    public let body: [String]
    public let tone: String?
    public let visibleWhen: DashboardConditionDef?

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case body
        case tone
        case visibleWhen
    }

    public init(
        id: String? = nil,
        title: String? = nil,
        body: [String] = [],
        tone: String? = nil,
        visibleWhen: DashboardConditionDef? = nil
    ) {
        self.id = id
        self.title = title
        self.body = body
        self.tone = tone
        self.visibleWhen = visibleWhen
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        if let bodyArray = try? container.decodeIfPresent([String].self, forKey: .body) {
            body = bodyArray
        } else if let bodyText = try? container.decodeIfPresent(String.self, forKey: .body) {
            if !bodyText.isEmpty {
                body = [bodyText]
            } else {
                body = []
            }
        } else {
            body = []
        }
        tone = try container.decodeIfPresent(String.self, forKey: .tone)
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
    }
}

public struct DashboardDetailDef: Codable, Sendable {
    public let reserved: String?
}

public final class DashboardConditionDef: Codable, @unchecked Sendable {
    public let all: [DashboardConditionDef]
    public let any: [DashboardConditionDef]
    public let not: DashboardConditionDef?
    public let source: String?
    public let dataSourceRef: String?
    public let selector: String?
    public let field: String?
    public let key: String?
    public let whenValue: JSONValue?
    public let equals: JSONValue?
    public let notEquals: JSONValue?
    public let containsValue: JSONValue?
    public let inValues: [JSONValue]
    public let gt: Double?
    public let gte: Double?
    public let lt: Double?
    public let lte: Double?
    public let exists: Bool?
    public let matches: String?
    public let empty: Bool?
    public let notEmpty: Bool?

    // Typed decoding discards unknown keys. Invocation assertions must retain
    // whether an unsupported operand would otherwise look like a bare field.
    private(set) var validWriterReceiptKeys = true

    enum CodingKeys: String, CodingKey {
        case all
        case any
        case not
        case source
        case dataSourceRef
        case selector
        case field
        case key
        case whenValue = "when"
        case equals
        case notEquals
        case containsValue = "contains"
        case inValues = "in"
        case gt
        case gte
        case lt
        case lte
        case empty, exists, matches
        case notEmpty
    }

    public init(
        source: String? = nil,
        dataSourceRef: String? = nil,
        selector: String? = nil,
        field: String? = nil,
        key: String? = nil,
        whenValue: JSONValue? = nil,
        equals: JSONValue? = nil,
        notEquals: JSONValue? = nil,
        containsValue: JSONValue? = nil,
        inValues: [JSONValue] = [],
        gt: Double? = nil,
        gte: Double? = nil,
        lt: Double? = nil,
        lte: Double? = nil,
        exists: Bool? = nil,
        matches: String? = nil,
        empty: Bool? = nil,
        notEmpty: Bool? = nil,
        all: [DashboardConditionDef] = [],
        any: [DashboardConditionDef] = [],
        not: DashboardConditionDef? = nil
    ) {
        self.all = all
        self.any = any
        self.not = not
        self.source = source
        self.dataSourceRef = dataSourceRef
        self.selector = selector
        self.field = field
        self.key = key
        self.whenValue = whenValue
        self.equals = equals
        self.notEquals = notEquals
        self.containsValue = containsValue
        self.inValues = inValues
        self.gt = gt
        self.gte = gte
        self.lt = lt
        self.lte = lte
        self.exists = exists
        self.matches = matches
        self.empty = empty
        self.notEmpty = notEmpty
    }

    public convenience init(from decoder: Decoder) throws {
        try self.init(from: decoder, receipt: false)
    }

    init(from decoder: Decoder, receipt: Bool) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if receipt {
            all = try container.decodeIfPresent([WriterReceiptCondition].self, forKey: .all)?.map(\.value) ?? []
            any = try container.decodeIfPresent([WriterReceiptCondition].self, forKey: .any)?.map(\.value) ?? []
            not = try container.decodeIfPresent(WriterReceiptCondition.self, forKey: .not)?.value
        } else {
            all = try container.decodeIfPresent([DashboardConditionDef].self, forKey: .all) ?? []
            any = try container.decodeIfPresent([DashboardConditionDef].self, forKey: .any) ?? []
            not = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .not)
        }
        source = try container.decodeIfPresent(String.self, forKey: .source)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        selector = try container.decodeIfPresent(String.self, forKey: .selector)
        field = try container.decodeIfPresent(String.self, forKey: .field)
        key = try container.decodeIfPresent(String.self, forKey: .key)
        whenValue = try container.decodeIfPresent(JSONValue.self, forKey: .whenValue)
        func operand(_ key: CodingKeys) throws -> JSONValue? {
            if receipt && container.contains(key) { return try container.decode(JSONValue.self, forKey: key) }
            return try container.decodeIfPresent(JSONValue.self, forKey: key)
        }
        equals = try operand(.equals)
        notEquals = try operand(.notEquals)
        containsValue = try operand(.containsValue)
        inValues = try container.decodeIfPresent([JSONValue].self, forKey: .inValues) ?? []
        gt = try container.decodeIfPresent(Double.self, forKey: .gt)
        gte = try container.decodeIfPresent(Double.self, forKey: .gte)
        lt = try container.decodeIfPresent(Double.self, forKey: .lt)
        lte = try container.decodeIfPresent(Double.self, forKey: .lte)
        exists = try container.decodeIfPresent(Bool.self, forKey: .exists)
        matches = try container.decodeIfPresent(String.self, forKey: .matches)
        empty = try container.decodeIfPresent(Bool.self, forKey: .empty)
        notEmpty = try container.decodeIfPresent(Bool.self, forKey: .notEmpty)
        if receipt {
            let raw = try decoder.container(keyedBy: NativeWidgetCodingKey.self)
            let groups = raw.allKeys.filter { ["all","any","not"].contains($0.stringValue) }
            if !groups.isEmpty {
                validWriterReceiptKeys = raw.allKeys.count == 1 && (!all.isEmpty || !any.isEmpty || not != nil)
            } else {
                let keys = raw.allKeys.map(\.stringValue)
                let selectorCount = keys.filter { ["field","selector","key"].contains($0) }.count
                let selectorKeys = 1 + selectorCount // one source plus one selector
                validWriterReceiptKeys = selectorCount == 1 && keys.contains("source") && keys.count == selectorKeys + writerReceiptOperandCount
            }
        }
    }
}

public struct TabsDef: Codable, Sendable {
    public let defaultSelectedTabId: String?
    public let selectedTabId: String?
    public let style: String?
    public let vertical: Bool?

    public init(
        defaultSelectedTabId: String? = nil,
        selectedTabId: String? = nil,
        style: String? = nil,
        vertical: Bool? = nil
    ) {
        self.defaultSelectedTabId = defaultSelectedTabId
        self.selectedTabId = selectedTabId
        self.style = style
        self.vertical = vertical
    }
}

public struct LayoutDef: Codable, Sendable {
    public let kind: String?
    public let orientation: String?
    public let rows: Int?
    public let columns: Int?
    public let labelPosition: String?
    public let gap: String?
    public let rowGap: String?

    enum CodingKeys: String, CodingKey {
        case kind, orientation, rows, columns, labelPosition, gap, rowGap
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        kind = try values.decodeIfPresent(String.self, forKey: .kind)
        orientation = try values.decodeIfPresent(String.self, forKey: .orientation)
        rows = try values.decodeIfPresent(Int.self, forKey: .rows)
        columns = try values.decodeIfPresent(Int.self, forKey: .columns)
        labelPosition = try values.decodeIfPresent(String.self, forKey: .labelPosition)
        func spacing(_ key: CodingKeys) throws -> String? {
            if let string = try? values.decode(String.self, forKey: key) { return string }
            return try values.decodeIfPresent(Double.self, forKey: key).map { String($0) }
        }
        gap = try spacing(.gap)
        rowGap = try spacing(.rowGap)
    }

    public init(
        kind: String? = nil,
        orientation: String? = nil,
        rows: Int? = nil,
        columns: Int? = nil,
        labelPosition: String? = nil,
        gap: String? = nil,
        rowGap: String? = nil
    ) {
        self.kind = kind
        self.orientation = orientation
        self.rows = rows
        self.columns = columns
        self.labelPosition = labelPosition
        self.gap = gap
        self.rowGap = rowGap
    }
}

public struct ItemDef: Codable, Sendable, Identifiable {
    public let widget: String?
    public let readOnly: Bool?
    public let disabled: Bool?
    let controlConditions: [DashboardConditionDef]?
    private let nativeRootProperties: [String: JSONValue]
    public let id: String?
    public let label: String?
    public let appearance: String?
    public let title: String?
    public let subtitle: String?
    public let body: String?
    public let severity: String?
    public let current: String?
    public let previous: String?
    public let valueMap: [String: JSONValue]?
    public let format: String?
    public let deltaFormat: String?
    public let positiveIsUp: Bool?
    public let deltaLabel: String?
    public let currentLabel: String?
    public let previousLabel: String?
    public let type: String?
    public let field: String?
    public let required: Bool?
    public let multiple: Bool?
    public let dataSourceRef: String?
    public let dataSourceRefSource: String?
    public let dataSourceRefSelector: String?
    public let dataSourceRefs: [String: String]
    public let dataField: String?
    public let bindingPath: String?
    public let scope: String?
    public let value: JSONValue?
    public let link: LinkDef?
    public let visibleWhen: DashboardConditionDef?
    public let options: [OptionDef]
    public let properties: [String: JSONValue]
    public let lookup: JSONValue?
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case widget
        case readOnly
        case disabled
        case id
        case label
        case appearance
        case title
        case subtitle
        case body
        case severity
        case current
        case previous
        case valueMap
        case format
        case deltaFormat
        case positiveIsUp
        case deltaLabel
        case currentLabel
        case previousLabel
        case type
        case field
        case required
        case multiple
        case dataSourceRef
        case dataSourceRefSource
        case dataSourceRefSelector
        case dataSourceRefs
        case dataField
        case bindingPath
        case scope
        case value
        case link
        case visibleWhen
        case options
        case properties
        case lookup
        case on
        case target
        case targetOverrides
    }

    public init(
        widget: String? = nil,
        readOnly: Bool? = nil,
        disabled: Bool? = nil,
        id: String? = nil,
        label: String? = nil,
        appearance: String? = nil,
        title: String? = nil,
        subtitle: String? = nil,
        body: String? = nil,
        severity: String? = nil,
        current: String? = nil,
        previous: String? = nil,
        valueMap: [String: JSONValue]? = nil,
        format: String? = nil,
        deltaFormat: String? = nil,
        positiveIsUp: Bool? = nil,
        deltaLabel: String? = nil,
        currentLabel: String? = nil,
        previousLabel: String? = nil,
        type: String? = nil,
        field: String? = nil,
        required: Bool? = nil,
        multiple: Bool? = nil,
        dataSourceRef: String? = nil,
        dataSourceRefSource: String? = nil,
        dataSourceRefSelector: String? = nil,
        dataSourceRefs: [String: String] = [:],
        dataField: String? = nil,
        bindingPath: String? = nil,
        scope: String? = nil,
        value: JSONValue? = nil,
        link: LinkDef? = nil,
        visibleWhen: DashboardConditionDef? = nil,
        options: [OptionDef] = [],
        properties: [String: JSONValue] = [:],
        lookup: JSONValue? = nil,
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.widget = widget
        self.readOnly = readOnly
        self.disabled = disabled
        self.nativeRootProperties = [:]
        self.id = id
        self.label = label
        self.appearance = appearance
        self.title = title
        self.subtitle = subtitle
        self.body = body
        self.severity = severity
        self.current = current
        self.previous = previous
        self.valueMap = valueMap
        self.format = format
        self.deltaFormat = deltaFormat
        self.positiveIsUp = positiveIsUp
        self.deltaLabel = deltaLabel
        self.currentLabel = currentLabel
        self.previousLabel = previousLabel
        self.type = type
        self.field = field
        self.required = required
        self.multiple = multiple
        self.dataSourceRef = dataSourceRef
        self.dataSourceRefSource = dataSourceRefSource
        self.dataSourceRefSelector = dataSourceRefSelector
        self.dataSourceRefs = dataSourceRefs
        self.dataField = dataField
        self.bindingPath = bindingPath
        self.scope = scope
        self.value = value
        self.link = link
        self.visibleWhen = visibleWhen
        self.options = options
        self.properties = properties
        controlConditions = NativeWidgetContract.decodeDisabledConditions(properties)
        self.lookup = lookup
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        widget = try container.decodeIfPresent(String.self, forKey: .widget)
        readOnly = try container.decodeIfPresent(Bool.self, forKey: .readOnly)
        disabled = try container.decodeIfPresent(Bool.self, forKey: .disabled)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        appearance = try container.decodeIfPresent(String.self, forKey: .appearance)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        subtitle = try container.decodeIfPresent(String.self, forKey: .subtitle)
        body = try container.decodeIfPresent(String.self, forKey: .body)
        severity = try container.decodeIfPresent(String.self, forKey: .severity)
        current = try container.decodeIfPresent(String.self, forKey: .current)
        previous = try container.decodeIfPresent(String.self, forKey: .previous)
        valueMap = try container.decodeIfPresent([String: JSONValue].self, forKey: .valueMap)
        format = try container.decodeIfPresent(String.self, forKey: .format)
        deltaFormat = try container.decodeIfPresent(String.self, forKey: .deltaFormat)
        positiveIsUp = try container.decodeIfPresent(Bool.self, forKey: .positiveIsUp)
        deltaLabel = try container.decodeIfPresent(String.self, forKey: .deltaLabel)
        currentLabel = try container.decodeIfPresent(String.self, forKey: .currentLabel)
        previousLabel = try container.decodeIfPresent(String.self, forKey: .previousLabel)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        field = try container.decodeIfPresent(String.self, forKey: .field)
        required = try container.decodeIfPresent(Bool.self, forKey: .required)
        multiple = try container.decodeIfPresent(Bool.self, forKey: .multiple)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        dataSourceRefSource = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSource)
        dataSourceRefSelector = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSelector)
        dataSourceRefs = try container.decodeIfPresent([String: String].self, forKey: .dataSourceRefs) ?? [:]
        dataField = try container.decodeIfPresent(String.self, forKey: .dataField)
        bindingPath = try container.decodeIfPresent(String.self, forKey: .bindingPath)
        scope = try container.decodeIfPresent(String.self, forKey: .scope)
        value = try container.decodeIfPresent(JSONValue.self, forKey: .value)
        link = try container.decodeIfPresent(LinkDef.self, forKey: .link)
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        options = try container.decodeIfPresent([OptionDef].self, forKey: .options) ?? []
        var widgetProperties = try container.decodeIfPresent([String: JSONValue].self, forKey: .properties) ?? [:]
        let extras = try decoder.container(keyedBy: NativeWidgetCodingKey.self)
        var nativeRootProperties: [String: JSONValue] = [:]
        for key in ["optionsDataSourceRef", "optionLabelField", "optionValueField", "optionSecondaryField", "readOnlyWhen", "disabledWhen", "default", "enum", "min", "max", "step", "nullable", "placeholder", "accept", "separator", "timeZone", "timeZoneSelector", "lifetimeStart", "lifetimeStartSelector", "startField", "endField", "granularityField", "includePartialDataField", "customApplyEnabled", "maxVisible", "emptyText", "trueLabel", "falseLabel"] {
            if let codingKey = NativeWidgetCodingKey(stringValue: key), let value = try extras.decodeIfPresent(JSONValue.self, forKey: codingKey) { widgetProperties[key] = value; nativeRootProperties[key] = value }
        }
        properties = widgetProperties
        controlConditions = NativeWidgetContract.decodeDisabledConditions(widgetProperties)
        self.nativeRootProperties = nativeRootProperties
        lookup = try container.decodeIfPresent(JSONValue.self, forKey: .lookup)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(widget, forKey: .widget)
        try container.encodeIfPresent(readOnly, forKey: .readOnly)
        try container.encodeIfPresent(disabled, forKey: .disabled)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encodeIfPresent(label, forKey: .label)
        try container.encodeIfPresent(appearance, forKey: .appearance)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(subtitle, forKey: .subtitle)
        try container.encodeIfPresent(body, forKey: .body)
        try container.encodeIfPresent(severity, forKey: .severity)
        try container.encodeIfPresent(current, forKey: .current)
        try container.encodeIfPresent(previous, forKey: .previous)
        try container.encodeIfPresent(valueMap, forKey: .valueMap)
        try container.encodeIfPresent(format, forKey: .format)
        try container.encodeIfPresent(deltaFormat, forKey: .deltaFormat)
        try container.encodeIfPresent(positiveIsUp, forKey: .positiveIsUp)
        try container.encodeIfPresent(deltaLabel, forKey: .deltaLabel)
        try container.encodeIfPresent(currentLabel, forKey: .currentLabel)
        try container.encodeIfPresent(previousLabel, forKey: .previousLabel)
        try container.encodeIfPresent(type, forKey: .type)
        try container.encodeIfPresent(field, forKey: .field)
        try container.encodeIfPresent(required, forKey: .required)
        try container.encodeIfPresent(multiple, forKey: .multiple)
        try container.encodeIfPresent(dataSourceRef, forKey: .dataSourceRef)
        try container.encodeIfPresent(dataSourceRefSource, forKey: .dataSourceRefSource)
        try container.encodeIfPresent(dataSourceRefSelector, forKey: .dataSourceRefSelector)
        try container.encode(dataSourceRefs, forKey: .dataSourceRefs)
        try container.encodeIfPresent(dataField, forKey: .dataField)
        try container.encodeIfPresent(bindingPath, forKey: .bindingPath)
        try container.encodeIfPresent(scope, forKey: .scope)
        try container.encodeIfPresent(value, forKey: .value)
        try container.encodeIfPresent(link, forKey: .link)
        try container.encodeIfPresent(visibleWhen, forKey: .visibleWhen)
        try container.encode(options, forKey: .options)
        try container.encode(properties, forKey: .properties)
        try container.encodeIfPresent(lookup, forKey: .lookup)
        try container.encode(on, forKey: .on)
        try container.encodeIfPresent(target, forKey: .target)
        try container.encode(targetOverrides, forKey: .targetOverrides)
        var extras = encoder.container(keyedBy: NativeWidgetCodingKey.self)
        for (key, value) in nativeRootProperties { try extras.encode(value, forKey: NativeWidgetCodingKey(stringValue: key)!) }
    }

    public var valueKey: String? {
        func clean(_ value: String?) -> String? {
            let text = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return text.isEmpty ? nil : text
        }
        return clean(dataField) ?? clean(bindingPath) ?? clean(field) ?? clean(id)
    }
}

public struct OptionDef: Codable, Sendable {
    public let rawValue: JSONValue?
    public let value: String?
    public let label: String?
    public let `default`: Bool?
    public let visibleWhen: DashboardConditionDef?
    public let hiddenWhen: DashboardConditionDef?
    public let disabledWhen: DashboardConditionDef?

    enum CodingKeys: String, CodingKey {
        case value
        case label
        case `default`
        case visibleWhen, hiddenWhen, disabledWhen
    }

    public init(value: String? = nil, label: String? = nil, default: Bool? = nil,
                visibleWhen: DashboardConditionDef? = nil, hiddenWhen: DashboardConditionDef? = nil,
                disabledWhen: DashboardConditionDef? = nil) {
        self.rawValue = value.map(JSONValue.string)
        self.value = value
        self.label = label
        self.default = `default`
        self.visibleWhen = visibleWhen
        self.hiddenWhen = hiddenWhen
        self.disabledWhen = disabledWhen
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        rawValue = try container.decodeIfPresent(JSONValue.self, forKey: .value)
        value = rawValue.map { NativeWidgetContract.text($0) }
        label = try container.decodeIfPresent(String.self, forKey: .label)
        `default` = try container.decodeIfPresent(Bool.self, forKey: .default)
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        hiddenWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .hiddenWhen)
        disabledWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .disabledWhen)
    }
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(rawValue, forKey: .value)
        try container.encodeIfPresent(label, forKey: .label)
        try container.encodeIfPresent(`default`, forKey: .default)
        try container.encodeIfPresent(visibleWhen, forKey: .visibleWhen)
        try container.encodeIfPresent(hiddenWhen, forKey: .hiddenWhen)
        try container.encodeIfPresent(disabledWhen, forKey: .disabledWhen)
    }
}

public struct ChartAxisDef: Codable, Sendable, Equatable {
    public let dataKey: String?
    public let label: String?
    public let tickFormat: String?
    public let tickFormatSource: String?
    public let tickFormatSelector: String?
    public let tickFormats: [String: String]
    public let format: String?

    enum CodingKeys: String, CodingKey {
        case dataKey
        case label
        case tickFormat
        case tickFormatSource
        case tickFormatSelector
        case tickFormats
        case format
    }

    public init(
        dataKey: String? = nil,
        label: String? = nil,
        tickFormat: String? = nil,
        tickFormatSource: String? = nil,
        tickFormatSelector: String? = nil,
        tickFormats: [String: String] = [:],
        format: String? = nil
    ) {
        self.dataKey = dataKey
        self.label = label
        self.tickFormat = tickFormat
        self.tickFormatSource = tickFormatSource
        self.tickFormatSelector = tickFormatSelector
        self.tickFormats = tickFormats
        self.format = format
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        dataKey = try container.decodeIfPresent(String.self, forKey: .dataKey)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        tickFormat = try container.decodeIfPresent(String.self, forKey: .tickFormat)
        tickFormatSource = try container.decodeIfPresent(String.self, forKey: .tickFormatSource)
        tickFormatSelector = try container.decodeIfPresent(String.self, forKey: .tickFormatSelector)
        tickFormats = try container.decodeIfPresent([String: String].self, forKey: .tickFormats) ?? [:]
        format = try container.decodeIfPresent(String.self, forKey: .format)
    }
}

public struct ChartDef: Codable, Sendable {
    public let kind: String?
    public let title: String?
    public let type: String?
    public let dataSourceRef: String?
    public let dataSourceRefSource: String?
    public let dataSourceRefSelector: String?
    public let dataSourceRefs: [String: String]
    public let xKey: String?
    public let valueKey: String?
    public let nameKey: String?
    public let series: [String]
    public let seriesDef: ChartSeriesDef?
    public let xAxis: ChartAxisDef?
    public let yAxis: ChartAxisDef?
    public let axes: [String: ChartAxisDef]
    public let width: JSONValue?
    public let height: JSONValue?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case kind
        case title
        case type
        case dataSourceRef
        case dataSourceRefSource
        case dataSourceRefSelector
        case dataSourceRefs
        case xKey
        case categoryKey
        case categoryField
        case valueKey
        case valueField
        case nameKey
        case series
        case xAxis
        case yAxis
        case axes
        case width
        case height
        case target
        case targetOverrides
    }

    public init(
        kind: String? = nil,
        title: String? = nil,
        type: String? = nil,
        dataSourceRef: String? = nil,
        dataSourceRefSource: String? = nil,
        dataSourceRefSelector: String? = nil,
        dataSourceRefs: [String: String] = [:],
        xKey: String? = nil,
        valueKey: String? = nil,
        nameKey: String? = nil,
        series: [String] = [],
        seriesDef: ChartSeriesDef? = nil,
        xAxis: ChartAxisDef? = nil,
        yAxis: ChartAxisDef? = nil,
        axes: [String: ChartAxisDef] = [:],
        width: JSONValue? = nil,
        height: JSONValue? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.kind = kind
        self.title = title
        self.type = type
        self.dataSourceRef = dataSourceRef
        self.dataSourceRefSource = dataSourceRefSource
        self.dataSourceRefSelector = dataSourceRefSelector
        self.dataSourceRefs = dataSourceRefs
        self.xKey = xKey ?? xAxis?.dataKey
        self.valueKey = valueKey
        self.nameKey = nameKey
        self.seriesDef = seriesDef
        self.series = series.isEmpty ? seriesDef?.valueKeys ?? [] : series
        self.xAxis = xAxis
        self.yAxis = yAxis
        self.axes = axes
        self.width = width
        self.height = height
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        dataSourceRefSource = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSource)
        dataSourceRefSelector = try container.decodeIfPresent(String.self, forKey: .dataSourceRefSelector)
        dataSourceRefs = try container.decodeIfPresent([String: String].self, forKey: .dataSourceRefs) ?? [:]

        xAxis = try container.decodeIfPresent(ChartAxisDef.self, forKey: .xAxis)
        yAxis = try container.decodeIfPresent(ChartAxisDef.self, forKey: .yAxis)
        axes = try container.decodeIfPresent([String: ChartAxisDef].self, forKey: .axes) ?? [:]
        width = try container.decodeIfPresent(JSONValue.self, forKey: .width)
        height = try container.decodeIfPresent(JSONValue.self, forKey: .height)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]

        let categoryKeyValue = try container.decodeIfPresent(String.self, forKey: .categoryKey)
        let categoryFieldValue = try container.decodeIfPresent(String.self, forKey: .categoryField)
        let categoryKey = Self.nonEmpty(categoryKeyValue)
            ?? Self.nonEmpty(categoryFieldValue)
        let xKeyValue = try container.decodeIfPresent(String.self, forKey: .xKey)
        xKey = Self.nonEmpty(xKeyValue)
            ?? Self.nonEmpty(xAxis?.dataKey)
            ?? categoryKey

        let valueKeyValue = try container.decodeIfPresent(String.self, forKey: .valueKey)
        let valueFieldValue = try container.decodeIfPresent(String.self, forKey: .valueField)
        let legacyValueKey = Self.nonEmpty(valueKeyValue)
            ?? Self.nonEmpty(valueFieldValue)
        let legacyNameKey = Self.nonEmpty(try container.decodeIfPresent(String.self, forKey: .nameKey))
        let normalizedSeries = Self.normalizeSeries(
            from: try container.decodeIfPresent(JSONValue.self, forKey: .series)
        )

        valueKey = legacyValueKey ?? normalizedSeries.valueKey ?? normalizedSeries.values.first
        nameKey = legacyNameKey ?? normalizedSeries.nameKey
        series = normalizedSeries.values
        seriesDef = normalizedSeries.definition
    }

    public static func timelineShorthand(
        dateKey: String?,
        chartType: String?,
        series: JSONValue?
    ) -> ChartDef? {
        guard let dateKey = nonEmpty(dateKey) else {
            return nil
        }
        let normalizedSeries = normalizeSeries(from: series)
        guard !normalizedSeries.values.isEmpty || normalizedSeries.valueKey != nil else {
            return nil
        }
        let seriesDef = normalizedSeries.definition
            ?? ChartSeriesDef(
                valueKey: normalizedSeries.valueKey,
                values: normalizedSeries.values.map { ChartValueOption(value: $0) }
            )
        return ChartDef(
            type: nonEmpty(chartType) ?? "line",
            xKey: dateKey,
            series: normalizedSeries.values,
            seriesDef: seriesDef
        )
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(kind, forKey: .kind)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(type, forKey: .type)
        try container.encodeIfPresent(dataSourceRef, forKey: .dataSourceRef)
        try container.encodeIfPresent(dataSourceRefSource, forKey: .dataSourceRefSource)
        try container.encodeIfPresent(dataSourceRefSelector, forKey: .dataSourceRefSelector)
        try container.encode(dataSourceRefs, forKey: .dataSourceRefs)
        try container.encodeIfPresent(xKey, forKey: .xKey)
        try container.encodeIfPresent(valueKey, forKey: .valueKey)
        try container.encodeIfPresent(nameKey, forKey: .nameKey)
        try container.encodeIfPresent(xAxis, forKey: .xAxis)
        try container.encodeIfPresent(yAxis, forKey: .yAxis)
        try container.encode(axes, forKey: .axes)
        try container.encodeIfPresent(width, forKey: .width)
        try container.encodeIfPresent(height, forKey: .height)
        try container.encodeIfPresent(target, forKey: .target)
        try container.encode(targetOverrides, forKey: .targetOverrides)
        if let seriesDef {
            try container.encode(seriesDef, forKey: .series)
        } else {
            try container.encode(series, forKey: .series)
        }
    }

    private static func normalizeSeries(from value: JSONValue?) -> (
        values: [String],
        valueKey: String?,
        nameKey: String?,
        definition: ChartSeriesDef?
    ) {
        switch value {
        case .array(let items):
            let options = items.compactMap(chartValueOption(from:))
            let values = options.compactMap(\.value)
            let definition = options.contains { $0.hasStructuredMetadata }
                ? ChartSeriesDef(values: options)
                : nil
            return (values, values.first, nil, definition)
        case .object(let object):
            let nameKey = nonEmpty(object["nameKey"]?.stringValue) ?? nonEmpty(object["key"]?.stringValue)
            let valueKey = nonEmpty(object["valueKey"]?.stringValue) ?? nonEmpty(object["value"]?.stringValue)
            let palette = object["palette"]?.arrayValue?.compactMap { nonEmpty($0.stringValue) } ?? []
            let options = object["values"]?.arrayValue?.compactMap(chartValueOption(from:))
                ?? valueKey.map { [ChartValueOption(value: $0)] }
                ?? []
            let values = options.compactMap(\.value)
            let definition = ChartSeriesDef(
                nameKey: nameKey,
                valueKey: valueKey,
                palette: palette,
                values: options
            )
            return (values, valueKey ?? values.first, nameKey, definition)
        default:
            return ([], nil, nil, nil)
        }
    }

    private static func seriesKey(from value: JSONValue) -> String? {
        if let raw = nonEmpty(value.stringValue) {
            return raw
        }
        guard let object = value.objectValue else {
            return nil
        }
        return nonEmpty(object["value"]?.stringValue)
            ?? nonEmpty(object["key"]?.stringValue)
            ?? nonEmpty(object["id"]?.stringValue)
            ?? nonEmpty(object["name"]?.stringValue)
    }

    private static func chartValueOption(from value: JSONValue) -> ChartValueOption? {
        if let raw = nonEmpty(value.stringValue) {
            return ChartValueOption(value: raw)
        }
        guard let object = value.objectValue else {
            return nil
        }
        guard let key = seriesKey(from: value) else {
            return nil
        }
        return ChartValueOption(
            label: nonEmpty(object["label"]?.stringValue),
            name: nonEmpty(object["name"]?.stringValue) ?? nonEmpty(object["label"]?.stringValue),
            value: key,
            type: nonEmpty(object["type"]?.stringValue),
            axis: nonEmpty(object["axis"]?.stringValue),
            format: nonEmpty(object["format"]?.stringValue),
            color: nonEmpty(object["color"]?.stringValue)
        )
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }
}

public struct ChartSeriesDef: Codable, Sendable, Equatable {
    public let nameKey: String?
    public let valueKey: String?
    public let palette: [String]
    public let values: [ChartValueOption]

    enum CodingKeys: String, CodingKey {
        case nameKey
        case valueKey
        case palette
        case values
    }

    public var valueKeys: [String] {
        values.compactMap(\.value)
    }

    public init(
        nameKey: String? = nil,
        valueKey: String? = nil,
        palette: [String] = [],
        values: [ChartValueOption] = []
    ) {
        self.nameKey = nameKey
        self.valueKey = valueKey
        self.palette = palette
        self.values = values
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        nameKey = try container.decodeIfPresent(String.self, forKey: .nameKey)
        valueKey = try container.decodeIfPresent(String.self, forKey: .valueKey)
        palette = try container.decodeIfPresent([String].self, forKey: .palette) ?? []
        values = try container.decodeIfPresent([ChartValueOption].self, forKey: .values) ?? []
    }
}

public struct FileBrowserDef: Codable, Sendable {
    public let title: String?
    public let dataSourceRef: String?
    public let folderOnly: Bool?
    public let dedupeBy: String?
    public let display: String?
    public let pathField: String?
    public let preview: FilePreviewDef?
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case title
        case dataSourceRef
        case folderOnly
        case dedupeBy
        case display
        case pathField
        case preview
        case on
        case target
        case targetOverrides
    }

    public init(
        title: String? = nil,
        dataSourceRef: String? = nil,
        folderOnly: Bool? = nil,
        dedupeBy: String? = nil,
        display: String? = nil,
        pathField: String? = nil,
        preview: FilePreviewDef? = nil,
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.title = title
        self.dataSourceRef = dataSourceRef
        self.folderOnly = folderOnly
        self.dedupeBy = dedupeBy
        self.display = display
        self.pathField = pathField
        self.preview = preview
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        folderOnly = try container.decodeIfPresent(Bool.self, forKey: .folderOnly)
        dedupeBy = try container.decodeIfPresent(String.self, forKey: .dedupeBy)
        display = try container.decodeIfPresent(String.self, forKey: .display)
        pathField = try container.decodeIfPresent(String.self, forKey: .pathField)
        preview = try container.decodeIfPresent(FilePreviewDef.self, forKey: .preview)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct FilePreviewDef: Codable, Sendable {
    public let kind: String?
    public let tool: String?
    public let defaultMode: String?
    public let currentField: String?
    public let previousField: String?
    public let diffField: String?
    public let modes: [String]

    enum CodingKeys: String, CodingKey {
        case kind, tool, defaultMode, currentField, previousField, diffField, modes
    }

    public init(
        kind: String? = nil,
        tool: String? = nil,
        defaultMode: String? = nil,
        currentField: String? = nil,
        previousField: String? = nil,
        diffField: String? = nil,
        modes: [String] = []
    ) {
        self.kind = kind
        self.tool = tool
        self.defaultMode = defaultMode
        self.currentField = currentField
        self.previousField = previousField
        self.diffField = diffField
        self.modes = modes
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        tool = try container.decodeIfPresent(String.self, forKey: .tool)
        defaultMode = try container.decodeIfPresent(String.self, forKey: .defaultMode)
        currentField = try container.decodeIfPresent(String.self, forKey: .currentField)
        previousField = try container.decodeIfPresent(String.self, forKey: .previousField)
        diffField = try container.decodeIfPresent(String.self, forKey: .diffField)
        modes = try container.decodeIfPresent([String].self, forKey: .modes) ?? []
    }
}

public struct ChartValueOption: Codable, Sendable, Equatable {
    public let label: String?
    public let name: String?
    public let value: String?
    public let type: String?
    public let axis: String?
    public let format: String?
    public let color: String?

    public init(
        label: String? = nil,
        name: String? = nil,
        value: String? = nil,
        type: String? = nil,
        axis: String? = nil,
        format: String? = nil,
        color: String? = nil
    ) {
        self.label = label
        self.name = name
        self.value = value
        self.type = type
        self.axis = axis
        self.format = format
        self.color = color
    }

    fileprivate var hasStructuredMetadata: Bool {
        label != nil || name != nil || type != nil || axis != nil || format != nil || color != nil
    }
}

public struct TableOperationToolbarDef: Codable, Sendable {
    public let primary: String?
    public let menu: Menu?
    public struct Menu: Codable, Sendable {
        public let label: String?
        public let operations: [String]?
        public let labels: [String: String]?
        public let menuItems: [ToolbarItemDef]?
    }
}

public struct TableDef: Codable, Sendable {
    public var fillRemainingWidth: Bool? = nil
    public let title: String?
    public let presentation: String?
    public let columns: [ColumnDef]
    public let toolbar: ToolbarDef?
    public var filterSets: [TableFilterSetDef]? = nil
    public var operationToolbar: TableOperationToolbarDef? = nil
    public let on: [ExecutionDef]
    public let selectionEnabled: Bool?
    public let selectionVisibleWhen: DashboardConditionDef?
    public let selectionField: String?
    public let disabledField: String?
    public let callback: JSONValue?
    public let emptyState: TableEmptyStateDef?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case fillRemainingWidth
        case title
        case presentation
        case columns
        case toolbar
        case filterSets
        case operationToolbar
        case on
        case selectionEnabled
        case selectionVisibleWhen
        case selectionField
        case disabledField
        case callback
        case emptyState
        case target
        case targetOverrides
    }

    public init(
        title: String? = nil,
        presentation: String? = nil,
        columns: [String] = [],
        toolbar: ToolbarDef? = nil,
        on: [ExecutionDef] = [],
        selectionEnabled: Bool? = nil,
        selectionVisibleWhen: DashboardConditionDef? = nil,
        selectionField: String? = nil,
        disabledField: String? = nil,
        callback: JSONValue? = nil,
        emptyState: TableEmptyStateDef? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.title = title
        self.presentation = presentation
        self.columns = columns.map { ColumnDef(id: $0, name: $0, label: $0) }
        self.toolbar = toolbar
        self.on = on
        self.selectionEnabled = selectionEnabled
        self.selectionVisibleWhen = selectionVisibleWhen
        self.selectionField = selectionField
        self.disabledField = disabledField
        self.callback = callback
        self.emptyState = emptyState
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(
        title: String? = nil,
        presentation: String? = nil,
        columns: [ColumnDef] = [],
        toolbar: ToolbarDef? = nil,
        on: [ExecutionDef] = [],
        selectionEnabled: Bool? = nil,
        selectionVisibleWhen: DashboardConditionDef? = nil,
        selectionField: String? = nil,
        disabledField: String? = nil,
        callback: JSONValue? = nil,
        emptyState: TableEmptyStateDef? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.title = title
        self.presentation = presentation
        self.columns = columns
        self.toolbar = toolbar
        self.on = on
        self.selectionEnabled = selectionEnabled
        self.selectionVisibleWhen = selectionVisibleWhen
        self.selectionField = selectionField
        self.disabledField = disabledField
        self.callback = callback
        self.emptyState = emptyState
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        fillRemainingWidth = try container.decodeIfPresent(Bool.self, forKey: .fillRemainingWidth)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        presentation = try container.decodeIfPresent(String.self, forKey: .presentation)
        columns = try container.decodeIfPresent([ColumnDef].self, forKey: .columns) ?? []
        toolbar = try container.decodeIfPresent(ToolbarDef.self, forKey: .toolbar)
        filterSets = try container.decodeIfPresent([TableFilterSetDef].self, forKey: .filterSets)
        operationToolbar = try container.decodeIfPresent(TableOperationToolbarDef.self, forKey: .operationToolbar)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        selectionEnabled = try container.decodeIfPresent(Bool.self, forKey: .selectionEnabled)
        selectionVisibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .selectionVisibleWhen)
        selectionField = try container.decodeIfPresent(String.self, forKey: .selectionField)
        disabledField = try container.decodeIfPresent(String.self, forKey: .disabledField)
        callback = try container.decodeIfPresent(JSONValue.self, forKey: .callback)
        emptyState = try container.decodeIfPresent(TableEmptyStateDef.self, forKey: .emptyState)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct TableEmptyStateDef: Codable, Sendable {
    public let icon: String?
    public let kicker: String?
    public let title: String?
    public let body: String?
    public let hideToolbarItems: [String]
    public let steps: [TableEmptyStateStepDef]
    public let action: ToolbarItemDef?

    public init(
        icon: String? = nil,
        kicker: String? = nil,
        title: String? = nil,
        body: String? = nil,
        hideToolbarItems: [String] = [],
        steps: [TableEmptyStateStepDef] = [],
        action: ToolbarItemDef? = nil
    ) {
        self.icon = icon
        self.kicker = kicker
        self.title = title
        self.body = body
        self.hideToolbarItems = hideToolbarItems
        self.steps = steps
        self.action = action
    }

    private enum CodingKeys: String, CodingKey {
        case icon, kicker, title, body, hideToolbarItems, steps, action
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        kicker = try container.decodeIfPresent(String.self, forKey: .kicker)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        body = try container.decodeIfPresent(String.self, forKey: .body)
        hideToolbarItems = try container.decodeIfPresent([String].self, forKey: .hideToolbarItems) ?? []
        steps = try container.decodeIfPresent([TableEmptyStateStepDef].self, forKey: .steps) ?? []
        action = try container.decodeIfPresent(ToolbarItemDef.self, forKey: .action)
    }
}

public struct TableEmptyStateStepDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let number: Int?
    public let title: String?
    public let body: String?
}

public struct TreeBrowserDef: Codable, Sendable {
    public let title: String?
    public let dataSourceRef: String?
    public let pathField: String?
    public let labelField: String?
    public let valueField: String?
    public let subtitleField: String?
    public let childrenField: String?
    public let separator: String?
    public let lazyExpand: Bool?
    public let className: String?
    public let style: [String: String]
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case title
        case dataSourceRef
        case pathField
        case labelField
        case valueField
        case subtitleField
        case childrenField
        case separator
        case lazyExpand
        case className
        case style
        case on
        case target
        case targetOverrides
    }

    public init(
        title: String? = nil,
        dataSourceRef: String? = nil,
        pathField: String? = nil,
        labelField: String? = nil,
        valueField: String? = nil,
        subtitleField: String? = nil,
        childrenField: String? = nil,
        separator: String? = nil,
        lazyExpand: Bool? = nil,
        className: String? = nil,
        style: [String: String] = [:],
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.title = title
        self.dataSourceRef = dataSourceRef
        self.pathField = pathField
        self.labelField = labelField
        self.valueField = valueField
        self.subtitleField = subtitleField
        self.childrenField = childrenField
        self.separator = separator
        self.lazyExpand = lazyExpand
        self.className = className
        self.style = style
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        pathField = try container.decodeIfPresent(String.self, forKey: .pathField)
        labelField = try container.decodeIfPresent(String.self, forKey: .labelField)
        valueField = try container.decodeIfPresent(String.self, forKey: .valueField)
        subtitleField = try container.decodeIfPresent(String.self, forKey: .subtitleField)
        childrenField = try container.decodeIfPresent(String.self, forKey: .childrenField)
        separator = try container.decodeIfPresent(String.self, forKey: .separator)
        lazyExpand = try container.decodeIfPresent(Bool.self, forKey: .lazyExpand)
        className = try container.decodeIfPresent(String.self, forKey: .className)
        style = try container.decodeIfPresent([String: String].self, forKey: .style) ?? [:]
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ToolbarDef: Codable, Sendable {
    public let items: [ToolbarItemDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case items
        case target
        case targetOverrides
    }

    public init(
        items: [ToolbarItemDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.items = items
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decodeIfPresent([ToolbarItemDef].self, forKey: .items) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ToolbarItemDef: Codable, Sendable, Identifiable {
    public var field: String? = nil
    public var value: JSONValue? = nil
    public var options: [JSONValue] = []
    public var type: String? = nil
    public var scope: String? = nil
    public var dataField: String? = nil
    public var properties: [String: JSONValue] = [:]
    public var visibleWhen: DashboardConditionDef? = nil
    public var hiddenWhen: DashboardConditionDef? = nil
    public var readOnlyWhen: DashboardConditionDef? = nil
    public var disabledWhen: DashboardConditionDef? = nil
    public var disabled: Bool? = nil
    public var menuItems: [ToolbarItemDef] = []
    public var menuItemsFrom: ToolbarMenuItemsSource? = nil
    public var menuPriority: Int? = nil
    public var requiresSelection: Bool? = nil
    public var enableWhenSelection: Bool? = nil
    public let id: String?
    public let label: String?
    public let icon: String?
    public let align: String?
    public let intent: String?
    public let appearance: String?
    public let ariaLabel: String?
    public let tooltip: String?
    public let enabled: Bool?
    public let style: [String: JSONValue]
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case field, value, options
        case visibleWhen, hiddenWhen, readOnlyWhen, disabledWhen, disabled
        case menuItems, menuItemsFrom, menuPriority, requiresSelection, enableWhenSelection
        case type, scope, dataField, properties
        case id
        case label
        case icon
        case align
        case intent
        case appearance
        case ariaLabel
        case tooltip
        case enabled
        case style
        case on
        case target
        case targetOverrides
    }

    public init(
        id: String? = nil,
        label: String? = nil,
        icon: String? = nil,
        align: String? = nil,
        intent: String? = nil,
        appearance: String? = nil,
        ariaLabel: String? = nil,
        tooltip: String? = nil,
        enabled: Bool? = nil,
        style: [String: JSONValue] = [:],
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.label = label
        self.icon = icon
        self.align = align
        self.intent = intent
        self.appearance = appearance
        self.ariaLabel = ariaLabel
        self.tooltip = tooltip
        self.enabled = enabled
        self.style = style
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        field = try container.decodeIfPresent(String.self, forKey: .field)
        value = try container.decodeIfPresent(JSONValue.self, forKey: .value)
        options = try container.decodeIfPresent([JSONValue].self, forKey: .options) ?? []
        visibleWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .visibleWhen)
        hiddenWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .hiddenWhen)
        readOnlyWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .readOnlyWhen)
        disabledWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .disabledWhen)
        menuItems = try container.decodeIfPresent([ToolbarItemDef].self, forKey: .menuItems) ?? []
        menuItemsFrom = try container.decodeIfPresent(ToolbarMenuItemsSource.self, forKey: .menuItemsFrom)
        menuPriority = try container.decodeIfPresent(Int.self, forKey: .menuPriority)
        requiresSelection = try container.decodeIfPresent(Bool.self, forKey: .requiresSelection)
        enableWhenSelection = try container.decodeIfPresent(Bool.self, forKey: .enableWhenSelection)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        scope = try container.decodeIfPresent(String.self, forKey: .scope)
        dataField = try container.decodeIfPresent(String.self, forKey: .dataField)
        properties = try container.decodeIfPresent([String: JSONValue].self, forKey: .properties) ?? [:]
        disabled = try container.decodeIfPresent(Bool.self, forKey: .disabled)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        align = try container.decodeIfPresent(String.self, forKey: .align)
        intent = try container.decodeIfPresent(String.self, forKey: .intent)
        appearance = try container.decodeIfPresent(String.self, forKey: .appearance)
        ariaLabel = try container.decodeIfPresent(String.self, forKey: .ariaLabel)
        tooltip = try container.decodeIfPresent(String.self, forKey: .tooltip)
        enabled = try container.decodeIfPresent(Bool.self, forKey: .enabled)
        style = try container.decodeIfPresent([String: JSONValue].self, forKey: .style) ?? [:]
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct TerminalDef: Codable, Sendable {
    public let dataSourceRef: String?
    public let toolbar: ToolbarDef?
    public let height: String?
    public let prompt: String?
    public let autoScroll: Bool?
    public let showDividers: Bool?
    public let truncateLongOutput: Bool?
    public let truncateLength: Int?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case dataSourceRef
        case toolbar
        case height
        case prompt
        case autoScroll
        case showDividers
        case truncateLongOutput
        case truncateLength
        case target
        case targetOverrides
    }

    public init(
        dataSourceRef: String? = nil,
        toolbar: ToolbarDef? = nil,
        height: String? = nil,
        prompt: String? = nil,
        autoScroll: Bool? = nil,
        showDividers: Bool? = nil,
        truncateLongOutput: Bool? = nil,
        truncateLength: Int? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.dataSourceRef = dataSourceRef
        self.toolbar = toolbar
        self.height = height
        self.prompt = prompt
        self.autoScroll = autoScroll
        self.showDividers = showDividers
        self.truncateLongOutput = truncateLongOutput
        self.truncateLength = truncateLength
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        dataSourceRef = try container.decodeIfPresent(String.self, forKey: .dataSourceRef)
        toolbar = try container.decodeIfPresent(ToolbarDef.self, forKey: .toolbar)
        height = try container.decodeIfPresent(String.self, forKey: .height)
        prompt = try container.decodeIfPresent(String.self, forKey: .prompt)
        autoScroll = try container.decodeIfPresent(Bool.self, forKey: .autoScroll)
        showDividers = try container.decodeIfPresent(Bool.self, forKey: .showDividers)
        truncateLongOutput = try container.decodeIfPresent(Bool.self, forKey: .truncateLongOutput)
        truncateLength = try container.decodeIfPresent(Int.self, forKey: .truncateLength)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct TableCellBadgeDef: Codable, Sendable {
    public let field: String?
    public let each: Bool?
    public let label: String?
    public let equals: JSONValue?
    public let valueMap: [String: JSONValue]?
    public let hideLabel: Bool?
    public let visibleWhen: DashboardConditionDef?
}

package extension ColumnDef {
    var listBadges: [TableCellBadgeDef] {
        ([badge].compactMap { $0 } + badges).filter { $0.each == true && $0.hideLabel != true }
    }

    func listBadgeLabels(row: [String: JSONValue], allows: (DashboardConditionDef) -> Bool) -> [String] {
        listBadges.flatMap { badge -> [String] in
            guard let field = badge.field, !field.isEmpty,
                  badge.visibleWhen.map(allows) ?? true,
                  let values = resourceResolveValue(.object(row), path: field)?.arrayValue else { return [] }
            return values.compactMap { value in
                guard let label = value.stringValue, !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      badge.equals == nil || badge.equals == value else { return nil }
                let text = (badge.valueMap?[label]?.stringValue ?? badge.label ?? label).trimmingCharacters(in: .whitespacesAndNewlines)
                return text.isEmpty ? nil : text
            }
        }
    }
}

public struct ColumnDef: Codable, Sendable, Identifiable {
    public let id: String?
    public let name: String?
    public let key: String?
    public let label: String?
    public let multiSelect: Bool?
    public let selectionDisabledWhen: DashboardConditionDef?
    public let type: String?
    public let valueMap: [String: JSONValue]?
    public let format: String?
    public let emptyText: String?
    public let sortable: Bool?
    public let link: LinkDef?
    public let width: Int?
    public let frozen: Bool?
    public let icon: String?
    public let cellVisual: JSONValue?
    public let badge: TableCellBadgeDef?
    public let badges: [TableCellBadgeDef]
    public let editor: JSONValue?
    package let editorDisablement: (condition: DashboardConditionDef, usesWindowForm: Bool)?
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case id
        case key
        case name
        case label
        case multiSelect
        case selectionDisabledWhen
        case type
        case valueMap
        case format
        case emptyText
        case sortable
        case link
        case width
        case frozen
        case icon
        case cellVisual
        case badge
        case badges
        case editor
        case on
        case target
        case targetOverrides
    }

    public init(
        id: String? = nil,
        name: String? = nil,
        key: String? = nil,
        label: String? = nil,
        multiSelect: Bool? = nil,
        selectionDisabledWhen: DashboardConditionDef? = nil,
        type: String? = nil,
        valueMap: [String: JSONValue]? = nil,
        format: String? = nil,
        emptyText: String? = nil,
        sortable: Bool? = nil,
        link: LinkDef? = nil,
        width: Int? = nil,
        frozen: Bool? = nil,
        icon: String? = nil,
        cellVisual: JSONValue? = nil,
        badge: TableCellBadgeDef? = nil,
        badges: [TableCellBadgeDef] = [],
        editor: JSONValue? = nil,
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.name = name
        self.key = key
        self.label = label
        self.multiSelect = multiSelect
        self.selectionDisabledWhen = selectionDisabledWhen
        self.type = type
        self.valueMap = valueMap
        self.format = format
        self.emptyText = emptyText
        self.sortable = sortable
        self.link = link
        self.width = width
        self.frozen = frozen
        self.icon = icon
        self.cellVisual = cellVisual
        self.badge = badge
        self.badges = badges
        self.editor = editor
        self.editorDisablement = Self.decodeEditorDisablement(editor)
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(),
           let raw = try? single.decode(String.self) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            self.id = trimmed
            self.name = trimmed
            self.key = nil
            self.label = trimmed
            self.multiSelect = nil
            self.selectionDisabledWhen = nil
            self.type = nil
            self.valueMap = nil
            self.format = nil
            self.emptyText = nil
            self.sortable = nil
            self.link = nil
            self.width = nil
            self.frozen = nil
            self.icon = nil
            self.cellVisual = nil
            self.badge = nil
            self.badges = []
            self.editor = nil
            self.editorDisablement = nil
            self.on = []
            self.target = nil
            self.targetOverrides = [:]
            return
        }

        let container = try decoder.container(keyedBy: CodingKeys.self)
        let rawKey = try container.decodeIfPresent(String.self, forKey: .key)
        id = try container.decodeIfPresent(String.self, forKey: .id)
            ?? rawKey
        name = try container.decodeIfPresent(String.self, forKey: .name)
        key = rawKey
        label = try container.decodeIfPresent(String.self, forKey: .label)
        multiSelect = try container.decodeIfPresent(Bool.self, forKey: .multiSelect)
        selectionDisabledWhen = try container.decodeIfPresent(DashboardConditionDef.self, forKey: .selectionDisabledWhen)
        type = try container.decodeIfPresent(String.self, forKey: .type)
        valueMap = try container.decodeIfPresent([String: JSONValue].self, forKey: .valueMap)
        format = try container.decodeIfPresent(String.self, forKey: .format)
        emptyText = try container.decodeIfPresent(String.self, forKey: .emptyText)
        sortable = try container.decodeIfPresent(Bool.self, forKey: .sortable)
        link = try container.decodeIfPresent(LinkDef.self, forKey: .link)
        width = try container.decodeIfPresent(Int.self, forKey: .width)
        frozen = try container.decodeIfPresent(Bool.self, forKey: .frozen)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        cellVisual = try container.decodeIfPresent(JSONValue.self, forKey: .cellVisual)
        badge = try? container.decode(TableCellBadgeDef.self, forKey: .badge)
        badges = (try? container.decode([TableCellBadgeDef].self, forKey: .badges)) ?? []
        editor = try container.decodeIfPresent(JSONValue.self, forKey: .editor)
        editorDisablement = Self.decodeEditorDisablement(editor)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

    private static func decodeEditorDisablement(_ editor: JSONValue?) -> (DashboardConditionDef, Bool)? {
        guard let raw = editor?.objectValue?["disabledWhen"], raw != .null,
              let data = try? JSONEncoder().encode(raw),
              let condition = try? JSONDecoder().decode(DashboardConditionDef.self, from: data) else { return nil }
        func usesWindowForm(_ condition: DashboardConditionDef?) -> Bool {
            guard let condition else { return false }
            return condition.source?.lowercased() == "windowform"
                || condition.all.contains(where: usesWindowForm)
                || condition.any.contains(where: usesWindowForm)
                || usesWindowForm(condition.not)
        }
        return (condition, usesWindowForm(condition))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encodeIfPresent(key, forKey: .key)
        try container.encodeIfPresent(name, forKey: .name)
        try container.encodeIfPresent(label, forKey: .label)
        try container.encodeIfPresent(multiSelect, forKey: .multiSelect)
        try container.encodeIfPresent(selectionDisabledWhen, forKey: .selectionDisabledWhen)
        try container.encodeIfPresent(type, forKey: .type)
        try container.encodeIfPresent(valueMap, forKey: .valueMap)
        try container.encodeIfPresent(format, forKey: .format)
        try container.encodeIfPresent(emptyText, forKey: .emptyText)
        try container.encodeIfPresent(sortable, forKey: .sortable)
        try container.encodeIfPresent(link, forKey: .link)
        try container.encodeIfPresent(width, forKey: .width)
        try container.encodeIfPresent(frozen, forKey: .frozen)
        try container.encodeIfPresent(icon, forKey: .icon)
        try container.encodeIfPresent(cellVisual, forKey: .cellVisual)
        try container.encodeIfPresent(badge, forKey: .badge)
        if !badges.isEmpty { try container.encode(badges, forKey: .badges) }
        try container.encodeIfPresent(editor, forKey: .editor)
        try container.encode(on, forKey: .on)
        try container.encodeIfPresent(target, forKey: .target)
        try container.encode(targetOverrides, forKey: .targetOverrides)
    }
}

public struct LinkDef: Codable, Sendable {
    public let href: String?
    public let kind: String?
    public let dialogId: String?
    public let windowKey: String?
    public let windowTitle: String?
    public let windowTitleSource: String?
    public let windowTitleSelector: String?
    public let windowTitleTemplate: String?
    public let text: String?
    public let textSource: String?
    public let textSelector: String?
    public let title: String?
    public let inTab: Bool?
    public let newInstance: Bool?
    public let autoIndexTitle: Bool?
    public let awaitResult: Bool?
    public let modal: Bool?
    public let parameters: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case href
        case kind
        case dialogId
        case windowKey
        case windowTitle
        case windowTitleSource
        case windowTitleSelector
        case windowTitleTemplate
        case text
        case textSource
        case textSelector
        case title
        case inTab
        case newInstance
        case autoIndexTitle
        case awaitResult
        case modal
        case parameters
    }

    public init(
        href: String? = nil,
        kind: String? = nil,
        dialogId: String? = nil,
        windowKey: String? = nil,
        windowTitle: String? = nil,
        windowTitleSource: String? = nil,
        windowTitleSelector: String? = nil,
        windowTitleTemplate: String? = nil,
        text: String? = nil,
        textSource: String? = nil,
        textSelector: String? = nil,
        title: String? = nil,
        inTab: Bool? = nil,
        newInstance: Bool? = nil,
        autoIndexTitle: Bool? = nil,
        awaitResult: Bool? = nil,
        modal: Bool? = nil,
        parameters: [String: JSONValue] = [:]
    ) {
        self.href = href
        self.kind = kind
        self.dialogId = dialogId
        self.windowKey = windowKey
        self.windowTitle = windowTitle
        self.windowTitleSource = windowTitleSource
        self.windowTitleSelector = windowTitleSelector
        self.windowTitleTemplate = windowTitleTemplate
        self.text = text
        self.textSource = textSource
        self.textSelector = textSelector
        self.title = title
        self.inTab = inTab
        self.newInstance = newInstance
        self.autoIndexTitle = autoIndexTitle
        self.awaitResult = awaitResult
        self.modal = modal
        self.parameters = parameters
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        href = try container.decodeIfPresent(String.self, forKey: .href)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        dialogId = try container.decodeIfPresent(String.self, forKey: .dialogId)
        windowKey = try container.decodeIfPresent(String.self, forKey: .windowKey)
        windowTitle = try container.decodeIfPresent(String.self, forKey: .windowTitle)
        windowTitleSource = try container.decodeIfPresent(String.self, forKey: .windowTitleSource)
        windowTitleSelector = try container.decodeIfPresent(String.self, forKey: .windowTitleSelector)
        windowTitleTemplate = try container.decodeIfPresent(String.self, forKey: .windowTitleTemplate)
        text = try container.decodeIfPresent(String.self, forKey: .text)
        textSource = try container.decodeIfPresent(String.self, forKey: .textSource)
        textSelector = try container.decodeIfPresent(String.self, forKey: .textSelector)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        inTab = try container.decodeIfPresent(Bool.self, forKey: .inTab)
        newInstance = try container.decodeIfPresent(Bool.self, forKey: .newInstance)
        autoIndexTitle = try container.decodeIfPresent(Bool.self, forKey: .autoIndexTitle)
        awaitResult = try container.decodeIfPresent(Bool.self, forKey: .awaitResult)
        modal = try container.decodeIfPresent(Bool.self, forKey: .modal)
        parameters = try container.decodeIfPresent([String: JSONValue].self, forKey: .parameters) ?? [:]
    }
}

public struct EditorDef: Codable, Sendable {
    public let selector: EditorSelectorDef?
    public let style: [String: String]
    public let language: String?
    public let value: String?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case selector
        case style
        case language
        case value
        case target
        case targetOverrides
    }

    public init(
        selector: EditorSelectorDef? = nil,
        style: [String: String] = [:],
        language: String? = nil,
        value: String? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.selector = selector
        self.style = style
        self.language = language
        self.value = value
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        selector = try container.decodeIfPresent(EditorSelectorDef.self, forKey: .selector)
        style = try container.decodeIfPresent([String: String].self, forKey: .style) ?? [:]
        language = try container.decodeIfPresent(String.self, forKey: .language)
        value = try container.decodeIfPresent(String.self, forKey: .value)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct EditorSelectorDef: Codable, Sendable, Equatable {
    public let source: String?
    public let location: String?
    public let `extension`: String?

    public init(source: String? = nil, location: String? = nil, `extension`: String? = nil) {
        self.source = source
        self.location = location
        self.extension = `extension`
    }
}

public enum JSONPrimitive: Codable, Sendable, Equatable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported primitive")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value):
            try container.encode(value)
        case .number(let value):
            try container.encode(value)
        case .bool(let value):
            try container.encode(value)
        case .null:
            try container.encodeNil()
        }
    }
}

public indirect enum JSONValue: Codable, Sendable, Equatable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([JSONValue])
    case object([String: JSONValue])
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value):
            try container.encode(value)
        case .number(let value):
            try container.encode(value)
        case .bool(let value):
            try container.encode(value)
        case .array(let value):
            try container.encode(value)
        case .object(let value):
            try container.encode(value)
        case .null:
            try container.encodeNil()
        }
    }

    public var stringValue: String? {
        if case .string(let value) = self { return value }
        return nil
    }

    public var objectValue: [String: JSONValue]? {
        if case .object(let value) = self { return value }
        return nil
    }

    public var arrayValue: [JSONValue]? {
        if case .array(let value) = self { return value }
        return nil
    }

    public var intValue: Int? {
        if case .number(let n) = self { return Int(exactly: n) }
        return nil
    }

    public var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }
}

// MARK: - Execution model

public struct ExecutionDef: Codable, Sendable {
    public let action: String
    public let event: String?
    public let args: [String]
    public let parameters: [ParameterDef]
    public let prepareRead: DialogPrepareReadDef?
    public let initAction: String?
    public let onError: String?
    public let onDone: String?
    public let onSuccess: String?
    public let async: Bool?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case action
        case handler
        case event
        case args
        case parameters
        case prepareRead
        case initAction = "init"
        case onError
        case onDone
        case onSuccess
        case async
        case target
        case targetOverrides
    }

    public init(
        action: String,
        event: String? = nil,
        args: [String] = [],
        parameters: [ParameterDef] = [],
        prepareRead: DialogPrepareReadDef? = nil,
        initAction: String? = nil,
        onError: String? = nil,
        onDone: String? = nil,
        onSuccess: String? = nil,
        async: Bool? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.action = action
        self.event = event
        self.args = args
        self.parameters = parameters
        self.prepareRead = prepareRead
        self.initAction = initAction
        self.onError = onError
        self.onDone = onDone
        self.onSuccess = onSuccess
        self.async = async
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.action = try container.decodeIfPresent(String.self, forKey: .action)
            ?? container.decodeIfPresent(String.self, forKey: .handler)
            ?? ""
        self.event = try container.decodeIfPresent(String.self, forKey: .event)
        self.args = try container.decodeIfPresent([String].self, forKey: .args) ?? []
        self.parameters = try container.decodeIfPresent([ParameterDef].self, forKey: .parameters) ?? []
        self.prepareRead = try container.decodeIfPresent(DialogPrepareReadDef.self, forKey: .prepareRead)
        self.initAction = try container.decodeIfPresent(String.self, forKey: .initAction)
        self.onError = try container.decodeIfPresent(String.self, forKey: .onError)
        self.onDone = try container.decodeIfPresent(String.self, forKey: .onDone)
        self.onSuccess = try container.decodeIfPresent(String.self, forKey: .onSuccess)
        self.async = try container.decodeIfPresent(Bool.self, forKey: .async)
        self.target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        self.targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if !action.isEmpty {
            try container.encode(action, forKey: .action)
        }
        try container.encodeIfPresent(event, forKey: .event)
        try container.encode(args, forKey: .args)
        try container.encode(parameters, forKey: .parameters)
        try container.encodeIfPresent(prepareRead, forKey: .prepareRead)
        try container.encodeIfPresent(initAction, forKey: .initAction)
        try container.encodeIfPresent(onError, forKey: .onError)
        try container.encodeIfPresent(onDone, forKey: .onDone)
        try container.encodeIfPresent(onSuccess, forKey: .onSuccess)
        try container.encodeIfPresent(async, forKey: .async)
        try container.encodeIfPresent(target, forKey: .target)
        try container.encode(targetOverrides, forKey: .targetOverrides)
    }
}

public struct ParameterDef: Codable, Sendable {
    public let required: Bool?
    public let codec: JSONValue?
    public let defaultValue: JSONValue?
    public let name: String
    public let input: String?
    public let from: String?
    public let to: String?
    public let kind: String?
    public let direction: String?   // "in", "out", "inout"
    public let output: Bool?
    public let value: JSONValue?
    public let location: JSONValue?
    public let selector: String?

    enum CodingKeys: String, CodingKey {
        case defaultValue = "default"
        case codec, name, required
        case input = "in"
        case from
        case to
        case kind
        case direction
        case output
        case value
        case location
        case selector
    }

    public init(name: String = "", input: String? = nil, direction: String? = nil,
                value: JSONValue? = nil, location: JSONValue? = nil, selector: String? = nil,
                from: String? = nil, to: String? = nil, kind: String? = nil, output: Bool? = nil, codec: JSONValue? = nil, defaultValue: JSONValue? = nil, required: Bool? = nil) {
        self.required = required
        self.defaultValue = defaultValue
        self.codec = codec
        self.name = name
        self.input = input
        self.from = from
        self.to = to
        self.kind = kind
        self.direction = direction
        self.output = output
        self.value = value
        self.location = location
        self.selector = selector
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        required = try container.decodeIfPresent(Bool.self, forKey: .required)
        defaultValue = container.contains(.defaultValue) ? try container.decode(JSONValue.self, forKey: .defaultValue) : nil
        codec = try container.decodeIfPresent(JSONValue.self, forKey: .codec)
        name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
        input = try container.decodeIfPresent(String.self, forKey: .input)
        from = try container.decodeIfPresent(String.self, forKey: .from)
        to = try container.decodeIfPresent(String.self, forKey: .to)
        kind = try container.decodeIfPresent(String.self, forKey: .kind)
        direction = try container.decodeIfPresent(String.self, forKey: .direction)
        output = try container.decodeIfPresent(Bool.self, forKey: .output)
        value = container.contains(.value) ? try container.decode(JSONValue.self, forKey: .value) : nil
        location = container.contains(.location) ? try container.decode(JSONValue.self, forKey: .location) : nil
        selector = try container.decodeIfPresent(String.self, forKey: .selector)
    }

    var constantValue: JSONValue? {
        guard let raw = location ?? value else { return nil }
        let name = codec?.objectValue?["name"]?.stringValue ?? codec?.stringValue
        guard case .string = raw, let name = name?.lowercased(), ["json", "boolean", "bool"].contains(name) else { return raw }
        let decoded = ParameterResolver.decodeOperationValue(raw, codec)
        return name == "json" || decoded?.boolValue != nil ? decoded : nil
    }
}

public struct ChatDef: Codable, Sendable {
    public let on: [ExecutionDef]
    public let header: ChatHeaderDef?
    public let showUpload: Bool?
    public let uploadField: String?
    public let showMic: Bool?
    public let showSettings: Bool?
    public let showAbort: Bool?
    public let showTools: Bool?
    public let commandCenter: Bool?
    public let abortVisible: JSONValue?
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case on
        case header
        case showUpload
        case uploadField
        case showMic
        case showSettings
        case showAbort
        case showTools
        case commandCenter
        case abortVisible
        case target
        case targetOverrides
    }

    public init(
        on: [ExecutionDef] = [],
        header: ChatHeaderDef? = nil,
        showUpload: Bool? = nil,
        uploadField: String? = nil,
        showMic: Bool? = nil,
        showSettings: Bool? = nil,
        showAbort: Bool? = nil,
        showTools: Bool? = nil,
        commandCenter: Bool? = nil,
        abortVisible: JSONValue? = nil,
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.on = on
        self.header = header
        self.showUpload = showUpload
        self.uploadField = uploadField
        self.showMic = showMic
        self.showSettings = showSettings
        self.showAbort = showAbort
        self.showTools = showTools
        self.commandCenter = commandCenter
        self.abortVisible = abortVisible
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        header = try container.decodeIfPresent(ChatHeaderDef.self, forKey: .header)
        showUpload = try container.decodeIfPresent(Bool.self, forKey: .showUpload)
        uploadField = try container.decodeIfPresent(String.self, forKey: .uploadField)
        showMic = try container.decodeIfPresent(Bool.self, forKey: .showMic)
        showSettings = try container.decodeIfPresent(Bool.self, forKey: .showSettings)
        showAbort = try container.decodeIfPresent(Bool.self, forKey: .showAbort)
        showTools = try container.decodeIfPresent(Bool.self, forKey: .showTools)
        commandCenter = try container.decodeIfPresent(Bool.self, forKey: .commandCenter)
        abortVisible = try container.decodeIfPresent(JSONValue.self, forKey: .abortVisible)
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ChatHeaderDef: Codable, Sendable {
    public let title: String?
    public let left: [ChatHeaderButtonDef]
    public let right: [ChatHeaderButtonDef]

    enum CodingKeys: String, CodingKey {
        case title
        case left
        case right
    }

    public init(title: String? = nil, left: [ChatHeaderButtonDef] = [], right: [ChatHeaderButtonDef] = []) {
        self.title = title
        self.left = left
        self.right = right
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        left = try container.decodeIfPresent([ChatHeaderButtonDef].self, forKey: .left) ?? []
        right = try container.decodeIfPresent([ChatHeaderButtonDef].self, forKey: .right) ?? []
    }
}

public struct ChatHeaderButtonDef: Codable, Sendable {
    public let icon: String?
    public let label: String?
    public let on: [ExecutionDef]
    public let target: JSONValue?
    public let targetOverrides: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case icon
        case label
        case on
        case target
        case targetOverrides
    }

    public init(
        icon: String? = nil,
        label: String? = nil,
        on: [ExecutionDef] = [],
        target: JSONValue? = nil,
        targetOverrides: [String: JSONValue] = [:]
    ) {
        self.icon = icon
        self.label = label
        self.on = on
        self.target = target
        self.targetOverrides = targetOverrides
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        icon = try container.decodeIfPresent(String.self, forKey: .icon)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        on = try container.decodeIfPresent([ExecutionDef].self, forKey: .on) ?? []
        target = try container.decodeIfPresent(JSONValue.self, forKey: .target)
        targetOverrides = try container.decodeIfPresent([String: JSONValue].self, forKey: .targetOverrides) ?? [:]
    }
}

public struct ExecutionContext: Sendable {
    public let windowID: String
    public let dataSourceRef: String

    public init(windowID: String, dataSourceRef: String = "") {
        self.windowID = windowID
        self.dataSourceRef = dataSourceRef
    }
}

public struct ExecutionArgs: Sendable {
    public let execution: ExecutionDef
    public let context: ExecutionContext?
    public let args: [String: JSONValue]

    public init(execution: ExecutionDef, context: ExecutionContext? = nil,
                args: [String: JSONValue] = [:]) {
        self.execution = execution
        self.context = context
        self.args = args
    }
}

public typealias ForgeHandler = @Sendable (ExecutionArgs) async -> JSONValue?

struct PendingDialog: Sendable {
    let callerWindowID: String
    let callerDataSourceRef: String
    let outbound: [ParameterDef]
}

struct PendingWindow: Sendable {
    let callerWindowID: String
    let callerDataSourceRef: String
    let outbound: [ParameterDef]
    var result: WindowResultOwner? = nil
}

private extension KeyedDecodingContainer {
    func decodeFlexibleIntIfPresent(forKey key: Key) throws -> Int? {
        if let intValue = try? decodeIfPresent(Int.self, forKey: key) {
            return intValue
        }
        if let doubleValue = try? decodeIfPresent(Double.self, forKey: key) {
            return Int(doubleValue)
        }
        if let stringValue = try? decodeIfPresent(String.self, forKey: key)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !stringValue.isEmpty {
            return Int(stringValue)
        }
        return nil
    }
}
