package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class ToolbarMenuItemsTest {
    @Test fun mergesLoadedRowsWithAuthoredChildrenAndBindsOnlyAuthoredActions() {
        val menu = Json.decodeFromString<ToolbarItemDef>("""
            {"id":"options","menuItems":[{"id":"fixed","label":"Alpha 10"}],
             "menuItemsFrom":{"field":"choices.rows","on":[{"event":"onClick","handler":"fixture.open","args":["prefix"]}]}}
        """.trimIndent())
        val rows = listOf(
            mapOf("id" to "fixed", "label" to "Duplicate"),
            mapOf("id" to "z", "label" to "Zeta", "priority" to -1),
            mapOf("id" to "a", "label" to "alpha 2", "value" to "scope", "disabled" to true, "on" to "different"),
            mapOf("id" to "invalid"),
        )
        assertEquals(listOf("fixed"), menu.resolvedMenuItems(emptyMap()).map { it.id })
        val items = menu.resolvedMenuItems(mapOf("choices" to mapOf("rows" to rows)))
        assertEquals(listOf("z", "a", "fixed"), items.map { it.id })
        assertEquals("fixture.open", items[1].on.single().handler)
        assertEquals(listOf("prefix", "a", "scope"), items[1].on.single().args)
        assertEquals(true, items[1].disabled)
    }
}
