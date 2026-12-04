import Foundation

extension ForgeRuntime {
    package func treeChildrenParameters(windowID: String, rootRef: String, binding: TreeEditorLazyChildren) async -> [String: JSONValue] {
        await resolveTreeChildrenScope(windowID: windowID, rootRef: rootRef, binding: binding).parameters
    }

    private func resolveTreeChildrenScope(windowID: String, rootRef: String,
                                          binding: TreeEditorLazyChildren) async -> (parameters: [String: JSONValue], ready: Bool) {
        let metadata = await windowMetadata(id: windowID)
        let environment = await buildParameterResolutionContext(windowID: windowID, metadata: metadata, identityDataSourceRef: rootRef)
        let bindings = binding.parameters ?? []
        let resolved = ParameterResolver.resolve(parameters: bindings, context: environment, operationBindings: true)
        let target = resolved[binding.dataSourceRef]?.objectValue ?? resolved
        let parameters = target["input"]?.objectValue?["parameters"]?.objectValue ?? target["parameters"]?.objectValue ?? target
        return (parameters, ParameterResolver.requiredRefreshInputsReady(bindings, values: resolved, source: rootRef))
    }

    package func readTreeEditorChildren(windowID: String, rootRef: String, binding: TreeEditorLazyChildren,
                                        parent: JSONValue, dialog: (id: String, presentation: UUID)?) async throws -> [[String: JSONValue]] {
        guard let metadata = await windowMetadata(id: windowID), metadata.dataSources[binding.dataSourceRef] != nil else {
            throw SelectionPreparationError("Tree children datasource is unavailable.")
        }
        let scope = await resolveTreeChildrenScope(windowID: windowID, rootRef: rootRef, binding: binding)
        guard scope.ready else { throw SelectionPreparationError("Tree children scope is unavailable.") }
        let parameters = scope.parameters
        guard let input = SelectorUtil.setting(parent, in: .object(parameters), selector: binding.parentParameter)?.objectValue else {
            throw SelectionPreparationError("Tree children parent input is invalid.")
        }
        let transport = dataSourceTransportRevision
        let authorization = metadata.authorizationSnapshot
        let rootInput = await dataSourceInputState(windowID: windowID, dataSourceRef: rootRef)
        let current: @Sendable () async -> Bool = {
            await self.treeReadIsCurrent(windowID: windowID, rootRef: rootRef, binding: binding,
                                         parameters: parameters, rootInput: rootInput, authorization: authorization,
                                         transport: transport, dialog: dialog)
        }
        let rows = try await readPreparedSelection(windowID: windowID, metadata: metadata, ref: binding.dataSourceRef,
                                                   parameters: input, invocationId: UUID().uuidString, current: current)
        guard await current() else { throw CancellationError() }
        return rows
    }

    private func treeReadIsCurrent(windowID: String, rootRef: String, binding: TreeEditorLazyChildren, parameters: [String: JSONValue],
                                   rootInput: InputState, authorization: [String: JSONValue], transport: UUID,
                                   dialog: (id: String, presentation: UUID)?) async -> Bool {
        guard !Task.isCancelled, transport == dataSourceTransportRevision, windowState(id: windowID) != nil else { return false }
        if let dialog, dialogReceiptLifetime("\(windowID)Dialog\(dialog.id)", id: dialog.presentation) == nil { return false }
        guard await windowMetadata(id: windowID)?.authorizationSnapshot == authorization else { return false }
        let input = await dataSourceInputState(windowID: windowID, dataSourceRef: rootRef)
        guard input.filter == rootInput.filter, input.parameters == rootInput.parameters else { return false }
        return await treeChildrenParameters(windowID: windowID, rootRef: rootRef, binding: binding) == parameters
    }
}
