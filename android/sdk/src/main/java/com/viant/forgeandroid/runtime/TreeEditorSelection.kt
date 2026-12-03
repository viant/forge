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
                .mapNotNull { it?.toString() }.toSet()
            return TreeSelection(ids(spec.selectedSelector()), ids(spec.excludedSelector()))
        }
    }
}

private fun TreeEditorSpec.selectedSelector() = selectedField ?: "selectedIds"
private fun TreeEditorSpec.excludedSelector() = excludedField ?: "excludedIds"

internal class TreeSelectionHierarchy(rows: List<Map<String, Any?>>, spec: TreeEditorSpec) {
    private data class Node(
        val id: String,
        val parent: Int?,
        val include: Boolean,
        val exclude: Boolean,
        var end: Int,
    )

    private val nodes = mutableListOf<Node>()
    private val offsets = mutableMapOf<String, Int>()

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
                val node = Node(id, parent, include != null && evaluateDashboardCondition(include, row = row),
                    exclude != null && evaluateDashboardCondition(exclude, row = row), offset + 1)
                offsets[id] = offset
                nodes += node
                visit(treeSelectionChildren(row, spec), offset)
                node.end = nodes.size
            }
        }
        visit(rows, null)
    }

    fun states(selection: TreeSelection): Map<String, TreeSelectionState> {
        val states = mutableMapOf<String, TreeSelectionState>()
        for (node in nodes) {
            states[node.id] = state(node, node.parent?.let { states[nodes[it].id]?.effective }, selection)
        }
        for (node in nodes.asReversed()) {
            val parent = node.parent?.let { states.getValue(nodes[it].id) } ?: continue
            val state = states.getValue(node.id)
            parent.mixedInclude = parent.mixedInclude || state.mixedInclude || node.id in selection.selected
            parent.mixedExclude = parent.mixedExclude || state.mixedExclude || node.id in selection.excluded
        }
        return states
    }

    fun toggle(selection: TreeSelection, id: String, side: TreeSelectionSide, checked: Boolean): TreeSelection {
        val offset = offsets[id] ?: return selection
        fun current(index: Int): TreeSelectionState {
            val node = nodes[index]
            return state(node, node.parent?.let { current(it).effective }, selection)
        }
        val state = current(offset)
        if (!(if (side == TreeSelectionSide.Include) state.canInclude else state.canExclude)) return selection
        val selected = selection.selected.toMutableSet()
        val excluded = selection.excluded.toMutableSet()
        var mixed = false
        // The index covers hidden descendants as well as the visible rows.
        for (index in offset until nodes[offset].end) {
            val wasIncluded = selected.remove(nodes[index].id)
            val wasExcluded = excluded.remove(nodes[index].id)
            if (index != offset && (wasIncluded || wasExcluded)) mixed = true
        }
        // A direct click on a mixed row first clears both sides of its subtree.
        if (checked && !mixed) (if (side == TreeSelectionSide.Include) selected else excluded).add(id)
        return TreeSelection(selected, excluded)
    }

    private fun state(node: Node, inherited: TreeSelectionSide?, selection: TreeSelection): TreeSelectionState {
        val explicit = when (node.id) {
            in selection.excluded -> TreeSelectionSide.Exclude
            in selection.selected -> TreeSelectionSide.Include
            else -> null
        }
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
    SelectorUtil.resolve(row, spec.identityField ?: "id")?.toString()?.takeIf(String::isNotBlank)

internal fun treeSelectionChildren(row: Map<String, Any?>, spec: TreeEditorSpec): List<Map<String, Any?>> =
    (SelectorUtil.resolve(row, spec.childrenField ?: "children") as? List<*>)?.map(JsonUtil::asStringMap).orEmpty()
