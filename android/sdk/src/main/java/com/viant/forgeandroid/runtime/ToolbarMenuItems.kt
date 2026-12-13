package com.viant.forgeandroid.runtime

import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import kotlinx.serialization.Serializable

@Serializable
data class ToolbarMenuItemsSource(val field: String, val on: List<ExecutionDef> = emptyList())

internal val ToolbarItemDef.hasMenuItems: Boolean
    get() = menuItems.isNotEmpty() || menuItemsFrom != null

internal fun ToolbarItemDef.resolvedMenuItems(windowForm: Map<String, Any?>): List<ToolbarItemDef> {
    val source = menuItemsFrom ?: return menuItems
    val rows = SelectorUtil.resolve(windowForm, source.field) as? List<*> ?: emptyList<Any?>()
    val ids = menuItems.mapNotNull { it.id }.toMutableSet()
    val dynamicItems = rows.mapNotNull { input ->
        val row = input as? Map<*, *> ?: return@mapNotNull null
        val id = (row["id"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        val label = (row["label"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        if (!ids.add(id)) return@mapNotNull null
        val args = listOf(id, row["value"] as? String ?: id)
        ToolbarItemDef(id = id, label = label, icon = row["icon"] as? String, tooltip = row["tooltip"] as? String,
            disabled = row["disabled"] as? Boolean, menuPriority = (row["priority"] as? Number)?.toInt(),
            on = source.on.map { it.copy(args = it.args + args) })
    }
    val labelOrder = (Collator.getInstance() as RuleBasedCollator).apply {
        strength = Collator.PRIMARY
        setNumericCollation(true)
    }
    return (menuItems + dynamicItems).sortedWith { left, right ->
        val priorityOrder = (left.menuPriority ?: 0).compareTo(right.menuPriority ?: 0)
        if (priorityOrder != 0) priorityOrder
        else labelOrder.compare(left.label ?: left.id.orEmpty(), right.label ?: right.id.orEmpty())
    }
}
