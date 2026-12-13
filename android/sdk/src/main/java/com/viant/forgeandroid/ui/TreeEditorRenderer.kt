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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.SelectorUtil
import com.viant.forgeandroid.runtime.TreeEditorSpec
import com.viant.forgeandroid.runtime.TreeEditorLazyChildren
import com.viant.forgeandroid.runtime.TreeSelection
import com.viant.forgeandroid.runtime.TreeSelectionHierarchy
import com.viant.forgeandroid.runtime.TreeSelectionSide
import com.viant.forgeandroid.runtime.TreeShownScope
import com.viant.forgeandroid.runtime.WindowContext
import com.viant.forgeandroid.runtime.WorkflowPrimitiveRuntime
import com.viant.forgeandroid.runtime.isTreeRowInitiallyExpanded
import com.viant.forgeandroid.runtime.matchesTreeSearch
import com.viant.forgeandroid.runtime.treeSelectionChildren
import com.viant.forgeandroid.runtime.disabledTreeIds
import com.viant.forgeandroid.runtime.treeSelectionIdentity
import com.viant.forgeandroid.runtime.readTreeEditorChildren
import com.viant.forgeandroid.runtime.treeChildrenParameters
import com.viant.forgeandroid.runtime.usesTreeSelectionPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import kotlin.coroutines.coroutineContext

@Composable
internal fun TreeEditorRenderer(runtime: ForgeRuntime, window: WindowContext, container: ContainerDef, inheritedDataSourceRef: String?) {
    val spec = container.treeEditor ?: return
    val dataSourceRef = spec.dataSourceRef ?: container.dataSourceRef ?: inheritedDataSourceRef ?: return
    val context = window.contextOrNull(dataSourceRef) ?: return
    val roots by context.collection.flow.collectAsState(initial = context.collection.peek())
    val dialog = LocalDialogPresentation.current
    var search by remember(context.collection) { mutableStateOf("") }
    val lazy = spec.lazyChildren
    val searchFilterField = spec.selectionPolicy?.searchFilterField
    val openedBranchesOnly = lazy == null && spec.selectionPolicy?.openedBranchesOnly == true
    val rootInput = if (lazy != null || searchFilterField != null || openedBranchesOnly) {
        context.input.flow.collectAsState(initial = context.input.peek()).value
    } else null
    val rootControl = if (searchFilterField != null) {
        context.control.flow.collectAsState(initial = context.control.peek()).value
    } else null
    val branchScope = if (lazy != null) {
        val windowForm by window.windowFormSignal().flow.collectAsState(initial = window.peekWindowForm())
        val metadata by window.metadata.flow.collectAsState(initial = window.metadata.peek())
        val parameters = remember(windowForm, rootInput?.parameters, rootInput?.filter, metadata, lazy) {
            runtime.treeChildrenParameters(context, lazy)
        }
        remember(roots, search, parameters, rootInput?.parameters, rootInput?.filter, metadata, lazy, dialog) { LazyTreeScope() }
    } else null
    val branchJobs = rememberCoroutineScope()
    var allJob by remember(context.collection) { mutableStateOf<Job?>(null) }
    var allError by remember(context.collection) { mutableStateOf<String?>(null) }
    DisposableEffect(branchScope) {
        onDispose { branchScope?.cancel(); allJob?.cancel() }
    }
    val branchRows = branchScope?.branches?.toMap().orEmpty()
    val loadedBranches = branchRows.filterValues { it is LazyTreeBranch.Loaded }
    val nodes = remember(roots, loadedBranches, spec) { mergeTreeBranches(roots, loadedBranches, spec) }
    val inherited = spec.usesTreeSelectionPolicy
    val bindDraft = inherited && spec.selectionPolicy?.bindDraft == true
    val hydrated = remember(nodes, spec) { hydrateTree(nodes, spec) }
    val resultScope = if (openedBranchesOnly) {
        remember(context.collection, roots, spec, rootInput?.parameters, rootInput?.filter, dialog?.id) { Any() }
    } else null
    val initialBranches = if (openedBranchesOnly) hydrated.third else emptySet()
    var expanded by remember(context.collection, branchScope, resultScope) { mutableStateOf(initialBranches) }
    var openedBranches by remember(resultScope) { mutableStateOf(initialBranches) }
    val hierarchy = remember(nodes, spec, openedBranches) {
        if (inherited) TreeSelectionHierarchy(nodes, spec, openedBranches.takeIf { openedBranchesOnly }) else null
    }
    var localSelection by remember(context.form) { mutableStateOf<TreeSelection?>(null) }
    val boundForm = if (bindDraft || spec.selectionPolicy?.disabledIdsField != null) {
        context.form.flow.collectAsState(initial = context.peekForm()).value
    } else null
    var legacySelection by remember(dataSourceRef) { mutableStateOf(TreeSelection()) }
    val selection = when {
        !inherited -> legacySelection
        bindDraft && boundForm != null -> remember(boundForm, spec) { TreeSelection.readForm(boundForm, spec) }
        else -> localSelection ?: TreeSelection(hydrated.first, hydrated.second)
    }
    val disabledField = spec.selectionPolicy?.disabledIdsField
    val disabledValues = disabledField?.let { SelectorUtil.resolve(boundForm.orEmpty(), it) }
    val disabledIds = remember(disabledValues, disabledField) { spec.disabledTreeIds(boundForm.orEmpty()) }
    fun currentDisabled(form: Map<String, Any?>): Set<String> =
        if (disabledField == null || SelectorUtil.resolve(form, disabledField) == disabledValues) disabledIds else spec.disabledTreeIds(form)
    val states = remember(hierarchy, selection, disabledIds) { hierarchy?.states(selection, disabledIds).orEmpty() }
    val shownScope = remember(hierarchy, search, spec.selectionPolicy) {
        if (spec.selectionPolicy?.shownActions == true && spec.selectionPolicy.leafSelection == null) {
            hierarchy?.shownScope(search)
        } else null
    }
    val activeSearch = if (searchFilterField == null) search
        else SelectorUtil.resolve(rootInput?.filter.orEmpty(), searchFilterField) as? String
    val shownActionsReady = searchFilterField == null || (rootInput?.fetch == false && !rootInput.refresh &&
        rootControl?.resolved == true && !rootControl.loading && !rootControl.inactive && rootControl.error == null)
    fun isCurrent(): Boolean {
        if (dialog?.isCurrent() == false) return false
        if (openedBranchesOnly && (context.collection.peek() != roots || context.input.peek().parameters != rootInput?.parameters ||
                context.input.peek().filter != rootInput?.filter)) return false
        if (searchFilterField == null) return true
        val status = context.control.peek()
        return shownActionsReady && context.input.peek() == rootInput &&
            status.resolved && !status.loading && !status.inactive && status.error == null
    }

    LaunchedEffect(context.collection, context.dataSource.autoFetch, container.fetchData) {
        if (container.fetchData != false && context.dataSource.autoFetch != false) context.fetchCollection()
    }
    LaunchedEffect(nodes, spec) {
        if (!inherited) {
            legacySelection = TreeSelection(legacySelection.selected.ifEmpty { hydrated.first },
                legacySelection.excluded.ifEmpty { hydrated.second })
        }
        if (lazy == null && !openedBranchesOnly && expanded.isEmpty()) expanded = hydrated.third
    }
    fun load(row: AndroidTreeRow) {
        val parent = row.parentInput ?: return
        if (allJob != null || lazy == null || branchScope == null || branchScope.branches[row.id] is LazyTreeBranch.Loaded || row.id in branchScope.jobs) return
        branchScope.branches[row.id] = LazyTreeBranch.Loading
        val job = branchJobs.launch(start = CoroutineStart.LAZY) {
            try {
                val children = runtime.readTreeEditorChildren(context, lazy, parent) { dialog?.isCurrent() != false }
                branchScope.branches[row.id] = LazyTreeBranch.Loaded(children)
            } catch (error: CancellationException) {
                branchScope.branches.remove(row.id)
                throw error
            } catch (error: Exception) {
                branchScope.branches[row.id] = LazyTreeBranch.Failed(error.localizedMessage ?: "Could not load children.")
            } finally {
                branchScope.jobs.remove(row.id)
            }
        }
        branchScope.jobs[row.id] = job
        job.start()
    }
    fun edit(id: String, side: TreeSelectionSide, checked: Boolean) {
        val tree = hierarchy ?: return
        if (allJob != null || dialog?.isCurrent() == false || (openedBranchesOnly && !isCurrent())) return
        if (bindDraft) {
            context.form.update { current ->
                if (dialog?.isCurrent() == false || (openedBranchesOnly && !isCurrent())) return@update current
                val previous = TreeSelection.readForm(current, spec)
                val next = tree.toggle(previous, id, side, checked, currentDisabled(current))
                if (next == previous) current else tree.writeForm(next, current)
            }
        } else {
            localSelection = tree.toggle(localSelection ?: selection, id, side, checked, currentDisabled(context.peekForm()))
        }
    }
    fun editShown(scope: TreeShownScope, select: Boolean) {
        val tree = hierarchy ?: return
        if (allJob != null || !isCurrent()) return
        if (bindDraft) {
            context.form.update { current ->
                if (!isCurrent()) return@update current
                val previous = TreeSelection.readForm(current, spec)
                val next = tree.editShown(previous, scope, select, currentDisabled(current))
                if (next == previous) current else tree.writeForm(next, current)
            }
        } else {
            localSelection = tree.editShown(localSelection ?: selection, scope, select, currentDisabled(context.peekForm()))
        }
    }
    fun setAll(side: TreeSelectionSide?) {
        val tree = hierarchy ?: return
        if (allJob != null || !isCurrent() || (side != null && branchScope?.jobs?.isNotEmpty() == true)) return
        allError = null
        val job = branchJobs.launch(start = CoroutineStart.LAZY) {
            try {
                val complete = if (side != null && lazy != null) {
                    val rows = completeTreeBranches(nodes, tree, tree.shownScope(search), spec, lazy, side, search) { parent ->
                        runtime.readTreeEditorChildren(context, lazy, parent) { isCurrent() }
                    }
                    TreeSelectionHierarchy(rows, spec)
                } else tree
                if (!isCurrent()) return@launch
                val scope = complete.shownScope(search)
                if (bindDraft) {
                    context.form.update { current ->
                        if (!isCurrent()) return@update current
                        val previous = TreeSelection.readForm(current, spec)
                        val next = complete.setAll(previous, scope, side, currentDisabled(current))
                        if (next == previous) current else complete.writeForm(next, current)
                    }
                } else {
                    localSelection = complete.setAll(localSelection ?: selection, scope, side, currentDisabled(context.peekForm()))
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (isCurrent()) allError = error.localizedMessage ?: "Could not load all targeting values."
            } finally {
                allJob = null
            }
        }
        allJob = job
        job.start()
    }
    val rows = remember(nodes, spec, expanded, search) { flattenTree(nodes, spec, expanded, search) }
    val leafPolicy = spec.selectionPolicy?.leafSelection
    val cyclesLeaves = leafPolicy?.cycleIncludeExclude == true
    val bodyModifier = if (inherited) Modifier.fillMaxWidth().heightIn(max = 360.dp).verticalScroll(rememberScrollState()) else Modifier
    Column(modifier = bodyModifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (searchFilterField == null && spec.searchable != false) OutlinedTextField(value = search, onValueChange = { search = it }, label = { Text("Search") }, modifier = Modifier.fillMaxWidth())
        if (spec.selectionPolicy?.allActions == true && (leafPolicy == null || cyclesLeaves)) {
            val ready = shownActionsReady && allJob == null
            val canChooseAll = ready && rows.isNotEmpty() && branchScope?.jobs?.isNotEmpty() != true
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { setAll(null) }, enabled = ready &&
                    (selection.selected.any { it !in disabledIds } || selection.excluded.any { it !in disabledIds })) { Text("Clear All") }
                Button(onClick = { setAll(TreeSelectionSide.Include) }, enabled = canChooseAll) { Text("Target All") }
                if (spec.selectionMode.equals("includeExclude", true)) {
                    Button(onClick = { setAll(TreeSelectionSide.Exclude) }, enabled = canChooseAll) { Text("Exclude All") }
                }
            }
            if (allJob != null) Text("Loading targeting values…")
            allError?.let { Text(it) }
        }
        if (shownScope != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { editShown(shownScope, select = false) }, enabled = shownActionsReady &&
                    shownScope.visible.any { it !in disabledIds && (it in selection.selected || it in selection.excluded) }) { Text("Clear All Shown") }
                Button(onClick = { editShown(shownScope, select = true) }, enabled = shownActionsReady &&
                    !activeSearch.isNullOrBlank() && hierarchy?.canSelectShown(shownScope, disabledIds) == true) { Text("Select All Shown") }
            }
        }
        if (rows.isEmpty()) Text(spec.emptyMessage ?: "No items")
        rows.forEach { row ->
            Row(modifier = Modifier.fillMaxWidth().padding(start = (row.depth * 16).dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (row.parentInput != null || (row.hasChildren && spec.collapsible != false)) {
                    val open = row.id in expanded
                    val action = if (open) "Collapse" else "Expand"
                    Button(onClick = {
                        expanded = if (open) expanded - row.id else expanded + row.id
                        if (!open) {
                            if (openedBranchesOnly && row.id !in openedBranches) openedBranches += row.id
                            load(row)
                        }
                    },
                        modifier = Modifier.semantics { contentDescription = "$action ${row.label}" }) { Text(if (open) "−" else "+") }
                }
                val state = states[row.id]
                if (state != null) {
                    val isExcluded = cyclesLeaves && state.effective == TreeSelectionSide.Exclude
                    InheritedTreeCheckbox(
                        label = if (cyclesLeaves) row.label else "Include ${row.label}",
                        checked = state.effective == TreeSelectionSide.Include,
                        mixed = state.mixedInclude || isExcluded,
                        enabled = allJob == null && (!openedBranchesOnly || shownActionsReady) && row.matchesSearch && state.canInclude,
                        excluded = isExcluded,
                    ) { edit(row.id, TreeSelectionSide.Include, it) }
                    if (leafPolicy == null && spec.selectionMode.equals("includeExclude", true)) {
                        InheritedTreeCheckbox("Exclude ${row.label}", state.effective == TreeSelectionSide.Exclude,
                            state.mixedExclude, allJob == null && (!openedBranchesOnly || shownActionsReady) && row.matchesSearch && state.canExclude) { edit(row.id, TreeSelectionSide.Exclude, it) }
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
            if (row.id in expanded) when (val branch = branchRows[row.id]) {
                LazyTreeBranch.Loading -> Text("Loading children…")
                is LazyTreeBranch.Failed -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(branch.message)
                    Button(onClick = { load(row) }) { Text("Retry") }
                }
                else -> Unit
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

private suspend fun completeTreeBranches(
    rows: List<Map<String, Any?>>, hierarchy: TreeSelectionHierarchy, scope: TreeShownScope, spec: TreeEditorSpec,
    binding: TreeEditorLazyChildren, side: TreeSelectionSide, search: String, ancestors: Set<String> = emptySet(),
    load: suspend (Any) -> List<Map<String, Any?>>,
): List<Map<String, Any?>> {
    val result = mutableListOf<Map<String, Any?>>()
    val field = spec.childrenField ?: "children"
    for (row in rows) {
        coroutineContext.ensureActive()
        val id = treeSelectionIdentity(row, spec) ?: continue
        if (id in ancestors) continue
        if (id in scope.matching && hierarchy.canChoose(id, side)) {
            result += row
            continue
        }
        val children = when {
            SelectorUtil.resolve(row, field) is List<*> -> treeSelectionChildren(row, spec)
            SelectorUtil.resolve(row, binding.hasChildrenField) == true -> {
                val parent = SelectorUtil.resolve(row, spec.identityField ?: "id") ?: continue
                load(parent)
            }
            else -> {
                result += row
                continue
            }
        }
        val childTree = TreeSelectionHierarchy(children, spec)
        val complete = completeTreeBranches(children, childTree, childTree.shownScope(search), spec, binding, side, search, ancestors + id, load)
        result += SelectorUtil.setFormFile(row, field, complete) ?: row
    }
    return result
}

@Composable
private fun InheritedTreeCheckbox(
    label: String, checked: Boolean, mixed: Boolean, enabled: Boolean, excluded: Boolean = false, onChange: (Boolean) -> Unit,
) {
    TriStateCheckbox(
        state = if (checked) ToggleableState.On else if (mixed) ToggleableState.Indeterminate else ToggleableState.Off,
        enabled = enabled,
        onClick = { onChange(!checked) },
        modifier = Modifier.semantics {
            contentDescription = label
            if (excluded) stateDescription = "Excluded"
        },
    )
}

private sealed interface LazyTreeBranch {
    data object Loading : LazyTreeBranch
    data class Loaded(val rows: List<Map<String, Any?>>) : LazyTreeBranch
    data class Failed(val message: String) : LazyTreeBranch
}

private class LazyTreeScope {
    val branches = mutableStateMapOf<String, LazyTreeBranch>()
    val jobs = mutableMapOf<String, Job>()

    fun cancel() {
        jobs.values.toList().forEach(Job::cancel)
    }
}

private fun mergeTreeBranches(
    roots: List<Map<String, Any?>>, branches: Map<String, LazyTreeBranch>, spec: TreeEditorSpec,
): List<Map<String, Any?>> {
    if (branches.isEmpty()) return roots
    fun visit(rows: List<Map<String, Any?>>, ancestors: Set<String>): List<Map<String, Any?>> = rows.mapNotNull { row ->
        val id = treeSelectionIdentity(row, spec) ?: return@mapNotNull row
        if (id in ancestors) return@mapNotNull null
        val loaded = branches[id] as? LazyTreeBranch.Loaded
        val children = loaded?.rows ?: treeSelectionChildren(row, spec)
        if (loaded == null && children.isEmpty()) row
        else SelectorUtil.setFormFile(row, spec.childrenField ?: "children", visit(children, ancestors + id)) ?: row
    }
    return visit(roots, emptySet())
}

private data class AndroidTreeRow(val id: String, val label: String, val depth: Int, val hasChildren: Boolean,
                                  val matchesSearch: Boolean, val parentInput: Any?)

private fun flattenTree(nodes: List<Map<String, Any?>>, spec: TreeEditorSpec, expanded: Set<String>, search: String): List<AndroidTreeRow> {
    val result = mutableListOf<AndroidTreeRow>()
    val inherited = spec.usesTreeSelectionPolicy
    val selectorAware = inherited || spec.lazyChildren != null
    val query = if (inherited) search.trim() else search
    fun visit(rows: List<Map<String, Any?>>, depth: Int) {
        rows.forEach { row ->
            val id = if (selectorAware) treeSelectionIdentity(row, spec) else treeIdentity(row, spec)
            if (id == null) return@forEach
            val label = if (selectorAware) SelectorUtil.resolve(row, spec.labelField ?: "name")?.toString() ?: id
                        else row[spec.labelField ?: "label"]?.toString() ?: id
            val children = if (selectorAware) treeSelectionChildren(row, spec) else treeChildren(row, spec)
            val matches = spec.matchesTreeSearch(row, label, query)
            val parent = spec.lazyChildren?.let { binding ->
                if (SelectorUtil.resolve(row, binding.hasChildrenField) == true) SelectorUtil.resolve(row, spec.identityField ?: "id") else null
            }
            val item = AndroidTreeRow(id, label, depth, children.isNotEmpty(), matches, parent)
            val position = result.size
            if (matches || inherited) result += item
            if (id in expanded || (query.isNotBlank() && (spec.lazyChildren != null || spec.selectionPolicy?.openedBranchesOnly != true)) ||
                (inherited && spec.collapsible == false)) visit(children, depth + 1)
            if (inherited && !matches && result.size == position + 1) result.removeAt(position)
        }
    }
    visit(nodes, 0)
    return result
}

private fun hydrateTree(nodes: List<Map<String, Any?>>, spec: TreeEditorSpec): Triple<Set<String>, Set<String>, Set<String>> {
    val selected = mutableSetOf<String>(); val excluded = mutableSetOf<String>(); val expanded = mutableSetOf<String>()
    val inherited = spec.usesTreeSelectionPolicy
    val selectorAware = inherited || spec.lazyChildren != null
    fun visit(rows: List<Map<String, Any?>>, depth: Int) {
        rows.forEach { row ->
            val id = if (selectorAware) treeSelectionIdentity(row, spec) else treeIdentity(row, spec)
            if (id == null) return@forEach
            if (spec.selectedField?.let { row[it] == true } == true) selected += id
            if (spec.excludedField?.let { row[it] == true } == true) excluded += id
            if (spec.isTreeRowInitiallyExpanded(row, depth, if (inherited) 1 else 0) ||
                (spec.selectionPolicy?.openedBranchesOnly == true && spec.collapsible == false)) expanded += id
            visit(if (selectorAware) treeSelectionChildren(row, spec) else treeChildren(row, spec), depth + 1)
        }
    }
    visit(nodes, 0)
    return Triple(selected, excluded, expanded)
}

private fun treeIdentity(row: Map<String, Any?>, spec: TreeEditorSpec): String? = row[spec.identityField ?: "id"]?.toString()?.takeIf(String::isNotBlank)

private fun treeChildren(row: Map<String, Any?>, spec: TreeEditorSpec): List<Map<String, Any?>> =
    (row[spec.childrenField ?: "children"] as? List<*>)?.map(JsonUtil::asStringMap).orEmpty()
