package com.viant.forgeandroid.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal fun tableFilterSets(table: TableDef?, context: DataSourceContext, allows: (DashboardConditionDef?) -> Boolean): List<FilterSetDef> {
    val sets = table?.filterSets.orEmpty().ifEmpty { listOfNotNull(quickFilterSet(context)) }
    return sets.filter { allows(it.visibleWhen) && (it.hiddenWhen == null || !allows(it.hiddenWhen)) }
}

private val FilterFieldDef.key get() = id ?: field
private val FilterFieldDef.choices get() = options != null || choiceSource != null
private fun values(value: Any?): List<Any> = if (value is List<*>) value.filterNotNull() else listOfNotNull(value)

internal fun filterOptions(field: FilterFieldDef, rows: List<Map<String, Any?>>): List<Pair<Any, String>> {
    val value = field.optionValueField?.trim()?.takeIf(String::isNotBlank)
    val label = field.optionLabelField?.trim()?.takeIf(String::isNotBlank)
    val projected = projectNativeOptions(rows, value ?: "value", label ?: "label").mapNotNull { (raw, name) ->
        JsonUtil.elementToAny(raw)?.let { it to name }
    }
    if (value == null && label == null) return projected
    return projected.associateBy { it.first.toString() }.values.sortedBy { it.second }
}

/** Only this template's visible fields belong to the dialog; the table may also have a quick search. */
internal fun applyTableFilters(source: DataSourceContext, fields: List<FilterFieldDef>, draft: Map<String, Any?>) {
    val next = source.peekFilter().toMutableMap()
    for (field in fields) {
        val key = field.key ?: continue
        next.remove(key)
        val value = draft[key] ?: continue
        when {
            field.choices && field.multiple -> values(value).takeIf { it.isNotEmpty() }?.let { next[key] = it }
            field.choices -> next[key] = value
            value is String -> if (value.isNotBlank()) next[key] = parseFilterDraft(value, field.type)
            else -> next[key] = value
        }
    }
    source.setFilter(next, resetPage = true, fetch = !source.dataSource.filterMode.equals("client", true))
}

@Composable
internal fun ToolbarFilterControl(
    runtime: ForgeRuntime, item: ToolbarItemDef, context: DataSourceContext, table: TableDef?,
    disabled: Boolean, allows: (DashboardConditionDef?) -> Boolean
) {
    val sets = tableFilterSets(table, context, allows)
    if (sets.none { it.template.isNotEmpty() }) return
    val metadata = context.window.metadata.peek()
    val windowForm = context.window.peekWindowForm()
    val ownerInput = context.input.peek()
    var open by remember(context.input, item.id, metadata, windowForm, ownerInput) { mutableStateOf(false) }
    IconButton(
        onClick = { open = true },
        enabled = !disabled,
        modifier = Modifier.size(48.dp).semantics { contentDescription = item.ariaLabel ?: item.tooltip ?: item.label ?: "Filter rows" }
    ) { Icon(Icons.Default.FilterList, contentDescription = null) }
    if (!open || disabled) return

    var selectedSet by remember { mutableStateOf(sets.firstOrNull { it.default == true } ?: sets.first()) }
    val active = selectedSet.takeIf { it in sets } ?: sets.first()
    val fields = active.template.filter { it.key != null && allows(it.visibleWhen) && (it.hiddenWhen == null || !allows(it.hiddenWhen)) }
    var draft by remember(active) { mutableStateOf(context.peekFilter()) }
    var editing by remember(active) { mutableStateOf<String?>(null) }
    val field = fields.firstOrNull { it.key == editing }
    var requested by remember { mutableStateOf(emptySet<String>()) }
    val retries = remember { mutableStateMapOf<String, Int>() }
    // Keep a single job for each source while navigating among fields. Closing cancels all requests.
    val loads = buildMap {
        for ((ref, templates) in fields.filter { it.choiceSource != null }.groupBy { it.choiceSource!! }) {
            if (ref !in requested) continue
            val attempt = retries[ref] ?: 0
            put(ref, key(ref, templates, attempt) {
                produceState<Result<Map<String, List<Pair<Any, String>>>>?>(null) {
                    value = try {
                        val rows = runtime.readFilterOptions(context, ref, bypassCache = attempt > 0)
                        Result.success(withContext(Dispatchers.Default) {
                            templates.associate { it.key!! to filterOptions(it, rows) }
                        })
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        Result.failure(failure)
                    }
                }.value
            })
        }
    }
    val source = field?.choiceSource
    fun choices(entry: FilterFieldDef): List<Pair<Any, String>> {
        val ref = entry.choiceSource
        if (ref != null) return loads[ref]?.getOrNull()?.get(entry.key).orEmpty()
        return NativeWidgetContract.visibleOptions(entry.options.orEmpty(), allows).mapNotNull { option ->
            option.rawValue?.let(JsonUtil::elementToAny)?.let { it to (option.label ?: it.toString()) }
        }
    }
    val unavailable = fields.any { entry ->
        val ref = entry.choiceSource
        ref != null && (field == entry || values(draft[entry.key]).isNotEmpty()) && loads[ref]?.isSuccess != true
    }
    fun change(key: String, value: Any?) { draft = if (value == null) draft - key else draft + (key to value) }
    fun submit(patch: Map<String, Any?>) {
        open = false
        if (context.window.metadata.peek() !== metadata || context.window.peekWindowForm() !== windowForm ||
            context.input.peek() !== ownerInput) return
        val submitted = patch.toMutableMap()
        for (entry in fields) {
            val id = entry.key ?: continue
            if (!entry.choices || id !in submitted) continue
            val allowed = choices(entry).mapTo(mutableSetOf()) { it.first.toString() }
            if (values(submitted[id]).any { it.toString() !in allowed }) submitted.remove(id)
        }
        applyTableFilters(context, fields, submitted)
    }
    AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(field?.label ?: item.label ?: "Filter rows") },
        text = {
            if (field == null) {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (sets.size > 1) items(sets) { set ->
                        FilterChip(selected = active == set, onClick = { selectedSet = set }, label = { Text(set.name.orEmpty()) })
                    }
                    items(fields) { entry ->
                        val id = entry.key!!
                        val value = draft[id]
                        val name = entry.label ?: id
                        when {
                            entry.choices -> OutlinedButton(onClick = {
                                entry.choiceSource?.let { requested = requested + it }
                                editing = id
                            }) {
                                Text(name, Modifier.weight(1f))
                                if (values(value).isNotEmpty()) Text(values(value).size.toString())
                            }
                            entry.type.equals("boolean", true) -> Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(checked = value.toString() == "true", onCheckedChange = { change(id, it) })
                                Text(name, modifier = Modifier.weight(1f))
                                if (id in draft) TextButton(onClick = { change(id, null) }) { Text("Any") }
                            }
                            else -> OutlinedTextField(
                                value = if (value is Iterable<*>) value.joinToString(", ") else value?.toString().orEmpty(),
                                onValueChange = { change(id, it) }, label = { Text(name) },
                                placeholder = { Text(entry.placeholder ?: if (entry.multiple) "Comma-separated values" else "Value") },
                                singleLine = true, modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }
                }
            } else if (source != null && loads[source]?.isFailure == true) {
                Column {
                    Text("Could not load choices.")
                    TextButton(onClick = { retries[source] = (retries[source] ?: 0) + 1 }) { Text("Try again") }
                }
            } else if (source != null && loads[source] == null) {
                CircularProgressIndicator()
            } else {
                FilterChoices(field, choices(field), draft[field.key], allows) { change(field.key!!, it) }
            }
        },
        confirmButton = { TextButton(enabled = !unavailable, onClick = { submit(draft) }) { Text("Apply") } },
        dismissButton = {
            if (field != null) TextButton(onClick = { editing = null }) { Text("Back") }
            else TextButton(onClick = { submit(emptyMap()) }) { Text("Clear") }
        }
    )
}

@Composable
private fun FilterChoices(
    field: FilterFieldDef, choices: List<Pair<Any, String>>, value: Any?,
    allows: (DashboardConditionDef?) -> Boolean, change: (Any?) -> Unit
) {
    var search by remember(field) { mutableStateOf("") }
    val matching = remember(search, choices) { if (search.isBlank()) choices else choices.filter { it.second.contains(search, true) } }
    val selected = remember(value) { values(value).associateBy { it.toString() } }
    val disabled = field.options.orEmpty().filter { it.disabledWhen?.let(allows) == true }.mapNotNull { it.value }.toSet()
    Column {
        OutlinedTextField(search, { search = it }, label = { Text("Search choices") }, singleLine = true)
        if (matching.isEmpty()) Text("No choices")
        LazyColumn {
            items(matching) { (raw, label) ->
                val key = raw.toString()
                val enabled = key !in disabled
                val checked = key in selected
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox) {
                        change(when {
                            !field.multiple -> if (it) raw else null
                            it -> selected.values + raw
                            else -> (selected - key).values.toList()
                        })
                    }, verticalAlignment = Alignment.CenterVertically
                ) {
                    Checkbox(checked, onCheckedChange = null, enabled = enabled)
                    Text(label)
                }
            }
        }
    }
}
