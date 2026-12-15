import Foundation

public struct SelectionState: Sendable, Equatable {
    public let selected: [String: JSONValue]?
    public let selection: [[String: JSONValue]]
    public let rowIndex: Int

    public init(
        selected: [String: JSONValue]? = nil,
        selection: [[String: JSONValue]] = [],
        rowIndex: Int = -1
    ) {
        self.selected = selected
        self.selection = selection
        self.rowIndex = rowIndex
    }
}

public struct InputState: Sendable, Equatable {
    public let filter: [String: JSONValue]
    public let parameters: [String: JSONValue]
    public let page: Int?
    public let fetch: Bool
    public let refresh: Bool

    public init(
        filter: [String: JSONValue] = [:],
        parameters: [String: JSONValue] = [:],
        page: Int? = nil,
        fetch: Bool = false,
        refresh: Bool = false
    ) {
        self.filter = filter
        self.parameters = parameters
        self.page = page
        self.fetch = fetch
        self.refresh = refresh
    }
}

public struct ControlState: Sendable, Equatable {
    public let loading: Bool
    public let error: String?
    public let inactive: Bool
    public let warnings: [String]

    public init(loading: Bool = false, error: String? = nil, inactive: Bool = false, warnings: [String] = []) {
        self.loading = loading
        self.error = error
        self.inactive = inactive
        self.warnings = warnings
    }
}

public struct DialogState: Sendable, Equatable {
    package internal(set) var presentationID: UUID?
    var lastClosedPresentationID: UUID?
    public let open: Bool
    public let selectionMode: String?
    public let props: [String: JSONValue]
    public let args: [String: JSONValue]

    public init(
        open: Bool = false,
        selectionMode: String? = nil,
        props: [String: JSONValue] = [:],
        args: [String: JSONValue] = [:]
    ) {
        self.open = open
        self.selectionMode = selectionMode
        self.props = props
        self.args = args
    }
}

package struct TableSelectionContext: Sendable {
    package let mode: String?
    package let uniqueKey: [DataSourceUniqueKeyDef]
    package let allows: @Sendable (DashboardConditionDef, [String: JSONValue]?) -> Bool
}

/// Read the declared row key without treating array position or display values as identity.
package func dataSourceSelectionIdentity(_ row: [String: JSONValue], uniqueKey: [DataSourceUniqueKeyDef]) -> [JSONValue]? {
    let fields = uniqueKey.isEmpty ? ["id"] : uniqueKey.compactMap(\.field)
    guard !fields.isEmpty else { return nil }
    let values = fields.compactMap { resourceResolveValue(.object(row), path: $0) }
    guard values.count == fields.count, values.allSatisfy({ value in
        switch value {
        case .number, .bool: return true
        case .string(let string): return !string.isEmpty
        default: return false
        }
    }) else { return nil }
    return values
}
