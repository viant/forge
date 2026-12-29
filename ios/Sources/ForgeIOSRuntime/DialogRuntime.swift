import Foundation

// The dialog actor retires the presentation synchronously. Form actors use
// the same lifetime while committing a receipt for that presentation.
final class DialogReceiptLifetime: @unchecked Sendable {
    private let lock = NSLock()
    private var active = true

    func retire() { lock.withLock { active = false } }

    func whileCurrent(_ apply: () -> Bool) -> Bool {
        lock.withLock { active && apply() }
    }

    func whileCurrent(_ apply: () -> SubmittedFormPatchDisposition) -> SubmittedFormPatchDisposition {
        lock.withLock { active ? apply() : .unchanged }
    }
}

extension ForgeRuntime {
    public func dialogState(windowID: String, dialogID: String) async -> DialogState {
        let signal = await signals.dialog(dialogID: "\(windowID)Dialog\(dialogID)")
        return await signal.peek()
    }

    public func dialogUpdates(windowID: String, dialogID: String) async -> AsyncStream<DialogState> {
        let signal = await signals.dialog(dialogID: "\(windowID)Dialog\(dialogID)")
        return await signal.stream()
    }

    public func closeDialogPublic(windowID: String, dialogID: String) async {
        await closeDialog(windowID: windowID, dialogID: dialogID)
    }

    package func editableOperationPresentation(windowID: String, source: String, collection: EditableCollectionSpec) async -> [String:(visible:Bool,disabled:Bool)] {
        guard let scope = await mutationScope(windowID: windowID, source: source) else { return [:] }
        let rows = scope.editableSelectedRows
        return Dictionary(uniqueKeysWithValues: (collection.operations ?? []).map { operation in
            (operation.id, scope.editablePresentation(operation:operation, collection:collection, rows:rows))
        })
    }

    /// Resolve the operation from live selection and permissions at activation.
    /// Inline buttons and grouped entries share the same dialog/handler payload.
    package func activateEditableOperation(windowID: String, source: String, collection: EditableCollectionSpec,
                                            operation: EditableCollectionOperationSpec, boundary: PermissionBoundarySpec? = nil) async {
        if operation.prepareSelection != nil {
            _ = await prepareEditableSelection(windowID: windowID, sourceDataSourceRef: source,
                                               collection: collection, operation: operation, boundary: boundary)
            return
        }
        guard let scope = await mutationScope(windowID: windowID, source: source), !Task.isCancelled else { return }
        let selectedRows = scope.editableSelectedRows
        let state = scope.editablePresentation(operation: operation, collection: collection, rows: selectedRows)
        guard state.visible, !state.disabled, scope.editableBoundaryAllows(boundary, rows: selectedRows) else { return }
        var seed = scope.resolvedParameters(operation.parameters ?? [], target: source, operationBindings: true)
        let rows = JSONValue.array(selectedRows.map(JSONValue.object))
        seed["operationId"] = .string(operation.id)
        seed["selectedRows"] = rows
        if let handler = operation.handler {
            guard let encoded = try? JSONEncoder().encode(operation),
                  let spec = try? JSONDecoder().decode(JSONValue.self, from: encoded) else { return }
            let context = ExecutionContext(windowID: windowID, dataSourceRef: source)
            await execute(ExecutionDef(action: handler), context: context, args: [
                "operation": spec, "parameters": .object(seed),
                "operationId": .string(operation.id), "selectedRows": rows
            ])
        } else if let dialogID = operation.dialogId, !dialogID.isEmpty {
            await openDialog(windowID: windowID, dialogID: dialogID, parameters: seed)
        }
    }

    public func presentDialog(
        windowID: String,
        dialogID: String,
        parameters: [String: JSONValue] = [:],
        selectionMode: String? = nil
    ) async -> Bool {
        await presentDialogSession(windowID: windowID, dialogID: dialogID, parameters: parameters, selectionMode: selectionMode) != nil
    }

    private func presentDialogSession(windowID: String, dialogID: String, parameters: [String: JSONValue], selectionMode: String?,
                                      waiter: CheckedContinuation<[String: JSONValue]?, Never>? = nil, multipleLookup: Bool = false,
                                      admit: (@Sendable () async -> Bool)? = nil) async -> UUID? {
        guard let metadata = await windowMetadata(id: windowID),
              metadata.dialogs.contains(where: { $0.id == dialogID }) else {
            waiter?.resume(returning:nil)
            return nil
        }
        return await openDialog(windowID: windowID, dialogID: dialogID, parameters: parameters, selectionMode: selectionMode, waiter: waiter, multipleLookup: multipleLookup, admit: admit)
    }

    /// A link uses the table's current visibility and permission boundary, not its row-selection state.
    package func activateTableDialog(windowID: String, source: String, container: ContainerDef,
                                     row: [String: JSONValue], dialogID: String, parameters: [String: JSONValue],
                                     awaitResult: Bool) async -> [String: JSONValue]? {
        guard !Task.isCancelled, let metadata = await windowMetadata(id: windowID) else { return nil }
        let admit: @Sendable () async -> Bool = { [weak self] in
            guard !Task.isCancelled, let scope = await self?.mutationScope(windowID: windowID, source: source),
                  metadata.authorizationSnapshot == scope.metadata.authorizationSnapshot,
                  metadata.parentReaders?.revision == scope.metadata.parentReaders?.revision,
                  scope.allows(container.visibleWhen), scope.editableBoundaryAllows(container.permissionBoundary, rows: [row])
            else { return false }
            return true
        }
        if awaitResult {
            return await openDialogAwaitResult(windowID: windowID, dialogID: dialogID, parameters: parameters,
                                               selectionMode: nil, multipleLookup: false, admit: admit)
        }
        _ = await presentDialogSession(windowID: windowID, dialogID: dialogID, parameters: parameters, selectionMode: nil, admit: admit)
        return nil
    }

    public func awaitDialogResult(
        windowID: String,
        dialogID: String
    ) async -> [String: JSONValue]? {
        await waitForDialog("\(windowID)Dialog\(dialogID)")
    }

    public func openDialogAwaitResult(
        windowID: String,
        dialogID: String,
        parameters: [String: JSONValue] = [:],
        selectionMode: String? = nil
    ) async -> [String: JSONValue]? {
        await openDialogAwaitResult(windowID: windowID, dialogID: dialogID, parameters: parameters,
                                    selectionMode: selectionMode, multipleLookup: false)
    }

    func openDialogAwaitResult(windowID: String, dialogID: String, parameters: [String: JSONValue],
                               selectionMode: String?, multipleLookup: Bool, admit: (@Sendable () async -> Bool)? = nil) async -> [String: JSONValue]? {
        await withCheckedContinuation { waiter in
            Task {
                _ = await presentDialogSession(windowID: windowID, dialogID: dialogID, parameters: parameters,
                                               selectionMode: selectionMode, waiter: waiter, multipleLookup: multipleLookup, admit: admit)
            }
        }
    }
}

extension MutationScope {
    var editableSelectedRows: [[String:JSONValue]] {
        let selection = snapshot(source)?.selection ?? SelectionState()
        return selection.selection.isEmpty ? selection.selected.map { [$0] } ?? [] : selection.selection
    }

    func editableBoundaryAllows(_ boundary: PermissionBoundarySpec?, rows: [[String: JSONValue]]) -> Bool {
        guard let boundary else { return true }
        guard allows(boundary.visibleWhen) else { return false }
        var grants: [[String: JSONValue]] = []
        if let ref = boundary.dataSourceRef, !ref.isEmpty {
            guard let state = snapshot(ref) else { return false }
            grants = state.collection ?? []
        }
        return WorkflowPrimitiveRuntime.permissionAllows(spec: boundary, authorization: metadata.authorizationSnapshot,
                                                         rows: rows, grants: grants)
    }

    func editablePresentation(operation: EditableCollectionOperationSpec, collection: EditableCollectionSpec,
                              rows: [[String:JSONValue]]) -> (visible:Bool, disabled:Bool) {
        guard allows(operation.visibleWhen) else { return (false,true) }
        let spec = operation.selection ?? collection.selection
        if rows.count < (spec?.min ?? (operation.requiresSelection == true ? 1 : 0)) || spec?.max.map({ $0 > 0 && rows.count > $0 }) == true
            || operation.disabledWhen.map({ allows($0) }) == true || spec?.disabledWhen.map({ allows($0) }) == true { return (true,true) }
        if let condition = spec?.every, rows.isEmpty || !rows.allSatisfy({ allows(condition,row:$0) }) { return (true,true) }
        if let condition = spec?.any, !rows.contains(where:{ allows(condition,row:$0) }) { return (true,true) }
        if let condition = spec?.none, rows.contains(where:{ allows(condition,row:$0) }) { return (true,true) }
        return (true,false)
    }
}
