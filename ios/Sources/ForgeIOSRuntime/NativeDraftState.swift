import Foundation

public struct NativeDraftState: Sendable, Equatable {
    public var baseline: [String: JSONValue]?
    public init(baseline: [String: JSONValue]? = nil) { self.baseline = baseline }
    public func dirty(_ form: [String: JSONValue]) -> Bool { form != (baseline ?? form) }
    public func resetValue(_ form: [String: JSONValue]) -> [String: JSONValue] { baseline ?? form }
    public static func submitExtras(_ form: [String: JSONValue]) -> [String: JSONValue] { ["data": .object(form)] }
    public func resetExtras(_ form: [String: JSONValue]) -> [String: JSONValue] { ["values": .object(resetValue(form))] }
}


extension ForgeRuntime {
    package func acceptSavedDraft(windowID: String, source: String, submitted: [String: JSONValue],
                                   result: MutationCommandResult) async {
        guard result.status == "succeeded",
              !result.warnings.contains(where: { $0.stage == "refresh" && $0.dataSourceRef == source }) else { return }
        let id = WindowIdentity(windowID: windowID).dataSourceID(ref: source)
        await dataSourceRuntime.acceptForm(id, expected: submitted)
    }

    package func draftValidationMessage(windowID: String, source: String, spec: DraftFormSpec,
                                       form: [String: JSONValue]) async -> String {
        guard let scope = await mutationScope(windowID: windowID, source: source) else {
            return "Form validation is unavailable."
        }
        return scope.draftValidationMessage(spec, form: form)
    }
}

extension MutationScope {
    func draftValidationMessage(_ spec: DraftFormSpec, form: [String: JSONValue]) -> String {
        if let validation = spec.validation {
            let ref = validation.schemaRef?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let schemas = metadata.schemas
            guard !ref.isEmpty, schemas[ref]?.type?.lowercased() == "object" else {
                return "Draft validation schema is unavailable: \(ref.isEmpty ? "(missing schemaRef)" : ref)."
            }
            do {
                try ResourceModelRuntime.validate(value: .object(form), schemaRef: ref, schemas: schemas)
            } catch {
                return error.localizedDescription
            }
        }
        guard let name = spec.validate, !name.isEmpty else { return "" }
        do {
            let result = try invoke(name, props: ["form": .object(form)])
            if result == .bool(false) { return "Review the highlighted fields before saving." }
            return result?.stringValue ?? ""
        } catch {
            return error.localizedDescription
        }
    }

    func allowsDraftSubmission(_ spec: DraftFormSpec) -> Bool {
        allows(spec.validWhen) && allows(spec.submitWhen)
    }
}
