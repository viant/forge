import Foundation

public struct SelectionPreparationDef: Codable, Sendable {
    public let dataSourceRef: String
    public let idsParameter: String?
    public let reviewParameters: [String]?
    public let parentParameter: String?
    public let identityField: String
    public let scopeFields: [String: String]?
    public let mappingRef: String?
    public let commonFields: Bool?
    public let prepare: String
    public let pendingField: String?
    public let errorField: String?

    public init(
        dataSourceRef: String, idsParameter: String? = nil, parentParameter: String? = nil, identityField: String, scopeFields: [String: String]? = nil,
        mappingRef: String? = nil, prepare: String, pendingField: String? = nil, errorField: String? = nil, reviewParameters: [String]? = nil,
        commonFields: Bool? = nil
    ) {
        self.dataSourceRef = dataSourceRef
        self.idsParameter = idsParameter
        self.reviewParameters = reviewParameters
        self.parentParameter = parentParameter
        self.identityField = identityField
        self.scopeFields = scopeFields
        self.mappingRef = mappingRef
        self.commonFields = commonFields
        self.prepare = prepare
        self.pendingField = pendingField
        self.errorField = errorField
    }
}

struct ParentPreparationReaders: Sendable {
    let revision = UUID()
    let refs: Set<String>
}

extension WindowMetadata {
    func preparingParentReaders() -> Self {
        var refs = Set<String>()
        func collect(_ container: ContainerDef) {
            for operation in container.editableCollection?.operations ?? [] {
                if let spec = operation.prepareSelection, spec.parentParameter != nil { refs.insert(spec.dataSourceRef) }
            }
            container.containers.forEach(collect)
        }
        view?.content?.containers.forEach(collect)
        dialogs.compactMap(\.content).forEach(collect)
        var installed = self
        installed.parentReaders = ParentPreparationReaders(refs: refs)
        return installed
    }
}

struct ParentCollectionRead: Sendable {
    let id = UUID()
    let metadataRevision: UUID
    let transportRevision: UUID
    let effectiveParameters: [String: JSONValue]
}

struct SelectionPreparationError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

private typealias SelectionRecord = [String: JSONValue]
private struct SupersededSelection: Error {}

private func selectionKey(_ value: JSONValue?) throws -> String {
    let invalid = SelectionPreparationError("A selected record has an invalid identity or scope value.")
    switch value {
    case .number(let n):
        guard n.isFinite, n.rounded() == n, abs(n) <= 9_007_199_254_740_991 else { throw invalid }
        return String(Int64(n))
    case .string(let text):
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw invalid }
        let negative = text.first == "-"
        let digits = negative ? text.dropFirst() : text[...]
        if !digits.isEmpty, digits.utf8.allSatisfy({ (48...57).contains($0) }) {
            let significant = digits.drop(while: { $0 == "0" })
            return significant.isEmpty ? "0" : (negative ? "-" : "") + significant
        }
        return text
    default: throw invalid
    }
}

struct DialogSelectionFence: Sendable {
    let dataSourceID: String
    let token = UUID()
}

extension SelectionState {
    func preparedSelectionKeys(identityPath: [String]) -> [String]? {
        let rows = selection.isEmpty ? selected.map { [$0] } ?? [] : selection
        return try? rows.map { try selectionKey(resourceResolveValue(.object($0), components: identityPath, strictIndices: true)) }
    }
}

private func rowsInSelectionOrder(_ records: [SelectionRecord], keys: [String], identity: String, scope: [String: String]) throws
    -> [SelectionRecord]
{
    guard records.count == keys.count else { throw SelectionPreparationError("The reader did not return exactly the selected records.") }
    var remaining = Dictionary(uniqueKeysWithValues: keys.enumerated().map { ($1, $0) })
    var result = Array(repeating: SelectionRecord(), count: keys.count)
    for row in records {
        let key = try selectionKey(resourceResolveValue(.object(row), path: identity))
        guard let position = remaining.removeValue(forKey: key) else {
            throw SelectionPreparationError("The reader returned an extra or duplicate record.")
        }
        for (selector, expected) in scope where try selectionKey(resourceResolveValue(.object(row), path: selector)) != expected {
            throw SelectionPreparationError("The reader returned a record outside the requested scope.")
        }
        result[position] = row
    }
    return result
}

private func encodedResource<T: Encodable>(_ value: T) throws -> JSONValue {
    try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(value))
}

private func commonSelectionFields(
    _ order: [String], cases: [(ResourceModelDef, ResourceSchemaDef)], indices: [Int], rows: [SelectionRecord]
) -> JSONValue {
    .array(order.compactMap { name in
        var paths: [[Substring]] = []
        for (model, schema) in cases {
            let binding = model.fields[name]
            guard let property = schema.properties[name], !property.writeOnly, binding?.read != "-",
                binding?.associationDelta?.mode != "explicit" else { return nil }
            let path = binding?.read.flatMap { $0.isEmpty ? nil : $0 } ?? name
            paths.append(path.split(separator: ".", omittingEmptySubsequences: false))
        }
        func read(_ index: Int) -> JSONValue? {
            resourceResolveValue(.object(rows[index]), components: paths[indices[index]], strictIndices: true)
        }
        let first = read(0)
        let mixed = rows.indices.dropFirst().contains { read($0) != first }
        var field: SelectionRecord = ["name": .string(name), "state": .string(mixed ? "mixed" : first == nil ? "absent" : "value")]
        if !mixed { field["value"] = first }
        return .object(field)
    })
}

private func projectedCases(_ rows: [SelectionRecord], spec: SelectionPreparationDef, draftRef: String?, metadata: WindowMetadata) throws
    -> SelectionRecord
{
    let raw = metadata.runtimeAuthoring?.objectValue
    func model(_ ref: String) throws -> JSONValue {
        guard let definition = metadata.resourceModels[ref] else { throw SelectionPreparationError("Missing resource model: " + ref) }
        return try raw?["resourceModels"]?.objectValue?[ref] ?? encodedResource(definition)
    }
    var result: SelectionRecord = [
        "mapping": .null, "descriptors": .array([]), "rowCases": .array([]), "draftModel": try draftRef.map(model) ?? .null,
    ]
    guard let ref = spec.mappingRef, !ref.isEmpty else { return result }
    guard let mapping = metadata.resourceMappings?[ref] else { throw SelectionPreparationError("Unknown resource mapping: " + ref) }
    let header = raw?["resourceMappings"]?.objectValue?[ref]?.objectValue
    result["mapping"] = .object([
        "fieldOrder": .array((mapping.fieldOrder ?? []).map(JSONValue.string)), "uploads": try header?["uploads"] ?? encodedResource(mapping.uploads ?? [:]),
    ])
    var seen: [String?: Int] = [:]
    var descriptors: [JSONValue] = []
    var rowCases: [JSONValue] = []
    var indices: [Int] = []
    var selected: [(ResourceModelDef, ResourceSchemaDef)] = []
    for row in rows {
        let (key, entry) = try ResourceModelRuntime.indexedMappedCase(ref, row: row, metadata: metadata)
        if let index = seen[key] {
            rowCases.append(.number(Double(index)))
            if spec.commonFields == true { indices.append(index) }
            continue
        }
        guard let definition = metadata.resourceModels[entry.modelRef], let schema = metadata.schemas[definition.schemaRef] else {
            throw SelectionPreparationError("Mapped resource model is unavailable.")
        }
        let schemaValue = try raw?["schemas"]?.objectValue?[definition.schemaRef] ?? encodedResource(schema)
        seen[key] = descriptors.count
        rowCases.append(.number(Double(descriptors.count)))
        if spec.commonFields == true {
            indices.append(descriptors.count)
            selected.append((definition, schema))
        }
        descriptors.append(
            .object([
                "modelRef": .string(entry.modelRef), "model": try model(entry.modelRef), "schema": schemaValue,
                "values": .object(entry.values ?? [:]),
            ]))
    }
    result["descriptors"] = .array(descriptors)
    result["rowCases"] = .array(rowCases)
    if spec.commonFields == true {
        result["commonFields"] = commonSelectionFields(mapping.fieldOrder ?? [], cases: selected, indices: indices, rows: rows)
    }
    return result
}

extension ForgeRuntime {
    public func prepareEditableSelection(
        windowID: String, sourceDataSourceRef source: String, collection: EditableCollectionSpec,
        operation: EditableCollectionOperationSpec, boundary: PermissionBoundarySpec? = nil
    ) async -> MutationCommandResult {
        guard let spec = operation.prepareSelection, let dialogID = operation.dialogId, !dialogID.isEmpty,
            let metadata = await windowMetadata(id: windowID), let dialog = metadata.dialogs.first(where: { $0.id == dialogID }),
            let draft = dialog.content?.dataSourceRef ?? dialog.dataSourceRef, let destination = metadata.dataSources[draft],
            metadata.dataSources[source] != nil, metadata.dataSources[spec.dataSourceRef] != nil
        else {
            return .init(accepted: false, status: "failed", error: "The selection reader, draft or dialog is unavailable.")
        }
        let key = "\(windowID)Dialog\(dialogID)"
        guard selectionPreparationOwners[key] == nil else { return .init(accepted: false, status: "suppressed") }
        let invocation = UUID()
        selectionPreparationOwners[key] = invocation
        defer { selectionPreparationOwners.removeValue(forKey: key) }
        let dialogSignal = await signals.dialog(dialogID: key)
        let originalDialog = await dialogSignal.peek()
        guard !originalDialog.open else { return .init(accepted: false, status: "invalid") }
        let actor = metadata.authorizationSnapshot
        let transportRevision = dataSourceTransportRevision
        let originalPending =
            if let field = spec.pendingField { await windowFormJSONValue(windowID: windowID)[field] } else { nil as JSONValue? }
        var admittedKeys: [String]?
        let bindings = operation.parameters ?? []
        let bindsDraft = spec.parentParameter != nil && bindings.contains { $0.to == draft + ":parameters" }
        if bindsDraft {
            var readerNames = Set<String>(), draftNames = Set<String>(), readerRoots: [String:String] = [:]
            for binding in bindings where binding.direction != "out" {
                let name = binding.name.trimmingCharacters(in: .whitespacesAndNewlines)
                let target = binding.to.flatMap { $0.isEmpty ? nil : $0 } ?? binding.kind ?? ""
                guard draft != spec.dataSourceRef, !name.isEmpty, name != "...",
                      ["", spec.dataSourceRef, spec.dataSourceRef + ":parameters", draft + ":parameters"].contains(target),
                      !target.hasSuffix(":parameters") || binding.from?.contains(":") == true,
                      !target.isEmpty || (name != draft && name != spec.dataSourceRef) else {
                    return .init(accepted: false, status: "failed", error: "A parent binding has an ambiguous or unsupported destination.")
                }
                let distinct: Bool
                if target == draft + ":parameters" {
                    distinct = draftNames.insert(name).inserted
                } else {
                    let root = name.components(separatedBy: ".")[0]
                    guard readerRoots[root] == nil || readerRoots[root] == target else {
                        return .init(accepted: false, status: "failed", error: "A reader parameter has ambiguous destinations.")
                    }
                    readerRoots[root] = target
                    distinct = readerNames.insert(name).inserted
                }
                guard distinct else { return .init(accepted: false, status: "failed", error: "A parent parameter has duplicate bindings.") }
            }
        }
        var admittedInput: SelectionRecord?
        var admittedDraftParameters: SelectionRecord?
        var admittedEffectiveParameters: SelectionRecord?
        var reusedRead: UUID?
        var attempted = false
        var pendingPublished = false
        func admission() async throws -> (keys: [String], ids: [JSONValue], parameters: SelectionRecord, scope: MutationScope)? {
            guard let state = await mutationScope(windowID: windowID, source: source), state.metadata.authorizationSnapshot == actor,
                windowState(id: windowID) != nil, await dialogSignal.peek() == originalDialog
            else { return nil }
            var live = state
            if attempted, let field = spec.pendingField, live.windowForm[field] == .bool(true) { live.windowForm[field] = originalPending }
            if spec.parentParameter != nil {
                guard state.metadata.parentReaders?.revision == metadata.parentReaders?.revision, dataSourceTransportRevision == transportRevision else { return nil }
                if let reusedRead {
                    guard let reader = state.snapshot(spec.dataSourceRef), reader.parentRead?.id == reusedRead,
                          !reader.stale, !reader.control.loading, !reader.control.inactive, reader.control.error == nil else { return nil }
                }
            }
            let rows = state.editableSelectedRows
            let presentation = live.editablePresentation(operation:operation, collection:collection, rows:rows)
            guard spec.parentParameter != nil || !rows.isEmpty, presentation.visible, !presentation.disabled else { return nil }
            if let boundary {
                guard live.allows(boundary.visibleWhen) else { return nil }
                var grants: [SelectionRecord] = []
                if let ref = boundary.dataSourceRef, !ref.isEmpty {
                    guard metadata.dataSources[ref] != nil else { return nil }
                    grants = state.snapshot(ref)?.collection ?? []
                }
                guard WorkflowPrimitiveRuntime.permissionAllows(spec: boundary, authorization: actor, rows: rows, grants: grants) else {
                    return nil
                }
            }
            let parameters: SelectionRecord
            if bindsDraft {
                var resolved = ParameterResolver.resolve(parameters: bindings, context: state.parameterContext(source: source))
                let draftEnvelope = resolved.removeValue(forKey: draft)?.objectValue
                let draftParameters = draftEnvelope?["parameters"]?.objectValue ?? [:]
                guard admittedDraftParameters == nil || admittedDraftParameters == draftParameters else { return nil }
                admittedDraftParameters = draftParameters
                var addressed = resolved.removeValue(forKey: spec.dataSourceRef)?.objectValue ?? [:]
                let compact = addressed.removeValue(forKey: "parameters")?.objectValue ?? [:]
                parameters = try resolved.merging(addressed) { _, _ in
                    throw SelectionPreparationError("A reader parameter has duplicate bindings.")
                }.merging(compact) { _, _ in
                    throw SelectionPreparationError("A reader parameter has duplicate bindings.")
                }
            } else {
                parameters = state.resolvedParameters(bindings, target: spec.dataSourceRef)
            }
            let ids: [JSONValue]
            if let parent = spec.parentParameter {
                guard spec.idsParameter == nil, !parent.isEmpty,
                      operation.parameters?.contains(where: { $0.name == parent }) == true,
                      let value = parameters[parent] else {
                    throw SelectionPreparationError("The parent identity must name a bound operation parameter.")
                }
                let bound = ParameterResolver.resolve(parameters: metadata.dataSources[spec.dataSourceRef]?.parameters ?? [],
                    context: state.parameterContext(source: spec.dataSourceRef, input: InputState(parameters: parameters)))
                let effective = parameters.merging(bound) { _, resolved in resolved }
                guard effective[parent] == value else { throw SelectionPreparationError("The reader overrides the parent parameter.") }
                guard admittedEffectiveParameters == nil || admittedEffectiveParameters == effective else { return nil }
                admittedEffectiveParameters = effective
                ids = value.arrayValue ?? [value]
                guard ids.count == 1 else { throw SelectionPreparationError("The parent parameter must identify one record.") }
            } else {
                ids = rows.map { resourceResolveValue(.object($0), path: spec.identityField) ?? .null }
            }
            let keys = try ids.map(selectionKey)
            guard Set(keys).count == ids.count else { throw SelectionPreparationError("Select one or more distinct records.") }
            guard admittedKeys == nil || keys == admittedKeys, admittedInput == nil || parameters == admittedInput else { return nil }
            return (keys, ids, parameters, live)
        }
        var selectionFence: DialogSelectionFence?
        var transferredSelectionFence = false
        let result: MutationCommandResult
        do {
            guard let first = try await admission() else { return .init(accepted: false, status: "invalid") }
            admittedKeys = first.keys
            admittedInput = first.parameters
            if spec.parentParameter == nil, dialog.actions.contains(where: { $0.footerCommand?.reconcile?.verify != nil }) ||
                spec.idsParameter.map({ spec.reviewParameters?.contains($0) == true }) == true {
                let dataSourceID = WindowIdentity(windowID: windowID).dataSourceID(ref: source)
                guard let fence = await dataSourceRuntime.guardDialogSelection(
                    dataSourceID: dataSourceID, identityField: spec.identityField, keys: first.keys
                ) else { throw SupersededSelection() }
                selectionFence = fence
            }
            var parameters = first.parameters
            if spec.commonFields == true {
                guard !first.ids.isEmpty else { throw SelectionPreparationError("Select one or more distinct records.") }
                guard let ref = spec.mappingRef, metadata.resourceMappings?[ref]?.fieldOrder?.isEmpty == false else {
                    throw SelectionPreparationError("Common fields require a mapping with fieldOrder.")
                }
            }
            if spec.parentParameter == nil {
                guard let name = spec.idsParameter, !name.isEmpty, parameters[name] == nil else {
                    throw SelectionPreparationError("The selected ID parameter is missing or already bound.")
                }
            }
            var scope: [String: String] = [:]
            for (field, name) in spec.scopeFields ?? [:] {
                let parameter = parameters[name]
                scope[field] = try selectionKey(parameter?.arrayValue?.count == 1 ? parameter?.arrayValue?.first : parameter)
            }
            if let name = spec.idsParameter { parameters[name] = .array(first.ids) }
            var reviewArguments: SelectionRecord = [:]
            for name in spec.reviewParameters ?? [] {
                let readerValue = parameters[name]
                let draftValue = admittedDraftParameters?[name]
                guard MutationCommandDef.isPlainID(name), reviewArguments[name] == nil,
                      readerValue == nil || draftValue == nil,
                      let value = readerValue ?? draftValue, value != .null,
                      value.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != true else {
                    throw SelectionPreparationError("A review parameter must name one distinct bound value.")
                }
                reviewArguments[name] = value
            }
            var patch: SelectionRecord = [:]
            if let field = spec.errorField { patch[field] = .string("") }
            if let field = spec.pendingField {
                patch[field] = .bool(true)
                pendingPublished = true
            }
            if !patch.isEmpty { await setWindowFormValue(windowID: windowID, values: patch, bumpPrefillRevision: false) }
            attempted = true
            guard try await admission() != nil else { throw SupersededSelection() }
            let ordered: [SelectionRecord]
            if spec.parentParameter != nil, let snapshot = first.scope.snapshot(spec.dataSourceRef),
               let proof = snapshot.parentRead, proof.metadataRevision == metadata.parentReaders?.revision,
               proof.transportRevision == transportRevision, proof.effectiveParameters == admittedEffectiveParameters, !snapshot.stale,
               !snapshot.control.loading, !snapshot.control.inactive, snapshot.control.error == nil,
               snapshot.input.filter.isEmpty, snapshot.input.page == nil, let rows = snapshot.collection,
               let confirmed = try? rowsInSelectionOrder(rows, keys: first.keys, identity: spec.identityField, scope: scope) {
                ordered = confirmed
                reusedRead = proof.id
            } else {
                let records = try await readPreparedSelection(windowID: windowID, metadata: metadata, ref: spec.dataSourceRef,
                                                             parameters: parameters, invocationId: invocation.uuidString)
                ordered = try rowsInSelectionOrder(records, keys: first.keys, identity: spec.identityField, scope: scope)
            }
            guard let current = try await admission() else { throw SupersededSelection() }
            var props = try projectedCases(ordered, spec: spec, draftRef: destination.resourceModelRef, metadata: metadata)
            props["rows"] = .array(ordered.map(JSONValue.object))
            props["parameters"] = .object(parameters)
            if let admittedDraftParameters { props["draftParameters"] = .object(admittedDraftParameters) }
            props["invocationId"] = .string(invocation.uuidString)
            guard let values = try current.scope.invoke(spec.prepare, props: props, selectionPreparation: true)?.objectValue else {
                throw SelectionPreparationError("Selection preparation must synchronously return a draft record.")
            }
            guard try await admission() != nil else { throw SupersededSelection() }
            let previous = await dataSourceForm(windowID: windowID, dataSourceRef: draft)
            await setDataSourceForm(windowID: windowID, dataSourceRef: draft, values: values)
            guard (try? await admission()) != nil,
                await openDialog(windowID: windowID, dialogID: dialogID, parameters: [:],
                    selectionFence: selectionFence, expected: originalDialog, reviewArguments: reviewArguments.isEmpty ? nil : reviewArguments) != nil
            else {
                if await dialogSignal.peek() == originalDialog {
                    await restorePreparedForm(windowID: windowID, draft: draft, submitted: values, previous: previous)
                }
                throw SupersededSelection()
            }
            transferredSelectionFence = true
            result = .init(accepted: true, status: "opened", invocationId: invocation.uuidString)
        } catch {
            let current: Bool
            if error is SupersededSelection {
                current = false
            } else if attempted {
                current = (try? await admission()) != nil
            } else {
                let currentActor = await windowMetadata(id: windowID)?.authorizationSnapshot
                let presentation = await dialogSignal.peek()
                current = windowState(id: windowID) != nil && currentActor == actor && presentation == originalDialog
            }
            let cancelled = Task.isCancelled || error is CancellationError || isForgeCancellationError(error)
            if current, !cancelled, let field = spec.errorField {
                await setWindowFormValue(windowID: windowID, values: [field: .string(error.localizedDescription)], bumpPrefillRevision: false)
            }
            result = .init(
                accepted: attempted, status: !current && attempted ? "superseded" : cancelled ? "cancelled" : "failed",
                invocationId: invocation.uuidString,
                error: current || !attempted ? error.localizedDescription : nil)
        }
        if let selectionFence, !transferredSelectionFence {
            await dataSourceRuntime.releaseDialogSelection(selectionFence)
        }
        if pendingPublished, let field = spec.pendingField, windowState(id: windowID) != nil,
            await windowFormJSONValue(windowID: windowID)[field] == .bool(true)
        {
            await setWindowFormValue(windowID: windowID, values: [field: .bool(false)], bumpPrefillRevision: false)
        }
        return result
    }
}

/// A scoped object read for a dialog. Check the bound owner identity before and after the read.
public struct DialogPrepareReadDef: Codable, Sendable {
    public struct Owner: Codable, Sendable {
        public let dataSourceRef: String
        public let identityField: String
        public let parameter: String

        public init(dataSourceRef: String, identityField: String, parameter: String) {
            self.dataSourceRef = dataSourceRef
            self.identityField = identityField
            self.parameter = parameter
        }
    }

    public let dataSourceRef: String
    public let owner: Owner
    public let prepare: String
    public let pendingField: String?
    public let errorField: String?

    public init(dataSourceRef: String, owner: Owner, prepare: String, pendingField: String? = nil, errorField: String? = nil) {
        self.dataSourceRef = dataSourceRef
        self.owner = owner
        self.prepare = prepare
        self.pendingField = pendingField
        self.errorField = errorField
    }

    private func boundKey(_ value: JSONValue?) throws -> String {
        try selectionKey(value?.arrayValue?.count == 1 ? value?.arrayValue?.first : value)
    }

    fileprivate func arguments(_ scope: MutationScope) throws -> DialogReadArguments? {
        guard let source = scope.snapshot(owner.dataSourceRef), !source.stale, !source.control.loading,
              !source.input.fetch, !source.input.refresh,
              !source.control.inactive, source.control.error == nil, let rows = source.collection, rows.count == 1 else { return nil }
        let row = JSONValue.object(rows[0])
        let key = try selectionKey(resourceResolveValue(row, path: owner.identityField))
        guard try boundKey(scope.windowForm[owner.parameter]) == key else { return nil }
        let value = try scope.invoke(prepare, props: ["owner": row], selectionPreparation: true)
        if value == .null || value == .bool(false) { return nil }
        guard let output = value?.objectValue, let inputs = output["inputs"]?.objectValue,
              let parameters = output["parameters"]?.objectValue, try boundKey(parameters[owner.parameter]) == key,
              ForgeRuntime.safeAssignmentKeys(.object(inputs), topLevel: false),
              ForgeRuntime.safeAssignmentKeys(.object(parameters), topLevel: false) else {
            throw SelectionPreparationError("Dialog preparation must return inputs and parameters for the current owner.")
        }
        return DialogReadArguments(inputs: inputs, parameters: parameters)
    }
}

private struct DialogReadArguments: Equatable, Sendable {
    let inputs: SelectionRecord
    let parameters: SelectionRecord
}

extension ForgeRuntime {
    func openPreparedDialog(_ execution: ExecutionDef, context: ExecutionContext) async -> Bool {
        let windowID = context.windowID
        guard let spec = execution.prepareRead, execution.args.count == 1, let dialogID = execution.args.first,
              execution.parameters.isEmpty, !dialogID.isEmpty, !spec.prepare.isEmpty,
              MutationCommandDef.isPlainID(spec.owner.parameter),
              spec.owner.identityField.components(separatedBy: ".").allSatisfy(MutationCommandDef.isPlainID) else { return false }
        let fields = [spec.pendingField, spec.errorField].compactMap { $0 }
        let key = "\(windowID)Dialog\(dialogID)"
        guard fields.allSatisfy(MutationCommandDef.isPlainID), fields.count == Set(fields).count,
              !fields.contains(spec.owner.parameter), selectionPreparationOwners[key] == nil else { return false }
        let invocation = UUID()
        selectionPreparationOwners[key] = invocation
        defer { selectionPreparationOwners.removeValue(forKey: key) }

        let signal = await signals.dialog(dialogID: key)
        let original = await signal.peek()
        let reader = spec.dataSourceRef, owner = spec.owner.dataSourceRef
        guard !original.open, !Task.isCancelled,
              let first = await mutationScope(windowID: windowID, source: context.dataSourceRef),
              let dialog = first.metadata.dialogs.first(where: { $0.id == dialogID }),
              let draft = dialog.content?.dataSourceRef ?? dialog.dataSourceRef,
              dialog.dataSourceRef == nil || dialog.dataSourceRef == draft,
              Set([reader, owner, draft]).count == 3, first.metadata.dataSources[draft] != nil,
              let descriptor = first.metadata.dataSources[reader], ["", "object"].contains(descriptor.cardinality ?? ""),
              let previous = first.snapshot(reader), !previous.control.loading, !previous.control.inactive,
              !previous.input.fetch, !previous.input.refresh,
              let revision = first.metadata.parentReaders?.revision else { return false }
        let transport = dataSourceTransportRevision
        let readerID = first.identity.dataSourceID(ref: reader)
        let ownerID = first.identity.dataSourceID(ref: owner)
        let generation = dataSourceFetchGenerations[readerID]
        let ownerGeneration = dataSourceFetchGenerations[ownerID]
        let initialOwner = first.snapshot(owner)
        @Sendable func currentScope(beforePublishing: Bool = true) async -> MutationScope? {
            guard !Task.isCancelled, await signal.peek() == original,
                  var scope = await self.mutationScope(windowID: windowID, source: context.dataSourceRef),
                  scope.metadata.parentReaders?.revision == revision,
                  scope.metadata.authorizationSnapshot == first.metadata.authorizationSnapshot,
                  scope.windowForm[spec.owner.parameter] == first.windowForm[spec.owner.parameter],
                  let live = scope.snapshot(owner), live.input == initialOwner?.input, live.collection == initialOwner?.collection,
                  !live.stale, !live.control.loading, !live.control.inactive, live.control.error == nil,
                  await self.dialogReadCurrent(windowID, transport: transport, readerID: readerID, generation: generation,
                                               ownerID: ownerID, ownerGeneration: ownerGeneration) else { return nil }
            if beforePublishing {
                guard let target = scope.snapshot(reader), target.input == previous.input, target.control == previous.control,
                      target.collection == previous.collection else { return nil }
            }
            for field in fields { scope.windowForm[field] = first.windowForm[field] }
            return scope
        }
        var submitted: DialogReadArguments?
        var opened = false
        do {
            guard let plan = try spec.arguments(first) else { return false }
            submitted = plan
            var patch: SelectionRecord = [:]
            if let field = spec.pendingField { patch[field] = .bool(true) }
            if let field = spec.errorField { patch[field] = .string("") }
            if !patch.isEmpty { await setWindowFormValue(windowID: windowID, values: patch, bumpPrefillRevision: false) }
            let rows = try await readPreparedSelection(windowID: windowID, metadata: first.metadata, ref: reader,
                parameters: plan.inputs, invocationId: invocation.uuidString, useExactParameters: true, allowObjectResult: true,
                mutationPreparation: true, current: { await currentScope() != nil })
            guard rows.count == 1 else { throw SelectionPreparationError("The dialog reader must return one object.") }
            guard let live = await currentScope(), try spec.arguments(live) == plan else { throw SupersededSelection() }
            let input = InputState(parameters: plan.inputs)
            guard let prior = await dataSourceRuntime.installDialogRead(readerID, previous: previous, input: input,
                rows: rows, scope: live, owner: owner) else {
                throw SupersededSelection()
            }
            let inputSignal = await signals.input(dataSourceID: readerID)
            let collectionSignal = await signals.collection(dataSourceID: readerID)
            let controlSignal = await signals.control(dataSourceID: readerID)
            let metricsSignal: Signal<SelectionRecord>? = previous.metrics.isEmpty ? nil : await signals.metrics(dataSourceID: readerID)
            await inputSignal.replace(previous.input, with: input)
            await collectionSignal.replace(previous.collection ?? [], with: rows)
            await controlSignal.replace(previous.control, with: ControlState())
            await metricsSignal?.replace(previous.metrics, with: [:])
            let admit: @Sendable () async -> Bool = {
                guard let scope = await currentScope(beforePublishing: false), let read = scope.snapshot(reader), read.input == input,
                      read.collection == rows, !read.stale, !read.control.loading, read.control.error == nil else { return false }
                if scope.windowForm != live.windowForm || scope.snapshot(scope.source)?.form != live.snapshot(scope.source)?.form ||
                    scope.snapshot(scope.source)?.input != live.snapshot(scope.source)?.input ||
                    scope.snapshot(scope.source)?.selection != live.snapshot(scope.source)?.selection {
                    return (try? spec.arguments(scope)) == plan
                }
                return true
            }
            opened = await openDialog(windowID: windowID, dialogID: dialogID, parameters: plan.parameters,
                                      expected: original, admit: admit) != nil
            if !opened, dataSourceFetchGenerations[readerID] == generation,
               await dataSourceRuntime.restoreDialogRead(readerID, previous: previous, prior: prior, input: input, rows: rows) {
                await inputSignal.replace(input, with: previous.input)
                await collectionSignal.replace(rows, with: previous.collection ?? [])
                await controlSignal.replace(ControlState(), with: previous.control)
                await metricsSignal?.replace([:], with: previous.metrics)
            }
        } catch {
            if !(error is SupersededSelection), !isForgeCancellationError(error), let field = spec.errorField,
               let scope = await currentScope(), submitted == nil || (try? spec.arguments(scope)) == submitted {
                await setWindowFormValue(windowID: windowID, values: [field: .string(error.localizedDescription)], bumpPrefillRevision: false)
            }
        }
        if submitted != nil, let field = spec.pendingField, windowState(id: windowID) != nil,
           await windowFormJSONValue(windowID: windowID)[field] == .bool(true) {
            await setWindowFormValue(windowID: windowID, values: [field: .bool(false)], bumpPrefillRevision: false)
        }
        return opened
    }

    private func dialogReadCurrent(_ id: String, transport: UUID, readerID: String, generation: UInt64?,
                                   ownerID: String, ownerGeneration: UInt64?) -> Bool {
        windowState(id: id) != nil && dataSourceTransportRevision == transport &&
            dataSourceFetchGenerations[readerID] == generation && dataSourceFetchGenerations[ownerID] == ownerGeneration
    }
}
