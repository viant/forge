import Foundation

public actor Signal<Value: Sendable> {
    private var value: Value
    private var metadataPublication: UInt64 = 0
    private var continuations: [UUID: AsyncStream<Value>.Continuation] = [:]

    public init(_ value: Value) {
        self.value = value
    }

    public func set(_ next: Value) {
        _ = exchange(next)
    }

    func exchange(_ next: Value) -> Value {
        let previous = value
        value = next
        publish()
        return previous
    }

    private func publish() {
        // Restoring the exact same metadata after a revocation is a new publication.
        if Value.self == WindowMetadata?.self { metadataPublication &+= 1 }
        for continuation in continuations.values { continuation.yield(value) }
    }

    public func peek() -> Value {
        value
    }

    public func stream(includeCurrent: Bool = true) -> AsyncStream<Value> {
        AsyncStream { continuation in
            let id = UUID()
            continuations[id] = continuation
            if includeCurrent {
                continuation.yield(value)
            }
            continuation.onTermination = { _ in
                Task {
                    await self.removeContinuation(id)
                }
            }
        }
    }

    private func removeContinuation(_ id: UUID) {
        continuations.removeValue(forKey: id)
    }
}

extension Signal where Value == WindowMetadata? {
    func metadataSnapshot() -> (value: WindowMetadata?, publication: UInt64) {
        (value, metadataPublication)
    }

    func isCurrentMetadata(_ publication: UInt64) -> Bool {
        metadataPublication == publication
    }
}

extension Signal where Value == [String: JSONValue] {
    func setFormFile(field: String, value file: JSONValue, id: String, revision: UUID, files: FormFileSelections) -> Bool {
        files.whileCurrent(id, field: field, revision: revision) {
            guard let updated = SelectorUtil.setting(file, in: .object(value), selector: field)?.objectValue else { return false }
            set(updated)
            return true
        }
    }

    func releasePending(_ patch: ReviewedPendingPatch, restore: Bool) {
        let next = patch.releasing(from: value, restore: restore)
        if value != next { set(next) }
    }

    func checkSubmittedFormPatch(submitted: [String: JSONValue], patch: [String: JSONValue], guardedValueFields: Set<String>) -> SubmittedFormPatchDisposition {
        submittedFormPatchDisposition(value, submitted: submitted, patch: patch, guardedValueFields: guardedValueFields)
    }

    func applySubmittedFormPatch(submitted: [String: JSONValue], patch: [String: JSONValue], id: String,
                                 files: FormFileSelections, original: [String: FormFileSelection], guardedFields: Set<String>,
                                 guardedValueFields: Set<String>, presentation: UUID, receiptLifetime: DialogReceiptLifetime?) -> SubmittedFormPatchDisposition {
        func apply() -> SubmittedFormPatchDisposition {
            files.withSnapshot(id, fields: guardedFields, presentation: presentation) { choices in
                guard choices == original else { return .conflict }
                let decision = checkSubmittedFormPatch(submitted: submitted, patch: patch, guardedValueFields: guardedValueFields)
                if decision == .apply {
                    value.merge(patch) { _, next in next }
                    publish()
                }
                return decision
            }
        }
        return receiptLifetime?.whileCurrent(apply) ?? apply()
    }
}

extension Signal where Value == DialogState {
    /// A completed command may dismiss only the presentation that accepted it.
    func dismiss(presentationID: UUID?) -> DialogState? {
        if let presentationID, value.presentationID != presentationID || !value.open { return nil }
        var closed = DialogState(open: false)
        closed.lastClosedPresentationID = value.presentationID ?? value.lastClosedPresentationID
        return exchange(closed)
    }
}

extension Signal where Value: Equatable {
    func replace(_ expected: Value, with replacement: Value) {
        if value == expected { set(replacement) }
    }
}
