package com.viant.forgeandroid.runtime

internal enum class TreeSelectionSide { Include, Exclude }

internal data class TreeSelectionState(
    val effective: TreeSelectionSide?,
    val canInclude: Boolean,
    val canExclude: Boolean,
    var mixedInclude: Boolean = false,
    var mixedExclude: Boolean = false,
)

internal data class TreeSelection(
    val selected: Set<String> = emptySet(),
    val excluded: Set<String> = emptySet(),
) {
    fun writeForm(form: Map<String, Any?>, spec: TreeEditorSpec): Map<String, Any?> {
        val included = SelectorUtil.setFormFile(form, spec.selectedSelector(), selected.sorted()) ?: return form
        return SelectorUtil.setFormFile(included, spec.excludedSelector(), excluded.sorted()) ?: form
    }

    companion object {
        fun readForm(form: Map<String, Any?>, spec: TreeEditorSpec): TreeSelection {
            fun ids(selector: String) = (SelectorUtil.resolve(form, selector) as? List<*>).orEmpty()
                .mapNotNull(spec::treeIdentityString).toSet()
            return TreeSelection(ids(spec.selectedSelector()), ids(spec.excludedSelector()))
        }
    }
}

private fun TreeEditorSpec.selectedSelector() = selectedField ?: "selectedIds"
private fun TreeEditorSpec.excludedSelector() = excludedField ?: "excludedIds"

// Keep authored string IDs intact; an integral JSON number and its decimal string identify the same node.
private fun TreeEditorSpec.treeIdentityString(value: Any?): String? {
    if (selectionPolicy?.disabledIdsField != null && (value is Double || value is Float)) {
        val number = (value as Number).toDouble()
        if (number.isFinite() && number % 1.0 == 0.0) return value.toString().toBigDecimal().toBigInteger().toString()
    }
    return value?.toString()
}

internal fun TreeEditorSpec.disabledTreeIds(form: Map<String, Any?>): Set<String> {
    val selector = selectionPolicy?.disabledIdsField ?: return emptySet()
    val ids = SelectorUtil.resolve(form, selector) as? List<*> ?: return emptySet()
    return ids.mapNotNullTo(mutableSetOf()) { value ->
        when (value) {
            is String, is Number -> treeIdentityString(value)?.takeIf(String::isNotBlank)
            else -> null
        }
    }
}

internal val TreeEditorSpec.usesTreeSelectionPolicy: Boolean
    get() = selectionPolicy?.disabledIdsField != null || selectionPolicy?.usesHierarchy == true || selectionPolicy?.shownActions == true || selectionPolicy?.allActions == true ||
        (lazyChildren != null && selectionPolicy != null) ||
        (selectionPolicy?.bindDraft == true && selectionPolicy.draftRows != null)

internal fun TreeEditorSpec.matchesTreeSearch(row: Map<String, Any?>, label: String, query: String): Boolean =
    query.isBlank() || label.contains(query, ignoreCase = true) || searchFields.any { field ->
        val value = SelectorUtil.resolve(row, field)
        (value is String || value is Number) && value.toString().contains(query, ignoreCase = true)
    }

internal fun TreeEditorSpec.isTreeRowInitiallyExpanded(row: Map<String, Any?>, depth: Int, defaultDepth: Int): Boolean =
    initialExpandedField?.let { SelectorUtil.resolve(row, it) == true } ?: (depth < (defaultExpandedDepth ?: defaultDepth))

internal data class TreeShownScope(val visible: Set<String>, val matching: Set<String>)

internal class TreeSelectionHierarchy(
    rows: List<Map<String, Any?>>,
    private val spec: TreeEditorSpec,
    openedBranches: Set<String>? = null,
) {
    private data class Node(
        val id: String,
        val parent: Int?,
        val include: Boolean,
        val exclude: Boolean,
        var end: Int,
        val isLeaf: Boolean,
        val group: String?,
        val branch: String?,
        val row: Map<String, Any?>?,
    )

    private val nodes = mutableListOf<Node>()
    private val offsets = mutableMapOf<String, Int>()
    private val leafPolicy = spec.selectionPolicy?.leafSelection
    private val cyclesLeaves = leafPolicy?.cycleIncludeExclude == true
    private val independent = spec.lazyChildren != null && spec.selectionPolicy?.usesHierarchy != true

    init {
        val policy = spec.selectionPolicy
        val include = policy?.includeWhen?.takeIf(::isTreeRowPredicate)
        val exclude = policy?.excludeWhen?.takeIf {
            spec.selectionMode.equals("includeExclude", true) && isTreeRowPredicate(it)
        }

        fun visit(rows: List<Map<String, Any?>>, parent: Int?) {
            for (row in rows) {
                val id = treeSelectionIdentity(row, spec) ?: continue
                if (id in offsets) continue
                val offset = nodes.size
                val childItems = treeSelectionChildItems(row, spec)
                fun field(selector: String) = SelectorUtil.resolve(row, selector)?.toString()?.takeIf(String::isNotBlank)
                val node = Node(id, parent, include != null && evaluateDashboardCondition(include, row = row),
                    exclude != null && evaluateDashboardCondition(exclude, row = row), offset + 1,
                    childItems == null, leafPolicy?.exclusiveGroupField?.let(::field),
                    leafPolicy?.exclusiveBranchField?.let(::field),
                    row.takeIf { policy?.draftRows != null || policy?.shownActions == true || policy?.allActions == true })
                offsets[id] = offset
                nodes += node
                if (openedBranches == null || id in openedBranches) {
                    visit(childItems?.map(JsonUtil::asStringMap).orEmpty(), offset)
                }
                node.end = nodes.size
            }
        }
        visit(rows, null)
    }

    fun writeForm(selection: TreeSelection, form: Map<String, Any?>): Map<String, Any?> {
        val next = selection.writeForm(form, spec)
        val binding = spec.selectionPolicy?.draftRows?.takeIf { it.field.isNotBlank() && it.projection.isNotEmpty() } ?: return next
        val retained = (SelectorUtil.resolve(form, binding.field) as? List<*>).orEmpty()
            .map(JsonUtil::asStringMap).associateBy { it["id"] }
        val projected = (selection.selected.sorted() + selection.excluded.sorted()).distinct().mapNotNull { id ->
            val row = offsets[id]?.let { nodes[it].row }
            if (row == null) retained[id]
            else mapOf("id" to id, "values" to binding.projection.associateWith { SelectorUtil.resolve(row, it) })
        }
        return SelectorUtil.setFormFile(next, binding.field, projected) ?: form
    }

    fun states(selection: TreeSelection, disabled: Set<String> = emptySet()): Map<String, TreeSelectionState> {
        if (cyclesLeaves) {
            return nodes.indices.associate { index -> nodes[index].id to cycleState(index, selection, disabled).state }
        }
        if (leafPolicy != null) {
            val active = activeBranches(selection.selected)
            return nodes.indices.associate { index -> nodes[index].id to leafState(index, selection.selected, active, disabled).state }
        }
        val states = mutableMapOf<String, TreeSelectionState>()
        for (node in nodes) {
            states[node.id] = state(node, if (independent) null else node.parent?.let { states[nodes[it].id]?.effective }, selection, disabled)
        }
        if (independent) return states
        for (node in nodes.asReversed()) {
            val parent = node.parent?.let { states.getValue(nodes[it].id) } ?: continue
            val state = states.getValue(node.id)
            parent.mixedInclude = parent.mixedInclude || state.mixedInclude || node.id in selection.selected
            parent.mixedExclude = parent.mixedExclude || state.mixedExclude || node.id in selection.excluded
        }
        return states
    }

    fun toggle(selection: TreeSelection, id: String, side: TreeSelectionSide, checked: Boolean, disabled: Set<String> = emptySet()): TreeSelection {
        if (id in disabled) return selection
        val offset = offsets[id] ?: return selection
        if (cyclesLeaves) {
            val edit = cycleState(offset, selection, disabled)
            if (side != TreeSelectionSide.Include || !edit.state.canInclude) return selection
            val selected = selection.selected.toMutableSet()
            val excluded = selection.excluded.toMutableSet()
            for (leaf in edit.leaves) {
                selected.remove(leaf.id)
                excluded.remove(leaf.id)
                if (edit.next == TreeSelectionSide.Include && leaf.include) selected.add(leaf.id)
                if (edit.next == TreeSelectionSide.Exclude && leaf.exclude) excluded.add(leaf.id)
            }
            return TreeSelection(selected, excluded)
        }
        if (leafPolicy != null) {
            if (side != TreeSelectionSide.Include) return selection
            val result = leafState(offset, selection.selected, activeBranches(selection.selected), disabled)
            if (!result.state.canInclude) return selection
            val selected = if (checked && !result.fullySelected) selection.selected + result.leaves
                else (selection.selected - result.leaves).let {
                    if (result.state.effective == TreeSelectionSide.Include) it - id else it
                }
            return TreeSelection(selected, selection.excluded.intersect(disabled))
        }
        fun current(index: Int): TreeSelectionState {
            val node = nodes[index]
            return state(node, if (independent) null else node.parent?.let { current(it).effective }, selection, disabled)
        }
        val state = current(offset)
        if (!(if (side == TreeSelectionSide.Include) state.canInclude else state.canExclude)) return selection
        val selected = selection.selected.toMutableSet()
        val excluded = selection.excluded.toMutableSet()
        var mixed = false
        // The index covers hidden descendants as well as the visible rows.
        for (index in offset until (if (independent) offset + 1 else nodes[offset].end)) {
            if (nodes[index].id in disabled) {
                if (index != offset && (nodes[index].id in selected || nodes[index].id in excluded)) mixed = true
                continue
            }
            val wasIncluded = selected.remove(nodes[index].id)
            val wasExcluded = excluded.remove(nodes[index].id)
            if (index != offset && (wasIncluded || wasExcluded)) mixed = true
        }
        // A direct click on a mixed row first clears both sides of its subtree.
        if (checked && !mixed) {
            (if (side == TreeSelectionSide.Include) selected else excluded).add(id)
            if (spec.selectionPolicy?.inheritSelection == true && spec.selectionPolicy.storeOppositeChildren == true) {
                for (index in offset + 1 until nodes[offset].end) {
                    val child = nodes[index]
                    if (child.id in disabled) continue
                    if (side == TreeSelectionSide.Include && !child.include && child.exclude) excluded.add(child.id)
                    if (side == TreeSelectionSide.Exclude && child.include && !child.exclude) selected.add(child.id)
                }
            }
        }
        return TreeSelection(selected, excluded)
    }

    fun shownScope(search: String): TreeShownScope {
        val query = search.trim()
        if (query.isEmpty()) return TreeShownScope(offsets.keys, offsets.keys)
        val matching = mutableSetOf<String>()
        val visible = mutableSetOf<String>()
        var visibleUntil = 0
        for ((index, node) in nodes.withIndex()) {
            val row = node.row
            if (row != null) {
                val label = SelectorUtil.resolve(row, spec.labelField ?: "name")?.toString() ?: node.id
                if (spec.matchesTreeSearch(row, label, query)) {
                    matching += node.id
                    visible += node.id
                    if (spec.lazyChildren != null) visibleUntil = maxOf(visibleUntil, node.end)
                }
            }
            if (index < visibleUntil) visible += node.id
        }
        for (node in nodes.asReversed()) {
            if (node.id in visible) node.parent?.let { visible += nodes[it].id }
        }
        return TreeShownScope(visible, matching)
    }

    fun canSelectShown(scope: TreeShownScope, disabled: Set<String> = emptySet()): Boolean = scope.matching.any { id ->
        id !in disabled && (offsets[id]?.let { nodes[it].include || nodes[it].exclude } == true)
    }

    fun canChoose(id: String, side: TreeSelectionSide): Boolean = offsets[id]?.let {
        if (side == TreeSelectionSide.Include) nodes[it].include else nodes[it].exclude
    } ?: false

    fun setAll(selection: TreeSelection, scope: TreeShownScope, side: TreeSelectionSide?, disabled: Set<String> = emptySet()): TreeSelection {
        if (leafPolicy != null && !cyclesLeaves) return selection
        if (side == null) return TreeSelection(selection.selected.intersect(disabled), selection.excluded.intersect(disabled))
        val ids = (if (side == TreeSelectionSide.Include) selection.selected else selection.excluded).toMutableSet()
        var index = 0
        while (index < nodes.size) {
            val node = nodes[index]
            if ((!cyclesLeaves || node.isLeaf) && node.id !in disabled && node.id in scope.matching &&
                (if (side == TreeSelectionSide.Include) node.include else node.exclude)) {
                ids.add(node.id)
                for (child in index + 1 until node.end) {
                    val id = nodes[child].id
                    if (id !in disabled && id in scope.visible) ids.remove(id)
                }
                index = node.end
            } else {
                index++
            }
        }
        return if (side == TreeSelectionSide.Include) TreeSelection(ids, selection.excluded.intersect(disabled))
            else TreeSelection(selection.selected.intersect(disabled), ids)
    }

    fun editShown(selection: TreeSelection, scope: TreeShownScope, select: Boolean, disabled: Set<String> = emptySet()): TreeSelection {
        if (leafPolicy != null) return selection
        if (!select) {
            val editable = scope.visible - disabled
            return TreeSelection(selection.selected - editable, selection.excluded - editable)
        }
        val selected = selection.selected.toMutableSet()
        val excluded = selection.excluded.toMutableSet()
        val inherited = if (spec.selectionPolicy?.inheritSelection == true) states(selection, disabled) else null
        var index = 0
        while (index < nodes.size) {
            val node = nodes[index]
            if (node.id in disabled || node.id !in scope.matching || (!node.include && !node.exclude)) {
                index++
                continue
            }
            val end = if (independent) index + 1 else node.end
            val include = node.include
            val state = inherited?.get(node.id)
            if (inherited == null || (if (include) state?.canInclude else state?.canExclude) == true) {
                selected.remove(node.id)
                excluded.remove(node.id)
                (if (include) selected else excluded).add(node.id)
                for (childIndex in index + 1 until end) {
                    val child = nodes[childIndex]
                    if (child.id in disabled || child.id !in scope.visible) continue
                    selected.remove(child.id)
                    excluded.remove(child.id)
                    if (child.id in scope.matching) {
                        if (include && !child.include && child.exclude) excluded.add(child.id)
                        if (!include && child.include && !child.exclude) selected.add(child.id)
                    }
                }
            }
            index = end
        }
        return TreeSelection(selected, excluded)
    }

    private data class CycleState(val state: TreeSelectionState, val leaves: List<Node>, val next: TreeSelectionSide?)

    private fun cycleState(index: Int, selection: TreeSelection, disabled: Set<String>): CycleState {
        val node = nodes[index]
        val leaves = nodes.subList(index, node.end).filter { it.isLeaf && (it.include || it.exclude) && it.id !in disabled }
        val included = leaves.count { it.id in selection.selected }
        val excluded = leaves.count { it.id in selection.excluded }
        val effective = when {
            node.isLeaf && node.id in disabled -> when (node.id) {
                in selection.excluded -> TreeSelectionSide.Exclude
                in selection.selected -> TreeSelectionSide.Include
                else -> null
            }
            leaves.isNotEmpty() && included == leaves.size && excluded == 0 -> TreeSelectionSide.Include
            leaves.isNotEmpty() && excluded == leaves.size && included == 0 -> TreeSelectionSide.Exclude
            else -> null
        }
        val partial = effective == null && (included > 0 || excluded > 0)
        val canInclude = node.include && leaves.any { it.include }
        val canExclude = node.exclude && leaves.any { it.exclude }
        val next = when {
            effective == null && !partial -> if (canInclude) TreeSelectionSide.Include else TreeSelectionSide.Exclude
            effective == TreeSelectionSide.Include && canExclude -> TreeSelectionSide.Exclude
            else -> null
        }
        return CycleState(TreeSelectionState(effective, node.id !in disabled && (canInclude || canExclude), false,
            mixedInclude = partial), leaves, next)
    }

    private data class LeafState(val state: TreeSelectionState, val leaves: Set<String>, val fullySelected: Boolean)

    private fun activeBranches(selected: Set<String>): Map<String, Set<String>> {
        val result = mutableMapOf<String, MutableSet<String>>()
        for (id in selected) {
            val node = offsets[id]?.let(nodes::get) ?: continue
            if (!node.isLeaf || !node.include || node.group == null || node.branch == null) continue
            result.getOrPut(node.group) { mutableSetOf() }.add(node.branch)
        }
        return result
    }

    private fun leafState(index: Int, selected: Set<String>, active: Map<String, Set<String>>, disabled: Set<String>): LeafState {
        val node = nodes[index]
        val checked = node.isLeaf && node.id in selected
        var selectedCount = 0
        var compatible = true
        val groups = mutableMapOf<String, String>()
        val leaves = mutableSetOf<String>()
        for (offset in index until node.end) {
            val leaf = nodes[offset]
            if (!leaf.isLeaf || !leaf.include || leaf.id in disabled) continue
            if (leaf.id in selected) selectedCount++
            val branches = active[leaf.group]
            if (branches != null && (branches.size != 1 || leaf.branch !in branches)) continue
            if (leaf.group != null && leaf.branch != null) {
                val previous = groups.put(leaf.group, leaf.branch)
                if (previous != null && previous != leaf.branch) compatible = false
            }
            leaves.add(leaf.id)
        }
        return LeafState(TreeSelectionState(if (checked) TreeSelectionSide.Include else null,
            node.id !in disabled && node.include && ((compatible && leaves.isNotEmpty()) || checked), false,
            mixedInclude = !node.isLeaf && selectedCount > 0), leaves, selectedCount > 0 && selectedCount == leaves.size)
    }

    private fun state(node: Node, inherited: TreeSelectionSide?, selection: TreeSelection, disabled: Set<String>): TreeSelectionState {
        val explicit = when (node.id) {
            in selection.excluded -> TreeSelectionSide.Exclude
            in selection.selected -> TreeSelectionSide.Include
            else -> null
        }
        if (node.id in disabled) return TreeSelectionState(explicit, false, false)
        val forced = when {
            inherited == TreeSelectionSide.Include && !node.include && node.exclude -> TreeSelectionSide.Exclude
            inherited == TreeSelectionSide.Exclude && node.include && !node.exclude -> TreeSelectionSide.Include
            else -> null
        }
        val effective = forced ?: if (inherited == TreeSelectionSide.Exclude) inherited else explicit ?: inherited
        return TreeSelectionState(effective, node.include && inherited == null,
            node.exclude && forced == null && inherited != TreeSelectionSide.Exclude)
    }
}

private fun isTreeRowPredicate(condition: DashboardConditionDef): Boolean {
    if (condition.dataSourceRef != null) return false
    val children = condition.all + condition.any + listOfNotNull(condition.not)
    return if (children.isEmpty()) condition.source.equals("row", true) else children.all(::isTreeRowPredicate)
}

internal fun treeSelectionIdentity(row: Map<String, Any?>, spec: TreeEditorSpec): String? =
    spec.treeIdentityString(SelectorUtil.resolve(row, spec.identityField ?: "id"))?.takeIf(String::isNotBlank)

internal fun treeSelectionChildren(row: Map<String, Any?>, spec: TreeEditorSpec): List<Map<String, Any?>> =
    treeSelectionChildItems(row, spec)?.map(JsonUtil::asStringMap).orEmpty()

private fun treeSelectionChildItems(row: Map<String, Any?>, spec: TreeEditorSpec): List<*>? =
    SelectorUtil.resolve(row, spec.childrenField ?: "children") as? List<*>
