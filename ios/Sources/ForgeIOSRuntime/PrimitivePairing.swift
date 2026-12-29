import Foundation

public enum PrimitivePairing {
    public static let presentationKeys = ["derivedDataSource", "resourceHeader", "queryToolbar", "notificationRules", "editableCollection", "statusWorkflow", "draftForm", "metricSummary", "relationDrill", "detailView", "historyDiff", "mutationCommand"]

    // Split typed values directly. Encoding a condition back to JSON loses its
    // original key presence, including the strict writer receipt validation.
    public static func scopedContainers(_ container: ContainerDef) -> [ContainerDef] {
        var base = container
        var parts: [(inout ContainerDef) -> Void] = []
        func take<T>(_ key: ContainerDef.CodingKeys, _ path: WritableKeyPath<ContainerDef, T?>, source: String? = nil) {
            guard let spec = base[keyPath: path] else { return }
            base[keyPath: path] = nil
            parts.append { part in
                part[keyPath: path] = spec
                part.id = (container.id ?? "primitive") + ":" + key.stringValue
                if let source, !source.isEmpty { part.dataSourceRef = source }
                if container.hasTableSourceBinding, part.dataSourceRef == container.dataSourceRef { part.fetchData = false }
            }
        }
        take(.derivedDataSource, \.derivedDataSource)
        take(.resourceHeader, \.resourceHeader, source: container.resourceHeader?.dataSourceRef)
        take(.queryToolbar, \.queryToolbar, source: container.queryToolbar?.dataSourceRef)
        take(.notificationRules, \.notificationRules)
        take(.editableCollection, \.editableCollection, source: container.editableCollection?.dataSourceRef)
        take(.statusWorkflow, \.statusWorkflow)
        take(.draftForm, \.draftForm, source: container.draftForm?.dataSourceRef)
        take(.metricSummary, \.metricSummary, source: container.metricSummary?.dataSourceRef)
        take(.relationDrill, \.relationDrill, source: container.relationDrill?.dataSourceRef)
        take(.detailView, \.detailView, source: container.detailView?.dataSourceRef)
        take(.historyDiff, \.historyDiff, source: container.historyDiff?.dataSourceRef)
        // A command observes the originating form, not the target writer.
        take(.mutationCommand, \.mutationCommand)
        return parts.map { install in
            var part = base
            install(&part)
            return part
        }
    }
}
