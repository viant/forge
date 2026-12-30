package com.viant.forgeandroid.runtime

import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.concurrent.ConcurrentHashMap

@Serializable
data class MutationReviewedScopeDef(
    val parameter: String,
    val source: String,
    val field: String,
    val dataSourceRef: String? = null
) {
    @Transient internal val parameterPath = parameter.split('.')
    @Transient internal val fieldPath = field.split('.')
    @Transient internal val valid = parameterPath.all(::safeFormField) && fieldPath.all(::safeFormField) && when (source) {
        "windowForm" -> dataSourceRef.isNullOrEmpty()
        "collection", "metrics", "selection" -> dataSourceRef?.isNotBlank() == true
        "formStatus" -> field == "dirty" && dataSourceRef?.isNotBlank() == true
        else -> false
    }

    internal fun signal(runtime: ForgeRuntime, window: WindowContext): Signal<*>? {
        if (source == "windowForm") return window.windowFormSignal()
        val ref = dataSourceRef ?: return null
        if (source == "formStatus") {
            if (window.metadata.peek()?.dataSources?.containsKey(ref) != true) return null
            return window.signals.formStatus(window.identity.dataSourceId(ref))
        }
        val owner = runtime.registeredSource(window.windowId, ref) ?: return null
        return when (source) {
            "collection" -> owner.collection
            "metrics" -> owner.metrics
            "selection" -> owner.selection
            else -> null
        }
    }

    internal fun observedValue(raw: Any?): Any? {
        val store = if (raw is SelectionState)
            mapOf("selected" to raw.selected, "selection" to raw.selection, "rowIndex" to raw.rowIndex)
        else raw
        return SelectorUtil.resolveParts(store, fieldPath, null, strictArrayIndex = true)
    }

    internal fun currentValue(runtime: ForgeRuntime, window: WindowContext) =
        observedValue(signal(runtime, window)?.peek())

}

/** Evidence belongs to one opening, before hooks or editable inputs can change it. */
class ReviewedDialogScope private constructor(
    internal val dialogId: String,
    private val actor: Actor?,
    private val arguments: Map<String, JsonElement?>
) {
    private val retired = ConcurrentHashMap.newKeySet<String>()
    private val pending = LinkedHashSet<() -> Unit>()
    private val refreshes = mutableMapOf<String, MutableMap<String, suspend (() -> Boolean) -> Unit>>()
    @Volatile private var ending = false

    @Synchronized internal fun trackPending(settle: () -> Unit) { pending.add(settle) }
    @Synchronized internal fun forgetPending(settle: () -> Unit) { pending.remove(settle) }
    internal fun settleBeforeClose() {
        val actions = synchronized(this) {
            ending = true
            pending.toList().asReversed().also { pending.clear() }
        }
        actions.forEach { it() }
    }

    internal fun current(key: String, bindings: List<MutationReviewedScopeDef>, runtime: ForgeRuntime, window: WindowContext): Boolean {
        return !ending && ownsPresentation(window) && matches(key, bindings, runtime, window)
    }

    internal fun matches(key: String, bindings: List<MutationReviewedScopeDef>, runtime: ForgeRuntime, window: WindowContext): Boolean {
        if (key in retired || !ownsActor(window)) return false
        return bindings.all { binding -> matchesValue(binding, binding.currentValue(runtime, window)) }
    }

    internal fun observeBindings(runtime: ForgeRuntime, window: WindowContext, bindings: List<MutationReviewedScopeDef>,
        observers: MutableList<() -> Unit>, invalidate: () -> Unit) {
        for ((signal, fields) in bindings.groupBy { it.signal(runtime, window) }) {
            if (signal == null) return invalidate()
            observers += signal.observeChanges { state ->
                if (fields.any { !matchesValue(it, it.observedValue(state)) }) invalidate()
            }
        }
    }

    internal fun matchesValue(binding: MutationReviewedScopeDef, current: Any?): Boolean {
        val original = arguments[binding.parameter]
        return binding.valid && original != null && sameMutationValue(original, value(current))
    }

    @Synchronized internal fun armRefresh(action: String, source: String, refresh: suspend (() -> Boolean) -> Unit) {
        if (!ending) refreshes.getOrPut(action) { linkedMapOf() }[source] = refresh
    }

    @Synchronized internal fun takeRefreshes(action: String?): List<suspend (() -> Boolean) -> Unit> {
        val requested = refreshes[action]?.values?.toList().orEmpty()
        refreshes.clear()
        return requested
    }

    internal fun ownsPresentation(window: WindowContext) = window.dialogSignal(dialogId).peek().let { it.open && it.reviewedScope === this }
    internal fun ownsActor(window: WindowContext) = actor != null && actor == actor(window.metadata.peek()?.authorizationSnapshot.orEmpty())

    internal fun retire(key: String) { retired.add(key) }

    private data class Actor(val subject: String, val issuer: JsonElement?, val tenantId: JsonElement?)

    companion object {
        internal fun capture(dialog: DialogDef?, ref: String?, args: Map<String, Any?>, authorization: Map<String, JsonElement>): ReviewedDialogScope? {
            val bindings = dialog?.reviewedParameters.orEmpty()
            if (bindings.isEmpty()) return null
            val launch = JsonUtil.asStringMap(args[ref]).ifEmpty { args }
            return captureBindings(dialog?.id ?: return null, bindings, launch, authorization)
        }

        internal fun captureBindings(id: String, bindings: List<MutationReviewedScopeDef>,
            launch: Map<String, Any?>, authorization: Map<String, JsonElement>): ReviewedDialogScope {
            val values = bindings.associate { binding ->
                val original = if (binding.valid) SelectorUtil.resolveParts(launch, binding.parameterPath, null, strictArrayIndex = true) else null
                binding.parameter to value(original)
            }
            return ReviewedDialogScope(id, actor(authorization), values)
        }

        private fun actor(snapshot: Map<String, JsonElement>): Actor? {
            val principal = snapshot["principal"] as? JsonObject ?: return null
            val subject = principal["subject"] as? JsonPrimitive ?: return null
            if (!subject.isString || subject.content.isBlank()) return null
            return Actor(subject.content, principal["issuer"]?.takeUnless { it == JsonNull }, principal["tenantId"]?.takeUnless { it == JsonNull })
        }

        private fun value(raw: Any?) = jsonValue(raw)?.takeUnless {
            it == JsonNull || it is JsonPrimitive && it.isString && it.content.isBlank()
        }

        // Authored comparisons accept JSON only. Never stringify an arbitrary SDK value or mutable map key.
        private fun jsonValue(raw: Any?): JsonElement? {
            return when (raw) {
                null, JsonNull -> JsonNull
                is JsonPrimitive -> raw.takeIf { it.isString || it.content == "true" || it.content == "false" || it.content.toBigDecimalOrNull() != null }
                is String -> JsonPrimitive(raw)
                is Boolean -> JsonPrimitive(raw)
                is Number -> if (raw.toString().toBigDecimalOrNull() != null) JsonPrimitive(raw) else null
                is Map<*, *> -> JsonObject(raw.entries.associate { (key, value) ->
                    if (key !is String) return null
                    key to (jsonValue(value) ?: return null)
                })
                is List<*> -> kotlinx.serialization.json.JsonArray(raw.map { jsonValue(it) ?: return null })
                else -> null
            }
        }
    }
}

internal class ReviewedWriterNotInvoked(cause: Exception? = null) :
    IllegalStateException(cause?.message ?: "The reviewed context changed before the writer was invoked.", cause)

/** The input is queued; admission must still hold where the physical request starts. */
class ReviewedWriterDispatch internal constructor(
    internal val current: () -> Boolean,
    private val beforeStart: (() -> Exception?)? = null,
    internal val fileOwner: OrderedFileReceipts? = null,
    private val started: () -> Unit
) {
    private var open = true
    // A reviewed dispatch installs a passive input, distinct from its physical request.
    // Lifecycle effects still belong to that exact installation.
    @Volatile internal var visibleFileInput: InputState? = null
    @Volatile internal var dispatched = false
        private set

    @Synchronized internal fun begin(install: (() -> Unit)? = null) {
        if (!open || !current()) throw ReviewedWriterNotInvoked()
        beforeStart?.invoke()?.let { throw ReviewedWriterNotInvoked(it) }
        dispatched = true
        install?.invoke()
        started()
    }

    @Synchronized internal fun finish(): Boolean {
        open = false
        return dispatched
    }
}
