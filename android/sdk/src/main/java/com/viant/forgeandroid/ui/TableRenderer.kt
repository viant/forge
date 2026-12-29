package com.viant.forgeandroid.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.ColumnDef
import com.viant.forgeandroid.runtime.ClientFilterRuntime
import com.viant.forgeandroid.runtime.DataSourceContext
import com.viant.forgeandroid.runtime.DashboardConditionDef
import com.viant.forgeandroid.runtime.evaluateDashboardCondition
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.allowsDashboardCondition
import com.viant.forgeandroid.runtime.evaluateDashboardCondition
import com.viant.forgeandroid.runtime.SelectionState
import com.viant.forgeandroid.runtime.SelectorUtil
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import com.viant.forgeandroid.runtime.TableDef
import com.viant.forgeandroid.runtime.TableCellBadgeDef
import com.viant.forgeandroid.runtime.TableEmptyStateDef
import com.viant.forgeandroid.runtime.formatDashboardValue
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import com.viant.forgeandroid.runtime.TableValueColumn
import com.viant.forgeandroid.runtime.TableValueFailure

private val wideCellMinimum = 128.dp

@Composable
fun TableRenderer(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    table: TableDef,
    rowsOverride: List<Map<String, Any?>>? = null,
    selectionModeOverride: String? = null
) {
    // Standalone tables own their initial load. Container-bound tables already have a load owner.
    LaunchedEffect(context.input, rowsOverride == null) {
        if (rowsOverride == null) context.fetchCollectionAutomatically()
    }
    BoundTableRenderer(runtime, context, table, rowsOverride, selectionModeOverride)
}

@Composable
internal fun BoundTableRenderer(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    table: TableDef,
    rowsOverride: List<Map<String, Any?>>? = null,
    selectionModeOverride: String? = null,
    linkCurrent: () -> Boolean = { true }
) {
    val datasourceRows by context.collection.flow.collectAsState(initial = emptyList())
    val rows = rowsOverride ?: datasourceRows
    val form by context.form.flow.collectAsState(initial = context.form.peek())
    val selection by context.selection.flow.collectAsState(initial = context.selection.peek())
    val control by context.control.flow.collectAsState(initial = context.control.peek())
    val metrics by context.metrics.flow.collectAsState(initial = emptyMap())
    val windowForm by context.window.windowFormSignal().flow.collectAsState(initial = context.window.peekWindowForm())
    val input by context.input.flow.collectAsState(initial = com.viant.forgeandroid.runtime.InputState())
    val coroutineScope = rememberCoroutineScope()
    val openLink = tableLinkAction(runtime, context.window) {
        linkCurrent() && (rowsOverride != null || context.collection.peek() === datasourceRows) &&
            context.input.peek() == input && context.form.peek() == form && context.metrics.peek() == metrics &&
            context.window.peekWindowForm() == windowForm
    }
    var hiddenColumnKeys by remember(table.columns) { mutableStateOf<Set<String>>(emptySet()) }
    val effectiveTable = table.copy(columns = table.columns.filterNot { column ->
        tableColumnKey(column)?.let(hiddenColumnKeys::contains) == true
    })
    var sortColumnId by remember(table.columns) { mutableStateOf<String?>(null) }
    var sortAscending by remember(table.columns) { mutableStateOf(true) }
    val quickSearchItem = table.toolbar?.items?.firstOrNull(::toolbarItemIsQuickSearch)
    val clientFilter = context.dataSource.filterMode.equals("client", true)
    val authoredRemoteSearch = !clientFilter && quickSearchItem?.on?.any { it.event == "onChange" } == true
    val quickSearchField = quickSearchItem?.let { toolbarQuickSearchField(it, quickFilterSetForTable(context)) }
    val quickSearchQuery = quickSearchField?.let { input.filter[it]?.toString()?.trim() }.orEmpty()
    val displayColumns = remember(table.columns) { tableDisplayColumns(table.columns) }
    val projectedDisplayValues = if (displayColumns.isEmpty() || rows.isEmpty()) emptyMap() else {
        val metadata by context.window.metadata.flow.collectAsState()
        // A new owner or input immediately retires old values, even during a suspended invocation.
        val projection = remember(context.input, metadata, displayColumns, rows, windowForm, form, selection, input, metrics, control) {
            mutableStateOf<Map<Int, Map<String, Any?>>>(emptyMap())
        }
        LaunchedEffect(projection) {
            try {
                projection.value = runtime.tableDisplayValues(context, displayColumns, rows)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: TableValueFailure) {
                projection.value = failure.values
                println("Forge table onValue failed in ${failure.failedColumns.size} column(s)")
            } catch (error: Exception) {
                println("Forge table onValue failed: ${error.javaClass.simpleName}")
            }
        }
        projection.value
    }
    val visibleSearch = clientFilter && quickSearchItem?.properties?.get("searchVisibleColumns") == JsonPrimitive(true)
    val hasBadgeConditions = remember(effectiveTable.columns) {
        effectiveTable.columns.any { column -> column.listBadges.any { it.visibleWhen != null } }
    }
    val badgeAuthorization = if (hasBadgeConditions) {
        val metadata by context.window.metadata.flow.collectAsState(initial = context.window.metadata.peek())
        remember(metadata?.authorizationSnapshot) {
            metadata?.authorizationSnapshot.orEmpty().mapValues { JsonUtil.elementToAny(it.value) }
        }
    } else emptyMap()
    val badgeInputs = if (hasBadgeConditions) {
        listOf(badgeAuthorization, input, selection, windowForm, form, metrics, datasourceRows)
    } else emptyList()
    val allowsBadge = remember(badgeInputs) {
        val inputValues = mapOf("filter" to input.filter, "parameters" to input.parameters, "page" to input.page)
        val selectionValues = mapOf("selected" to selection.selected, "selection" to selection.selection, "rowIndex" to selection.rowIndex)
        val predicate: TableBadgeCondition = { condition, row ->
            evaluateDashboardCondition(condition, metrics = metrics, filters = input.filter, form = form,
                windowForm = windowForm, collection = datasourceRows, input = inputValues,
                selectionValues = selectionValues, authorization = badgeAuthorization, row = row)
        }
        predicate
    }
    val baseSortedRows = remember(rows, sortColumnId, sortAscending, projectedDisplayValues) {
        sortedTableRows(rows, sortColumnId, sortAscending, projectedDisplayValues)
    }
    val clientSortedRows = if (clientFilter) {
        val filters = if (visibleSearch && quickSearchField != null) input.filter - quickSearchField else input.filter
        applyClientTableFilters(baseSortedRows, quickFilterSetForTable(context), filters)
    } else baseSortedRows
    val alwaysSearchFields = (quickSearchItem?.properties?.get("alwaysSearchFields") as? JsonArray)
        ?.mapNotNull { (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content }.orEmpty()
    val searchIndex = if (visibleSearch) remember(rows, projectedDisplayValues, effectiveTable.columns, alwaysSearchFields, allowsBadge) {
        visibleTableSearchIndex(baseSortedRows, effectiveTable, alwaysSearchFields, allowsBadge)
    } else null
    val sortedRows = applyTableQuickSearch(clientSortedRows, quickSearchField, quickSearchQuery, authoredRemoteSearch, searchIndex)
    val refreshFeedback = tableRefreshFeedback(control.loading, control.error)
    val showMetadataEmptyState = table.emptyState != null && sortedRows.isEmpty() &&
        !control.loading && control.error.isNullOrBlank()

    Column(modifier = Modifier.fillMaxWidth()) {
        if (tableToolbarVisible(showMetadataEmptyState, authoredRemoteSearch)) table.toolbar?.let { tb ->
            TableToolbar(
                runtime,
                context,
                tb,
                table = table,
                rows = sortedRows.map { it.displayRow },
                filteredRows = if (tb.items.any { it.properties["includeFilteredRows"] == JsonPrimitive(true) }) sortedRows.map { it.row } else emptyList(),
                hiddenColumnKeys = hiddenColumnKeys,
                onHiddenColumnKeysChange = { hiddenColumnKeys = it },
                hiddenItemIds = if (showMetadataEmptyState) table.emptyState?.hideToolbarItems.orEmpty().toSet() else emptySet()
            )
        }
        if (!showMetadataEmptyState && tableRefreshControlVisible(context.dataSourceRef, rowsOverride != null) &&
            table.toolbar?.items.orEmpty().none { it.id == "refresh" }
        ) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                IconButton(
                    onClick = {
                        context.fetchCollection()
                    },
                    enabled = !refreshFeedback.busy
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh table")
                }
            }
            refreshFeedback.message?.let { message ->
                Text(text = message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
        }
        BoxWithConstraints(
            modifier = Modifier.fillMaxWidth()
        ) {
            val compact = runtime.targetContext.formFactor.equals("phone", ignoreCase = true) || maxWidth < 720.dp
            if (sortedRows.isEmpty() && control.loading) {
                CompactTableLoadingState()
            } else if (sortedRows.isEmpty() && !control.error.isNullOrBlank()) {
                CompactTableErrorState(control.error ?: "Unable to load data.") { context.fetchCollection() }
            } else if (sortedRows.isEmpty()) {
                if (table.emptyState != null) {
                    MetadataTableEmptyState(runtime, context, table.emptyState)
                } else {
                    EmptyTableState(context.dataSourceRef)
                }
            } else if (compact) {
                val mode = selectionModeOverride?.takeIf { it.isNotBlank() } ?: context.dataSource.selectionMode
                val selectionColumn = remember(table.columns, mode) {
                    table.columns.firstOrNull { mode == "multi" && it.isMultiSelectCheckbox() }
                }
                var compactTable = effectiveTable
                var selectionEnabled = true
                var rowCanSelect: (Map<String, Any?>) -> Boolean = { true }
                var toggleGuard: ((Map<String, Any?>, Int) -> Boolean)? = null
                if (selectionColumn != null) {
                    val metadata by context.window.metadata.flow.collectAsState(initial = context.window.metadata.peek())
                    val authorization = remember(metadata?.authorizationSnapshot) {
                        metadata?.authorizationSnapshot.orEmpty().mapValues { JsonUtil.elementToAny(it.value) }
                    }
                    val refs = remember(table.selectionVisibleWhen, selectionColumn.selectionDisabledWhen) {
                        table.selectionVisibleWhen?.collectionRefs.orEmpty() +
                            selectionColumn.selectionDisabledWhen?.collectionRefs.orEmpty()
                    }
                    val namedCollections = buildMap {
                        for (reference in refs) {
                            if (metadata?.dataSources?.containsKey(reference) != true) continue
                            key(reference) {
                                val signal = context.window.signals.collection(context.window.identity.dataSourceId(reference))
                                val values by signal.flow.collectAsState(initial = signal.peek())
                                put(reference, values)
                            }
                        }
                    }
                    val selectionValues = remember(selection) {
                        mapOf("selected" to selection.selected, "selection" to selection.selection, "rowIndex" to selection.rowIndex)
                    }
                    val boundInput = remember(input) {
                        mapOf("filter" to input.filter, "parameters" to input.parameters, "page" to input.page)
                    }
                    fun allows(condition: DashboardConditionDef?, row: Map<String, Any?>? = null) =
                        evaluateDashboardCondition(condition, metrics = metrics, filters = input.filter, form = form,
                            windowForm = windowForm, collection = datasourceRows, input = boundInput,
                            selectionValues = selectionValues, authorization = authorization, row = row,
                            namedCollection = namedCollections::get)
                    selectionEnabled = table.selectionEnabled != false && allows(table.selectionVisibleWhen)
                    if (!selectionEnabled) {
                        compactTable = effectiveTable.copy(columns = effectiveTable.columns.filterNot { it.isMultiSelectCheckbox() })
                    }
                    rowCanSelect = { row ->
                        selectionEnabled && (selectionColumn.selectionDisabledWhen?.let { !allows(it, row) } ?: true)
                    }
                    toggleGuard = { row, index ->
                        // Recheck the current producer row and eligibility after any selection hook suspension.
                        val currentRow = (rowsOverride ?: context.collection.peek()).getOrNull(index)
                        currentRow == row && table.selectionEnabled != false &&
                            context.allowsDashboardCondition(table.selectionVisibleWhen) &&
                            (selectionColumn.selectionDisabledWhen?.let {
                                !context.allowsDashboardCondition(it, row = currentRow)
                            } ?: true)
                    }
                }
                val selectedKeys = remember(selection.selection, context, selectionColumn) {
                    if (selectionColumn == null) emptySet()
                    else selection.selection.mapNotNull(context::selectionKey).toSet()
                }
                val selectedRows = remember(selection.selection, selectionColumn) {
                    if (selectionColumn == null) emptySet() else selection.selection.toSet()
                }
                CompactTabularTable(
                    table = compactTable,
                    rows = sortedRows,
                    isSelected = { indexed ->
                        if (selectionColumn == null) tableRowIsSelected(selection, indexed.row, indexed.originalIndex)
                        else selectionEnabled && (context.selectionKey(indexed.row) in selectedKeys || indexed.row in selectedRows)
                    },
                    hasSelectionColumn = selectionColumn != null,
                    canSelect = rowCanSelect,
                    allowsBadge = allowsBadge,
                    dialogAction = { column, row ->
                        val link = column.link
                        if (link == null || link.dialogId.isNullOrBlank()) null else {
                            val cell = tableColumnKey(column)?.let(row::get)
                            val resolved = resolveColumnLinkTargetFromContext(column,
                                LinkResolutionContext(row, cell, form, metrics, windowForm)) as? DialogLinkTarget
                            resolved?.let { target -> { openLink(target) } }
                        }
                    },
                    onSelect = { row, rowIndex ->
                        coroutineScope.launch {
                            context.toggleSelection(row, rowIndex, selectionModeOverride,
                                commitGuard = toggleGuard?.let { guard -> { guard(row, rowIndex) } })
                        }
                    }
                )
            } else {
                val horizontalScroll = rememberScrollState()
                // Horizontal scroll measures its child with unbounded width. Give the
                // weighted header and rows the same finite content width for hit testing.
                val minimumWidth = wideCellMinimum * effectiveTable.columns.size + 24.dp
                val contentWidth = if (constraints.hasBoundedWidth) maxOf(maxWidth, minimumWidth) else minimumWidth
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 320.dp, max = 640.dp),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, Color(0xFFE7ECF3)),
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    elevation = CardDefaults.cardElevation(defaultElevation = 0.5.dp)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .horizontalScroll(horizontalScroll)
                            .width(contentWidth)
                    ) {
                        DesktopTableHeader(effectiveTable, sortColumnId, sortAscending) { columnId ->
                            if (sortColumnId == columnId) {
                                sortAscending = !sortAscending
                            } else {
                                sortColumnId = columnId
                                sortAscending = true
                            }
                        }
                        LazyColumn(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(0.dp)
                        ) {
                            itemsIndexed(sortedRows) { displayIndex, indexed ->
                                val row = indexed.row
                                val displayRow = indexed.displayRow
                                val rowIndex = indexed.originalIndex
                                val isSelected = tableRowIsSelected(selection, row, rowIndex)
                                DesktopTableRow(runtime, context, effectiveTable, row, displayRow, indexed.projectedFields, rowIndex, displayIndex, isSelected, form, metrics, windowForm, allowsBadge, openLink) {
                                    coroutineScope.launch { context.toggleSelection(row, rowIndex, selectionModeOverride) }
                                }
                            }
                        }
                    }
                }
            }
        }
        if (sortedRows.isNotEmpty() && !showMetadataEmptyState && (context.dataSource.paging?.enabled == true || metrics["pageCount"] != null || metrics["hasMore"] != null)) {
            TablePagination(
                context = context,
                metrics = metrics,
                currentPage = input.page ?: 1
            )
        }
    }
}

internal fun tableToolbarVisible(showMetadataEmptyState: Boolean, authoredRemoteSearch: Boolean): Boolean =
    !showMetadataEmptyState || authoredRemoteSearch

internal fun applyTableQuickSearch(
    rows: List<IndexedTableRow>,
    field: String?,
    query: String,
    authoredRemoteSearch: Boolean,
    searchIndex: Map<Int, List<String>>? = null
): List<IndexedTableRow> {
    if (authoredRemoteSearch || field == null || query.isBlank()) return rows
    if (searchIndex != null) {
        val terms = query.trim().uppercase().split(Regex("\\s+"))
        return rows.filter { row -> searchIndex[row.originalIndex].orEmpty().any { matchesOrderedWords(it, terms) } }
    }
    return rows.filter { row ->
        resolveTableField(row.displayRow, field)?.toString().orEmpty().contains(query, ignoreCase = true)
    }
}

private fun matchesOrderedWords(text: String, terms: List<String>): Boolean {
    var start = 0
    for (term in terms) {
        val match = text.indexOf(term, start)
        if (match < 0) return false
        start = match + term.length
    }
    return true
}

internal fun visibleTableSearchIndex(
    rows: List<IndexedTableRow>,
    table: TableDef,
    alwaysSearchFields: List<String>,
    allowsBadge: TableBadgeCondition = { _, _ -> false },
): Map<Int, List<String>> {
    val controlTypes = setOf("checkbox", "radio", "switch", "button", "icon")
    val columns = displayColumns(table).filterNot { it.type?.lowercase() in controlTypes }
    return rows.associate { row ->
        val cells = columns.mapNotNull { column ->
            val key = tableColumnKey(column) ?: return@mapNotNull null
            val text = formatTableValue(resolveTableField(row.displayRow, key), column, key in row.projectedFields)
            val badges = tableListBadgeLabels(column, row.row, allowsBadge)
            if (badges.isEmpty()) text.uppercase() else (listOf(text) + badges).joinToString(" ").uppercase()
        }
        val extra = alwaysSearchFields.map { resolveTableField(row.row, it)?.toString().orEmpty().uppercase() }
        row.originalIndex to (cells + extra)
    }
}

internal fun applyClientTableFilters(
    rows: List<IndexedTableRow>,
    filterSet: com.viant.forgeandroid.runtime.FilterSetDef?,
    filters: Map<String, Any?>
): List<IndexedTableRow> {
    val active = filterSet?.template.orEmpty().mapNotNull { definition ->
        val inputKey = definition.id ?: definition.field ?: return@mapNotNull null
        val expected = filters[inputKey] ?: return@mapNotNull null
        Triple(definition.field ?: inputKey, definition.operator ?: "equal", JsonUtil.anyToElement(expected))
    }
    if (active.isEmpty()) return rows
    return rows.filter { indexed ->
        val matches = active.all { (field, operation, expected) ->
            runCatching {
                ClientFilterRuntime.matches(JsonUtil.anyToElement(resolveTableField(indexed.displayRow, field)), expected, operation)
            }.getOrDefault(false)
        }
        matches
    }
}

internal fun resolveTableField(row: Map<String, Any?>, field: String): Any? =
    SelectorUtil.resolve(row, field) ?: row.entries.firstOrNull { it.key.equals(field, true) }?.value

private fun quickFilterSetForTable(context: DataSourceContext): com.viant.forgeandroid.runtime.FilterSetDef? {
    val name = context.dataSource.quickFilterSet
    return context.dataSource.filterSet.firstOrNull { it.name == name }
        ?: context.dataSource.filterSet.firstOrNull { it.default == true }
        ?: context.dataSource.filterSet.firstOrNull()
}

@Composable
private fun CompactTabularTable(
    table: TableDef,
    rows: List<IndexedTableRow>,
    isSelected: (IndexedTableRow) -> Boolean,
    hasSelectionColumn: Boolean,
    canSelect: (Map<String, Any?>) -> Boolean,
    allowsBadge: TableBadgeCondition,
    dialogAction: (ColumnDef, Map<String, Any?>) -> (() -> Unit)?,
    onSelect: (Map<String, Any?>, Int) -> Unit
) {
    val columns = displayColumns(table)
    val indexedColumns = columns.withIndex().toList()
    val declaredFrozenColumns = indexedColumns.filter { (_, column) -> compactColumnFrozen(column) }
    val frozenColumns = declaredFrozenColumns.take(1).ifEmpty { indexedColumns.take(1) }
    val frozenIndices = frozenColumns.mapTo(mutableSetOf()) { it.index }
    val scrollingColumns = indexedColumns.filterNot { it.index in frozenIndices }
    val scroll = rememberScrollState()
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Color.White, RoundedCornerShape(14.dp))
            .border(BorderStroke(1.dp, Color(0xFFE2E8F0)), RoundedCornerShape(14.dp))
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0xFFF7F9FC))
                .padding(horizontal = 10.dp, vertical = 9.dp)
        ) {
            frozenColumns.forEach { (index, column) ->
                Text(
                    text = column.label ?: column.name ?: column.id.orEmpty(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = Color(0xFF667085),
                    maxLines = 1,
                    modifier = Modifier
                        .width(compactTableColumnWidth(column, index))
                        .padding(end = 10.dp)
                )
            }
            Row(Modifier.weight(1f).horizontalScroll(scroll)) {
                scrollingColumns.forEach { (index, column) ->
                    Text(
                        text = column.label ?: column.name ?: column.id.orEmpty(),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF667085),
                        maxLines = 1,
                        modifier = Modifier
                            .width(compactTableColumnWidth(column, index))
                            .padding(end = 10.dp)
                    )
                }
            }
        }
        rows.forEach { indexed ->
            val selected = isSelected(indexed)
            val enabled = canSelect(indexed.row)
            val toggle = { onSelect(indexed.row, indexed.originalIndex) }
            val rowLabel = tableRowAccessibilityLabel(table, indexed.displayRow, projectedFields = indexed.projectedFields)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(if (selected) Color(0xFFF0F5FF) else Color.White)
                    .then(if (enabled) Modifier.clickable(onClick = toggle) else Modifier)
                    .semantics { contentDescription = rowLabel }
                    .padding(horizontal = 10.dp, vertical = 12.dp)
            ) {
                frozenColumns.forEach { (index, column) ->
                    val key = tableColumnKey(column).orEmpty()
                    CompactTabularCell(
                        value = SelectorUtil.resolve(indexed.displayRow, key),
                        projected = key in indexed.projectedFields,
                        column = column,
                        labels = tableListBadgeLabels(column, indexed.row, allowsBadge),
                        emphasized = index == 0,
                        width = compactTableColumnWidth(column, index),
                        selectionChecked = selected.takeIf { hasSelectionColumn && column.isMultiSelectCheckbox() },
                        selectEnabled = enabled,
                        selectionLabel = "Select row: $rowLabel",
                        onDialog = dialogAction(column, indexed.row),
                        onSelect = toggle
                    )
                }
                Row(Modifier.weight(1f).horizontalScroll(scroll)) {
                    scrollingColumns.forEach { (index, column) ->
                        val key = tableColumnKey(column).orEmpty()
                        CompactTabularCell(
                            value = SelectorUtil.resolve(indexed.displayRow, key),
                            projected = key in indexed.projectedFields,
                            column = column,
                            labels = tableListBadgeLabels(column, indexed.row, allowsBadge),
                            emphasized = index == 0,
                            width = compactTableColumnWidth(column, index),
                            selectionChecked = selected.takeIf { hasSelectionColumn && column.isMultiSelectCheckbox() },
                            selectEnabled = enabled,
                            selectionLabel = "Select row: $rowLabel",
                            onDialog = dialogAction(column, indexed.row),
                            onSelect = toggle
                        )
                    }
                }
            }
        }
    }
}

internal fun compactColumnFrozen(column: ColumnDef): Boolean =
    column.frozen == true || column.sticky.equals("left", ignoreCase = true)

@Composable
private fun CompactTabularCell(
    projected: Boolean,
    value: Any?,
    column: ColumnDef,
    labels: List<String>,
    emphasized: Boolean,
    width: androidx.compose.ui.unit.Dp,
    selectionChecked: Boolean?,
    selectEnabled: Boolean,
    selectionLabel: String,
    onDialog: (() -> Unit)?,
    onSelect: () -> Unit
) {
    if (selectionChecked != null) {
        Checkbox(
            checked = selectionChecked,
            onCheckedChange = { onSelect() },
            enabled = selectEnabled,
            modifier = Modifier.width(width).semantics { contentDescription = selectionLabel }
        )
        return
    }
    if (column.type.equals("checkbox", ignoreCase = true)) {
        Checkbox(
            checked = when (value) {
                is Boolean -> value
                is Number -> value.toInt() != 0
                else -> value?.toString()?.equals("true", ignoreCase = true) == true
            },
            onCheckedChange = null,
            modifier = Modifier.width(width)
        )
        return
    }
    TableCellWithLabels(labels, Modifier.width(width).padding(end = 10.dp)) {
        Text(
            text = formatTableValue(value, column, projected).ifBlank { "-" },
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (emphasized) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            color = if (onDialog != null) MaterialTheme.colorScheme.primary else Color.Unspecified,
            textDecoration = if (onDialog != null) TextDecoration.Underline else null,
            modifier = if (onDialog == null) it else it.clickable(onClick = onDialog),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TableCellWithLabels(labels: List<String>, modifier: Modifier, content: @Composable (Modifier) -> Unit) {
    if (labels.isEmpty()) {
        content(modifier)
    } else {
        Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            content(Modifier)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (label in labels) Text(
                    label,
                    modifier = Modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(99.dp))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}
private fun ColumnDef.isMultiSelectCheckbox() = multiSelect == true && type.equals("checkbox", ignoreCase = true)

private fun compactTableColumnWidth(column: ColumnDef, index: Int) =
    (column.width?.coerceIn(if (column.isMultiSelectCheckbox()) 48 else 72, 220)
        ?: if (index == 0) 180 else 120).dp

@Composable
private fun MetadataTableEmptyState(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    emptyState: TableEmptyStateDef
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 18.dp, vertical = 28.dp),
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Icon(
            imageVector = if (emptyState.icon == "plus") Icons.Default.Add else Icons.Default.History,
            contentDescription = null,
            tint = Color(0xFF5E72A0),
            modifier = Modifier.size(34.dp)
        )
        emptyState.kicker?.takeIf { it.isNotBlank() }?.let {
            Text(it.uppercase(), style = MaterialTheme.typography.labelSmall, color = Color(0xFF667085))
        }
        Text(
            text = emptyState.title ?: "Nothing here yet",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = Color(0xFF27364F)
        )
        emptyState.body?.takeIf { it.isNotBlank() }?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF667085))
        }
        if (emptyState.steps.isNotEmpty()) {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                emptyState.steps.forEachIndexed { index, step ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Color(0xFFF7F9FC), RoundedCornerShape(12.dp))
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = (step.number ?: index + 1).toString(),
                            style = MaterialTheme.typography.labelLarge,
                            color = Color(0xFF2764C7)
                        )
                        Column {
                            Text(step.title.orEmpty(), fontWeight = FontWeight.SemiBold)
                            step.body?.takeIf { it.isNotBlank() }?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = Color(0xFF667085))
                            }
                        }
                    }
                }
            }
        }
        emptyState.action?.let { action ->
            Button(
                onClick = {
                    action.on.filter { it.event == "onClick" }.forEach { execution ->
                        runtime.execute(execution, context, mapOf("item" to action))
                    }
                }
            ) {
                Icon(Icons.Default.Add, contentDescription = null)
                Text(action.label ?: "Create new", modifier = Modifier.padding(start = 6.dp))
            }
        }
    }
}

private const val MOBILE_TABLE_ROW_LIMIT = 50

@Composable
private fun CompactTableLoadingState() {
    Column(
        modifier = Modifier.fillMaxWidth().heightIn(min = 320.dp).padding(24.dp),
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp, androidx.compose.ui.Alignment.CenterVertically)
    ) {
        CircularProgressIndicator()
        Text("Loading data…", style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun CompactTableErrorState(message: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().heightIn(min = 320.dp).padding(24.dp),
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp, androidx.compose.ui.Alignment.CenterVertically)
    ) {
        Icon(Icons.Outlined.ErrorOutline, contentDescription = null,
            tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(52.dp))
        Text(message, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.error, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Button(onClick = onRetry) { Text("Retry") }
    }
}

@Composable
private fun EmptyTableState(dataSourceRef: String?) {
    val subject = dataSourceRef
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
        ?.replace('_', ' ')
        ?.replace('-', ' ')
        ?.lowercase()
        ?: "rows"
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 320.dp)
            .padding(horizontal = 24.dp, vertical = 28.dp),
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp, androidx.compose.ui.Alignment.CenterVertically)
    ) {
        Icon(Icons.Outlined.Inbox, contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f), modifier = Modifier.size(52.dp))
        Text(
            text = "No $subject available",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center
        )
        Text(
            text = "Try refreshing or changing the active filters.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center
        )
    }
}

fun tableRefreshControlVisible(dataSourceRef: String, usesProvidedRows: Boolean): Boolean =
    !usesProvidedRows && dataSourceRef.trim().isNotEmpty()

data class TableRefreshFeedback(
    val busy: Boolean,
    val message: String?
)

fun tableRefreshFeedback(loading: Boolean, error: String?): TableRefreshFeedback =
    TableRefreshFeedback(
        busy = loading,
        message = error?.trim()?.takeIf { it.isNotEmpty() }
    )

@Composable
private fun CompactSortControls(
    table: TableDef,
    sortColumnId: String?,
    sortAscending: Boolean,
    onSort: (String) -> Unit
) {
    val columns = displayColumns(table).filter { tableColumnSortable(it) && tableColumnKey(it) != null }
    if (columns.isEmpty()) {
        return
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        columns.forEach { column ->
            val columnId = tableColumnKey(column) ?: return@forEach
            AssistChip(
                onClick = { onSort(columnId) },
                label = {
                    Text(sortableHeaderLabel(column.label ?: column.name ?: column.id.orEmpty(), columnId, sortColumnId, sortAscending))
                },
                colors = AssistChipDefaults.assistChipColors(
                    containerColor = if (columnId == sortColumnId) Color(0xFFE9F1FF) else Color(0xFFF2F5FA)
                )
            )
        }
    }
}

@Composable
private fun DesktopTableHeader(
    table: TableDef,
    sortColumnId: String?,
    sortAscending: Boolean,
    onSort: (String) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Color(0xFFF8FAFC), shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp))
            .padding(horizontal = 12.dp, vertical = 9.dp)
    ) {
        displayColumns(table).forEach { col ->
            val columnId = tableColumnKey(col)
            HeaderColumnCell(
                text = sortableHeaderLabel(col.label ?: col.name ?: col.id.orEmpty(), columnId, sortColumnId, sortAscending),
                sortable = tableColumnSortable(col) && columnId != null,
                onSort = columnId?.let { { onSort(it) } }
            )
        }
        if (buttonColumns(table).isNotEmpty() || iconColumns(table).isNotEmpty()) {
            HeaderColumnCell(text = "Actions", weight = 0.8f)
        }
    }
}

@Composable
private fun MobileTableCard(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    table: TableDef,
    row: Map<String, Any?>,
    index: Int,
    isSelected: Boolean,
    form: Map<String, Any?>,
    metrics: Map<String, Any?>,
    windowForm: Map<String, Any?>,
    onToggleSelection: () -> Unit
) {
    val openLink = tableLinkAction(runtime, context.window) { context.collection.peek().getOrNull(index) == row }
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .semantics {
                contentDescription = tableRowAccessibilityLabel(table, row)
            }
            .clickable(onClick = onToggleSelection),
        colors = CardDefaults.cardColors(
            containerColor = if (isSelected) Color(0xFFF4F7FF) else Color.White
        ),
        border = if (isSelected) BorderStroke(2.dp, Color(0xFF2563EB)) else BorderStroke(1.dp, Color(0xFFE7ECF3)),
        shape = RoundedCornerShape(16.dp),
        elevation = CardDefaults.cardElevation(defaultElevation = if (isSelected) 3.dp else 1.dp)
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            displayColumns(table).forEachIndexed { fieldIndex, col ->
                val key = tableColumnKey(col) ?: return@forEachIndexed
                val value = formatTableValue(row[key], col)
                val linkTarget = resolveColumnLinkTargetFromContext(
                    col,
                    LinkResolutionContext(
                        row = row,
                        value = row[key],
                        form = form,
                        metrics = metrics,
                        windowForm = windowForm
                    )
                )
                if (fieldIndex == 0) {
                    Text(
                        text = value.ifBlank { col.label ?: key },
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = if (linkTarget != null) MaterialTheme.colorScheme.primary else Color.Unspecified,
                        modifier = if (linkTarget != null) Modifier.clickable { openLink(linkTarget) } else Modifier
                    )
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = col.label ?: col.name ?: key,
                            style = MaterialTheme.typography.labelSmall,
                            color = Color(0xFF6A7280)
                        )
                        Text(
                            text = value.ifBlank { "-" },
                            style = MaterialTheme.typography.bodyMedium,
                            color = if (linkTarget != null) MaterialTheme.colorScheme.primary else Color.Unspecified,
                            modifier = if (linkTarget != null) Modifier.clickable { openLink(linkTarget) } else Modifier
                        )
                    }
                }
            }
            val actions = buttonColumns(table)
            val iconActions = iconColumns(table)
            if (actions.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    actions.forEach { col ->
                        AssistChip(
                            onClick = { executeRowAction(runtime, context, col, row, index) },
                            label = { Text(col.label ?: col.icon ?: col.id ?: "Action") },
                            colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFE9EEF9))
                        )
                    }
                }
            }
            if (iconActions.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    iconActions.forEach { col ->
                        AssistChip(
                            onClick = { executeRowAction(runtime, context, col, row, index, event = "onClick") },
                            label = { Text(col.label ?: "Open") },
                            leadingIcon = {
                                Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = col.label ?: "Open")
                            },
                            colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFE9EEF9))
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DesktopTableRow(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    table: TableDef,
    row: Map<String, Any?>,
    displayRow: Map<String, Any?>,
    projectedFields: Set<String>,
    index: Int,
    displayIndex: Int,
    isSelected: Boolean,
    form: Map<String, Any?>,
    metrics: Map<String, Any?>,
    windowForm: Map<String, Any?>,
    allowsBadge: TableBadgeCondition,
    openLink: (ResolvedLinkTarget) -> Unit,
    onToggleSelection: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(
                if (isSelected) Color(0xFFF4F7FF) else if (displayIndex.isEven()) Color.White else Color(0xFFFBFCFE)
            )
            .semantics {
                contentDescription = tableRowAccessibilityLabel(table, displayRow, projectedFields = projectedFields)
            }
            .clickable(onClick = onToggleSelection)
            .padding(horizontal = 12.dp, vertical = 10.dp)
    ) {
        table.columns.forEach { col ->
            when (col.type) {
                "button" -> {
                    AssistChip(
                        onClick = { executeRowAction(runtime, context, col, row, index) },
                        label = { Text(col.label ?: col.icon ?: col.id ?: "Action") },
                        colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFF2F5FA))
                    )
                }
                "icon" -> {
                    IconButton(
                        onClick = { executeRowAction(runtime, context, col, row, index, event = "onClick") }
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                            contentDescription = col.label ?: col.icon ?: col.id ?: "Open"
                        )
                    }
                }
                else -> {
                    val key = tableColumnKey(col) ?: ""
                    val value = formatTableValue(SelectorUtil.resolve(displayRow, key), col, key in projectedFields)
                    val linkTarget = resolveColumnLinkTargetFromContext(
                        col,
                        LinkResolutionContext(
                            row = row,
                            value = row[key],
                            form = form,
                            metrics = metrics,
                            windowForm = windowForm
                        )
                    )
                    ValueColumnCell(value = value, linkTarget = linkTarget, onOpenLink = openLink,
                        labels = tableListBadgeLabels(col, row, allowsBadge))
                }
            }
        }
        if (buttonColumns(table).isNotEmpty() || iconColumns(table).isNotEmpty()) {
            Row(
                modifier = Modifier
                    .weight(0.8f)
                    .padding(start = 4.dp),
                horizontalArrangement = Arrangement.End
            ) {
                buttonColumns(table).forEach { col ->
                    AssistChip(
                        onClick = { executeRowAction(runtime, context, col, row, index) },
                        label = { Text(col.label ?: col.icon ?: col.id ?: "Action") },
                        colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFF2F5FA)),
                        modifier = Modifier.padding(end = 8.dp)
                    )
                }
                iconColumns(table).forEach { col ->
                    IconButton(
                        onClick = { executeRowAction(runtime, context, col, row, index, event = "onClick") }
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                            contentDescription = col.label ?: col.icon ?: col.id ?: "Open"
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RowScope.HeaderColumnCell(
    text: String,
    weight: Float = 1f,
    sortable: Boolean = false,
    onSort: (() -> Unit)? = null
) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelSmall,
        color = Color(0xFF6A7280),
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .weight(weight)
            .widthIn(min = wideCellMinimum)
            .padding(end = 12.dp)
            .then(if (sortable && onSort != null) Modifier.clickable { onSort() } else Modifier)
    )
}

@Composable
private fun RowScope.ValueColumnCell(
    value: String,
    linkTarget: ResolvedLinkTarget? = null,
    onOpenLink: ((ResolvedLinkTarget) -> Unit)? = null,
    labels: List<String> = emptyList(),
    weight: Float = 1f
) {
    TableCellWithLabels(labels, Modifier.weight(weight).widthIn(min = wideCellMinimum).padding(end = 12.dp)) {
        Text(
            text = value.ifBlank { "-" },
            style = MaterialTheme.typography.bodyMedium,
            color = if (linkTarget != null) MaterialTheme.colorScheme.primary else Color.Unspecified,
            textDecoration = if (linkTarget != null) TextDecoration.Underline else null,
            modifier = it.then(if (linkTarget != null && onOpenLink != null) Modifier.clickable { onOpenLink(linkTarget) } else Modifier),
        )
    }
}

internal typealias TableBadgeCondition = (DashboardConditionDef, Map<String, Any?>) -> Boolean

private val ColumnDef.listBadges: List<TableCellBadgeDef>
    get() = (listOfNotNull(badge) + badges).filter { it.each && !it.hideLabel }

internal fun tableListBadgeLabels(column: ColumnDef, row: Map<String, Any?>, allows: TableBadgeCondition): List<String> =
    column.listBadges.flatMap { badge ->
        val field = badge.field?.takeIf(String::isNotEmpty) ?: return@flatMap emptyList()
        if (badge.visibleWhen?.let { !allows(it, row) } == true) return@flatMap emptyList()
        val values = SelectorUtil.resolve(row, field) as? List<*> ?: return@flatMap emptyList()
        values.mapNotNull { item ->
            val label = (item as? String)?.takeUnless(String::isBlank) ?: return@mapNotNull null
            if (badge.equals != null && badge.equals != JsonPrimitive(label)) return@mapNotNull null
            val mapped = (badge.valueMap[label] as? JsonPrimitive)?.takeIf { it.isString }?.content
            (mapped ?: badge.label ?: label).trim().takeUnless(String::isEmpty)
        }
    }
private fun Int.isEven(): Boolean = this % 2 == 0

internal fun tableRowIsSelected(
    selection: SelectionState,
    row: Map<String, Any?>,
    rowIndex: Int
): Boolean = selection.rowIndex == rowIndex ||
    selection.selected == row ||
    selection.selection.any { it == row }

private fun displayColumns(table: TableDef): List<ColumnDef> {
    return table.columns.filter { col -> col.type != "button" && col.type != "icon" }
}

private fun buttonColumns(table: TableDef): List<ColumnDef> {
    return table.columns.filter { it.type == "button" && it.on.isNotEmpty() }
}

private fun iconColumns(table: TableDef): List<ColumnDef> {
    return table.columns.filter { it.type == "icon" && it.on.any { exec -> exec.event == "onClick" } }
}

private fun executeRowAction(
    runtime: ForgeRuntime,
    context: DataSourceContext,
    column: ColumnDef,
    row: Map<String, Any?>,
    rowIndex: Int,
    event: String? = null
) {
    val execution = if (event == null) {
        column.on.firstOrNull()
    } else {
        column.on.firstOrNull { it.event == event }
    } ?: return
    runtime.execute(execution, context, mapOf("row" to row, "rowIndex" to rowIndex))
}

internal fun formatTableValue(value: Any?, column: ColumnDef, projected: Boolean = false): String {
    if (!projected) {
        mappedPresentationValue(value, column.valueMap)?.let { return formatDashboardValue(JsonUtil.elementToAny(it), null) }
    }
    if (value == "" && column.emptyText != null) return column.emptyText
    if (value == null) {
        return column.emptyText?.takeIf { it.isNotBlank() } ?: ""
    }
    return formatDashboardValue(value, column.format)
}

internal fun tableRowAccessibilityLabel(
    table: TableDef,
    row: Map<String, Any?>,
    limit: Int = 3,
    projectedFields: Set<String> = emptySet()
): String {
    return displayColumns(table)
        .filterNot { it.isMultiSelectCheckbox() }
        .take(limit.coerceAtLeast(0))
        .mapNotNull { column ->
            val key = tableColumnKey(column) ?: return@mapNotNull null
            val label = tableColumnLabel(column, key)
            val value = formatTableValue(row[key], column, key in projectedFields).ifBlank { "-" }
            "$label $value"
        }
        .joinToString(", ")
}

internal fun tableDisplayColumns(columns: List<ColumnDef>): Map<String, TableValueColumn> = buildMap {
    columns.forEachIndexed { index, column ->
        val key = tableColumnKey(column) ?: return@forEachIndexed
        val events = column.on.filter { it.event.equals("onValue", true) && it.async != true && !it.handler.isNullOrBlank() }
        if (events.isEmpty()) return@forEachIndexed
        put(key, TableValueColumn(buildJsonObject {
            put("col", JsonUtil.json.encodeToJsonElement(ColumnDef.serializer(), column))
            put("colIndex", index)
        }, events))
    }
}

private fun tableColumnKey(column: ColumnDef): String? {
    return column.id?.takeIf { it.isNotBlank() }
        ?: column.name?.takeIf { it.isNotBlank() }
        ?: column.key?.takeIf { it.isNotBlank() }
}

private fun tableColumnLabel(column: ColumnDef, key: String): String {
    return column.label?.takeIf { it.isNotBlank() }
        ?: column.name?.takeIf { it.isNotBlank() }
        ?: key
}

internal data class IndexedTableRow(
    val originalIndex: Int,
    val row: Map<String, Any?>,
    val displayRow: Map<String, Any?> = row,
    val projectedFields: Set<String> = emptySet()
)

internal fun sortedTableRows(
    rows: List<Map<String, Any?>>,
    sortColumnId: String?,
    ascending: Boolean,
    projectedValues: Map<Int, Map<String, Any?>> = emptyMap()
): List<IndexedTableRow> {
    val indexed = rows.mapIndexed { index, row ->
        val overrides = projectedValues[index].orEmpty()
        IndexedTableRow(index, row, if (overrides.isEmpty()) row else row + overrides, overrides.keys)
    }
    val columnId = sortColumnId?.takeIf { it.isNotBlank() } ?: return indexed
    return indexed.sortedWith { left, right ->
        compareTableSortValues(
            SelectorUtil.resolve(left.displayRow, columnId),
            SelectorUtil.resolve(right.displayRow, columnId),
            ascending
        )
    }
}

private fun compareTableSortValues(left: Any?, right: Any?, ascending: Boolean): Int {
    val result = when {
        left == null && right == null -> 0
        left == null -> -1
        right == null -> 1
        left is Number && right is Number -> left.toDouble().compareTo(right.toDouble())
        left is String && right is String -> left.compareTo(right, ignoreCase = true)
        else -> left.toString().compareTo(right.toString(), ignoreCase = true)
    }
    return if (ascending) result else -result
}

private fun tableColumnSortable(column: ColumnDef): Boolean = column.sortable == true

private fun sortableHeaderLabel(label: String, columnId: String?, sortColumnId: String?, ascending: Boolean): String {
    if (columnId == null || columnId != sortColumnId) {
        return label
    }
    return "$label ${if (ascending) "^" else "v"}"
}

@Composable
private fun TablePagination(
    context: DataSourceContext,
    metrics: Map<String, Any?>,
    currentPage: Int
) {
    val totalPages = when (val value = metrics["pageCount"]) {
        is Number -> value.toInt()
        is String -> value.toIntOrNull()
        else -> null
    } ?: if ((metrics["hasMore"] as? Boolean) == true) currentPage + 1 else currentPage

    val totalCount = when (val value = metrics["totalCount"]) {
        is Number -> value.toInt()
        is String -> value.toIntOrNull()
        else -> null
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text = buildString {
                append("Page ")
                append(currentPage)
                if (totalPages > 0) {
                    append(" of ")
                    append(totalPages)
                }
                if (totalCount != null) {
                    append(" • ")
                    append(totalCount)
                    append(" total")
                }
            },
            style = MaterialTheme.typography.bodySmall,
            color = Color(0xFF667085),
            modifier = Modifier.weight(1f)
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            IconButton(
                onClick = { context.setPage((currentPage - 1).coerceAtLeast(1)) },
                enabled = currentPage > 1
            ) {
                Icon(Icons.Default.ChevronLeft, contentDescription = "Previous page")
            }
            IconButton(
                onClick = { context.setPage(currentPage + 1) },
                enabled = when {
                    metrics["hasMore"] as? Boolean == true -> true
                    totalPages > 0 -> currentPage < totalPages
                    totalCount != null -> false
                    else -> true
                }
            ) {
                Icon(Icons.Default.ChevronRight, contentDescription = "Next page")
            }
        }
    }
}
