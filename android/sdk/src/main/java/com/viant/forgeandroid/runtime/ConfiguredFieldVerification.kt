package com.viant.forgeandroid.runtime

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.decodeFromJsonElement

@Serializable
private data class VerificationDescriptor(
    val form: String,
    val reader: String,
    val request: String,
    val result: String,
    val prepare: String? = null,
    val changed: String? = null,
    val state: String,
    val dialog: String? = null,
    val parameter: String,
    val record: String,
    val identity: List<String>,
    val multipleRequests: Boolean = false,
    val reuseVerified: Boolean = false,
    val outputSource: String? = null,
    val resultField: String? = null,
    val retryBy: String? = null,
    val retries: Map<String, Int> = emptyMap(),
    val delay: Long = 0,
    val messages: Map<String, String>,
    val loadWhen: List<String> = emptyList()
)

/** The window signal owner keeps one receipt per declared field state. */
internal class ConfiguredFieldVerification(private val runtime: ForgeRuntime, private val window: WindowContext) {
    private val logger = java.util.logging.Logger.getLogger(ConfiguredFieldVerification::class.java.name)
    private val entries = ConcurrentHashMap<String, Receipt>()
    private var preparedMetadata: WindowMetadata? = null
    private var prepared = mutableMapOf<String, VerificationDescriptor>()
    private val unobserve = window.metadata.observeChanges {
        val metadata = window.metadata.peek()
        entries.values.forEach { if (it.metadata !== metadata) it.retire() }
    }

    private data class Candidate(val requests: List<Map<String, Any?>>, val record: JsonElement?)

    private inner class Receipt(val spec: VerificationDescriptor, val metadata: WindowMetadata,
        val editor: DataSourceContext, val source: DataSourceContext, val candidate: Candidate,
        snapshot: Map<String, Any?>, private val selections: Map<Signal<SelectionState>, SelectionState>,
        private val readTransport: Any?) {
        val completion = CompletableDeferred<Boolean>()
        val startedAt = System.nanoTime()
        val invocation = UUID.randomUUID()
        val edits = Mutex()
        private val snapshots = ArrayDeque<Map<String, Any?>>()
        private val changes = Channel<Unit>(Channel.CONFLATED)
        private var lastSnapshot = snapshot
        @Volatile var outcome: Map<String, Any?>? = null
        @Volatile var acknowledged = false
        @Volatile var failure: Exception? = null
        @Volatile private var selectionChanged = false
        @Volatile private var selectionObservers = emptyList<() -> Unit>()
        @Volatile var observer: (() -> Unit)? = null
        @Volatile var probe: Job? = null
        @Volatile var review: Job? = null
        @Volatile var watch: Job? = null

        fun owns(): Boolean = entries[spec.state] === this && window.metadata.peek() === metadata &&
            window.signals.ownsMetadata(window.windowId, window.metadata) &&
            editor.sourceForm() != null && !selectionChanged &&
            (!(spec.multipleRequests || spec.reuseVerified) || runtime.selectionReadTransport === readTransport) &&
            selections.all { (signal, value) -> signal.peek() == value }

        fun watchEdits() {
            observer = editor.form.observeChanges { snapshot ->
                val changed = synchronized(snapshots) {
                    if (lastSnapshot == snapshot) false else {
                        snapshots.addLast(snapshot)
                        lastSnapshot = snapshot
                        true
                    }
                }
                if (changed) changes.trySend(Unit)
            }
            selectionObservers = selections.map { (signal, expected) ->
                signal.observeChanges { value ->
                    if (value != expected) {
                        selectionChanged = true
                        changes.trySend(Unit)
                    }
                }
            }
            watch = runtime.scope.launch {
                for (ignored in changes) {
                    if (!current()) {
                        retire()
                        break
                    }
                }
            }
        }

        suspend fun current(): Boolean = edits.withLock {
            if (!owns()) return@withLock false
            while (true) {
                val changed = synchronized(snapshots) { snapshots.removeFirstOrNull() } ?: break
                if (!matches(spec, candidate, candidate(spec, source, changed, checkDuplicates = false))) {
                    retire()
                    return@withLock false
                }
            }
            owns()
        }

        suspend fun applyField(field: String, value: Any?): Boolean {
            while (true) {
                val snapshot = editor.form.peek()
                if (!current()) return false
                var applied = false
                editor.form.update { live ->
                    applied = owns() && live === snapshot
                    if (applied) live + (field to value) else live
                }
                if (applied) return true
            }
        }

        fun retire() {
            entries.remove(spec.state, this)
            observer?.invoke()
            selectionObservers.forEach { it() }
            completion.complete(false)
            review?.cancel()
            changes.close()
            watch?.cancel()
            probe?.cancel()
        }
    }

    fun dispose() {
        unobserve()
        entries.values.forEach { it.retire() }
    }

    private fun descriptor(metadata: WindowMetadata, key: String): VerificationDescriptor? = synchronized(this) {
        if (preparedMetadata !== metadata) {
            preparedMetadata = metadata
            prepared = mutableMapOf()
        }
        prepared[key] ?: metadata.resourceModels["fieldVerification"]?.fields?.get(key)?.defaultValue?.let {
            JsonUtil.json.decodeFromJsonElement<VerificationDescriptor>(it).takeIf { descriptor ->
                !descriptor.multipleRequests || descriptor.identity.isNotEmpty() &&
                    descriptor.resultField == null && descriptor.outputSource == null
            }?.also { descriptor -> prepared[key] = descriptor }
        }
    }

    suspend fun receipts(checkEdits: Boolean): JsonObject {
        val receipts = entries.values.filter { if (checkEdits) it.current() else it.owns() }.associate { entry ->
            val request: Any = if (entry.spec.multipleRequests) entry.candidate.requests else entry.candidate.requests.single()
            entry.spec.state to mapOf("request" to request, "record" to entry.candidate.record,
                "hasRecord" to (entry.candidate.record != null), "outcome" to entry.outcome, "acknowledged" to entry.acknowledged)
        }
        return JsonUtil.anyToElement(receipts) as JsonObject
    }

    private suspend fun hook(source: DataSourceContext, name: String, props: Map<String, Any?>,
        effects: Boolean = false, current: () -> Boolean = { true }): Any? =
        runtime.evaluateMetadataExecution(ExecutionDef(handler = name), source, props, effects, current, checkVerificationEdits = false, sourceSnapshotOnly = !effects)

    private suspend fun candidate(spec: VerificationDescriptor, source: DataSourceContext, form: Map<String, Any?>,
        checkDuplicates: Boolean = true): Candidate? {
        val output = hook(source, spec.request, mapOf("form" to form))
        val requests = if (spec.multipleRequests) {
            val group = output as? List<*> ?: return null
            val requests = mutableListOf<Map<String, Any?>>()
            for (value in group) {
                if (value !is Map<*, *>) return null
                val fields = JsonUtil.asStringMap(value)
                if (spec.identity.none { field ->
                        fields[field]?.let { it !is String || it.isNotBlank() } == true
                    } ||
                    checkDuplicates && requests.any { sameRequest(spec, it, fields) }) return null
                requests += fields
            }
            if (requests.isEmpty()) return null
            requests.toList()
        } else {
            listOf(JsonUtil.asStringMap(output as? Map<*, *> ?: return null))
        }
        return Candidate(requests, if (form.containsKey(spec.record)) JsonUtil.anyToElement(form[spec.record]) else null)
    }

    private fun matches(spec: VerificationDescriptor, initial: Candidate, next: Candidate?): Boolean =
        next != null && sameIdentity(initial.record, next.record) && initial.requests.size == next.requests.size &&
            initial.requests.indices.all { index -> sameRequest(spec, initial.requests[index], next.requests[index]) }

    private fun sameRequest(spec: VerificationDescriptor, left: Map<String, Any?>, right: Map<String, Any?>): Boolean =
        spec.identity.all { field ->
            left.containsKey(field) == right.containsKey(field) &&
                sameIdentity(JsonUtil.anyToElement(left[field]), JsonUtil.anyToElement(right[field]))
        }

    private fun sameIdentity(left: JsonElement?, right: JsonElement?): Boolean {
        if (left == right) return true
        val lhs = (left as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull ?: return false
        val rhs = (right as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull ?: return false
        return lhs == rhs
    }

    private suspend fun publish(source: DataSourceContext, spec: VerificationDescriptor, entry: Receipt?) {
        if (entry != null && !entry.owns()) return
        val outcome = entry?.outcome
        fun list(name: String) = (outcome?.get(name) as? List<*>).orEmpty().joinToString(" ")
        runtime.setWindowFormValues(window.windowId, mapOf(
            spec.state + "Status" to (outcome?.get("status") ?: if (entry == null) "required" else "pending"),
            spec.state + "Warnings" to list("warnings"),
            spec.state + "Errors" to list("errors"),
            spec.state + "NeedsConfirmation" to (outcome?.get("confirmationRequired") == true && !entry.acknowledged)
        ), bumpPrefillRevision = false)
        spec.changed?.let { hook(source, it, emptyMap(), effects = true) { entry?.owns() != false } }
    }

    suspend fun execute(operation: String, key: String, source: DataSourceContext): Boolean {
        val metadata = window.metadata.peek() ?: return false
        val spec = descriptor(metadata, key) ?: return false
        val editor = if (source.dataSourceRef == spec.form) source else window.contextOrNull(spec.form) ?: return false
        if (operation == "invalidate") {
            entries[spec.state]?.retire()
            publish(source, spec, null)
            return true
        }
        if (operation == "verify") return verify(spec, metadata, source, editor)
        val entry = entries[spec.state]?.takeIf { it.current() }
        return when (operation) {
            "review" -> {
                if (entry == null || !startReview(entry)) false
                else { entry.review?.join(); entry.acknowledged }
            }
            "load" -> {
                runtime.scope.launch {
                    if (window.metadata.peek() !== metadata) return@launch
                    val snapshot = editor.form.peek()
                    if (spec.loadWhen.none { truthy(snapshot[it]) }) execute("invalidate", key, source)
                    else if (entry != null && entry.current() && (entry.outcome?.get("status") ?: "pending") in listOf("verified", "warning", "pending")) {
                        publish(source, spec, entry)
                    } else verify(spec, metadata, source, editor)
                }
                true
            }
            else -> false
        }
    }

    private fun truthy(value: Any?): Boolean = when (value) {
        null, false, "" -> false
        is Number -> value.toDouble() != 0.0
        else -> true
    }

    private suspend fun verify(spec: VerificationDescriptor, metadata: WindowMetadata,
        source: DataSourceContext, editor: DataSourceContext): Boolean {
        if (spec.prepare?.let { hook(source, it, emptyMap(), effects = true) } == false) return false
        val readTransport = if (spec.multipleRequests || spec.reuseVerified) runtime.selectionReadTransport else null
        val selections = if (spec.multipleRequests) setOf(editor.selection, source.selection).associateWith { it.peek() } else emptyMap()
        val snapshot = editor.form.peek()
        val input = candidate(spec, source, snapshot) ?: return false
        val previous = entries[spec.state]
        if (spec.multipleRequests && previous?.review?.isActive == true && previous.editor.form === editor.form &&
            matches(spec, previous.candidate, input) && previous.current()) return true
        if (previous != null && canReuse(previous) && previous.editor.form === editor.form &&
            matches(spec, previous.candidate, input) && previous.current()) return previous.completion.await()
        val created = Receipt(spec, metadata, editor, source, input, snapshot, selections, readTransport)
        val selected = synchronized(entries) {
            val active = entries[spec.state]
            if (active !== previous && active != null && canReuse(active) && active.editor.form === editor.form &&
                active.owns() && matches(spec, active.candidate, input)) active
            else {
                active?.retire()
                entries[spec.state] = created
                created.watchEdits()
                created
            }
        }
        if (selected === created) {
            selected.probe = runtime.scope.launch {
                try {
                    if (!selected.current()) return@launch
                    publish(source, spec, selected)
                    val outcome = try {
                        probe(selected)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        selected.failure = failure
                        entryFailure(selected, failure)
                        failedVerdict(spec)
                    }
                    if (!selected.current()) return@launch
                    if (spec.resultField != null && outcome.containsKey("fieldValue") &&
                        !selected.applyField(spec.resultField, outcome["fieldValue"])) return@launch
                    selected.outcome = outcome
                    publish(source, spec, selected)
                    selected.completion.complete(selected.current() && outcome["status"] != "error")
                    startReview(selected)
                } finally {
                    if (!selected.completion.isCompleted) selected.retire()
                }
            }
        }
        return selected.completion.await()
    }

    private fun canReuse(receipt: Receipt): Boolean =
        receipt.outcome == null || (receipt.spec.reuseVerified && receipt.outcome?.get("status") == "verified")

    private fun entryFailure(entry: Receipt, failure: Exception) {
        // Report a bounded diagnostic; details from a remote tool or hook may contain field values.
        logger.warning("Configured field verification failed (window=${window.windowId}, reader=${entry.spec.reader}," +
            " phase=probe, invocation=${entry.invocation}, elapsedMs=${(System.nanoTime() - entry.startedAt) / 1_000_000}, cause=${failure.javaClass.simpleName})")
    }

    private suspend fun probe(entry: Receipt): Map<String, Any?> {
        val spec = entry.spec
        if (!spec.multipleRequests) return probeRequest(entry, entry.candidate.requests.single())
        val verdicts = entry.candidate.requests.map {
            try {
                probeRequest(entry, it)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                entryFailure(entry, failure)
                failedVerdict(spec)
            }
        }
        val failures = verdicts.filter { it["status"] == "error" }
        val warnings = verdicts.filter { it["status"] == "warning" }
        val fallback = spec.messages["invalid"] ?: spec.messages["failed"].orEmpty()
        return mapOf(
            "status" to (if (failures.isNotEmpty()) "error" else if (warnings.isNotEmpty()) "warning" else "verified"),
            "warnings" to verdicts.flatMap { (it["warnings"] as? List<*>).orEmpty() }.filterIsInstance<String>().distinct(),
            "errors" to failures.flatMap { (it["errors"] as? List<*>).orEmpty().filterIsInstance<String>().ifEmpty { listOf(fallback) } }.distinct(),
            "confirmationRequired" to (failures.isEmpty() && warnings.any { it["confirmationRequired"] == true })
        )
    }

    private fun failedVerdict(spec: VerificationDescriptor) =
        mapOf("status" to "error", "errors" to listOf(spec.messages["failed"].orEmpty()))

    private suspend fun probeRequest(entry: Receipt, request: Map<String, Any?>): Map<String, Any?> {
        val spec = entry.spec
        val attempts = (spec.retries[request[spec.retryBy]?.toString()] ?: 1).coerceAtLeast(1)
        repeat(attempts) { attempt ->
            if (!entry.current()) throw CancellationException("Verification scope was superseded.")
            try {
                val response = runtime.readFieldVerification(window, spec.reader, mapOf(spec.parameter to request), entry::owns)
                if (!entry.current()) throw CancellationException("Verification scope was superseded.")
                val result = hook(entry.source, spec.result, mapOf("response" to response, "request" to request))
                require(result is Map<*, *>) { "Verification returned no decision." }
                val outcome = JsonUtil.asStringMap(result)
                require(!spec.multipleRequests || outcome["status"] in listOf("verified", "warning", "error")) {
                    "Verification returned an invalid decision."
                }
                if (outcome["accept"] == true || attempt == attempts - 1) return outcome
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if (attempt == attempts - 1) throw failure
            }
            delay(spec.delay)
        }
        error("Verification did not run.")
    }

    private fun startReview(entry: Receipt): Boolean = synchronized(entry) {
        val dialog = entry.spec.dialog ?: return false
        if (!entry.owns() || entry.outcome?.get("confirmationRequired") != true ||
            entry.acknowledged || entry.review?.isActive == true) return false
        entry.review = runtime.scope.launch {
            if (!entry.current()) return@launch
            runtime.openDialogAwaitResult(window, dialog, emptyMap(), entry::owns, selectionMode = null) { result, current ->
                if ((result["acknowledged"] ?: JsonUtil.asStringMap(result["selected"])["acknowledged"]) == true && entry.outcome?.get("status") == "warning" && entry.current() && current()) {
                    entry.acknowledged = true
                    publish(entry.source, entry.spec, entry)
                }
            }
        }
        true
    }
}
