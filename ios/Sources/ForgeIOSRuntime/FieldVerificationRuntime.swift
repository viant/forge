import Foundation

enum FieldVerificationOperation: String, CaseIterable {
    case verify = "window.verifyConfiguredField"
    case review = "window.reviewConfiguredField"
    case invalidate = "window.invalidateConfiguredField"
    case validate = "window.validateConfiguredField"
    case output = "window.outputConfiguredField"
    case load = "window.loadConfiguredField"
}

struct FieldVerificationSpec: Decodable, Equatable, Sendable {
    let form: String
    let reader: String
    let request: String
    let result: String
    let prepare: String?
    let changed: String?
    let state: String
    let dialog: String
    let parameter: String
    let record: String
    let identity: [String]
    let multipleRequests: Bool?
    let reuseVerified: Bool?
    let resultField: String?
    let retryBy: String
    let retries: [String: Int]
    let delay: Int
    let messages: [String: String]
    let outputSource: String?
    let loadWhen: [String]?
    var sourceSignature: Data?
    var adapterCode: String?

    static func prepare(_ models: [String: ResourceModelDef], sources: [String: DataSourceDef], code: String?) -> [String: Self] {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return models["fieldVerification"]?.fields.compactMapValues { binding in
            guard let value = binding.defaultValue, let data = try? encoder.encode(value),
                  var spec = try? JSONDecoder().decode(Self.self, from: data),
                  let source = sources[spec.reader], let editor = sources[spec.form],
                  !spec.identity.isEmpty, spec.delay >= 0,
                  spec.multipleRequests != true || (spec.resultField == nil && spec.outputSource == nil) else { return nil }
            spec.sourceSignature = try? encoder.encode([source, editor])
            spec.adapterCode = code
            return spec
        } ?? [:]
    }

    static func authority(_ snapshot: [String: JSONValue]) -> [String: JSONValue] {
        // Token renewal only extends expiry. Policy revision, actor, account and all claims stay bound.
        var owner = snapshot
        owner.removeValue(forKey: "expiresAt")
        return owner
    }

    func identifies(_ lhs: JSONValue, _ rhs: JSONValue) -> Bool {
        if multipleRequests == true {
            guard let left = lhs.arrayValue, let right = rhs.arrayValue, left.count == right.count else { return false }
            return zip(left, right).allSatisfy { identifiesRequest($0, $1) }
        }
        return identifiesRequest(lhs, rhs)
    }

    private func identifiesRequest(_ lhs: JSONValue, _ rhs: JSONValue) -> Bool {
        guard let left = lhs.objectValue, let right = rhs.objectValue else { return false }
        return identity.allSatisfy { left[$0] == right[$0] }
    }

    func requestValue(_ value: JSONValue?, checkDuplicates: Bool) throws -> JSONValue? {
        guard multipleRequests == true else { return value?.objectValue.map(JSONValue.object) }
        guard let value, value != .null else { return nil }
        guard let requests = value.arrayValue else { throw FieldVerificationError.invalidGroup }
        guard !requests.isEmpty else { return nil }
        for (index, request) in requests.enumerated() {
            guard let fields = request.objectValue, identity.contains(where: { field in
                      guard let value = fields[field] else { return false }
                      return value != .null && value.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) != ""
                  }),
                  (!checkDuplicates || !requests[..<index].contains(where: { identifiesRequest($0, request) })) else {
                throw FieldVerificationError.invalidGroup
            }
        }
        return value
    }

    var projection: JSONValue {
        .object(["form": .string(form), "request": .string(request), "record": .string(record),
                 "identity": .array(identity.map(JSONValue.string)), "state": .string(state),
                 "multipleRequests": .bool(multipleRequests == true),
                 "messages": .object(messages.mapValues(JSONValue.string)),
                 "outputSource": outputSource.map(JSONValue.string) ?? .null])
    }
}

private enum FieldVerificationError: Error {
    case invalidGroup
}

struct FieldVerificationEntry: Sendable {
    let id = UUID()
    let spec: FieldVerificationSpec
    let authority: [String: JSONValue]
    let context: ExecutionContext
    let request: JSONValue
    let record: JSONValue?
    let selectionFences: [DialogSelectionFence]
    let transportRevision: UUID?
    var matchedForm: [String: JSONValue]
    var probe: Task<Bool, Never>?
    var observation: Task<Void, Never>?
    var outcome: [String: JSONValue]?
    var reviewing = false
    var acknowledged = false

    var status: String { outcome?["status"]?.stringValue ?? "pending" }
    var needsConfirmation: Bool { outcome?["confirmationRequired"] == .bool(true) && !acknowledged }
    func cancel() {
        observation?.cancel()
        probe?.cancel()
    }

    var projection: JSONValue {
        .object(["request": request, "status": .string(status),
                 "needsConfirmation": .bool(needsConfirmation),
                 "errors": outcome?["errors"] ?? .array([]),
                 "output": outcome?["fieldValue"]].compactMapValues { $0 }
                .merging(record.map { ["record": $0] } ?? [:]) { existing, _ in existing })
    }
}

struct VerificationAdmission: Equatable, Sendable {
    let id: UUID
    let status: String
    let needsConfirmation: Bool
}

extension MutationScope {
    var verificationAdmission: [String: VerificationAdmission] {
        verificationEntries.compactMapValues { entry in
            guard entry.spec.form == source, entry.authority == metadata.verificationAuthority else { return nil }
            return VerificationAdmission(id: entry.id, status: entry.status, needsConfirmation: entry.needsConfirmation)
        }
    }

    static let verificationSnapshotPrefix = "__forgeVerification:"

    func actionSnapshot(_ ref: String, includeVerification: Bool = true, includeFetchFlags: Bool = false) -> JSONValue? {
        guard ref.hasPrefix(Self.verificationSnapshotPrefix) else { return actionState(ref, includeFetchFlags: includeFetchFlags) }
        let key = String(ref.dropFirst(Self.verificationSnapshotPrefix.count))
        guard includeVerification, let spec = metadata.configuredFields[key] else { return nil }
        var value = spec.projection.objectValue ?? [:]
        if let entry = verificationEntries[key], entry.spec == spec, entry.authority == metadata.verificationAuthority {
            value["receipt"] = entry.projection
        }
        return .object(value)
    }

    func verificationRequest(_ spec: FieldVerificationSpec, values: [String: JSONValue], checkDuplicates: Bool = true) throws -> JSONValue? {
        try spec.requestValue(invoke(spec.request, props: ["form": .object(values)], includeVerification: false), checkDuplicates: checkDuplicates)
    }
}

extension ForgeRuntime {
    func executeFieldVerification(_ operation: FieldVerificationOperation, args: ExecutionArgs) async -> JSONValue? {
        guard let context = args.context,
              let key = args.args["key"]?.stringValue ?? args.execution.args.first,
              let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              let spec = scope.metadata.configuredFields[key],
              let values = scope.snapshot(spec.form)?.form else {
            return operation == .validate ? .string("Verification is unavailable.") : .bool(false)
        }
        switch operation {
        case .verify:
            return .bool(await verifyField(key, spec: spec, context: context))
        case .load:
            let eligible = (spec.loadWhen ?? []).contains { field in
                switch values[field] {
                case nil, .null, .bool(false), .string(""), .number(0): return false
                default: return true
                }
            }
            guard eligible else {
                await invalidateField(key, spec: spec, context: context)
                return nil
            }
            if let entry = await currentVerification(key, context: context),
               ["verified", "warning", "pending"].contains(entry.status) {
                await publishVerification(key, spec: spec, context: context, entry: entry)
            } else {
                Task { _ = await self.verifyField(key, spec: spec, context: context) }
            }
            return nil
        case .invalidate:
            await invalidateField(key, spec: spec, context: context)
            return .bool(true)
        case .review:
            return .bool(await reviewField(key, context: context))
        case .validate:
            let candidate = args.args["values"]?.objectValue ?? values
            let request: JSONValue
            do {
                guard let value = try scope.verificationRequest(spec, values: candidate) else { return .string("") }
                request = value
            } catch FieldVerificationError.invalidGroup {
                return .string(spec.messages["invalid"] ?? spec.messages["required"] ?? "Verification is unavailable.")
            } catch {
                return .string(spec.messages["failed"] ?? "Verification is unavailable.")
            }
            if let entry = await currentVerification(key, context: context),
               candidate[spec.record] == entry.record, spec.identifies(request, entry.request) {
                if entry.status == "pending" { return .string(spec.messages["pending"] ?? "") }
                if entry.status == "error" {
                    let errors = verificationMessages(entry.outcome?["errors"])
                    return .string(errors.isEmpty ? spec.messages["invalid"] ?? "" : errors)
                }
                if entry.needsConfirmation { return .string(spec.messages["confirm"] ?? "") }
                if ["verified", "warning"].contains(entry.status),
                   scope.windowForm[spec.state + "Status"] == .string(entry.status) { return .string("") }
            }
            return .string(spec.messages["required"] ?? "")
        case .output:
            guard let entry = await currentVerification(key, context: context),
                  let outputSource = spec.outputSource, entry.request.objectValue?[outputSource] == args.args["source"] else { return nil }
            if entry.record == args.args["record"] { return entry.outcome?["fieldValue"] }
            if case .number(let record) = args.args["record"],
               case .string(let stored) = entry.record,
               Double(stored.trimmingCharacters(in: .whitespacesAndNewlines)) == record { return entry.outcome?["fieldValue"] }
            return nil
        }
    }

    private func currentVerification(_ key: String, context: ExecutionContext, id: UUID? = nil) async -> FieldVerificationEntry? {
        guard let entry = fieldVerifications[context.windowID]?[key], id == nil || entry.id == id,
              windowState(id: context.windowID) != nil,
              let scope = await mutationScope(windowID: context.windowID, source: entry.context.dataSourceRef),
              scope.verificationEntries[key]?.id == entry.id,
              scope.metadata.verificationAuthority == entry.authority, scope.metadata.configuredFields[key] == entry.spec,
              let values = scope.snapshot(entry.spec.form)?.form,
              matchesVerification(entry, scope: scope, values: values),
              fieldVerifications[context.windowID]?[key]?.id == entry.id else { return nil }
        return fieldVerifications[context.windowID]?[key]
    }

    private func invalidateField(_ key: String, spec: FieldVerificationSpec, context: ExecutionContext) async {
        if let removed = fieldVerifications[context.windowID]?.removeValue(forKey: key) {
            removed.cancel()
            await releaseVerificationSelection(removed.selectionFences)
        }
        await publishVerification(key, spec: spec, context: context, entry: nil)
    }

    private func verifyField(_ key: String, spec: FieldVerificationSpec, context: ExecutionContext) async -> Bool {
        if let prepare = spec.prepare,
           await executeProjectedMetadataAction(ExecutionDef(action: prepare), context: context, args: [:], applyEffects: true) == .bool(false) { return false }
        guard let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              scope.metadata.configuredFields[key] == spec,
              let values = scope.snapshot(spec.form)?.form,
              let request = try? scope.verificationRequest(spec, values: values) else { return false }
        let record = values[spec.record]
        if spec.reuseVerified == true, let entry = await currentVerification(key, context: context),
           entry.status == "verified", entry.record == record, spec.identifies(entry.request, request) {
            return true
        }
        if spec.multipleRequests == true, let previous = fieldVerifications[context.windowID]?[key],
           previous.reviewing, spec.identifies(previous.request, request),
           await currentVerification(key, context: context, id: previous.id) != nil {
            return true
        }
        var selectionFences: [DialogSelectionFence] = []
        let transportRevision = spec.multipleRequests == true || spec.reuseVerified == true ? dataSourceTransportRevision : nil
        if spec.multipleRequests == true {
            let refs = context.dataSourceRef == spec.form ? [spec.form] : [spec.form, context.dataSourceRef]
            for ref in refs {
                let source = WindowIdentity(windowID: context.windowID).dataSourceID(ref: ref)
                let expected = scope.snapshot(ref)?.selection ?? SelectionState()
                guard let fence = await dataSourceRuntime.guardDialogSelection(dataSourceID: source, expected: expected) else {
                    await releaseVerificationSelection(selectionFences)
                    return false
                }
                selectionFences.append(fence)
            }
        }
        if let previous = fieldVerifications[context.windowID]?[key], let pending = previous.probe,
           previous.outcome == nil, previous.authority == scope.metadata.verificationAuthority,
           previous.spec == spec, previous.record == record, spec.identifies(previous.request, request) {
            if spec.multipleRequests != true && spec.reuseVerified != true {
                return await pending.value
            }
            if await currentVerification(key, context: context, id: previous.id) != nil {
                await releaseVerificationSelection(selectionFences)
                return await pending.value
            }
        }
        let previous = fieldVerifications[context.windowID]?[key]
        previous?.cancel()
        var entry = FieldVerificationEntry(spec: spec, authority: scope.metadata.verificationAuthority,
                                           context: context, request: request, record: record,
                                           selectionFences: selectionFences, transportRevision: transportRevision, matchedForm: values)
        let id = entry.id
        let authority = entry.authority
        entry.observation = Task { [weak self] in
            let sourceID = WindowIdentity(windowID: context.windowID).dataSourceID(ref: spec.form)
            guard let updates = await self?.dataSourceRuntime.formUpdates(dataSourceID: sourceID),
                  let metadataUpdates = await self?.windowMetadataUpdates(id: context.windowID) else { return }
            await withTaskGroup(of: Void.self) { group in
                group.addTask { [weak self] in
                    for await form in updates {
                        guard !Task.isCancelled else { return }
                        guard let self, await self.acceptVerificationForm(form, key: key, context: context, id: id) else { return }
                    }
                }
                group.addTask { [weak self] in
                    for await metadata in metadataUpdates {
                        guard !Task.isCancelled else { return }
                        if metadata?.verificationAuthority != authority || metadata?.configuredFields[key] != spec {
                            await self?.retireVerification(key, context: context, id: id)
                            return
                        }
                    }
                }
                _ = await group.next()
                group.cancelAll()
            }
        }
        let probe = Task { [weak self] in
            await self?.probeField(key, context: context, id: id, metadata: scope.metadata) ?? false
        }
        entry.probe = probe
        fieldVerifications[context.windowID, default: [:]][key] = entry
        await releaseVerificationSelection(previous?.selectionFences ?? [])
        return await probe.value
    }

    private func matchesVerification(_ entry: FieldVerificationEntry, scope: MutationScope, values: [String: JSONValue]) -> Bool {
        if entry.matchedForm == values { return true }
        guard values[entry.spec.record] == entry.record,
              let request = try? scope.verificationRequest(entry.spec, values: values, checkDuplicates: false) else { return false }
        return entry.spec.identifies(request, entry.request)
    }

    private func acceptVerificationForm(_ values: [String: JSONValue], key: String, context: ExecutionContext, id: UUID) async -> Bool {
        guard let entry = fieldVerifications[context.windowID]?[key], entry.id == id else { return false }
        if entry.matchedForm == values { return true }
        guard let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
              matchesVerification(entry, scope: scope, values: values) else {
            await retireVerification(key, context: context, id: id)
            return false
        }
        guard fieldVerifications[context.windowID]?[key]?.id == id else { return false }
        fieldVerifications[context.windowID]?[key]?.matchedForm = values
        return true
    }

    private func retireVerification(_ key: String, context: ExecutionContext, id: UUID) async {
        guard let entry = fieldVerifications[context.windowID]?[key], entry.id == id else { return }
        fieldVerifications[context.windowID]?.removeValue(forKey: key)?.cancel()
        await releaseVerificationSelection(entry.selectionFences)
        await publishVerification(key, spec: entry.spec, context: context, entry: nil, allowChangedHook: false)
    }

    private func releaseVerificationSelection(_ fences: [DialogSelectionFence]) async {
        for fence in fences { await dataSourceRuntime.releaseDialogSelection(fence) }
    }

    private func probeField(_ key: String, context: ExecutionContext, id: UUID, metadata: WindowMetadata) async -> Bool {
        guard let entry = await currentVerification(key, context: context, id: id) else {
            await retireVerification(key, context: context, id: id)
            return false
        }
        let spec = entry.spec
        await publishVerification(key, spec: spec, context: context, entry: entry)
        let current: @Sendable () async -> Bool = { [weak self] in
            guard !Task.isCancelled else { return false }
            return await self?.currentVerification(key, context: context, id: id) != nil
        }
        let requests = entry.request.arrayValue ?? [entry.request]
        var verdicts: [[String: JSONValue]] = []
        for request in requests {
            guard await current() else { break }
            do {
                let invocation = spec.multipleRequests == true ? UUID().uuidString : id.uuidString
                let decision = try await probeVerificationRequest(request, spec: spec, context: context, metadata: metadata,
                                                                  invocation: invocation, current: current)
                verdicts.append(decision ?? failedVerdict(spec))
            } catch {
                await retireVerification(key, context: context, id: id)
                return false
            }
        }
        let decision = spec.multipleRequests == true ? combinedVerdict(verdicts, spec: spec) : verdicts.first
        guard var active = await currentVerification(key, context: context, id: id), !Task.isCancelled else {
            await retireVerification(key, context: context, id: id)
            return false
        }
        active.outcome = decision ?? failedVerdict(spec)
        fieldVerifications[context.windowID]?[key] = active
        if let field = spec.resultField, let value = decision?["fieldValue"] {
            let submitted = await formJSONValue(windowID: context.windowID, dataSourceRef: spec.form)
            if await current() {
                await restorePreparedForm(windowID: context.windowID, draft: spec.form, submitted: submitted,
                                          previous: submitted.merging([field: value]) { _, new in new })
            }
        }
        guard await current() else { return false }
        await publishVerification(key, spec: spec, context: context, entry: active)
        if active.needsConfirmation { Task { _ = await self.reviewField(key, context: context) } }
        return await current() && active.status != "error"
    }

    private func probeVerificationRequest(_ request: JSONValue, spec: FieldVerificationSpec, context: ExecutionContext,
                                          metadata: WindowMetadata, invocation: String,
                                          current: @escaping @Sendable () async -> Bool) async throws -> [String: JSONValue]? {
        let mode = request.objectValue?[spec.retryBy]?.stringValue
        let attempts = max(1, mode.flatMap { spec.retries[$0] } ?? 1)
        var decision: [String: JSONValue]?
        for attempt in 1...attempts {
            guard await current() else { throw CancellationError() }
            do {
                let rows = try await readPreparedSelection(windowID: context.windowID, metadata: metadata, ref: spec.reader,
                    parameters: [spec.parameter: request], invocationId: invocation,
                    useExactParameters: true, allowObjectResult: true, current: current)
                guard let scope = await mutationScope(windowID: context.windowID, source: context.dataSourceRef),
                      await current() else { throw CancellationError() }
                decision = try scope.invoke(spec.result, props: ["request": request,
                    "response": .array(rows.map(JSONValue.object))], includeVerification: false)?.objectValue
                if spec.multipleRequests == true,
                   !["verified", "warning", "error"].contains(decision?["status"]?.stringValue ?? "") {
                    throw FieldVerificationError.invalidGroup
                }
                if decision?["accept"] == .bool(true) { break }
            } catch {
                if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled { throw error }
                decision = nil
                if attempt == attempts, await current() {
                    print("Forge configured verification reader failed [\(spec.reader)] request \(invocation) (\(type(of: error)))")
                }
            }
            if attempt < attempts { try await Task.sleep(for: .milliseconds(spec.delay)) }
        }
        return decision
    }

    private func failedVerdict(_ spec: FieldVerificationSpec) -> [String: JSONValue] {
        ["status": .string("error"), "errors": .array([.string(spec.messages["failed"] ?? "")])]
    }

    private func combinedVerdict(_ verdicts: [[String: JSONValue]], spec: FieldVerificationSpec) -> [String: JSONValue] {
        func distinctMessages(_ values: [JSONValue]) -> JSONValue {
            var seen = Set<String>()
            return .array(values.compactMap { message in
                guard let text = message.stringValue, seen.insert(text).inserted else { return nil }
                return message
            })
        }
        let failures = verdicts.filter { $0["status"] == .string("error") }
        let warnings = verdicts.filter { $0["status"] == .string("warning") }
        let fallback: JSONValue = .string(spec.messages["invalid"] ?? spec.messages["failed"] ?? "")
        return [
            "status": .string(!failures.isEmpty ? "error" : !warnings.isEmpty ? "warning" : "verified"),
            "warnings": distinctMessages(verdicts.flatMap { $0["warnings"]?.arrayValue ?? [] }),
            "errors": distinctMessages(failures.flatMap {
                let errors = $0["errors"]?.arrayValue ?? []
                return errors.isEmpty ? [fallback] : errors
            }),
            "confirmationRequired": .bool(failures.isEmpty && warnings.contains { $0["confirmationRequired"] == .bool(true) })
        ]
    }

    private func reviewField(_ key: String, context: ExecutionContext) async -> Bool {
        guard var entry = await currentVerification(key, context: context),
              entry.needsConfirmation, entry.status == "warning", !entry.reviewing else { return false }
        let id = entry.id
        entry.reviewing = true
        fieldVerifications[context.windowID]?[key] = entry
        let result = await openDialogAwaitResult(windowID: context.windowID, dialogID: entry.spec.dialog)
        guard var active = await currentVerification(key, context: context, id: id) else { return false }
        active.reviewing = false
        let acknowledged = result?["acknowledged"] ?? result?["selected"]?.objectValue?["acknowledged"]
        active.acknowledged = acknowledged == .bool(true)
        fieldVerifications[context.windowID]?[key] = active
        if active.acknowledged { await publishVerification(key, spec: active.spec, context: active.context, entry: active) }
        return active.acknowledged
    }

    private func ownsVerificationState(_ key: String, windowID: String, entry: FieldVerificationEntry?) -> Bool {
        guard windowState(id: windowID) != nil else { return false }
        let live = fieldVerifications[windowID]?[key]
        return live?.id == entry?.id && live?.status == entry?.status && live?.needsConfirmation == entry?.needsConfirmation
    }

    private func publishVerification(_ key: String, spec: FieldVerificationSpec, context: ExecutionContext,
                                     entry: FieldVerificationEntry?, allowChangedHook: Bool = true) async {
        let owns: @Sendable () async -> Bool = {
            if let entry, spec.multipleRequests == true,
               await self.currentVerification(key, context: context, id: entry.id) == nil { return false }
            return await self.ownsVerificationState(key, windowID: context.windowID, entry: entry)
        }
        let published = await updateWindowFormValue(windowID: context.windowID, values: [
            spec.state + "Status": .string(entry?.status ?? "required"),
            spec.state + "Warnings": .string(verificationMessages(entry?.outcome?["warnings"])),
            spec.state + "Errors": .string(verificationMessages(entry?.outcome?["errors"])),
            spec.state + "NeedsConfirmation": .bool(entry?.needsConfirmation == true)
        ], admit: owns)
        if published, allowChangedHook, let changed = spec.changed {
            _ = await executeProjectedMetadataAction(ExecutionDef(action: changed), context: context, args: [:], applyEffects: true, current: owns)
        }
    }

    private func verificationMessages(_ value: JSONValue?) -> String {
        (value?.arrayValue ?? []).compactMap(\.stringValue).joined(separator: " ")
    }
}
