import Foundation

public extension DataSourceDef {
    var selectedFilterFields: [[String: JSONValue]] {
        let sets = filterSet.compactMap(\.objectValue)
        let selected = quickFilterSet.flatMap { name in sets.first { $0["name"]?.stringValue == name } }
            ?? sets.first { $0["default"] == .bool(true) } ?? sets.first
        return selected?["template"]?.arrayValue?.compactMap(\.objectValue) ?? []
    }
    func filterField(for identifier: String) -> String {
        let definition = selectedFilterFields.first { $0["id"]?.stringValue?.caseInsensitiveCompare(identifier) == .orderedSame }
        return definition?["field"]?.stringValue ?? identifier
    }
}

public struct TableFilterSetDef: Codable, Sendable {
    public let name: String?
    public let `default`: Bool?
    public var template: [TableFilterFieldDef]?
    public let visibleWhen: DashboardConditionDef?
    public let hiddenWhen: DashboardConditionDef?
}

public struct TableFilterFieldDef: Codable, Sendable {
    public let id: String
    public let field: String?
    public let label: String?
    public let type: String?
    public let `operator`: String?
    public var options: [OptionDef]?
    public let optionsDataSourceRef: String?
    public let optionValueField: String?
    public let optionLabelField: String?
    public let visibleWhen: DashboardConditionDef?
    public let hiddenWhen: DashboardConditionDef?

    package var multiple: Bool { type?.hasSuffix("[]") == true || `operator` == "in" }
    package var optionReader: String? { options?.isEmpty == false ? nil : optionsDataSourceRef }

    // A mapped reader can contain several records for the same choice.
    // Preserve the original scalar type and take the final caption for that key.
    func choices(_ rows: [[String: JSONValue]]) -> [(JSONValue, String)] {
        let mapped = optionValueField != nil || optionLabelField != nil
        let valuePath = (optionValueField ?? "value").split(separator: ".")
        let labelPath = (optionLabelField ?? "label").split(separator: ".")
        var choices: [(JSONValue, String)] = []
        var indices: [String: Int] = [:]
        for row in rows {
            let record = JSONValue.object(row)
            guard let value = resourceResolveValue(record, components: valuePath), value != .null else { continue }
            let key = NativeWidgetContract.text(value)
            let caption = NativeWidgetContract.text(resourceResolveValue(record, components: labelPath))
            let option = (value, caption.isEmpty ? key : caption)
            if mapped {
                if let index = indices[key] {
                    choices[index] = option
                    continue
                }
                indices[key] = choices.count
            }
            choices.append(option)
        }
        if mapped { choices.sort { $0.1.localizedCaseInsensitiveCompare($1.1) == .orderedAscending } }
        return choices
    }
}

extension ForgeRuntime {
    /// Keep each option read local to the sheet. Sharing a reader across fields
    /// must not publish partial pages or change its active collection/selection.
    package func tableFilterOptions(windowID: String, source: String, fields: [TableFilterFieldDef],
                                    authorization: [String: JSONValue]) async throws -> [String: [(JSONValue, String)]] {
        guard let scope = await mutationScope(windowID: windowID, source: source),
              scope.metadata.authorizationSnapshot == authorization else { throw CancellationError() }
        let admitted = dependentReader(scope: scope).admitted
        var output: [String: [(JSONValue, String)]] = [:]
        var readers: [String: [TableFilterFieldDef]] = [:]
        for field in fields {
            guard let ref = field.optionReader else { continue }
            guard scope.allows(field.visibleWhen), field.hiddenWhen.map({ !scope.allows($0) }) ?? true else {
                throw CancellationError()
            }
            readers[ref, default: []].append(field)
        }
        for (ref, fields) in readers {
            guard let reader = scope.metadata.dataSources[ref], let state = scope.snapshot(ref) else {
                throw SelectionPreparationError("The filter option reader is unavailable.")
            }
            let bound = ParameterResolver.resolve(parameters: reader.parameters, context: scope.parameterContext(source: ref))
            guard ParameterResolver.requiredRefreshInputsReady(reader.parameters, values: bound, source: ref) else {
                throw SelectionPreparationError("Required filter inputs are unavailable.")
            }
            let parameters = bound.isEmpty ? state.input.parameters : bound
            let paging = reader.paging
            let aggregate = paging?.aggregate == true
            let size = paging?.size ?? 0
            let limit = aggregate ? (paging?.maxPages ?? 0) : 1
            guard !aggregate || (paging?.enabled != false && size > 0 && limit > 0) else {
                throw SelectionPreparationError("Aggregated filter choices require a positive size and maxPages.")
            }
            let readerID = scope.identity.dataSourceID(ref: ref)
            let generation = dataSourceFetchGenerations[readerID]
            let current: @Sendable () async -> Bool = { [weak self] in
                guard await admitted(), let self, await self.dataSourceFetchGenerations[readerID] == generation else { return false }
                let input = await self.dataSourceInputState(windowID: windowID, dataSourceRef: ref)
                return input == state.input
            }
            var rows: [[String: JSONValue]] = []
            var seen: Set<[String]> = []
            for page in 1...limit {
                let input = InputState(filter: state.input.filter, parameters: state.input.parameters,
                                       page: aggregate ? page : state.input.page)
                let records: [[String: JSONValue]]
                do {
                    records = try await readPreparedSelection(windowID: windowID, metadata: scope.metadata,
                        ref: ref, parameters: parameters, invocationId: nil, hookInput: input,
                        bypassCache: false, current: current)
                } catch {
                    guard await current() else { throw CancellationError() }
                    throw error
                }
                guard await current() else { throw CancellationError() }
                if aggregate {
                    guard records.count <= size else { throw SelectionPreparationError("Filter page exceeds its declared size.") }
                    if !reader.uniqueKey.isEmpty {
                        for record in records {
                            guard let key = dataSourceSelectionIdentity(record, uniqueKey: reader.uniqueKey),
                                  seen.insert(key.map(NativeWidgetContract.text)).inserted else {
                                throw SelectionPreparationError("Duplicate or missing filter record identity.")
                            }
                        }
                    }
                    guard records.count < size || page < limit else {
                        throw SelectionPreparationError("Filter options exceeded the declared page limit.")
                    }
                }
                rows += records
                if !aggregate || records.count < size { break }
            }
            // A detached read has no lifecycle effects. Only a pure, synchronous
            // projection of the complete collection can supply filter choices.
            rows = try unmarshalResourceRows(rows, dataSource: reader, metadata: scope.metadata)
            for hook in reader.on where hook.event == "onFetch" {
                guard let code = scope.metadata.actions?.code else { throw ActionHookRuntimeError.missingFunction(hook.action) }
                let projection = try DataSourceHookProjection.invoke(
                    code: code, function: hook.action, namespace: scope.metadata.actionNamespace(for: hook.action),
                    source: ref, snapshots: [:], collection: rows, windowForm: scope.windowForm, authorization: authorization, aliases: scope.metadata.actionNamespaces,
                    snapshot: { scope.actionState($0, includeFetchFlags: true) })
                guard projection.effects.isEmpty, let records = projection.result?.arrayValue else {
                    throw ActionHookRuntimeError.unsupportedResult("A filter choice projection must return records without effects.")
                }
                rows = try records.map {
                    guard let row = $0.objectValue else { throw SelectionPreparationError("Invalid filter choice record.") }
                    return row
                }
            }
            for field in fields { output[field.id] = field.choices(rows) }
            guard await current() else { throw CancellationError() }
        }
        return output
    }

    package func applyTableFilters(windowID: String, source: String, fields: [TableFilterFieldDef],
                                   values: [String: JSONValue], authorization: [String: JSONValue], on: [ExecutionDef] = []) async {
        guard let scope = await mutationScope(windowID: windowID, source: source),
              scope.metadata.authorizationSnapshot == authorization, let state = scope.snapshot(source),
              !Task.isCancelled else { return }
        var filter = state.input.filter
        for field in fields {
            guard scope.allows(field.visibleWhen), field.hiddenWhen.map({ !scope.allows($0) }) ?? true else { return }
            let value = values[field.id]
            filter[field.id] = value == .string("") || value == .array([]) || value == .null ? nil : value
        }
        guard filter != state.input.filter else { return }
        let callbacks = on.filter { $0.event == "onApplyFilter" }
        if callbacks.isEmpty {
            await replaceDataSourceFilter(windowID: windowID, dataSourceRef: source, filter: filter, resetPage: true)
        } else {
            let context = ExecutionContext(windowID: windowID, dataSourceRef: source)
            for callback in callbacks {
                if await execute(callback, context: context, args: ["filter": .object(filter)]) == .bool(false) { return }
            }
        }
    }
}

extension TableFilterSetDef {
    /// Preserve the datasource's original text/JSON input contract if the table
    /// did not supply filter sets.
    package static func legacy(_ fields: [[String: JSONValue]]) -> Self {
        .init(name: nil, default: true, template: fields.compactMap { raw in
            guard let id = raw["id"]?.stringValue else { return nil }
            return TableFilterFieldDef(id: id, field: raw["field"]?.stringValue, label: raw["label"]?.stringValue,
                type: raw["type"]?.stringValue, operator: raw["operator"]?.stringValue, options: nil,
                optionsDataSourceRef: nil, optionValueField: nil, optionLabelField: nil, visibleWhen: nil, hiddenWhen: nil)
        }, visibleWhen: nil, hiddenWhen: nil)
    }
}
