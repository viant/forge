package com.viant.forgeandroid.ui

import com.viant.forgeandroid.runtime.ColumnDef
import com.viant.forgeandroid.runtime.LinkDef
import com.viant.forgeandroid.runtime.TableDef
import com.viant.forgeandroid.runtime.ToolbarDef
import com.viant.forgeandroid.runtime.ToolbarItemDef
import com.viant.forgeandroid.runtime.ExecutionDef
import com.viant.forgeandroid.runtime.FilterFieldDef
import com.viant.forgeandroid.runtime.FilterSetDef
import com.viant.forgeandroid.runtime.SelectionState
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TableRendererTest {
    @Test
    fun listBadgesRespectVisibilityAndParticipateInTheVisibleCellSearch() {
        val column = com.viant.forgeandroid.runtime.JsonUtil.json.decodeFromString<ColumnDef>(
            """{"id":"name","badges":[
                {"field":"details.labels","each":true},
                {"field":"details.labels","each":true,"equals":"Priority","valueMap":{"Priority":"Approved"},
                 "visibleWhen":{"source":"authorization","field":"principal.roles","contains":"ROLE_APPROVER"}},
                {"field":"details.labels","label":"Existing scalar badge"}
            ]}""",
        )
        val row = mapOf("name" to "Deal", "details" to mapOf("labels" to listOf(" Priority ", "Priority", "", 15, "Seasonal")))
        val allowed: TableBadgeCondition = { condition, record ->
            com.viant.forgeandroid.runtime.evaluateDashboardCondition(condition,
                authorization = mapOf("principal" to mapOf("roles" to listOf("ROLE_APPROVER"))), row = record)
        }
        assertEquals(listOf("Priority", "Priority", "Seasonal"), tableListBadgeLabels(column, row) { _, _ -> false })
        assertEquals(listOf("Priority", "Priority", "Seasonal", "Approved"), tableListBadgeLabels(column, row, allowed))
        assertTrue(tableListBadgeLabels(column, mapOf("details" to mapOf("labels" to "Seasonal")), allowed).isEmpty())
        val rows = sortedTableRows(listOf(row), null, true)
        val table = TableDef(columns = listOf(column))
        val hidden = visibleTableSearchIndex(rows, table, emptyList())
        val visible = visibleTableSearchIndex(rows, table, emptyList(), allowed)
        assertEquals(emptyList(), applyTableQuickSearch(rows, "Search", "Deal Approved", false, hidden))
        assertEquals(rows, applyTableQuickSearch(rows, "Search", "Deal Seasonal Approved", false, visible))
    }

    @Test
    fun `visible quick search uses ordered terms in formatted cells and always includes declared identities`() {
        val rows = sortedTableRows(listOf(
            mapOf("id" to 17, "name" to "Red summer blue", "state" to 1, "description" to "private description"),
            mapOf("id" to 52, "name" to "Blue red", "state" to 2),
            mapOf("id" to 71, "name" to "Red", "state" to 3)
        ), null, true)
        val table = TableDef(columns = listOf(ColumnDef(id = "name"), ColumnDef(id = "state", valueMap = mapOf("1" to JsonPrimitive("Floor price"), "3" to JsonPrimitive("Blue")))))
        val index = visibleTableSearchIndex(rows, table, listOf("id"))
        fun matched(query: String) = applyTableQuickSearch(rows, "Search", query, false, index).map { it.row["id"] }
        assertEquals(listOf(17), matched("red blue"))
        assertEquals(listOf(52), matched("blue red"))
        assertEquals(listOf(17), matched("floor price"))
        assertEquals(listOf(17), matched("17"))
        assertEquals(emptyList(), matched("private description"))
    }

    @Test
    fun `authored remote search keeps producer rows and allows clearing after empty results`() {
        val rows = sortedTableRows(listOf(mapOf("id" to 1, "description" to "matching details")), null, true)
        assertEquals(rows, applyTableQuickSearch(rows, "Search", "matching", authoredRemoteSearch = true))
        assertEquals(emptyList(), applyTableQuickSearch(rows, "Search", "matching", authoredRemoteSearch = false))
        assertTrue(tableToolbarVisible(showMetadataEmptyState = true, authoredRemoteSearch = true))
        assertFalse(tableToolbarVisible(showMetadataEmptyState = true, authoredRemoteSearch = false))
    }

    @Test
    fun `compact table freezes explicit and sticky left columns`() {
        assertTrue(compactColumnFrozen(ColumnDef(id = "id", frozen = true)))
        assertTrue(compactColumnFrozen(ColumnDef(id = "name", sticky = "left")))
        assertFalse(compactColumnFrozen(ColumnDef(id = "status", sticky = "right")))
    }

    @Test
    fun `link metadata is sufficient without redundant link column type`() {
        val target = resolveColumnLinkTargetFromContext(
            column = ColumnDef(
                id = "name",
                link = LinkDef(kind = "window", windowKey = "detail")
            ),
            context = LinkResolutionContext(value = "Open detail")
        )

        assertEquals("detail", assertIs<WindowLinkTarget>(target).windowKey)
    }

    @Test
    fun `resolveColumnLinkTargetFromContext builds window target from row metadata`() {
        val column = ColumnDef(
            id = "adOrderName",
            type = "link",
            link = LinkDef(
                kind = "window",
                windowKey = "order",
                windowTitleSource = "row",
                windowTitleTemplate = "{{adOrderName}} ({{adOrderId}})",
                parameters = mapOf(
                    "AdOrderId" to buildJsonObject {
                        put("source", "row")
                        put("selector", "adOrderId")
                        put("wrap", "array")
                    }
                )
            )
        )

        val target = resolveColumnLinkTargetFromContext(
            column = column,
            context = LinkResolutionContext(
                row = mapOf(
                    "adOrderId" to 2660900,
                    "adOrderName" to "OLV_BAU_AUS"
                ),
                value = "OLV_BAU_AUS"
            )
        )

        val window = assertIs<WindowLinkTarget>(target)
        assertEquals("order", window.windowKey)
        assertEquals("OLV_BAU_AUS (2660900)", window.title)
        assertEquals(listOf(2660900), window.parameters["AdOrderId"])
    }

    @Test
    fun `resolveLinkWindowTitleFromContext renders metrics template without row inference`() {
        val title = resolveLinkWindowTitleFromContext(
            link = LinkDef(
                windowKey = "order",
                windowTitleSource = "metrics",
                windowTitleTemplate = "{{adOrderName}} ({{adOrderId}})"
            ),
            context = LinkResolutionContext(
                metrics = mapOf(
                    "adOrderId" to 2660900,
                    "adOrderName" to "OLV_BAU_AUS"
                )
            ),
            fallbackTitle = "Order"
        )

        assertEquals("OLV_BAU_AUS (2660900)", title)
    }

    @Test
    fun `resolveLinkWindowTitleFromContext uses display strings for arrays maps and numbers`() {
        val title = resolveLinkWindowTitleFromContext(
            link = LinkDef(
                windowKey = "order",
                windowTitleSource = "metrics",
                windowTitleTemplate = "{{names}} · {{score}} · {{details}}"
            ),
            context = LinkResolutionContext(
                metrics = mapOf(
                    "names" to listOf("Alpha", "Beta"),
                    "score" to 42.0,
                    "details" to mapOf("rank" to 2, "status" to "Ready")
                )
            ),
            fallbackTitle = "Order"
        )

        assertEquals("Alpha, Beta · 42 · rank: 2, status: Ready", title)
    }

    @Test
    fun `resolveColumnLinkTargetFromContext uses display string fallback title`() {
        val column = ColumnDef(
            id = "segments",
            label = "Segments",
            type = "link",
            link = LinkDef(kind = "window", windowKey = "segment")
        )

        val target = resolveColumnLinkTargetFromContext(
            column = column,
            context = LinkResolutionContext(value = listOf("CTV", "Audio"))
        )

        val window = assertIs<WindowLinkTarget>(target)
        assertEquals("CTV, Audio", window.title)
    }

    @Test
    fun `resolveColumnLinkTargetFromContext rejects window links without a key`() {
        val column = ColumnDef(
            id = "broken",
            type = "link",
            link = LinkDef(kind = "window")
        )

        val target = resolveColumnLinkTargetFromContext(
            column = column,
            context = LinkResolutionContext(
                row = mapOf("broken" to "Open"),
                value = "Open"
            )
        )

        assertNull(target)
    }

    @Test
    fun `sortedTableRows sorts numbers and preserves original row index`() {
        val rows = listOf(
            mapOf("name" to "Charlie", "rank" to 3),
            mapOf("name" to "alpha", "rank" to 1),
            mapOf("name" to "Bravo", "rank" to 2)
        )

        val sorted = sortedTableRows(rows, "rank", ascending = true)

        assertEquals(listOf(1, 2, 0), sorted.map { it.originalIndex })
        assertEquals(listOf(1, 2, 3), sorted.map { it.row["rank"] })
    }

    @Test
    fun `sortedTableRows sorts strings case insensitively and handles nulls`() {
        val rows = listOf(
            mapOf("name" to "delta"),
            mapOf("name" to null),
            mapOf("name" to "Alpha"),
            mapOf("name" to "bravo")
        )

        val ascending = sortedTableRows(rows, "name", ascending = true)
        val descending = sortedTableRows(rows, "name", ascending = false)

        assertEquals(listOf(1, 2, 3, 0), ascending.map { it.originalIndex })
        assertEquals(listOf(0, 3, 2, 1), descending.map { it.originalIndex })
    }

    @Test
    fun `tableRowAccessibilityLabel summarizes visible columns`() {
        val table = TableDef(
            columns = listOf(
                ColumnDef(id = "name", label = "Name"),
                ColumnDef(id = "rank", label = "Rank"),
                ColumnDef(id = "status", label = "Status", emptyText = "Unknown"),
                ColumnDef(id = "open", type = "button", label = "Open")
            )
        )

        val label = tableRowAccessibilityLabel(
            table = table,
            row = mapOf("name" to "Alpha", "rank" to 2, "status" to null)
        )

        assertEquals("Name Alpha, Rank 2, Status Unknown", label)
    }

    @Test
    fun `tableRowAccessibilityLabel respects custom limit`() {
        val table = TableDef(
            columns = listOf(
                ColumnDef(id = "name", label = "Name"),
                ColumnDef(id = "rank", label = "Rank"),
                ColumnDef(id = "status", label = "Status")
            )
        )

        val label = tableRowAccessibilityLabel(
            table = table,
            row = mapOf("name" to "Alpha", "rank" to 2, "status" to "Ready"),
            limit = 2
        )

        assertEquals("Name Alpha, Rank 2", label)
    }

    @Test
    fun `tableRefreshControlVisible only allows runtime datasource rows`() {
        assertEquals(true, tableRefreshControlVisible("orders", usesProvidedRows = false))
        assertEquals(false, tableRefreshControlVisible("orders", usesProvidedRows = true))
        assertEquals(false, tableRefreshControlVisible("  ", usesProvidedRows = false))
    }

    @Test
    fun `tableRefreshFeedback uses datasource control state`() {
        assertEquals(
            TableRefreshFeedback(busy = true, message = null),
            tableRefreshFeedback(loading = true, error = null)
        )
        assertEquals(
            TableRefreshFeedback(busy = false, message = "Timeout"),
            tableRefreshFeedback(loading = false, error = "  Timeout  ")
        )
        assertEquals(
            TableRefreshFeedback(busy = false, message = null),
            tableRefreshFeedback(loading = false, error = "  ")
        )
    }

    @Test
    fun `table row selection recognizes single and multi selection`() {
        val row = mapOf<String, Any?>("adOrderId" to 2672373)

        assertEquals(true, tableRowIsSelected(SelectionState(selected = row), row, 4))
        assertEquals(true, tableRowIsSelected(SelectionState(selection = listOf(row)), row, 4))
        assertEquals(true, tableRowIsSelected(SelectionState(rowIndex = 4), row, 4))
        assertEquals(false, tableRowIsSelected(SelectionState(), row, 4))
    }

    @Test
    fun `toolbar omits declarative pagination placeholders without click actions`() {
        val toolbar = ToolbarDef(
            items = listOf(
                ToolbarItemDef(id = "pagination"),
                ToolbarItemDef(
                    id = "export",
                    label = "Export",
                    on = listOf(ExecutionDef(event = "onClick", handler = "report.export"))
                )
            )
        )

        assertEquals(listOf("export"), actionableToolbarItems(toolbar).map { it.id })
    }

    @Test
    fun `quick search honors toolbar display field before datasource fallback`() {
        val item = ToolbarItemDef(
            id = "nameSearch",
            type = "quickSearch",
            properties = mapOf("field" to JsonPrimitive("contactName"))
        )
        val filterSet = FilterSetDef(
            defaultField = "Name",
            template = listOf(FilterFieldDef(id = "Name", field = "rawName"))
        )

        assertTrue(toolbarItemIsQuickSearch(item))
        assertEquals("contactName", toolbarQuickSearchField(item, filterSet))
    }

    @Test
    fun `quick search falls back to filter template field`() {
        val item = ToolbarItemDef(id = "quickFilter")
        val filterSet = FilterSetDef(template = listOf(FilterFieldDef(id = "Name", field = "groupName")))

        assertEquals("groupName", toolbarQuickSearchField(item, filterSet))
    }

    @Test
    fun `toolbar select preserves authored binding and numeric options`() {
        val item = Json { ignoreUnknownKeys = true }.decodeFromString(
            ToolbarItemDef.serializer(),
            """{"id":"exchange","type":"select","field":"publisherId","scope":"windowForm","value":8,"options":[{"value":8,"label":"Xandr"},{"value":45,"label":"Google Ad Exchange"}]}"""
        )

        assertEquals("publisherId", item.field)
        assertEquals("windowForm", item.scope)
        assertEquals(2, item.options.size)
        assertTrue(toolbarValuesEquivalent(item.options.first().rawValue?.toString(), 8))
        assertTrue(toolbarValuesEquivalent("45", 45L))
        assertFalse(toolbarValuesEquivalent("45", 8))
    }

    @Test
    fun `toolbar item preserves declarative visibility and disabled state`() {
        val item = Json { ignoreUnknownKeys = true }.decodeFromString(
            ToolbarItemDef.serializer(),
            """{"id":"edit","enabled":true,"disabled":false,"visibleWhen":{"source":"authorization","field":"principal.features","contains":"EDIT"},"disabledWhen":{"source":"authorization","field":"resource.capabilities.write","notEquals":true}}"""
        )

        assertEquals(true, item.enabled)
        assertEquals(false, item.disabled)
        assertEquals("authorization", item.visibleWhen?.source)
        assertEquals("authorization", item.disabledWhen?.source)
    }

    @Test
    fun `declarative refresh is actionable and icon label preference survives`() {
        val refresh = Json { ignoreUnknownKeys = true }.decodeFromString(
            ToolbarItemDef.serializer(),
            """{"id":"refresh","label":"Refresh","icon":"refresh","hideLabel":true}"""
        )

        assertTrue(toolbarItemIsAction(refresh))
        assertEquals(true, refresh.hideLabel)
    }

    @Test
    fun `toolbar selector binding falls back through field dataField and id`() {
        assertEquals("field", toolbarBindingField(ToolbarItemDef(id = "id", dataField = "data", field = "field")))
        assertEquals("data", toolbarBindingField(ToolbarItemDef(id = "id", dataField = "data")))
        assertEquals("id", toolbarBindingField(ToolbarItemDef(id = "id")))
    }

    @Test
    fun `table csv exports visible values with standard escaping`() {
        val csv = buildTableCsv(
            columns = listOf(ColumnDef(id = "name", label = "Name"), ColumnDef(id = "details", label = "Details")),
            rows = listOf(
                mapOf("name" to "Alpha, Inc.", "details" to "Said \"hello\""),
                mapOf("name" to "Beta", "details" to "line one\nline two")
            )
        )

        assertEquals(
            "Name,Details\r\n\"Alpha, Inc.\",\"Said \"\"hello\"\"\"\r\nBeta,\"line one\nline two\"",
            csv
        )
    }

    @Test
    fun `toolbar filter drafts preserve authored scalar and collection types`() {
        assertEquals(listOf(8L, 45L), parseFilterDraft("8, 45", "int[]"))
        assertEquals(12L, parseFilterDraft("12", "int"))
        assertEquals(2.5, parseFilterDraft("2.5", "double"))
        assertEquals(true, parseFilterDraft("true", "boolean"))
        assertEquals(listOf("active", "paused"), parseFilterDraft("active, paused", "string[]"))
    }

    @Test
    fun `projected display values drive sorting without mutating source rows`() {
        val rows = listOf(
            mapOf<String, Any?>("id" to 1, "principal" to null, "groupName" to "Zulu"),
            mapOf<String, Any?>("id" to 2, "principal" to "Raw", "groupName" to "Alpha")
        )
        val sorted = sortedTableRows(
            rows,
            sortColumnId = "principal",
            ascending = true,
            projectedValues = mapOf(0 to mapOf("principal" to "Zulu"), 1 to mapOf("principal" to "Alpha"))
        )

        assertEquals(listOf(2, 1), sorted.map { it.row["id"] })
        assertEquals(null, sorted.last().row["principal"])
        assertEquals("Zulu", sorted.last().displayRow["principal"])
    }

    @Test
    fun `client table filters use authored operators typed values and display projections`() {
        val rows = listOf(
            IndexedTableRow(0, mapOf("id" to 1, "contactName" to null), mapOf("id" to 1, "contactName" to "Alpha Group", "status" to 2)),
            IndexedTableRow(1, mapOf("id" to 2, "contactName" to "Beta User"), mapOf("id" to 2, "contactName" to "Beta User", "status" to 3))
        )
        val filterSet = FilterSetDef(template = listOf(
            FilterFieldDef(id = "Principal", field = "contactName", operator = "contains"),
            FilterFieldDef(id = "Status", field = "status", operator = "in", type = "int[]")
        ))

        val filtered = applyClientTableFilters(rows, filterSet, mapOf("Principal" to "group", "Status" to listOf(2)))

        assertEquals(listOf(1), filtered.map { it.row["id"] })
        assertEquals("Alpha Group", resolveTableField(rows.first().displayRow, "CONTACTNAME"))
        assertFalse(shouldFetchAfterToolbarSelection("windowForm"))
        assertTrue(shouldFetchAfterToolbarSelection("form"))
    }
}
