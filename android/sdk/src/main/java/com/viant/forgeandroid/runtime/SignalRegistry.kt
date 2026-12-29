package com.viant.forgeandroid.runtime

import java.util.concurrent.ConcurrentHashMap
import kotlinx.serialization.json.JsonElement

class SignalRegistry {
    private val fieldVerifications = ConcurrentHashMap<String, ConfiguredFieldVerification>()
    private val metadataSignals = ConcurrentHashMap<String, Signal<WindowMetadata?>>()
    private val collectionSignals = ConcurrentHashMap<String, Signal<List<Map<String, Any?>>>>()
    private val formSignals = ConcurrentHashMap<String, SourceForm>()
    private val selectionSignals = ConcurrentHashMap<String, Signal<SelectionState>>()
    private val inputSignals = ConcurrentHashMap<String, Signal<InputState>>()
    private val controlSignals = ConcurrentHashMap<String, Signal<ControlState>>()
    private val metricsSignals = ConcurrentHashMap<String, Signal<Map<String, Any?>>>()
    private val dialogSignals = ConcurrentHashMap<String, Signal<DialogState>>()
    private val dashboardFilterSignals = ConcurrentHashMap<String, Signal<Map<String, Any?>>>()
    private val dashboardSelectionSignals = ConcurrentHashMap<String, Signal<DashboardSelectionState>>()

    internal fun fieldVerification(windowId: String, create: (() -> ConfiguredFieldVerification)? = null): ConfiguredFieldVerification? =
        if (create == null) fieldVerifications[windowId] else fieldVerifications.computeIfAbsent(windowId) { create() }

    fun metadata(windowId: String): Signal<WindowMetadata?> =
        metadataSignals.getOrPut(windowId) { Signal(null) }

    internal fun ownsMetadata(windowId: String, signal: Signal<WindowMetadata?>): Boolean = metadataSignals[windowId] === signal

    fun collection(dsId: String): Signal<List<Map<String, Any?>>> =
        collectionSignals.getOrPut(dsId) { Signal(emptyList()) }

    fun form(dsId: String): Signal<Map<String, Any?>> =
        formSignals.getOrPut(dsId) { SourceForm() }.values

    internal fun formStatus(dsId: String) = formSignals.getOrPut(dsId) { SourceForm() }.status()

    internal fun sourceForm(dsId: String, values: Signal<Map<String, Any?>>): SourceForm? =
        formSignals[dsId]?.takeIf { it.values === values }

    fun selection(dsId: String, initial: SelectionState): Signal<SelectionState> =
        selectionSignals.getOrPut(dsId) { Signal(initial) }

    fun input(dsId: String): Signal<InputState> =
        inputSignals.getOrPut(dsId) { Signal(InputState()) }

    fun control(dsId: String): Signal<ControlState> =
        controlSignals.getOrPut(dsId) { Signal(ControlState()) }

    fun metrics(dsId: String): Signal<Map<String, Any?>> =
        metricsSignals.getOrPut(dsId) { Signal(emptyMap()) }

    fun dialog(dialogId: String): Signal<DialogState> =
        dialogSignals.getOrPut(dialogId) { Signal(DialogState()) }

    fun dashboardFilters(key: String): Signal<Map<String, Any?>> =
        dashboardFilterSignals.getOrPut(key) { Signal(emptyMap()) }

    fun dashboardSelection(key: String): Signal<DashboardSelectionState> =
        dashboardSelectionSignals.getOrPut(key) { Signal(DashboardSelectionState()) }

    fun removeWindow(windowId: String) {
        fieldVerifications.remove(windowId)?.dispose()
        metadataSignals.remove(windowId)
        val keys = collectionSignals.keys.filter { it.startsWith(windowId) }
        keys.forEach {
            collectionSignals.remove(it)
            formSignals.remove(it)?.fileReceipts?.getAndSet(null)?.dispose()
            selectionSignals.remove(it)
            inputSignals.remove(it)
            controlSignals.remove(it)
            metricsSignals.remove(it)
        }
        dialogSignals.keys.filter { it.startsWith(windowId) }.forEach { dialogSignals.remove(it) }
        dashboardFilterSignals.keys.filter { it.startsWith("$windowId:") }.forEach { dashboardFilterSignals.remove(it) }
        dashboardSelectionSignals.keys.filter { it.startsWith("$windowId:") }.forEach { dashboardSelectionSignals.remove(it) }
    }
}

/** A datasource instance owns the picker and command state for its form signal. */
internal class SourceForm {
    val values = Signal<Map<String, Any?>>(emptyMap())
    // Guard accepted and live form values with the same instance lock used by file settlement.
    private var draft: NativeDraftState? = null

    // Observe only instances referenced by a formStatus predicate. The
    // observation is owned and discarded with the form, including on remount.
    private var formStatus: Signal<Map<String, Boolean>>? = null
    fun status(): Signal<Map<String, Boolean>> = synchronized(values) {
        formStatus ?: Signal(mapOf("dirty" to false)).also { signal ->
            formStatus = signal
            values.observeChanges { publishStatus() }
        }
    }

    private fun publishStatus() = synchronized(values) {
        formStatus?.let { signal ->
            val dirty = values.peek() != draft?.baseline.orEmpty()
            if (signal.peek()["dirty"] != dirty) signal.set(mapOf("dirty" to dirty))
        }
    }

    fun accept(value: Map<String, Any?>, replace: Boolean = false) = synchronized(values) {
        draft = NativeDraftState(value)
        if (replace) values.set(value) else publishStatus()
    }

    fun baseline(): Map<String, Any?>? = synchronized(values) { draft?.baseline }
    internal val fileReceipts = java.util.concurrent.atomic.AtomicReference<OrderedFileReceipts?>()
    private class FieldFiles {
        var revision = 0L
        var selected: java.lang.ref.WeakReference<Any>? = null
        val reads = mutableMapOf<String, FileSelection>()
    }
    private var fileFields: MutableMap<String, FieldFiles>? = null

    // A command patches a top-level field; a widget reads one exact path underneath it.
    fun fileRevisions(): Map<String, Long> = synchronized(values) {
        fileFields?.mapValues { it.value.revision }.orEmpty()
    }

    fun revision(field: String): Long = synchronized(values) { fileFields?.get(field)?.revision ?: 0L }
    fun completed(field: String, revision: Long) = synchronized(values) {
        val owned = fileFields?.get(field)
        revision > 0 && owned?.revision == revision && owned.selected?.get()?.let { it === values.peek()[field] } == true
    }
    fun reading(field: String): Boolean = synchronized(values) { fileFields?.get(field)?.reads?.values?.any { it.isCurrent() } == true }

    internal inner class FileSelection(private val path: String, private val field: String, val isCurrent: () -> Boolean) {
        fun settle(file: JsonElement? = null): Boolean = synchronized(values) {
            val reads = fileFields?.get(field)?.reads
            if (reads?.get(path) !== this) return@synchronized false
            reads.remove(path)
            if (file != null) {
                if (!isCurrent()) return@synchronized false
                val value = JsonUtil.elementToAny(file)
                if (path == field) {
                    val files = fileFields!!.getValue(field)
                    values.update { it + (field to value) }
                    // A preloaded replacement cannot inherit a previous picker's revision.
                    files.selected = values.peek()[field]?.let { java.lang.ref.WeakReference(it) }
                }
                else {
                    var updated = false
                    values.update { current ->
                        val next = SelectorUtil.setFormFile(current, path, value)
                        updated = next != null
                        next ?: current
                    }
                    if (!updated) return@synchronized false
                }
            }
            true
        }
    }

    fun beginSelection(path: String, isCurrent: () -> Boolean = { true }): FileSelection = synchronized(values) {
        val key = path.substringBefore('.')
        fileReceipts.get()?.let { if (key in it.fields) it.dispose() }
        val fields = fileFields ?: mutableMapOf<String, FieldFiles>().also { fileFields = it }
        val field = fields.getOrPut(key) { FieldFiles() }
        field.revision++
        field.selected = null
        FileSelection(path, key, isCurrent).also { field.reads[path] = it }
    }
}
