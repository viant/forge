package com.viant.forgeandroid.ui

import androidx.compose.runtime.Composable
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import com.viant.forgeandroid.runtime.ExecutionDef
import com.viant.forgeandroid.runtime.ItemDef
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.ColumnDef

private object TestContainerRendererExtension : ForgeContainerRendererExtension {
    @Composable
    override fun Render(context: ForgeContainerRendererContext) = Unit
}

class ContainerRendererRegistryTest {
    @Test
    fun `headless datasource bindings occupy no presentation space`() {
        assertTrue(isHeadlessDataBinding(ContainerDef(id = "loader", dataSourceRef = "rows", fetchData = false)))
        assertTrue(isHeadlessDataBinding(ContainerDef(id = "hidden", className = "forge-container-hidden")))
        assertFalse(isHeadlessDataBinding(ContainerDef(id = "table", dataSourceRef = "rows", table = com.viant.forgeandroid.runtime.TableDef())))
        val editableTable = ContainerDef(
            id = "editable-table",
            kind = "dashboard.editableTable",
            dataSourceRef = "rows",
            fetchData = false,
            columns = listOf(ColumnDef(key = "budgetCappingType"))
        )
        assertFalse(isHeadlessDataBinding(editableTable))
        assertTrue(isHeadlessDataBinding(editableTable.copy(className = "forge-container-hidden")))
    }
    @Test
    fun `editable controls with callbacks remain forms`() {
        assertFalse(
            shouldUseMenuList(
                listOf(
                    ItemDef(
                        id = "name",
                        type = "text",
                        on = listOf(ExecutionDef(event = "onChange", handler = "records.sync"))
                    )
                )
            )
        )
        assertTrue(
            shouldUseMenuList(
                listOf(
                    ItemDef(
                        id = "open",
                        type = "button",
                        on = listOf(ExecutionDef(event = "onClick", handler = "records.open"))
                    )
                )
            )
        )
        assertFalse(shouldUseMenuList(listOf(ItemDef(id = "category", widget = "select"))))
        assertFalse(shouldUseMenuList(listOf(ItemDef(id = "secret", widget = "password"))))
    }

    @Test
    fun `registry uses exact kind`() {
        val registry = ForgeContainerRendererRegistry.Builder()
            .register("vendor.custom-panel", TestContainerRendererExtension)
            .build()

        assertNotNull(registry.renderer("vendor.custom-panel"))
        assertNull(registry.renderer("Vendor.Custom-Panel"))
        assertEquals(setOf("vendor.custom-panel"), registry.registeredKinds)
    }

    @Test
    fun `registry rejects duplicate kind`() {
        val error = assertFailsWith<IllegalArgumentException> {
            ForgeContainerRendererRegistry.Builder()
                .register("vendor.custom-panel", TestContainerRendererExtension)
                .register("vendor.custom-panel", TestContainerRendererExtension)
        }

        assertEquals(
            "duplicate container renderer kind: vendor.custom-panel",
            error.message,
        )
    }
}
