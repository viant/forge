package com.viant.forgeandroid.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TriStateCheckbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.SelectorUtil
import com.viant.forgeandroid.runtime.TreeEditorSpec
import com.viant.forgeandroid.runtime.TreeSelection
import com.viant.forgeandroid.runtime.TreeSelectionHierarchy
import com.viant.forgeandroid.runtime.TreeSelectionSide
import com.viant.forgeandroid.runtime.WindowContext
import com.viant.forgeandroid.runtime.WorkflowPrimitiveRuntime
import com.viant.forgeandroid.runtime.treeSelectionChildren
import com.viant.forgeandroid.runtime.treeSelectionIdentity

@Composable
internal fun TreeEditorRenderer(runtime: ForgeRuntime, window: WindowContext, container: ContainerDef, inheritedDataSourceRef: String?) {
    val spec = container.treeEditor ?: return
    val dataSourceRef = spec.dataSourceRef ?: container.dataSourceRef ?: inheritedDataSourceRef ?: return
    val context = window.contextOrNull(dataSourceRef) ?: return
    val nodes by context.collection.flow.collectAsState(initial = context.collection.peek())
    val inherited = spec.selectionPolicy?.usesHierarchy == true
    val bindDraft = inherited && spec.selectionPolicy?.bindDraft == true
    val hierarchy = remember(nodes, spec) { if (inherited) TreeSelectionHierarchy(nodes, spec) else null }
    val dialog = LocalDialogPresentation.current
    var localSelection by remember(context.form) { mutableStateOf<TreeSelection?>(null) }
    val boundForm = if (bindDraft) {
        context.form.flow.collectAsState(initial = context.peekForm()).value
    } else null
    val hydrated = remember(nodes, spec) { hydrateTree(nodes, spec) }
    var legacySelection by remember(dataSourceRef) { mutableStateOf(TreeSelection()) }
    val selection = when {
        !inherited -> legacySelection
        boundForm != null -> remember(boundForm, spec) { TreeSelection.readForm(boundForm, spec) }
        else -> localSelection ?: TreeSelection(hydrated.first, hydrated.second)
    }
    val states = remember(hierarchy, selection) { hierarchy?.states(selection).orEmpty() }
    var expanded by remember(context.collection) { mutableStateOf(emptySet<String>()) }
    var search by remember(context.collection) { mutableStateOf("") }

    LaunchedEffect(context.collection, context.dataSource.autoFetch, container.fetchData) {
        if (container.fetchData != false && context.dataSource.autoFetch != false) context.fetchCollection()
    }
    LaunchedEffect(nodes, spec) {
        if (!inherited) {
            legacySelection = TreeSelection(legacySelection.selected.ifEmpty { hydrated.first },
                legacySelection.excluded.ifEmpty { hydrated.second })
        }
        if (expanded.isEmpty()) expanded = hydrated.third
    }
    fun edit(id: String, side: TreeSelectionSide, checked: Boolean) {
        val tree = hierarchy ?: return
        if (dialog?.isCurrent() == false) return
        if (bindDraft) {
            context.form.update { current ->
                if (dialog?.isCurrent() == false) return@update current
                val previous = TreeSelection.readForm(current, spec)
                val next = tree.toggle(previous, id, side, checked)
                if (next == previous) current else next.writeForm(current, spec)
            }
        } else {
            localSelection = tree.toggle(localSelection ?: selection, id, side, checked)
        }
    }
    val rows = remember(nodes, spec, expanded, search) { flattenTree(nodes, spec, expanded, search) }
    val bodyModifier = if (inherited) Modifier.fillMaxWidth().heightIn(max = 360.dp).verticalScroll(rememberScrollState()) else Modifier
    Column(modifier = bodyModifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (spec.searchable != false) OutlinedTextField(value = search, onValueChange = { search = it }, label = { Text("Search") }, modifier = Modifier.fillMaxWidth())
        if (rows.isEmpty()) Text(spec.emptyMessage ?: "No items")
        rows.forEach { row ->
            Row(modifier = Modifier.fillMaxWidth().padding(start = (row.depth * 16).dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (row.hasChildren && spec.collapsible != false) {
                    val open = row.id in expanded
                    val action = if (open) "Collapse" else "Expand"
                    Button(onClick = { expanded = if (open) expanded - row.id else expanded + row.id },
                        modifier = Modifier.semantics { contentDescription = "$action ${row.label}" }) { Text(if (open) "−" else "+") }
                }
                val state = states[row.id]
                if (state != null) {
                    InheritedTreeCheckbox("Include ${row.label}", state.effective == TreeSelectionSide.Include,
                        state.mixedInclude, row.matchesSearch && state.canInclude) { edit(row.id, TreeSelectionSide.Include, it) }
                    if (spec.selectionPolicy?.leafSelection == null && spec.selectionMode.equals("includeExclude", true)) {
                        InheritedTreeCheckbox("Exclude ${row.label}", state.effective == TreeSelectionSide.Exclude,
                            state.mixedExclude, row.matchesSearch && state.canExclude) { edit(row.id, TreeSelectionSide.Exclude, it) }
                    }
                    Text(row.label, modifier = Modifier.weight(1f).padding(top = 12.dp))
                } else if (spec.selectionMode.equals("includeExclude", true)) {
                    val current = if (row.id in selection.excluded) 2 else if (row.id in selection.selected) 1 else 0
                    Row(modifier = Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        listOf("None", "Include", "Exclude").forEachIndexed { index, label ->
                            Button(
                                enabled = current != index,
                                onClick = {
                                    legacySelection = TreeSelection(
                                        if (index == 1) selection.selected + row.id else selection.selected - row.id,
                                        if (index == 2) selection.excluded + row.id else selection.excluded - row.id,
                                    )
                                }
                            ) { Text(label) }
                        }
                    }
                } else {
                    Checkbox(
                        checked = row.id in selection.selected,
                        onCheckedChange = { checked -> legacySelection = selection.copy(selected =
                            WorkflowPrimitiveRuntime.toggleTreeSelection(nodes, selection.selected, row.id, checked, spec)) }
                    )
                    Text(row.label, modifier = Modifier.padding(top = 12.dp))
                }
            }
        }
        spec.mutation?.let { command ->
            MutationCommandButton(
                runtime, window, context, command,
                labelOverride = command.label ?: "Save selection",
                extras = mapOf("selectedIds" to selection.selected.sorted(), "excludedIds" to selection.excluded.sorted())
            )
        }
    }
}

@Composable
private fun InheritedTreeCheckbox(label: String, checked: Boolean, mixed: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    TriStateCheckbox(
        state = if (checked) ToggleableState.On else if (mixed) ToggleableState.Indeterminate else ToggleableState.Off,
        enabled = enabled,
        onClick = { onChange(!checked) },
        modifier = Modifier.semantics { contentDescription = label },
    )
}

private data class AndroidTreeRow(val id: String, val label: String, val depth: Int, val hasChildren: Boolean, val matchesSearch: Boolean)

private fun flattenTree(nodes: List<Map<String, Any?>>, spec: TreeEditorSpec, expanded: Set<String>, search: String): List<AndroidTreeRow> {
    val result = mutableListOf<AndroidTreeRow>()
    val inherited = spec.selectionPolicy?.usesHierarchy == true
    val query = if (inherited) search.trim() else search
    fun visit(rows: List<Map<String, Any?>>, depth: Int) {
        rows.forEach { row ->
            val id = if (inherited) treeSelectionIdentity(row, spec) else treeIdentity(row, spec)
            if (id == null) return@forEach
            val label = if (inherited) SelectorUtil.resolve(row, spec.labelField ?: "name")?.toString() ?: id
                        else row[spec.labelField ?: "label"]?.toString() ?: id
            val children = if (inherited) treeSelectionChildren(row, spec) else treeChildren(row, spec)
            val matches = query.isBlank() || label.contains(query, true)
            val item = AndroidTreeRow(id, label, depth, children.isNotEmpty(), matches)
            val position = result.size
            if (matches || inherited) result += item
            if (id in expanded || query.isNotBlank() || (inherited && spec.collapsible == false)) visit(children, depth + 1)
            if (inherited && !matches && result.size == position + 1) result.removeAt(position)
        }
    }
    visit(nodes, 0)
    return result
}

private fun hydrateTree(nodes: List<Map<String, Any?>>, spec: TreeEditorSpec): Triple<Set<String>, Set<String>, Set<String>> {
    val selected = mutableSetOf<String>(); val excluded = mutableSetOf<String>(); val expanded = mutableSetOf<String>()
    val inherited = spec.selectionPolicy?.usesHierarchy == true
    fun visit(rows: List<Map<String, Any?>>, depth: Int) {
        rows.forEach { row ->
            val id = if (inherited) treeSelectionIdentity(row, spec) else treeIdentity(row, spec)
            if (id == null) return@forEach
            if (spec.selectedField?.let { row[it] == true } == true) selected += id
            if (spec.excludedField?.let { row[it] == true } == true) excluded += id
            if (depth < (spec.defaultExpandedDepth ?: if (inherited) 1 else 0)) expanded += id
            visit(if (inherited) treeSelectionChildren(row, spec) else treeChildren(row, spec), depth + 1)
        }
    }
    visit(nodes, 0)
    return Triple(selected, excluded, expanded)
}

private fun treeIdentity(row: Map<String, Any?>, spec: TreeEditorSpec): String? = row[spec.identityField ?: "id"]?.toString()?.takeIf(String::isNotBlank)

private fun treeChildren(row: Map<String, Any?>, spec: TreeEditorSpec): List<Map<String, Any?>> =
    (row[spec.childrenField ?: "children"] as? List<*>)?.map(JsonUtil::asStringMap).orEmpty()
