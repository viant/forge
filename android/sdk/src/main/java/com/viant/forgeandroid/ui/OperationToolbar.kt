package com.viant.forgeandroid.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

internal data class OperationMenuControl(val label: String, val invoke: (() -> Unit)?)

/** Resolve references once for this table. Unreferenced operations retain their ordinary buttons. */
internal class OperationToolbarLayout(
    spec: EditableCollectionSpec,
    val toolbar: OperationToolbarDef?,
    permission: PermissionBoundarySpec?
) {
    val primary: EditableCollectionOperationSpec?
    val grouped: List<EditableCollectionOperationSpec>
    val inline: List<EditableCollectionOperationSpec>
    val menu: ToolbarItemDef?
    val stores = buildSet {
        addAll(spec.predicateStores)
        collectPredicateStores(permission?.visibleWhen)
        permission?.dataSourceRef?.let { add(EditablePredicateStore(it, "collection")) }
        fun visit(item: ToolbarItemDef) {
            collectPredicateStores(item.visibleWhen)
            collectPredicateStores(item.hiddenWhen)
            collectPredicateStores(item.disabledWhen)
            collectPredicateStores(item.readOnlyWhen)
            item.menuItems.forEach(::visit)
        }
        toolbar?.menu?.menuItems?.forEach(::visit)
    }

    init {
        val byId = if (toolbar == null) emptyMap() else spec.operations.associateBy { it.id }
        fun EditableCollectionOperationSpec.action() = !handler.isNullOrBlank() || !dialogId.isNullOrBlank()
        primary = byId[toolbar?.primary]?.takeIf { it.action() }
        val definition = toolbar?.menu
        grouped = definition?.operations.orEmpty().mapNotNull { byId[it] }
            .filter { it.action() || it.mutation != null || spec.mutation != null }
        menu = definition?.takeIf { grouped.isNotEmpty() || it.menuItems.isNotEmpty() }?.let {
            ToolbarItemDef(label = it.label?.takeIf(String::isNotBlank) ?: "Actions", menuItems = it.menuItems)
        }
        inline = if (toolbar == null) spec.operations else {
            val used = grouped.mapTo(mutableSetOf()) { it.id }
            primary?.let { used.add(it.id) }
            spec.operations.filterNot { it.id in used }
        }
    }
}

@Composable
internal fun EditableActions(
    runtime: ForgeRuntime, window: WindowContext, source: DataSourceContext?, container: ContainerDef,
    spec: EditableCollectionSpec, layout: OperationToolbarLayout, facts: EditableOperationInputs,
    windowForm: Map<String, Any?>, selected: List<Map<String, Any?>>, permitted: Boolean, current: () -> Boolean
) {
    @Composable
    fun control(operation: EditableCollectionOperationSpec, menuOnly: Boolean): OperationMenuControl? {
        if (!facts.allows(operation.visibleWhen)) return null
        val disabled = source == null || !permitted || facts.disabled(operation, spec, selected)
        val label = if (menuOnly) layout.toolbar?.menu?.labels?.get(operation.id) ?: operation.label else operation.label
        val description = listOfNotNull(label, operation.tooltip).joinToString(". ")
        val command = (operation.mutation ?: spec.mutation).takeIf {
            layout.toolbar == null || (operation.handler.isNullOrBlank() && operation.dialogId.isNullOrBlank())
        }
        if (command != null && source != null) {
            // The confirmation, feedback and running command stay mounted when the popup closes.
            return MutationCommandButton(
                runtime, window, source, command, labelOverride = label,
                extras = mapOf("operationId" to operation.id, "selectedRows" to selected),
                externallyDisabled = disabled, accessibilityDescriptionOverride = description, menuOnly = menuOnly
            )
        }
        val scope = rememberCoroutineScope()
        var failure by remember { mutableStateOf<String?>(null) }
        val activate: () -> Unit = {
            if (source != null && !disabled && current()) {
                if (operation.prepareSelection != null) {
                    scope.launch {
                        failure = null
                        val result = runtime.preparedSelections.activate(runtime, source, spec, operation, container.permissionBoundary) {
                            scope.coroutineContext[Job]?.isActive == true
                        }
                        if (operation.prepareSelection.errorField == null) failure = result.exceptionOrNull()?.message
                    }
                } else invokeEditableOperation(runtime, source, operation, selected, layout.toolbar != null)
            }
        }
        if (!menuOnly) {
            Button(enabled = !disabled, modifier = Modifier.semantics { contentDescription = description },
                onClick = activate) { Text(label) }
        }
        failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        return if (menuOnly) OperationMenuControl(label, activate.takeUnless { disabled }) else null
    }

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        layout.primary?.let { control(it, false) }
        val menu = layout.menu
        if (source != null && menu != null) {
            val actions = mutableListOf<OperationMenuControl>()
            for (op in layout.grouped) key(op.id) { control(op, true)?.let(actions::add) }
            ToolbarActionMenu(
                runtime, source, menu, windowForm, null,
                isVisible = { item -> item.toolbarVisible { facts.allows(it) } },
                isDisabled = { item ->
                    !permitted || (item === menu && actions.isEmpty() && menu.menuItems.isEmpty()) ||
                        item.toolbarDisabled(selected.isNotEmpty()) { facts.allows(it) }
                },
                operations = actions, current = current
            )
        }
        for (op in layout.inline) key(op.id) { control(op, false) }
    }
}
