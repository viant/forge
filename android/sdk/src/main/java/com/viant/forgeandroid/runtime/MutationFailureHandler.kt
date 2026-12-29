package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.*
import java.util.concurrent.atomic.AtomicBoolean

internal fun MutationCommandDef.validReviewedFooter(metadata: WindowMetadata?, review: ReviewedDialogScope?): Boolean {
    if (metadata == null) return false
    failureHandler?.let { handler ->
        val namespace = metadata.actionNamespace(handler) ?: return false
        if (!safeFormField(handler.removePrefix("$namespace.")) || metadata.actions?.code.isNullOrBlank()) return false
    }
    if (review == null || reviewedScope.isNullOrEmpty() || !checksReceipt || group != null || before.isNotEmpty() ||
        recovery != null || reconcile?.verify != null || dataSourceRef.isBlank()) return false
    val readers = mutableSetOf<String>()
    for (item in refresh) {
        val ref = item.dataSourceRef
        if (item.reviewed) {
            if (reviewedScope.any { it.source == "selection" && it.dataSourceRef == ref } ||
                (reconcile?.mode.equals("refetch", true) && reconcile?.dataSourceRef?.trim() == ref)) return false
            item.clearSubmittedSelection?.let { selector ->
                if (!selector.valid || selector.generated != null || selector.envelopeField != null || item.clearSelection) return false
            }
        }
        if (item.afterDialogAction != null || ref.isBlank() || ref != ref.trim() || ref == dataSourceRef.trim() ||
            !readers.add(ref) || requestMethod(metadata.dataSources[ref] ?: return false) !in setOf("GET", "POST")) return false
    }
    return metadata.dialogIndex[review.dialogId]?.actions?.any {
        it.mutationCommand?.dataSourceRef == dataSourceRef && it.footerCommand() == this
    } == true
}

internal data class MutationFailureDecision(val state: JsonObject, val refresh: Boolean, val close: Boolean)

/** Watches only the original submitted dialog while its command lease is held. */
internal class MutationFailureHandler(
    private val runtime: ForgeRuntime,
    private val source: DataSourceContext,
    private val command: MutationCommandDef,
    private val review: ReviewedDialogScope,
    private val submitted: () -> Boolean
) {
    private val window = source.window
    private val metadata = window.metadata.peek()
    private val transport = runtime.selectionReadTransport
    private val form = source.form.peek()
    private val selection = source.selection.peek()
    @Volatile private var input = source.input.peek()
    @Volatile private var refreshOwner: (() -> Boolean)? = null
    private val stale = AtomicBoolean()
    private val observations = mutableListOf<() -> Unit>()

    init {
        observations += window.metadata.observeChanges { if (it !== metadata) stale.set(true) }
        observations += source.form.observeChanges { if (it != form) stale.set(true) }
        observations += source.selection.observeChanges {
            if (it != selection && !(submitted() && source.dataSourceRef in command.submittedSelections)) stale.set(true)
        }
        if (source.dataSourceRef != command.dataSourceRef) {
            observations += source.input.observeChanges {
                if (it.refreshOwner != null && it.refreshOwner === refreshOwner) input = it.finishedRefresh()
                else if (it != input) stale.set(true)
            }
        }
        review.observeBindings(runtime, window, command.reviewedScope.orEmpty(), observations) { stale.set(true) }
    }

    /** Only the command's own declared refresh may install and then release its input. */
    fun expectRefresh(context: DataSourceContext, owner: () -> Boolean) {
        if (context.input === source.input) refreshOwner = owner
    }

    fun current() = !stale.get() && transport === runtime.selectionReadTransport && metadata === window.metadata.peek()
    fun dispose() = observations.forEach { it() }

    suspend fun invoke(invocationId: String, status: String, http: HttpResponseException?, receiptCode: String?): MutationFailureDecision? {
        val handler = checkNotNull(command.failureHandler)
        val owner = checkNotNull(metadata)
        val result = buildJsonObject {
            put("commandId", command.commandId)
            put("invocationId", invocationId)
            put("status", status)
            put("httpStatus", http?.status?.takeIf { it in 100..599 })
            put("code", (http?.code ?: receiptCode)?.takeIf { it.isNotEmpty() })
        }
        val props = JsonObject(mapOf("form" to JsonUtil.anyToElement(form), "result" to result))
        val value = UIActionProjection.project(checkNotNull(owner.actions?.code), handler, owner.actionNamespace(handler),
            source.dataSourceRef, runtime.actionSnapshots(mapOf(source.dataSourceRef to source), draftSnapshot = true),
            JsonUtil.anyToElement(window.peekWindowForm()) as JsonObject, props, JsonObject(owner.authorizationSnapshot),
            readOnly = true, windowKey = owner.windowKey, actionNamespaces = owner.actionNamespaces, draftSnapshot = true,
            readOnlyResult = true, failureSnapshot = true).result ?: return null
        require(value is JsonObject && value.keys.all { it == "state" || it == "refresh" || it == "close" })
        val state = value["state"] ?: JsonObject(emptyMap())
        require(state is JsonObject && state.keys.all(::safeFormField))
        requireSafeParameterKeys(state, assignmentPaths = true)
        fun flag(name: String): Boolean = when (value[name]) {
            null, JsonPrimitive(false) -> false
            JsonPrimitive(true) -> true
            else -> error("Invalid failure handler option.")
        }
        return MutationFailureDecision(state, flag("refresh"), flag("close"))
    }
}
