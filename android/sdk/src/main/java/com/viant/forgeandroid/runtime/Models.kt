package com.viant.forgeandroid.runtime

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonNames
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

@Serializable
data class WindowMetadata(
    val namespace: String? = null,
    val view: ViewDef? = null,
    @OptIn(ExperimentalSerializationApi::class)
    @JsonNames("dataSource", "dataSources")
    @SerialName("dataSource")
    val dataSources: Map<String, DataSourceDef> = emptyMap(),
    val dialogs: List<DialogDef> = emptyList(),
    val window: WindowDef? = null,
    val actions: ActionsDef? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val authorizationSnapshot: Map<String, JsonElement> = emptyMap(),
    val schemas: Map<String, ResourceSchemaDef> = emptyMap(),
    val resourceModels: Map<String, ResourceModelDef> = emptyMap(),
    val resourceMappings: Map<String, ResourceMappingDef> = emptyMap(),
    val actionAliases: List<String> = emptyList(),
    val windowKey: String? = null
) {
    internal val preparedParentReaders by lazy {
        buildSet<String> {
            fun visit(container: ContainerDef) {
                container.editableCollection?.operations.orEmpty().forEach { operation ->
                    operation.prepareSelection?.takeIf { !it.parentParameter.isNullOrBlank() }?.let { add(it.dataSourceRef) }
                }
                container.containers.forEach(::visit)
            }
            view?.content?.containers.orEmpty().forEach(::visit)
            dialogs.forEach { it.content?.let(::visit) }
        }
    }
    internal val dialogIndex by lazy { buildMap { dialogs.forEach { dialog -> dialog.id?.let { putIfAbsent(it, dialog) } } } }
    internal val dialogIdsBySource by lazy {
        dialogIndex.keys.groupBy { id -> dialogIndex.getValue(id).let { it.content?.dataSourceRef ?: it.dataSourceRef } }
    }
    internal val reportReadOwners by lazy { collectReportOwnedDataSourceRefs(this) }
    internal val configuredVerificationFields by lazy {
        resourceModels["fieldVerification"]?.fields.orEmpty().mapNotNull { (key, field) ->
            field.defaultValue?.let { key to it }
        }.toMap()
    }
    internal val declaredActionSources by lazy {
        JsonObject(dataSources.keys.associateWith { JsonObject(emptyMap()) })
    }
    internal val verificationHookMetadata by lazy {
        if (configuredVerificationFields.isEmpty()) JsonObject(emptyMap())
        else JsonObject(mapOf(
            "resourceModels" to (metadataSelectorFields["resourceModels"] ?: JsonObject(emptyMap())),
            "dataSource" to declaredActionSources
        ))
    }
    internal val actionNamespaces by lazy { (listOfNotNull(namespace) + actionAliases).filter { it.isNotBlank() } }
    // Generic selectors share the serialized field names for this metadata revision.
    internal val metadataSelectorFields by lazy {
        JsonUtil.json.encodeToJsonElement(serializer(), this) as JsonObject
    }

    fun actionNamespace(handler: String): String? = actionNamespaces.firstOrNull { handler.startsWith("$it.") }
}

@Serializable
data class ResourceMappingDef(
    val selectors: List<String>,
    val cases: Map<String, ResourceMappingCase>,
    val default: ResourceMappingCase? = null,
    val fieldOrder: List<String> = emptyList(),
    val uploads: Map<String, ResourceMappingUploadDef> = emptyMap()
)

// A mapped selection rule does not require an executable widget.
@Serializable
data class ResourceMappingUploadDef(
    val accept: List<String> = emptyList(),
    val multiple: Boolean? = null,
    val maxFiles: Int? = null,
    val maxBytes: Long? = null,
    val transport: String? = null,
    val blobField: String? = null,
    val metadataField: String? = null,
    val emptyMessage: String? = null,
    val replaceConfirmation: String? = null,
    val retainOnSuccess: Boolean? = null,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault
    val upload: MutationCommandDef? = null
)

@Serializable
data class ResourceMappingCase(val modelRef: String, val values: Map<String, JsonElement> = emptyMap())

@Serializable
data class ActionsDef(
    val code: String? = null
)

@Serializable
data class WindowDef(
    val on: List<ExecutionDef> = emptyList(),
    val footer: FooterDef? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val titleBinding: JsonElement? = null
)

@Serializable
data class FooterDef(
    val hide: Boolean? = null
)

@Serializable
data class ViewDef(
    val content: ContentDef? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val dataSourceRef: String? = null
)

@Serializable
data class ContentDef(
    val id: String? = null,
    val layout: LayoutDef? = null,
    val containers: List<ContainerDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val dataSourceRef: String? = null
)

@Serializable
data class ContainerDef(
    val id: String? = null,
    val title: String? = null,
    val subtitle: String? = null,
    val kind: String? = null,
    val scrollMode: String? = null,
    val role: String? = null,
    val className: String? = null,
    val dataSourceRef: String? = null,
    val card: CardDef? = null,
    val section: SectionDef? = null,
    val toolbar: ToolbarDef? = null,
    val filterBindings: Map<String, String> = emptyMap(),
    val selectionBindings: Map<String, String> = emptyMap(),
    val columnSpan: Int? = null,
    val rowSpan: Int? = null,
    val visibleWhen: DashboardConditionDef? = null,
    val metrics: List<DashboardMetricDef> = emptyList(),
    val checks: List<DashboardStatusCheckDef> = emptyList(),
    val rows: List<DashboardKPIRowDef> = emptyList(),
    val sections: List<DashboardReportSectionDef> = emptyList(),
    val fields: DashboardFeedFieldsDef? = null,
    val dimension: DashboardFieldDef? = null,
    val metric: DashboardFieldDef? = null,
    val viewModes: List<String> = emptyList(),
    val limit: Int? = null,
    val orderBy: String? = null,
    val categoryKey: String? = null,
    val valueKey: String? = null,
    val nameKey: String? = null,
    val format: String? = null,
    val legendLimit: Int? = null,
    val dateField: String? = null,
    val timeKey: String? = null,
    val chartType: String? = null,
    val series: JsonElement? = null,
    val columns: List<ColumnDef> = emptyList(),
    val density: String? = null,
    val editableRows: Boolean? = null,
    val quickFilter: Boolean? = null,
    val allowAdd: Boolean? = null,
    val addRow: JsonObject? = null,
    val removeRowLabel: String? = null,
    val lookup: JsonObject? = null,
    val geo: JsonElement? = null,
    val table: TableDef? = null,
    val treeBrowser: TreeBrowserDef? = null,
    val fileBrowser: FileBrowserDef? = null,
    val chart: ChartDef? = null,
    val editor: EditorDef? = null,
    val terminal: TerminalDef? = null,
    val items: List<ItemDef> = emptyList(),
    val containers: List<ContainerDef> = emptyList(),
    val reportBuilderRef: String? = null,
    val reportBuilders: Map<String, DashboardReportBuilderVariantDef> = emptyMap(),
    val tabs: TabsDef? = null,
    val layout: LayoutDef? = null,
    val chat: ChatDef? = null,
    val schemaBasedForm: SchemaBasedFormDef? = null,
    val dashboard: DashboardDef? = null,
    val reportRuntime: JsonElement? = null,
    val stateKey: String? = null,
    val dataStateBoundary: DataStateBoundarySpec? = null,
    val relationDrill: RelationDrillSpec? = null,
    val notificationRules: NotificationRulesSpec? = null,
    val metricSummary: MetricSummarySpec? = null,
    val detailView: DetailViewSpec? = null,
    val masterDetail: MasterDetailSpec? = null,
    val mutationCommand: MutationCommandDef? = null,
    val editableCollection: EditableCollectionSpec? = null,
    val assignmentPicker: AssignmentPickerSpec? = null,
    val statusWorkflow: StatusWorkflowSpec? = null,
    val treeEditor: TreeEditorSpec? = null,
    val wizard: WizardSpec? = null,
    val uploadCollection: UploadCollectionSpec? = null,
    val derivedDataSource: DerivedDataSourceSpec? = null,
    val permissionBoundary: PermissionBoundarySpec? = null,
    val responsiveDataGrid: ResponsiveDataGridSpec? = null,
    val historyDiff: HistoryDiffSpec? = null,
    val scheduleEditor: ScheduleEditorSpec? = null,
    val draftForm: DraftFormSpec? = null,
    val queryToolbar: QueryToolbarSpec? = null,
    val stableTabs: StableTabsSpec? = null,
    val resourceHeader: ResourceHeaderSpec? = null,
    val actions: List<ActionDef> = emptyList(),
    val on: List<ExecutionDef> = emptyList(),
    val selectFirst: Boolean? = null,
    val fetchData: Boolean? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val allowRemove: Boolean? = null,
    val dataSourceRefSource: String? = null,
    @OptIn(ExperimentalSerializationApi::class)
    @JsonNames("dataSourceSelector")
    val dataSourceRefSelector: String? = null,
    // Other container kinds can use an array here. Only a table selector consumes a map.
    val dataSourceRefs: JsonElement? = null
) {
    @kotlinx.serialization.Transient
    internal val tableSelector: String? = dataSourceRefSelector?.trim()?.takeIf {
        it.isNotEmpty() && table != null && chart == null
    }
    @kotlinx.serialization.Transient
    internal val containsTable: Boolean = (table != null && chart == null) || containers.any { it.containsTable }
}

@Serializable
data class CardDef(
    val elevation: Int? = null,
    val className: String? = null,
    val style: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class SectionDef(
    val properties: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class SchemaBasedFormDef(
    val id: String? = null,
    val dataBinding: String? = null,
    @SerialName("datasourceRef")
    val datasourceRef: String? = null,
    val dataSourceRef: String? = null,
    val fields: List<FormFieldDef> = emptyList(),
    val schema: JsonElement? = null,
    val showSubmit: Boolean? = null,
    val on: List<ExecutionDef> = emptyList()
)

@Serializable
data class FormFieldDef(
    val name: String? = null,
    val label: String? = null,
    val type: String? = null,
    val required: Boolean? = null,
    val enum: List<String> = emptyList(),
    val default: JsonElement? = null,
    val widget: String? = null,
    val placeholder: String? = null,
    val lookup: JsonElement? = null
)

@Serializable
data class TabsDef(
    val defaultSelectedTabId: String? = null,
    val selectedTabId: String? = null,
    val style: String? = null,
    val vertical: Boolean? = null,
    val presentation: String? = null,
    val showBack: Boolean? = null,
    val listTitle: String? = null,
    val flattenNestedOnCompact: Boolean? = null
)

@Serializable
data class LayoutDef(
    val kind: String? = null,
    val orientation: String? = null,
    val rows: Int? = null,
    val columns: Int? = null,
    val labelPosition: String? = null,
    @Serializable(with = NullableScalarStringSerializer::class)
    val gap: String? = null,
    @Serializable(with = NullableScalarStringSerializer::class)
    val rowGap: String? = null
)

object NullableScalarStringSerializer : KSerializer<String?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): String? {
        val jsonDecoder = decoder as? JsonDecoder
            ?: throw SerializationException("NullableScalarStringSerializer can only decode JSON")
        return when (val element = jsonDecoder.decodeJsonElement()) {
            JsonNull -> null
            is JsonPrimitive -> element.contentOrNull
            else -> throw SerializationException("Expected a string or numeric layout spacing value")
        }
    }

    override fun serialize(encoder: Encoder, value: String?) {
        val jsonEncoder = encoder as? JsonEncoder
            ?: throw SerializationException("NullableScalarStringSerializer can only encode JSON")
        jsonEncoder.encodeJsonElement(value?.let(::JsonPrimitive) ?: JsonNull)
    }
}

@Serializable
data class DashboardConditionDef(
    val all: List<DashboardConditionDef> = emptyList(),
    val any: List<DashboardConditionDef> = emptyList(),
    val not: DashboardConditionDef? = null,
    val source: String? = null,
    val dataSourceRef: String? = null,
    val selector: String? = null,
    val field: String? = null,
    val key: String? = null,
    @SerialName("when")
    val whenValue: JsonElement? = null,
    val equals: JsonElement? = null,
    val notEquals: JsonElement? = null,
    val contains: JsonElement? = null,
    @SerialName("in")
    val inValues: List<JsonElement> = emptyList(),
    val gt: Double? = null,
    val gte: Double? = null,
    val lt: Double? = null,
    val lte: Double? = null,
    val empty: Boolean? = null,
    val notEmpty: Boolean? = null,
    val exists: Boolean? = null,
    val matches: String? = null,
    // Only the resource-invariant codec admits these canonical-record comparisons.
    @kotlinx.serialization.Transient internal val invariantBounds: Map<String, String> = emptyMap()
) {
    @kotlinx.serialization.Transient internal var declaredReceipt: JsonElement? = null
    @kotlinx.serialization.Transient
    internal var canonicalSelectors: CanonicalInvariantSelectors? = null
    internal val pattern by lazy { matches?.let { runCatching { Regex(it) }.getOrNull() } }
    internal val scopedPath by lazy { (selector ?: field ?: key)?.takeIf(String::isNotEmpty)?.split('.').orEmpty() }
    internal val predicateStores: Set<EditablePredicateStore> by lazy {
        buildSet { collectPredicateStores(this@DashboardConditionDef) }
    }
    internal val collectionRefs: Set<String> by lazy {
        buildSet {
            if (source.equals("collection", ignoreCase = true)) {
                dataSourceRef?.takeIf(String::isNotBlank)?.let(::add)
            }
            all.forEach { addAll(it.collectionRefs) }
            any.forEach { addAll(it.collectionRefs) }
            not?.let { addAll(it.collectionRefs) }
        }
    }
}

@Serializable
data class DashboardDef(
    val key: String? = null,
    val visibleWhen: DashboardConditionDef? = null,
    val summary: DashboardSummaryDef? = null,
    val compare: DashboardCompareDef? = null,
    val kpiTable: DashboardKPITableDef? = null,
    val filters: DashboardFiltersDef? = null,
    val timeline: DashboardTimelineDef? = null,
    val dimensions: DashboardDimensionsDef? = null,
    val messages: DashboardMessagesDef? = null,
    val status: DashboardStatusDef? = null,
    val feed: DashboardFeedDef? = null,
    val report: DashboardReportDef? = null,
    val reportBuilderRef: String? = null,
    val reportBuilders: Map<String, DashboardReportBuilderVariantDef> = emptyMap(),
    @Serializable(with = PreservingReportBuilderSerializer::class)
    val reportBuilder: DashboardReportBuilderDef? = null,
    val reportRuntime: JsonElement? = null,
    val reportCatalog: DashboardReportCatalogDef? = null,
    val badges: DashboardBadgesDef? = null,
    val detail: DashboardDetailDef? = null
)

@Serializable
data class DashboardReportCatalogDef(
    val defaultBuilderWindow: String? = null,
    val defaultPresetId: String? = null,
    val builderWindowByRef: Map<String, String> = emptyMap(),
    val presets: List<DashboardReportCatalogPresetDef> = emptyList()
)

@Serializable
data class DashboardReportCatalogPresetDef(
    val id: String,
    val label: String? = null,
    val title: String? = null,
    val reportType: String? = null,
    val builderWindow: String? = null,
    val description: String? = null
)

@Serializable
data class DashboardReportBuilderDef(
    val reportOptions: List<JsonElement> = emptyList(),
    val title: String? = null,
    val subtitle: String? = null,
    val hooks: ReportBuilderHooksDef? = null,
    val filterPresentation: String? = null,
    val showFilterCategoryBar: Boolean? = null,
    val hiddenDynamicGroupIds: List<String> = emptyList(),
    val notices: List<ReportBuilderNoticeDef> = emptyList(),
    val dataSources: List<ReportBuilderPublishedDataSourceDef> = emptyList(),
    val primaryMeasure: String? = null,
    val measureSections: List<ReportBuilderMeasureSectionDef> = emptyList(),
    val measures: List<ReportBuilderMeasureDef> = emptyList(),
    val computedMeasures: List<ReportBuilderMeasureDef> = emptyList(),
    val dimensions: List<ReportBuilderDimensionDef> = emptyList(),
    val staticFilters: List<ReportBuilderStaticFilterDef> = emptyList(),
    val dynamicFilterGroups: List<ReportBuilderDynamicFilterGroupDef> = emptyList(),
    val dynamicFilterFamilies: List<ReportBuilderDynamicFilterFamilyDef> = emptyList(),
    val predicateBuckets: List<ReportBuilderPredicateBucketDef> = emptyList(),
    val predicateGroups: List<ReportBuilderPredicateGroupDef> = emptyList(),
    val predicates: List<ReportBuilderPredicateDef> = emptyList(),
    @OptIn(ExperimentalSerializationApi::class)
    @JsonNames("forecastCategories")
    val resultCategories: List<String> = emptyList(),
    val groupBy: ReportBuilderGroupByDef? = null,
    val unifiedFamilyRows: Boolean = false,
    val showResultHeader: Boolean? = null,
    val result: ReportBuilderResultDef? = null,
    @kotlinx.serialization.Transient val authoredConfiguration: JsonObject? = null
)

@Serializable
data class ReportBuilderPublishedDataSourceDef(
    val id: String,
    val dataSourceRef: String,
    val request: JsonObject? = null,
    val scope: JsonObject = JsonObject(emptyMap()),
    val scopeParamOptions: List<JsonElement> = emptyList(),
    val source: JsonObject? = null,
    val capabilities: JsonObject? = null,
    val resultContract: JsonObject? = null
)

@Serializable
data class DashboardReportBuilderVariantDef(
    val label: String? = null,
    val dataSourceRef: String? = null,
    @Serializable(with = PreservingReportBuilderSerializer::class)
    val reportBuilder: DashboardReportBuilderDef? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class ReportBuilderHooksDef(
    val initializeState: String? = null,
    val buildRequest: String? = null,
    val resolveLookup: String? = null
)

@Serializable
data class ReportBuilderNoticeDef(
    val id: String? = null,
    val level: String? = null,
    val title: String? = null,
    val description: String? = null,
    val sourcePath: String? = null
)

@Serializable
data class ReportBuilderMeasureSectionDef(
    val id: String? = null,
    val label: String? = null
)

@Serializable
data class ReportBuilderGroupByDef(
    @SerialName("default")
    val defaultValue: String? = null,
    val options: List<ReportBuilderGroupByOptionDef> = emptyList()
)

@Serializable
data class ReportBuilderGroupByOptionDef(
    val id: String? = null,
    val value: String? = null,
    val label: String? = null,
    val dimensionId: String? = null,
    val paramPath: String? = null,
    val paramValue: JsonElement? = null
)

@Serializable
data class ReportBuilderMeasureDef(
    val id: String? = null,
    val key: String? = null,
    val label: String? = null,
    val section: String? = null,
    val format: String? = null,
    val paramPath: String? = null,
    @SerialName("default")
    val defaultValue: Boolean? = null,
    val color: String? = null,
    val hidden: Boolean? = null,
    val dependencies: List<String> = emptyList(),
    val compute: ReportBuilderComputeDef? = null
)

@Serializable
data class ReportBuilderComputeDef(
    val type: String? = null,
    val numerator: String? = null,
    val denominator: String? = null,
    val scale: Double? = null,
    val decimals: Int? = null
)

@Serializable
data class ReportBuilderDimensionDef(
    val id: String? = null,
    val key: String? = null,
    val displayKey: String? = null,
    val label: String? = null,
    val format: String? = null,
    val paramPath: String? = null,
    @SerialName("default")
    val defaultValue: Boolean? = null,
    val chartAxis: Boolean? = null,
    val hidden: Boolean? = null,
    val runtimeFilter: ReportBuilderRuntimeFilterDef? = null
)

@Serializable
data class ReportBuilderRuntimeFilterDef(
    val includeParamPath: String? = null,
    val excludeParamPath: String? = null,
    val format: String? = null,
    val parentField: String? = null
)

@Serializable
data class ReportBuilderResultDef(
    val chartCreationMode: String? = null,
    val defaultMode: String? = null,
    val viewModes: List<String> = emptyList(),
    val chartType: String? = null,
    val chartDataMode: String? = null,
    val chartRowLimit: Int? = null,
    val chartDataLimit: Int? = null,
    val chartWizard: ReportBuilderChartWizardDef? = null,
    val autoApplyDefaultChartOnResult: Boolean? = null,
    val defaultChartSpecs: List<ReportBuilderChartSpecDef> = emptyList()
)

@Serializable
data class ReportBuilderChartWizardDef(
    val supportedTypes: List<String> = emptyList()
)

@Serializable
data class ReportBuilderChartSpecDef(
    val title: String? = null,
    val type: String? = null,
    val xField: String? = null,
    val yFields: List<String> = emptyList(),
    val seriesField: String? = null
)

@Serializable
data class ReportBuilderStaticFilterDef(
    val id: String? = null,
    val label: String? = null,
    val type: String? = null,
    val required: Boolean? = null,
    val multiple: Boolean? = null,
    val paramPath: String? = null,
    val startParamPath: String? = null,
    val endParamPath: String? = null,
    val options: List<ReportBuilderStaticFilterOptionDef> = emptyList(),
    @SerialName("default")
    val defaultValue: JsonElement? = null
)

@Serializable
data class ReportBuilderPredicateBucketDef(
    val id: String? = null,
    val label: String? = null,
    val description: String? = null,
    val order: Double? = null
)

@Serializable
data class ReportBuilderPredicateGroupDef(
    val id: String? = null,
    val label: String? = null,
    val description: String? = null,
    val icon: String? = null,
    val order: Double? = null
)

@Serializable
data class ReportBuilderPredicateDef(
    val id: String? = null,
    val label: String? = null,
    val description: String? = null,
    val group: String? = null,
    val kind: String? = null,
    val pinned: Boolean? = null,
    val required: Boolean? = null,
    val multiple: Boolean? = null,
    val presentation: String? = null,
    val semanticRef: String? = null,
    val options: List<ReportBuilderStaticFilterOptionDef> = emptyList(),
    @SerialName("default")
    val defaultValue: JsonElement? = null,
    val paramPath: String? = null,
    val includeParamPath: String? = null,
    val excludeParamPath: String? = null,
    val startParamPath: String? = null,
    val endParamPath: String? = null,
    val bucket: String? = null,
    val include: JsonElement? = null,
    val exclude: JsonElement? = null,
    val dialogId: String? = null,
    val multipleEntry: Boolean? = null,
    val emitArray: Boolean? = null,
    val manualEntry: Boolean? = null,
    val manualValueType: String? = null,
    val manualPlaceholder: String? = null,
    val placeholder: String? = null,
    val valueSelector: String? = null,
    val labelSelector: String? = null,
    val recordSelectors: List<String> = emptyList(),
    val groupSelector: String? = null,
    val targetingFeatureKey: String? = null,
    val lookup: JsonElement? = null,
    val requestMapping: String? = null,
    val handledByHook: Boolean? = null
)

@Serializable
data class ReportBuilderStaticFilterOptionDef(
    val value: JsonElement? = null,
    val label: String? = null,
    val icon: String? = null,
    @SerialName("default")
    val defaultValue: Boolean? = null
)

@Serializable
data class ReportBuilderDynamicFilterGroupDef(
    val id: String? = null,
    val label: String? = null,
    val icon: String? = null,
    val description: String? = null,
    val filters: List<ReportBuilderDynamicFilterDef> = emptyList()
)

@Serializable
data class ReportBuilderDynamicFilterDef(
    val id: String? = null,
    val label: String? = null,
    val paramPath: String? = null,
    val multiple: Boolean? = null,
    val emitArray: Boolean? = null,
    val manualEntry: Boolean? = null,
    val manualValueType: String? = null,
    val manualPlaceholder: String? = null,
    val dialogId: String? = null,
    val valueSelector: String? = null,
    val labelSelector: String? = null,
    val groupSelector: String? = null,
    val recordSelectors: List<String> = emptyList(),
    val requestMapping: String? = null,
    val targetingFeatureKey: String? = null
)

@Serializable
data class ReportBuilderDynamicFilterFamilyDef(
    val id: String? = null,
    val label: String? = null,
    val icon: String? = null,
    val description: String? = null,
    val includeFilterIds: List<String> = emptyList(),
    val excludeFilterIds: List<String> = emptyList()
)

@Serializable
data class DashboardSummaryDef(
    val metrics: List<DashboardMetricDef> = emptyList(),
    val items: List<DashboardMetricDef> = emptyList()
)

@Serializable
data class DashboardMetricDef(
    val id: String? = null,
    val label: String? = null,
    val selector: String? = null,
    val field: String? = null,
    val key: String? = null,
    val valueField: String? = null,
    val format: String? = null,
    val tone: String? = null,
    val value: JsonElement? = null
)

@Serializable
data class DashboardCompareDef(
    val items: List<DashboardCompareItemDef> = emptyList()
)

@Serializable
data class DashboardCompareItemDef(
    val id: String? = null,
    val label: String? = null,
    val current: String? = null,
    val previous: String? = null,
    val format: String? = null,
    val deltaFormat: String? = null,
    val positiveIsUp: Boolean? = null,
    val deltaLabel: String? = null,
    val currentLabel: String? = null,
    val previousLabel: String? = null
)

@Serializable
data class DashboardKPITableDef(
    val rows: List<DashboardKPIRowDef> = emptyList(),
    val columns: List<ColumnDef> = emptyList()
)

@Serializable
data class DashboardKPIRowDef(
    val id: String? = null,
    val label: String? = null,
    val value: String? = null,
    val format: String? = null,
    val context: String? = null,
    val contextTone: String? = null
)

@Serializable
data class DashboardFiltersDef(
    val items: List<DashboardFilterItemDef> = emptyList()
)

@Serializable
data class DashboardFilterItemDef(
    val id: String? = null,
    val label: String? = null,
    val field: String? = null,
    val type: String? = null,
    val multiple: Boolean? = null,
    val options: List<DashboardFilterOptionDef> = emptyList()
)

@Serializable
data class DashboardFilterOptionDef(
    val label: String? = null,
    val value: String? = null,
    val default: Boolean? = null
)

@Serializable
data class DashboardTimelineDef(
    val viewModes: List<String> = emptyList(),
    val annotations: DashboardAnnotationDef? = null
)

@Serializable
data class DashboardAnnotationDef(
    val selector: String? = null
)

@Serializable
data class DashboardDimensionsDef(
    val dimension: DashboardFieldDef? = null,
    val metric: DashboardFieldDef? = null,
    val viewModes: List<String> = emptyList(),
    val limit: Int? = null,
    val orderBy: String? = null
)

@Serializable
data class DashboardFieldDef(
    val key: String? = null,
    val label: String? = null,
    val format: String? = null
)

@Serializable
data class DashboardMessagesDef(
    val items: List<DashboardMessageDef> = emptyList()
)

@Serializable
data class DashboardBadgesDef(
    val items: List<DashboardBadgeDef> = emptyList()
)

@Serializable
data class DashboardBadgeDef(
    val id: String? = null,
    val label: String? = null,
    val value: String? = null,
    val tone: String? = null,
    val severity: String? = null,
    val visibleWhen: DashboardConditionDef? = null
)

@Serializable
data class DashboardMessageDef(
    val severity: String? = null,
    val title: String? = null,
    val body: String? = null,
    val text: String? = null,
    val field: String? = null,
    val bodyField: String? = null,
    val rowIndex: Int? = null,
    val visibleWhen: DashboardConditionDef? = null
)

@Serializable
data class DashboardStatusDef(
    val checks: List<DashboardStatusCheckDef> = emptyList()
)

@Serializable
data class DashboardStatusCheckDef(
    val id: String? = null,
    val label: String? = null,
    val selector: String? = null,
    val format: String? = null,
    val tone: DashboardToneDef? = null
)

@Serializable
data class DashboardToneDef(
    val warningAbove: Double? = null,
    val dangerAbove: Double? = null,
    val successAbove: Double? = null,
    val warningBelow: Double? = null,
    val dangerBelow: Double? = null,
    val successBelow: Double? = null
)

@Serializable
data class DashboardFeedDef(
    val fields: DashboardFeedFieldsDef? = null
)

@Serializable
data class DashboardFeedFieldsDef(
    val title: String? = null,
    val body: String? = null,
    val timestamp: String? = null,
    val severity: String? = null
)

@Serializable
data class DashboardReportDef(
    val sections: List<DashboardReportSectionDef> = emptyList()
)

@Serializable
data class DashboardReportSectionDef(
    val id: String? = null,
    val title: String? = null,
    @Serializable(with = DashboardReportBodySerializer::class)
    val body: List<String> = emptyList(),
    val tone: String? = null,
    val visibleWhen: DashboardConditionDef? = null
)

object DashboardReportBodySerializer : KSerializer<List<String>> {
    private val delegate = ListSerializer(String.serializer())
    override val descriptor: SerialDescriptor = delegate.descriptor

    override fun deserialize(decoder: Decoder): List<String> {
        val jsonDecoder = decoder as? JsonDecoder ?: return delegate.deserialize(decoder)
        return when (val element = jsonDecoder.decodeJsonElement()) {
            is JsonArray -> element.mapNotNull { item ->
                (item as? JsonPrimitive)?.contentOrNull
            }
            is JsonPrimitive -> element.contentOrNull?.takeIf { it.isNotEmpty() }?.let { listOf(it) }.orEmpty()
            else -> emptyList()
        }
    }

    override fun serialize(encoder: Encoder, value: List<String>) {
        delegate.serialize(encoder, value)
    }
}

@Serializable
data class DashboardDetailDef(
    val reserved: String? = null
)

@Serializable
data class OperationToolbarDef(
    val primary: String? = null,
    val menu: OperationMenuDef? = null
)

@Serializable
data class OperationMenuDef(
    val label: String? = null,
    val operations: List<String> = emptyList(),
    val labels: Map<String, String> = emptyMap(),
    val menuItems: List<ToolbarItemDef> = emptyList()
)

@Serializable
data class TableDef(
    val title: String? = null,
    val presentation: String? = null,
    val columns: List<ColumnDef> = emptyList(),
    val toolbar: ToolbarDef? = null,
    val on: List<ExecutionDef> = emptyList(),
    val selectionField: String? = null,
    val selectionEnabled: Boolean? = null,
    val selectionVisibleWhen: DashboardConditionDef? = null,
    val disabledField: String? = null,
    val callback: JsonElement? = null,
    val emptyState: TableEmptyStateDef? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val operationToolbar: OperationToolbarDef? = null,
    val filterSets: List<FilterSetDef> = emptyList()
)

@Serializable
data class TableEmptyStateDef(
    val icon: String? = null,
    val kicker: String? = null,
    val title: String? = null,
    val body: String? = null,
    val hideToolbarItems: List<String> = emptyList(),
    val steps: List<TableEmptyStateStepDef> = emptyList(),
    val action: ToolbarItemDef? = null
)

@Serializable
data class TableEmptyStateStepDef(
    val id: String? = null,
    val number: Int? = null,
    val title: String? = null,
    val body: String? = null
)

@Serializable
data class TreeBrowserDef(
    val title: String? = null,
    val dataSourceRef: String? = null,
    val pathField: String? = null,
    val labelField: String? = null,
    val valueField: String? = null,
    val subtitleField: String? = null,
    val childrenField: String? = null,
    val separator: String? = null,
    val lazyExpand: Boolean? = null,
    val className: String? = null,
    val style: Map<String, String> = emptyMap(),
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class ChartDef(
    val title: String? = null,
    val dataSourceRef: String? = null,
    val xAxis: ChartAxisDef? = null,
    val yAxis: ChartAxisDef? = null,
    val axes: Map<String, ChartAxisDef> = emptyMap(),
    val series: ChartSeriesDef? = null,
    val dataSourceRefSource: String? = null,
    val dataSourceRefSelector: String? = null,
    val dataSourceRefs: Map<String, String> = emptyMap(),
    val width: JsonElement? = null,
    val height: JsonElement? = null,
    val type: String? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val kind: String? = null,
    val xKey: String? = null,
    val valueKey: String? = null,
    val nameKey: String? = null
)

@Serializable
data class ChartAxisDef(
    val dataKey: String? = null,
    val label: String? = null,
    val tickFormat: String? = null,
    val tickFormatSource: String? = null,
    val tickFormatSelector: String? = null,
    val tickFormats: Map<String, String> = emptyMap(),
    val format: String? = null
)

@Serializable(with = ChartSeriesDefSerializer::class)
data class ChartSeriesDef(
    val nameKey: String? = null,
    val valueKey: String? = null,
    val palette: List<String> = emptyList(),
    val values: List<ChartValueOption> = emptyList()
)

@Serializable
data class ChartValueOption(
    val label: String? = null,
    val name: String? = null,
    val value: String? = null,
    val type: String? = null,
    val axis: String? = null,
    val format: String? = null,
    val color: String? = null
)

object ChartSeriesDefSerializer : KSerializer<ChartSeriesDef> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): ChartSeriesDef {
        val jsonDecoder = decoder as? JsonDecoder
            ?: throw SerializationException("ChartSeriesDef can only be decoded from JSON")
        return when (val element = jsonDecoder.decodeJsonElement()) {
            is JsonArray -> ChartSeriesDef(
                values = element.mapNotNull { item ->
                    (item as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }?.let { value ->
                        ChartValueOption(value = value)
                    }
                }
            )
            is JsonPrimitive -> element.contentOrNull?.takeIf { it.isNotBlank() }?.let { value ->
                ChartSeriesDef(valueKey = value, values = listOf(ChartValueOption(value = value)))
            } ?: ChartSeriesDef()
            is JsonObject -> {
                val values = (element["values"] as? JsonArray)?.mapNotNull { item ->
                    when (item) {
                        is JsonPrimitive -> item.contentOrNull?.takeIf { it.isNotBlank() }?.let { value ->
                            ChartValueOption(value = value)
                        }
                        is JsonObject -> ChartValueOption(
                            label = (item["label"] as? JsonPrimitive)?.contentOrNull,
                            name = (item["name"] as? JsonPrimitive)?.contentOrNull,
                            value = (item["value"] as? JsonPrimitive)?.contentOrNull,
                            type = (item["type"] as? JsonPrimitive)?.contentOrNull,
                            axis = (item["axis"] as? JsonPrimitive)?.contentOrNull,
                            format = (item["format"] as? JsonPrimitive)?.contentOrNull,
                            color = (item["color"] as? JsonPrimitive)?.contentOrNull
                        ).takeIf { !it.value.isNullOrBlank() }
                        else -> null
                    }
                }.orEmpty()
                val valueKey = (element["valueKey"] as? JsonPrimitive)?.contentOrNull
                ChartSeriesDef(
                    nameKey = (element["nameKey"] as? JsonPrimitive)?.contentOrNull,
                    valueKey = valueKey,
                    palette = (element["palette"] as? JsonArray)?.mapNotNull {
                        (it as? JsonPrimitive)?.contentOrNull
                    }.orEmpty(),
                    values = if (values.isNotEmpty()) {
                        values
                    } else {
                        valueKey?.takeIf { it.isNotBlank() }?.let { listOf(ChartValueOption(value = it)) }.orEmpty()
                    }
                )
            }
            else -> ChartSeriesDef()
        }
    }

    override fun serialize(encoder: Encoder, value: ChartSeriesDef) {
        val jsonEncoder = encoder as? JsonEncoder
            ?: throw SerializationException("ChartSeriesDef can only be encoded as JSON")
        val obj = linkedMapOf<String, JsonElement>()
        value.nameKey?.let { obj["nameKey"] = JsonPrimitive(it) }
        value.valueKey?.let { obj["valueKey"] = JsonPrimitive(it) }
        if (value.palette.isNotEmpty()) {
            obj["palette"] = JsonArray(value.palette.map { JsonPrimitive(it) })
        }
        if (value.values.isNotEmpty()) {
            obj["values"] = JsonArray(value.values.map { item ->
                val entry = linkedMapOf<String, JsonElement>()
                item.name?.let { entry["name"] = JsonPrimitive(it) }
                item.label?.let { entry["label"] = JsonPrimitive(it) }
                item.value?.let { entry["value"] = JsonPrimitive(it) }
                item.type?.let { entry["type"] = JsonPrimitive(it) }
                item.axis?.let { entry["axis"] = JsonPrimitive(it) }
                item.format?.let { entry["format"] = JsonPrimitive(it) }
                item.color?.let { entry["color"] = JsonPrimitive(it) }
                JsonObject(entry)
            })
        }
        jsonEncoder.encodeJsonElement(JsonObject(obj))
    }
}

@Serializable
data class FileBrowserDef(
    val title: String? = null,
    val dataSourceRef: String? = null,
    val folderOnly: Boolean? = null,
    val dedupeBy: String? = null,
    val display: String? = null,
    val pathField: String? = null,
    val preview: FilePreviewDef? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class FilePreviewDef(
    val kind: String? = null,
    val tool: String? = null,
    val defaultMode: String? = null,
    val currentField: String? = null,
    val previousField: String? = null,
    val diffField: String? = null,
    val modes: List<String> = emptyList()
)

@Serializable
data class EditorDef(
    val selector: EditorSelectorDef? = null,
    val style: Map<String, String> = emptyMap(),
    val language: String? = null,
    val value: String? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class TerminalDef(
    val dataSourceRef: String? = null,
    val toolbar: ToolbarDef? = null,
    val height: String? = null,
    val prompt: String? = null,
    val autoScroll: Boolean? = null,
    val showDividers: Boolean? = null,
    val truncateLongOutput: Boolean? = null,
    val truncateLength: Int? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class EditorSelectorDef(
    val source: String? = null,
    val location: String? = null,
    val extension: String? = null
)

@Serializable
data class ToolbarDef(
    val items: List<ToolbarItemDef> = emptyList(),
    val density: String? = null,
    val layout: String? = null,
    val placement: String? = null,
    val style: Map<String, JsonElement> = emptyMap(),
    val className: String? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class ToolbarItemDef(
    val id: String? = null,
    val label: String? = null,
    val icon: String? = null,
    val align: String? = null,
    val intent: String? = null,
    val appearance: String? = null,
    val tooltip: String? = null,
    val ariaLabel: String? = null,
    val hideLabel: Boolean? = null,
    val style: Map<String, JsonElement> = emptyMap(),
    val className: String? = null,
    val type: String? = null,
    val field: String? = null,
    val dataField: String? = null,
    val scope: String? = null,
    val value: JsonElement? = null,
    val options: List<OptionDef> = emptyList(),
    val placeholder: String? = null,
    val properties: Map<String, JsonElement> = emptyMap(),
    val visibleWhen: DashboardConditionDef? = null,
    val hiddenWhen: DashboardConditionDef? = null,
    val readOnlyWhen: DashboardConditionDef? = null,
    val disabledWhen: DashboardConditionDef? = null,
    val disabled: Boolean? = null,
    val enabled: Boolean? = null,
    val menuItems: List<ToolbarItemDef> = emptyList(),
    val menuItemsFrom: ToolbarMenuItemsSource? = null,
    val menuPriority: Int? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val requiresSelection: Boolean? = null,
    val enableWhenSelection: Boolean? = null
)

@Serializable
data class TableCellBadgeDef(
    val field: String? = null,
    val each: Boolean = false,
    val label: String? = null,
    val equals: JsonElement? = null,
    val valueMap: Map<String, JsonElement> = emptyMap(),
    val hideLabel: Boolean = false,
    val visibleWhen: DashboardConditionDef? = null,
)

@Serializable
data class ColumnDef(
    val id: String? = null,
    val name: String? = null,
    val key: String? = null,
    val label: String? = null,
    val type: String? = null,
    val format: String? = null,
    val emptyText: String? = null,
    val sortable: Boolean? = null,
    val link: LinkDef? = null,
    val width: Int? = null,
    val frozen: Boolean? = null,
    val sticky: String? = null,
    val icon: String? = null,
    val cellVisual: JsonObject? = null,
    val editor: JsonElement? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val valueMap: Map<String, JsonElement> = emptyMap(),
    val badge: TableCellBadgeDef? = null,
    val badges: List<TableCellBadgeDef> = emptyList(),
    val multiSelect: Boolean? = null,
    val selectionDisabledWhen: DashboardConditionDef? = null
)

@Serializable
data class LinkDef(
    val href: String? = null,
    val kind: String? = null,
    val windowKey: String? = null,
    val windowTitle: String? = null,
    val windowTitleSource: String? = null,
    val windowTitleSelector: String? = null,
    val windowTitleTemplate: String? = null,
    val text: String? = null,
    val textSource: String? = null,
    val textSelector: String? = null,
    val title: String? = null,
    val inTab: Boolean? = null,
    val newInstance: Boolean? = null,
    val autoIndexTitle: Boolean? = null,
    val awaitResult: Boolean? = null,
    val modal: Boolean? = null,
    val parameters: Map<String, JsonElement> = emptyMap(),
    val dialogId: String? = null
)

@Serializable
data class ItemDef(
    val id: String? = null,
    val label: String? = null,
    val appearance: String? = null,
    val title: String? = null,
    val body: String? = null,
    val severity: String? = null,
    val current: String? = null,
    val previous: String? = null,
    val format: String? = null,
    val deltaFormat: String? = null,
    val positiveIsUp: Boolean? = null,
    val deltaLabel: String? = null,
    val currentLabel: String? = null,
    val previousLabel: String? = null,
    val type: String? = null,
    val field: String? = null,
    val required: Boolean? = null,
    val multiple: Boolean? = null,
    val dataSourceRef: String? = null,
    val dataSourceRefSource: String? = null,
    val dataSourceRefSelector: String? = null,
    val dataSourceRefs: Map<String, String> = emptyMap(),
    val optionsDataSourceRef: String? = null,
    val optionValueField: String? = null,
    val optionLabelField: String? = null,
    val optionSecondaryField: String? = null,
    val dataField: String? = null,
    val bindingPath: String? = null,
    val scope: String? = null,
    val value: JsonElement? = null,
    val link: LinkDef? = null,
    val lookup: JsonElement? = null,
    val style: Map<String, JsonElement> = emptyMap(),
    val columnSpan: Int? = null,
    val rowSpan: Int? = null,
    val visibleWhen: DashboardConditionDef? = null,
    val readOnlyWhen: DashboardConditionDef? = null,
    val disabledWhen: DashboardConditionDef? = null,
    val options: List<OptionDef> = emptyList(),
    val properties: Map<String, JsonElement> = emptyMap(),
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val subtitle: String? = null,
    val widget: String? = null,
    val readOnly: Boolean? = null,
    val disabled: Boolean? = null,
    @SerialName("enum") val enumValues: List<JsonElement> = emptyList(),
    val min: JsonElement? = null,
    val max: JsonElement? = null,
    val accept: String? = null,
    val placeholder: String? = null,
    val separator: String? = null,
    val timeZone: String? = null,
    val timeZoneSelector: String? = null,
    val lifetimeStartSelector: String? = null,
    val lifetimeStart: String? = null,
    val startField: String? = null,
    val endField: String? = null,
    val granularityField: String? = null,
    val includePartialDataField: String? = null,
    val customApplyEnabled: Boolean? = null,
    @SerialName("default") val defaultValue: JsonElement? = null,
    val valueMap: Map<String, JsonElement> = emptyMap(),
    val emptyText: String? = null
) {
    // Legacy metadata can put the two editability predicates under properties.
    internal val disablingConditions by lazy {
        fun condition(name: String, direct: DashboardConditionDef?): DashboardConditionDef? {
            if (direct != null) return direct
            val raw = properties[name] ?: return null
            return runCatching { JsonUtil.json.decodeFromJsonElement(DashboardConditionDef.serializer(), raw) }.getOrNull()
        }
        listOfNotNull(condition("readOnlyWhen", readOnlyWhen), condition("disabledWhen", disabledWhen))
    }
    internal val buttonFields by lazy { buttonPredicateFields(this) }
    internal val predicateStores: Set<EditablePredicateStore> by lazy {
        buildSet {
            addAll(buttonFields.keys)
            for (option in options) {
                collectPredicateStores(option.visibleWhen)
                collectPredicateStores(option.hiddenWhen)
                collectPredicateStores(option.disabledWhen)
            }
        }
    }
}

fun ItemDef.valueKey(): String? {
    return dataField?.trim()?.takeIf { it.isNotEmpty() }
        ?: bindingPath?.trim()?.takeIf { it.isNotEmpty() }
        ?: field?.trim()?.takeIf { it.isNotEmpty() }
        ?: id?.trim()?.takeIf { it.isNotEmpty() }
}

@Serializable(with = OptionDefSerializer::class)
data class OptionDef(
    val value: String? = null,
    val label: String? = null,
    val default: Boolean? = null,
    val rawValue: JsonElement? = value?.let { JsonPrimitive(it) },
    val visibleWhen: DashboardConditionDef? = null,
    val hiddenWhen: DashboardConditionDef? = null,
    val disabledWhen: DashboardConditionDef? = null,
)

@Serializable
data class DialogDef(
    val id: String? = null,
    val title: String? = null,
    val dataSourceRef: String? = null,
    val selectionMode: String? = null,
    val content: ContainerDef? = null,
    val on: List<ExecutionDef> = emptyList(),
    @Serializable(with = DialogActionsSerializer::class)
    val actions: List<ActionDef> = emptyList(),
    val properties: Map<String, JsonElement> = emptyMap(),
    val style: Map<String, String> = emptyMap(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val closeDisabledWhen: DashboardConditionDef? = null,
    val fetchOnOpen: Boolean? = null
) {
    internal val closeHooks by lazy { on.filter { it.event == "onClose" } }
    internal val closeCondition by lazy {
        closeDisabledWhen ?: properties["closeDisabledWhen"]?.let {
            JsonUtil.json.decodeFromJsonElement(DashboardConditionDef.serializer(), it)
        }
    }
    internal val predicateStores by lazy {
        buildSet {
            collectPredicateStores(closeCondition)
            actions.forEach {
                collectPredicateStores(it.visibleWhen)
                collectPredicateStores(it.disabledWhen)
            }
        }
    }

    @kotlinx.serialization.Transient
    internal val reviewedParameters = (actions.asSequence().flatMap { it.mutationCommand?.reviewedScope.orEmpty() } +
        receiptDialogScopes(content)).distinctBy { it.parameter }.toList()
}

private fun receiptDialogScopes(container: ContainerDef?): Sequence<MutationReviewedScopeDef> = sequence {
    if (container == null) return@sequence
    val command = container.mutationCommand
    if (command?.settlesFromReceipt == true) yieldAll(command.reviewedScope.orEmpty())
    for (child in container.containers) yieldAll(receiptDialogScopes(child))
}

@Serializable
data class ActionDef(
    val id: String? = null,
    val label: String? = null,
    val icon: String? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val visibleWhen: DashboardConditionDef? = null,
    val disabledWhen: DashboardConditionDef? = null,
    val close: Boolean = false,
    val disabled: Boolean = false,
    val hideLabel: Boolean = false,
    val intent: String? = null,
    val tooltip: String? = null,
    val mutationCommand: MutationCommandDef? = null
)

// These optional Go slices can be absent, null, or a concrete array.
abstract class CompiledListSerializer<T>(elementSerializer: KSerializer<T>) :
    kotlinx.serialization.json.JsonTransformingSerializer<List<T>>(ListSerializer(elementSerializer)) {
    override fun transformDeserialize(element: JsonElement): JsonElement =
        if (element == kotlinx.serialization.json.JsonNull) JsonArray(emptyList()) else element
}

object DataSourceParametersSerializer : CompiledListSerializer<ParameterDef>(ParameterDef.serializer())
object DialogActionsSerializer : CompiledListSerializer<ActionDef>(ActionDef.serializer())

@Serializable
data class DataSourceDef(
    val service: ServiceDef? = null,
    val selectionMode: String? = null,
    val autoSelect: Boolean? = null,
    val autoFetch: Boolean? = null,
    val uniqueKey: List<UniqueKeyDef> = emptyList(),
    val selectors: SelectorDef? = null,
    val paging: PagingDef? = null,
    val params: Map<String, String> = emptyMap(),
    @Serializable(with = DataSourceParametersSerializer::class)
    val parameters: List<ParameterDef> = emptyList(),
    val uri: String? = null,
    val method: String? = null,
    val on: List<ExecutionDef> = emptyList(),
    val filterSet: List<FilterSetDef> = emptyList(),
    val quickFilterSet: String? = null,
    val filterMode: String? = null,
    val paginationMode: String? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val resourceModelRef: String? = null,
    val cardinality: String? = null
) {
    internal val selectionKeyFields by lazy { uniqueKey.mapNotNull { it.field ?: it.parameter } }
}

@Serializable
data class FilterSetDef(
    val name: String? = null,
    val default: Boolean? = null,
    val mode: String? = null,
    val defaultField: String? = null,
    val template: List<FilterFieldDef> = emptyList(),
    val visibleWhen: DashboardConditionDef? = null,
    val hiddenWhen: DashboardConditionDef? = null
)

@Serializable
data class FilterFieldDef(
    val id: String? = null,
    val field: String? = null,
    val label: String? = null,
    val optionLabel: String? = null,
    val placeholder: String? = null,
    val width: Int? = null,
    val operator: String? = null,
    val type: String? = null,
    val visibleWhen: DashboardConditionDef? = null,
    val hiddenWhen: DashboardConditionDef? = null,
    val options: List<OptionDef>? = null,
    val optionsDataSourceRef: String? = null,
    val optionValueField: String? = null,
    val optionLabelField: String? = null
) {
    internal val choiceSource get() = optionsDataSourceRef?.trim()?.takeIf { it.isNotBlank() && options.isNullOrEmpty() }
    internal val multiple get() = type?.endsWith("[]") == true || operator == "in"
}

@Serializable
data class ServiceDef(
    val endpoint: String? = null,
    val uri: String? = null,
    val method: String? = null
)

@Serializable
data class UniqueKeyDef(
    val field: String? = null,
    val parameter: String? = null
)

@Serializable
data class SelectorDef(
    val data: String? = null,
    val dataInfo: String? = null,
    val metrics: String? = null
)

@Serializable
data class PagingDef(
    val size: Int? = null,
    val enabled: Boolean? = null,
    val parameters: Map<String, String> = emptyMap(),
    val dataInfoSelectors: Map<String, String> = emptyMap(),
    val mode: String? = null,
    val aggregate: Boolean = false,
    val maxPages: Int? = null
)

@Serializable
data class ExecutionDef(
    val event: String? = null,
    val handler: String? = null,
    val args: List<String> = emptyList(),
    val parameters: List<ParameterDef> = emptyList(),
    val init: String? = null,
    val onError: String? = null,
    val onDone: String? = null,
    val onSuccess: String? = null,
    val async: Boolean? = null,
    val state: Map<String, JsonElement> = emptyMap(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap(),
    val prepareRead: PreparedDialogReadDef? = null
)

@Serializable
data class PreparedDialogReadDef(
    val dataSourceRef: String,
    val owner: PreparedDialogOwnerDef,
    val prepare: String,
    val pendingField: String? = null,
    val errorField: String? = null
)

@Serializable
data class PreparedDialogOwnerDef(val dataSourceRef: String, val identityField: String, val parameter: String)

@Serializable(with = ParameterDefSerializer::class)
data class ParameterDef(
    val name: String? = null,
    val kind: String? = null,
    @SerialName("in") val input: String? = null,
    val location: String? = null,
    val locationValue: JsonElement? = null,
    val from: String? = null,
    val to: String? = null,
    val direction: String? = null,
    val output: Boolean? = null,
    val value: JsonElement? = null,
    val selector: String? = null,
    val codec: JsonElement? = null,
    val defaultValue: JsonElement? = null,
    val required: Boolean? = null
)

object ParameterDefSerializer : KSerializer<ParameterDef> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): ParameterDef {
        val jsonDecoder = decoder as? JsonDecoder
            ?: throw SerializationException("ParameterDef can only be decoded from JSON")
        val obj = jsonDecoder.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("ParameterDef must be a JSON object")
        val locationElement = obj["location"]
        return ParameterDef(
            name = stringField(obj, "name"),
            kind = stringField(obj, "kind"),
            input = stringField(obj, "in"),
            location = (locationElement as? JsonPrimitive)?.contentOrNull,
            locationValue = locationElement,
            from = stringField(obj, "from"),
            to = stringField(obj, "to"),
            direction = stringField(obj, "direction"),
            output = boolField(obj, "output"),
            value = obj["value"],
            selector = stringField(obj, "selector"),
            codec = obj["codec"],
            required = boolField(obj, "required"),
            defaultValue = obj["default"]
        )
    }

    override fun serialize(encoder: Encoder, value: ParameterDef) {
        val jsonEncoder = encoder as? JsonEncoder
            ?: throw SerializationException("ParameterDef can only be encoded as JSON")
        val obj = linkedMapOf<String, JsonElement>()
        putString(obj, "name", value.name)
        putString(obj, "kind", value.kind)
        putString(obj, "in", value.input)
        value.locationValue?.let { obj["location"] = it }
            ?: value.location?.let { obj["location"] = JsonPrimitive(it) }
        putString(obj, "from", value.from)
        putString(obj, "to", value.to)
        putString(obj, "direction", value.direction)
        value.output?.let { obj["output"] = JsonPrimitive(it) }
        value.value?.let { obj["value"] = it }
        putString(obj, "selector", value.selector)
        value.codec?.let { obj["codec"] = it }
        value.required?.let { obj["required"] = JsonPrimitive(it) }
        value.defaultValue?.let { obj["default"] = it }
        jsonEncoder.encodeJsonElement(JsonObject(obj))
    }

    private fun stringField(obj: JsonObject, key: String): String? =
        (obj[key] as? JsonPrimitive)?.contentOrNull

    private fun boolField(obj: JsonObject, key: String): Boolean? =
        (obj[key] as? JsonPrimitive)?.booleanOrNull

    private fun putString(obj: MutableMap<String, JsonElement>, key: String, value: String?) {
        if (value != null) {
            obj[key] = JsonPrimitive(value)
        }
    }
}

fun ParameterDef.locationElement(): JsonElement? =
    locationValue ?: location?.let { JsonPrimitive(it) }

fun ParameterDef.locationAny(): Any? =
    locationElement()?.takeUnless { it is JsonNull }?.let(JsonUtil::elementToAny)

// Constants retain their literal type unless the author explicitly selects a codec.
internal fun ParameterDef.constantValue(): Any? {
    // JSON null is an explicit literal. Resolve presence before converting to Kotlin.
    val raw = (locationElement() ?: value ?: defaultValue)?.let(JsonUtil::elementToAny) ?: return null
    val name = when (val spec = codec) {
        is JsonObject -> (spec["name"] as? JsonPrimitive)?.content
        is JsonPrimitive -> spec.content
        else -> null
    }
    return when (name?.lowercase()) {
        "json" -> if (raw is String) JsonUtil.elementToAny(JsonUtil.json.parseToJsonElement(raw)) else raw
        "boolean", "bool" -> when (raw.toString().trim().lowercase()) {
            "1", "true" -> true
            "0", "false" -> false
            else -> raw
        }
        else -> raw
    }
}

@Serializable
data class ChatDef(
    val on: List<ExecutionDef> = emptyList(),
    val header: ChatHeaderDef? = null,
    val showUpload: Boolean? = null,
    val uploadField: String? = null,
    val showMic: Boolean? = null,
    val showSettings: Boolean? = null,
    val showAbort: Boolean? = null,
    val showTools: Boolean? = null,
    val commandCenter: Boolean? = null,
    val abortVisible: JsonElement? = null,
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

@Serializable
data class ChatHeaderDef(
    val title: String? = null,
    val left: List<ChatHeaderButtonDef> = emptyList(),
    val right: List<ChatHeaderButtonDef> = emptyList()
)

@Serializable
data class ChatHeaderButtonDef(
    val icon: String? = null,
    val label: String? = null,
    val on: List<ExecutionDef> = emptyList(),
    val target: JsonElement? = null,
    val targetOverrides: Map<String, JsonElement> = emptyMap()
)

// Runtime state containers

data class WindowState(
    val windowId: String,
    val windowKey: String,
    val windowTitle: String,
    val inTab: Boolean = true,
    val parameters: Map<String, Any?> = emptyMap(),
    val inlineMetadata: WindowMetadata? = null,
    val isModal: Boolean = false,
    val conversationId: String? = null,
    val presentation: String? = null,
    val region: String? = null,
    val workspaceSharePct: Int? = null,
    val workspaceMinHeight: Int? = null,
    val parentKey: String? = null
)

data class SelectionState(
    val selected: Map<String, Any?>? = null,
    val selection: List<Map<String, Any?>> = emptyList(),
    val rowIndex: Int = -1
)

data class InputState(
    val filter: Map<String, Any?> = emptyMap(),
    val parameters: Map<String, Any?> = emptyMap(),
    val page: Int? = null,
    val fetch: Boolean = false,
    val refresh: Boolean = false,
    internal val preparedGuard: (() -> Boolean)? = null,
    internal val preparedWindowForm: Map<String, Any?>? = null,
    internal val preparedMetadata: WindowMetadata? = null,
    internal val preparedDispatchId: String? = null,
    internal val preparedReadPermit: NativeReportReadPermit? = null,
    internal val requireCommandRecords: Boolean = false,
    internal val rawCommandReceipt: Boolean = false,
    internal val reviewedWriter: ReviewedWriterDispatch? = null,
    @kotlinx.serialization.Transient internal val installReviewedInputAtDispatch: Boolean = false,
    internal val refreshOwner: (() -> Boolean)? = null,
    internal val refreshBypassCache: Boolean = false,
    internal val checkRefreshDependencies: Boolean = false,
    internal val synchronizeForm: Boolean = false,
    internal val retainRefreshSelection: Boolean = false
)

data class ControlState(
    val loading: Boolean = false,
    val error: String? = null,
    val inactive: Boolean = false,
    val resolved: Boolean = false,
    val warnings: List<String> = emptyList(),
    val requestId: String? = null
)

internal fun ControlState.bindingValues(): Map<String, Any?> =
    mapOf("loaded" to resolved, "loading" to loading, "stale" to !resolved, "error" to error, "inactive" to inactive)

data class DialogState(
    val open: Boolean = false,
    val selectionMode: String? = null,
    val props: Map<String, Any?> = emptyMap(),
    val args: Map<String, Any?> = emptyMap(),
    val initializing: Boolean = false,
    val initializationError: String? = null,
    val sourceDataSourceRef: String? = null,
    internal val verifiedSelection: VerifiedDialogSelection? = null,
    internal val reviewedScope: ReviewedDialogScope? = null,
    internal val onDismiss: ((DialogState?) -> Unit)? = null
) {
    // Held under the runtime lock. A new presentation never inherits an in-flight open.
    internal var pendingTarget: PendingWindowResult? = null
}
