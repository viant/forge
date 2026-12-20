package com.viant.forgeandroid.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.History
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.material3.Switch
import com.viant.forgeandroid.runtime.ReportBuilderOptions
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.viant.forgeandroid.runtime.ChartAxisDef
import com.viant.forgeandroid.runtime.ChartDef
import com.viant.forgeandroid.runtime.ChartSeriesDef
import com.viant.forgeandroid.runtime.ChartValueOption
import com.viant.forgeandroid.runtime.ContainerDef
import com.viant.forgeandroid.runtime.ControlState
import com.viant.forgeandroid.runtime.DashboardReportBuilderDef
import com.viant.forgeandroid.runtime.DataSourceContext
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.JsonUtil
import com.viant.forgeandroid.runtime.ReportBuilderLookupDescriptor
import com.viant.forgeandroid.runtime.ReportBuilderChartSpecDef
import com.viant.forgeandroid.runtime.ReportBuilderDimensionDef
import com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef
import com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterGroupDef
import com.viant.forgeandroid.runtime.ReportBuilderMeasureDef
import com.viant.forgeandroid.runtime.ReportBuilderStaticFilterDef
import com.viant.forgeandroid.runtime.SelectorUtil
import com.viant.forgeandroid.runtime.WindowMetadata
import com.viant.forgeandroid.runtime.invokeReportBuilderHook
import com.viant.forgeandroid.runtime.lookupReportBuilderDescriptor
import com.viant.forgeandroid.runtime.lowerReportBuilderPredicates
import com.viant.forgeandroid.runtime.setWindowFormValue
import com.viant.forgeandroid.runtime.windowFormValue
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.LocalDate
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.pow
import kotlin.math.round

private const val REPORT_BUILDER_PRESET_STORAGE = "forge_report_builder_presets"

@Serializable
private data class StoredReportBuilderChartPreset(
    val title: String,
    val settingsHash: String,
    val chartSpec: ReportBuilderChartSpecDef,
    val updatedAt: Long
)

@Serializable
internal data class StoredReportBuilderState(
    val selectedMeasures: List<String> = emptyList(),
    val selectedDimensions: List<String> = emptyList(),
    val chartSpec: ReportBuilderChartSpecDef? = null,
    val viewMode: String = "table",
    val staticFilters: Map<String, StoredStaticFilterValue> = emptyMap(),
    val dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>> = emptyMap(),
    val dynamicFilterDrafts: Map<String, String> = emptyMap(),
    // Legacy fields kept only so previously persisted state can still decode.
    val dynamicFilterValues: Map<String, String> = emptyMap(),
    val dynamicFilterSelections: Map<String, List<ReportBuilderDynamicSelectionState>> = emptyMap(),
    val activeDynamicFilterKeys: List<String> = emptyList(),
    val reportOptions: Map<String, JsonElement> = emptyMap(),
    val authoredState: Map<String, JsonElement> = emptyMap()
)

@Serializable
internal data class ReportBuilderDynamicSelectionState(
    val value: JsonElement,
    val label: String,
    val group: String = "",
    val record: Map<String, JsonElement> = emptyMap()
)

@Serializable
internal data class ReportBuilderDynamicRowState(
    val id: String,
    val filterId: String,
    val enabled: Boolean = true,
    val selections: List<ReportBuilderDynamicSelectionState> = emptyList()
)

internal data class ReportBuilderStateValues(
    val selectedMeasures: List<String>,
    val selectedDimensions: List<String>,
    val chartSpec: ReportBuilderChartSpecDef?,
    val viewMode: String,
    val staticFilters: Map<String, Any?>,
    val dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>,
    val dynamicFilterDrafts: Map<String, String> = emptyMap(),
    val reportOptions: Map<String, JsonElement> = emptyMap(),
    val authoredState: Map<String, JsonElement> = emptyMap()
)

@Serializable
internal sealed class StoredStaticFilterValue {
    @Serializable
    data class ListValue(val values: List<String>) : StoredStaticFilterValue()

    @Serializable
    data class DateRangeValue(val start: String, val end: String) : StoredStaticFilterValue()
}

private data class AggregatedRow(
    val values: Map<String, Any?>
)

private data class DynamicFamilyOption(
    val key: String,
    val label: String,
    val includeFilter: ReportBuilderDynamicFilterDef? = null,
    val excludeFilter: ReportBuilderDynamicFilterDef? = null
)

private data class DynamicFamilyRow(
    val row: ReportBuilderDynamicRowState,
    val direction: String,
    val optionKey: String
)

internal data class ResolvedReportBuilderVariant(
    val builderRef: String,
    val dataSourceRef: String?,
    val config: DashboardReportBuilderDef?,
    val missing: Boolean = false
)

internal fun resolveReportBuilderVariant(
    container: ContainerDef,
    windowForm: Map<String, Any?>
): ResolvedReportBuilderVariant {
    val variants = container.reportBuilders.ifEmpty { container.dashboard?.reportBuilders.orEmpty() }
    val requestedRef = windowForm["reportBuilderRef"]?.toString()?.trim().orEmpty()
    val defaultRef = container.reportBuilderRef?.trim()
        ?.takeIf { it.isNotBlank() }
        ?: container.dashboard?.reportBuilderRef?.trim().orEmpty()
    val builderRef = requestedRef.ifBlank { defaultRef }
    val variant = builderRef.takeIf { it.isNotBlank() }?.let(variants::get)

    if (requestedRef.isNotBlank() && requestedRef != defaultRef && variant == null) {
        return ResolvedReportBuilderVariant(
            builderRef = requestedRef,
            dataSourceRef = null,
            config = null,
            missing = true
        )
    }

    return ResolvedReportBuilderVariant(
        builderRef = builderRef,
        dataSourceRef = variant?.dataSourceRef?.takeIf { it.isNotBlank() } ?: container.dataSourceRef,
        config = variant?.reportBuilder ?: container.dashboard?.reportBuilder,
        missing = false
    )
}

@Composable
fun ReportBuilderRenderer(
    runtime: ForgeRuntime,
    window: com.viant.forgeandroid.runtime.WindowContext,
    container: ContainerDef
) {
    // Forge Android always renders inside a mobile application, including on
    // tablets. Keep the result surface focused on one full-width view at a time
    // and leave the desktop-only measure/breakdown editor to the web builder.
    val compactPresentation = true
    val windowFormSignal = window.windowFormSignal()
    val windowForm by windowFormSignal.flow.collectAsState(initial = windowFormSignal.peek())
    val inputMetadataSnapshot=window.metadata.peek()
    val variant = remember(container, windowForm) {
        resolveReportBuilderVariant(container, windowForm)
    }
    if (variant.missing) {
        ReportBuilderPlaceholder(container, "Report builder variant not found: ${variant.builderRef}")
        return
    }
    val rawConfig = variant.config
    if (rawConfig == null) {
        ReportBuilderPlaceholder(container, "Missing report builder config")
        return
    }
    val config = remember(rawConfig) { lowerReportBuilderPredicates(rawConfig) }
    val dataSourceRef = variant.dataSourceRef
    if (dataSourceRef.isNullOrBlank()) {
        ReportBuilderPlaceholder(container, "Missing dataSourceRef")
        return
    }
    val context = window.contextOrNull(dataSourceRef) ?: run {
        ReportBuilderPlaceholder(container, "Missing data source context")
        return
    }
    DisposableEffect(runtime, window.windowId, variant.builderRef, dataSourceRef) {
        val lease = runtime.registerVisibleWindowDependency(window.windowId, dataSourceRef)
        onDispose { runtime.removeVisibleWindowDependency(lease) }
    }
    val rows by context.collection.flow.collectAsState(initial = emptyList())
    val control by context.control.flow.collectAsState(initial = context.control.peek())

    val allMeasures = remember(config) { config.measures + config.computedMeasures }
    val visibleMeasures = remember(config) { allMeasures.filter { it.hidden != true } }
    val visibleDimensions = remember(config) { config.dimensions.filter { it.hidden != true } }
    val visibleDynamicGroups = remember(config) {
        val hidden = config.hiddenDynamicGroupIds.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
        if (hidden.isEmpty()) config.dynamicFilterGroups else config.dynamicFilterGroups.filter { (it.id ?: it.label ?: "") !in hidden }
    }
    val explicitChartMode = remember(config) { config.result?.chartCreationMode == "explicit" }
    val baseBuilderStateKey = remember(container.stateKey, container.id) {
        (container.stateKey ?: container.id ?: "reportBuilder").trim().ifBlank { "reportBuilder" }
    }
    val builderStateKey = remember(baseBuilderStateKey, variant.builderRef) {
        reportBuilderVariantStateKey(baseBuilderStateKey, variant.builderRef)
    }
    val authoredDocument = remember(windowForm, builderStateKey) { reportBuilderAuthoredDocument(windowForm, builderStateKey) }
    val presetStorageKey = remember(container.id, variant.builderRef) {
        reportBuilderVariantStateKey(container.id ?: "reportBuilder", variant.builderRef)
    }
    var selectedMeasures by remember(config, builderStateKey) { mutableStateOf(defaultMeasureKeys(visibleMeasures, config.primaryMeasure)) }
    var selectedDimensions by remember(config, builderStateKey) { mutableStateOf(defaultDimensionKeys(visibleDimensions)) }
    var chartSpec by remember(config, builderStateKey) { mutableStateOf<ReportBuilderChartSpecDef?>(null) }
    var viewMode by remember(config, builderStateKey) { mutableStateOf(if (explicitChartMode) "table" else (config.result?.defaultMode ?: "chart")) }
    var previousMenuExpanded by remember { mutableStateOf(false) }
    var reportOptions by remember(config, builderStateKey) { mutableStateOf(emptyMap<String, JsonElement>()) }
    val effectiveReportOptions = ReportBuilderOptions.effective(config.reportOptions, reportOptions)
    var staticFilters by remember(config, builderStateKey) {
        mutableStateOf(defaultReportBuilderStaticFilters(config.staticFilters))
    }
    var authoredState by remember(config, builderStateKey) { mutableStateOf(reportBuilderDefaultAuthorState(config)) }
    var dynamicGroups by remember(config, builderStateKey) { mutableStateOf(emptyMap<String, List<ReportBuilderDynamicRowState>>()) }
    var dynamicFilterDrafts by remember(config, builderStateKey) { mutableStateOf(emptyMap<String, String>()) }
    var restoredStoredState by remember(config, window.windowId, builderStateKey) { mutableStateOf(false) }
    var frozenRestoredValues by remember(config, window.windowId, builderStateKey) { mutableStateOf<ReportBuilderStateValues?>(null) }
    var appliedPrefillSignature by remember(config, window.windowId, builderStateKey) { mutableStateOf("") }
    var pendingAutoChartRequestSignature by remember(config, window.windowId, builderStateKey) { mutableStateOf("") }
    var lastAutoAppliedChartRequestSignature by remember(config, window.windowId, builderStateKey) { mutableStateOf("") }
    var lastObservedChartLoading by remember(config, window.windowId, builderStateKey) { mutableStateOf(false) }
    var filtersExpanded by remember(config, window.windowId, builderStateKey, compactPresentation) {
        mutableStateOf(!compactPresentation)
    }
    var lastObservedFilterLoading by remember(config, window.windowId, builderStateKey) { mutableStateOf(false) }
    var lastAutoCollapsedRequestSignature by remember(config, window.windowId, builderStateKey) { mutableStateOf("") }
    val coroutineScope = rememberCoroutineScope()
    val settingsHash = remember(selectedDimensions, selectedMeasures) { buildSettingsHash(selectedDimensions, selectedMeasures) }
    val stateValues = remember(selectedMeasures, selectedDimensions, chartSpec, viewMode, staticFilters, dynamicGroups, dynamicFilterDrafts, reportOptions, authoredState) {
        ReportBuilderStateValues(
            selectedMeasures = selectedMeasures,
            selectedDimensions = selectedDimensions,
            chartSpec = chartSpec,
            viewMode = viewMode,
            staticFilters = staticFilters,
            dynamicGroups = dynamicGroups,
            dynamicFilterDrafts = dynamicFilterDrafts,
            reportOptions = effectiveReportOptions,
            authoredState = authoredState
        )
    }
    fun applyStateValues(values: ReportBuilderStateValues) {
        authoredState = values.authoredState
        selectedMeasures = values.selectedMeasures
        selectedDimensions = values.selectedDimensions
        chartSpec = values.chartSpec
        viewMode = values.viewMode
        reportOptions = ReportBuilderOptions.effective(config.reportOptions, values.reportOptions)
        staticFilters = values.staticFilters
        dynamicGroups = values.dynamicGroups
        dynamicFilterDrafts = values.dynamicFilterDrafts
    }
    val hookState = remember(config, stateValues) {
        currentReportBuilderHookState(stateValues)
    }
    val frozenCandidate = authoredDocument?.let { doc -> runtime.frozenNativeReportAdmission(window.windowId,variant.builderRef.orEmpty(),builderStateKey,
        config.authoredConfiguration ?: JsonUtil.json.encodeToJsonElement(DashboardReportBuilderDef.serializer(),config).jsonObject,doc) }
    val trustedFrozen = frozenCandidate?.takeIf { frozenRestoredValues == null || frozenRestoredValues == stateValues }
    SideEffect { if(frozenCandidate!=null && trustedFrozen==null) runtime.frozenNativeReports.closeWindow(window.windowId) }
    var preparedReport by remember(window.windowId, builderStateKey, config) { mutableStateOf<com.viant.forgeandroid.runtime.PreparedReportRequest?>(null) }
    var initializationError by remember(window.windowId, builderStateKey, config) { mutableStateOf<String?>(null) }
    val formRevision = com.viant.forgeandroid.runtime.reportPreparationFormRevision(windowForm, inputMetadataSnapshot)
    val stateRevision = com.viant.forgeandroid.runtime.reportPreparationFingerprint(JsonObject(mapOf(
        "state" to JsonUtil.anyToElement(hookState), "config" to com.viant.forgeandroid.runtime.reportBuilderHookConfiguration(config))))
    val prefillAcknowledgmentKey = com.viant.forgeandroid.runtime.reportPreparationFingerprint(JsonObject(mapOf(
        "builderRef" to JsonPrimitive(variant.builderRef.orEmpty()), "stateKey" to JsonPrimitive(builderStateKey),
        "prefill" to JsonUtil.anyToElement(windowForm["prefill"]),
        "prefillRevision" to JsonUtil.anyToElement(JsonUtil.asStringMap(windowForm["__forge"])["prefillRevision"] ?: 0))))
    val prefillAcknowledged = runtime.observeReportPrefill(window.windowId, prefillAcknowledgmentKey, formRevision)
    val preparationIdentity = com.viant.forgeandroid.runtime.ReportPreparationIdentity(window.windowId, variant.builderRef.orEmpty(), formRevision, stateRevision)
    val visiblePreparation = trustedFrozen?.admission?.preparation ?: preparedReport?.takeIf { it.identity == preparationIdentity }
        ?: com.viant.forgeandroid.runtime.PreparedReportRequest(preparationIdentity, if (initializationError == null) "pending" else "error", dataSourceRef,
            reason = initializationError, hookStatus = if (initializationError == null) "completed" else "unavailable")
    val primaryGate = com.viant.forgeandroid.runtime.preparedReportPrimaryGate(preparationIdentity, visiblePreparation)
    val requestPayload = if (primaryGate.status == "ready") JsonUtil.asStringMap(JsonUtil.elementToAny(primaryGate.request ?: JsonNull)) else emptyMap()
    SideEffect {
        runtime.publishPreparedReportRequest(visiblePreparation)
        if (primaryGate.status == "ready" && runtime.reportPreparationIsCurrent(visiblePreparation)) {
            runtime.acknowledgeReportPrefill(window.windowId, prefillAcknowledgmentKey, visiblePreparation)
        }
    }
    var lookupDescriptors by remember(config) { mutableStateOf<Map<String, ReportBuilderLookupDescriptor>>(emptyMap()) }
    LaunchedEffect(preparationIdentity, restoredStoredState, initializationError, appliedPrefillSignature) {
        if(trustedFrozen!=null) { preparedReport=trustedFrozen.admission.preparation;return@LaunchedEffect }
        if (!restoredStoredState || initializationError != null) return@LaunchedEffect
        val initialPrefillRevision = reportBuilderPrefillSignature(windowForm)
        if (initialPrefillRevision.isNotBlank() && appliedPrefillSignature != initialPrefillRevision) return@LaunchedEffect
        try {
            val enforceInitialIntent = !runtime.reportPrefillAcknowledged(window.windowId, prefillAcknowledgmentKey)
            val required = if (enforceInitialIntent) reportBuilderInitialIntentBindings(config, windowForm) else emptyList()
            val generationClock = java.time.Instant.now()
            val generationZone = java.time.ZoneId.systemDefault()
            val capturedAuthorState=JsonUtil.anyToElement(windowForm[builderStateKey]) as? JsonObject
            val capturedPrefillIdentity=com.viant.forgeandroid.runtime.nativeReportPrefillIdentity(JsonUtil.anyToElement(windowForm).jsonObject)
            val capturedMetadata=inputMetadataSnapshot
            if(variant.builderRef.isNotBlank()) {
                val selectedConfig=capturedMetadata?.let { com.viant.forgeandroid.runtime.nativeReportMetadataConfiguration(JsonUtil.json.encodeToJsonElement(com.viant.forgeandroid.runtime.WindowMetadata.serializer(),it),variant.builderRef) }
                val authorConfig=config.authoredConfiguration ?: JsonUtil.json.encodeToJsonElement(DashboardReportBuilderDef.serializer(),config).jsonObject
                if(selectedConfig?.first!=authorConfig || selectedConfig?.second!=dataSourceRef) {
                    preparedReport=com.viant.forgeandroid.runtime.PreparedReportRequest(preparationIdentity,"pending",dataSourceRef,reason="stale-metadata")
                    return@LaunchedEffect
                }
            }
            val request = withContext(Dispatchers.Default) {
                val built = applyReportBuilderChartDataPolicy(config, buildReportBuilderRequestPayload(
                    config, selectedMeasures, selectedDimensions, staticFilters, dynamicGroups, hookState,
                    capturedNow = generationClock, capturedZone = generationZone,
                    hookInvoker = { name, props -> invokeReportBuilderHook(capturedMetadata, name, props) }))
                if (config.hooks?.buildRequest.isNullOrBlank() && enforceInitialIntent) mergeReportBuilderPrefillIntoRequest(config, built, windowForm) else built
            }
            val ready = com.viant.forgeandroid.runtime.PreparedReportRequest(preparationIdentity, "ready", dataSourceRef,
                JsonUtil.anyToElement(request).jsonObject, JsonUtil.anyToElement(hookState).jsonObject, required, publishedSources = config.dataSources, capturedTimeMillis = generationClock.toEpochMilli(), capturedZoneId = generationZone.id,capturedAuthorState=capturedAuthorState,capturedPrefillIdentity=capturedPrefillIdentity)
            val gate = com.viant.forgeandroid.runtime.preparedReportPrimaryGate(preparationIdentity, ready)
            preparedReport = if (gate.status == "ready") ready else ready.copy(status = "error", reason = gate.reason)
        } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) {
            preparedReport = com.viant.forgeandroid.runtime.PreparedReportRequest(preparationIdentity, "error", dataSourceRef, reason = "unsupported-binding", hookStatus = "unavailable")
        }
    }
    LaunchedEffect(config, hookState) {
        lookupDescriptors = withContext(Dispatchers.Default) {
            buildLookupDescriptorsForWindow(window, config, hookState)
        }
    }
    val preferences = LocalContext.current.getSharedPreferences(REPORT_BUILDER_PRESET_STORAGE, Context.MODE_PRIVATE)
    var storedPresets by remember(settingsHash, presetStorageKey) {
        mutableStateOf(loadStoredPresets(preferences, presetStorageKey).filter { it.settingsHash == settingsHash })
    }
    val currentPrefillSignature = remember(windowForm) { reportBuilderPrefillSignature(windowForm) }
    val requestSignature = remember(requestPayload) { JsonUtil.anyToElement(requestPayload).toString() }
    // Authored execution owns its primary read after durable admission.
    // Frozen completed artifacts never reopen preview queries.
    val canAutoPreviewPrimary = authoredDocument == null && windowForm["executeOnOpen"] != false

    val filteredRows = remember(rows, staticFilters, config.staticFilters) {
        applyStaticFilters(rows, config.staticFilters, staticFilters)
    }
    val aggregatedRows = remember(filteredRows, selectedDimensions, selectedMeasures, config) {
        aggregateRows(filteredRows, selectedDimensions, selectedMeasures, config)
    }
    val activeFilterCount = remember(config.staticFilters, config.hiddenDynamicGroupIds, staticFilters, dynamicGroups) {
        activeReportBuilderFilterCount(
            staticFilters = config.staticFilters,
            staticState = staticFilters,
            dynamicGroups = dynamicGroups,
            hiddenDynamicGroupIds = config.hiddenDynamicGroupIds.toSet()
        )
    }
    val hasFilterControls = config.reportOptions.isNotEmpty() || config.staticFilters.isNotEmpty() || config.dynamicFilterGroups.isNotEmpty() || config.dynamicFilterFamilies.isNotEmpty()

    val currentChartSpec = chartSpec
    val chartRows = remember(aggregatedRows, currentChartSpec) {
        buildChartRows(aggregatedRows, currentChartSpec)
    }
    val chartDef = remember(aggregatedRows, currentChartSpec, visibleMeasures, visibleDimensions) {
        buildChartDef(aggregatedRows, currentChartSpec, visibleMeasures, visibleDimensions)
    }
    val reportColumnLabels = remember(selectedDimensions, selectedMeasures, visibleDimensions, visibleMeasures) {
        buildMap {
            selectedDimensions.forEach { put(it, resolveDimensionLabel(it, visibleDimensions)) }
            selectedMeasures.forEach { put(it, resolveMeasureLabel(it, visibleMeasures)) }
        }
    }

    LaunchedEffect(config, window.windowId, builderStateKey) {
        if (!restoredStoredState) {
            val restored = loadStoredStateFromWindowForm(runtime, window.windowId, builderStateKey)
            if(trustedFrozen!=null && restored==null) { initializationError="unsupported-stored-author-state";return@LaunchedEffect }
            val initialValues = restored?.toReportBuilderStateValues(config) ?: stateValues
            val initialized = try { withContext(Dispatchers.Default) {
                if (restored != null && (trustedFrozen!=null || runtime.reportPrefillAcknowledged(window.windowId, prefillAcknowledgmentKey))) initialValues else applyReportBuilderInitializeStateHook(
                    metadata = window.metadata.peek(),
                    config = config,
                    values = initialValues,
                    windowForm = windowForm
                )
            } } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
            catch (_: Exception) { initializationError = "unsupported-initialization-hook"; return@LaunchedEffect }
            applyStateValues(initialized)
            if(trustedFrozen!=null) frozenRestoredValues=initialized.copy(reportOptions=ReportBuilderOptions.effective(config.reportOptions,initialized.reportOptions))
            if (currentPrefillSignature.isNotBlank()) {
                appliedPrefillSignature = currentPrefillSignature
            }
            if (restored == null || initialized != initialValues) {
                persistStoredStateToWindowForm(
                    runtime = runtime,
                    windowId = window.windowId,
                    stateKey = builderStateKey,
                    state = initialized.toStoredReportBuilderState()
                )
            }
            restoredStoredState = true
        }
    }

    LaunchedEffect(currentPrefillSignature, restoredStoredState) {
        if(trustedFrozen!=null) { appliedPrefillSignature=currentPrefillSignature;return@LaunchedEffect }
        if (!restoredStoredState || currentPrefillSignature.isBlank() || appliedPrefillSignature == currentPrefillSignature) {
            return@LaunchedEffect
        }
        val next = try { withContext(Dispatchers.Default) {
            applyReportBuilderInitializeStateHook(
                metadata = window.metadata.peek(),
                config = config,
                values = stateValues,
                windowForm = windowForm
            )
        } } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { initializationError = "unsupported-initialization-hook"; return@LaunchedEffect }
        appliedPrefillSignature = currentPrefillSignature
        if (next != stateValues) {
            applyStateValues(next)
        }
    }

    LaunchedEffect(visiblePreparation, restoredStoredState, canAutoPreviewPrimary) {
        if (restoredStoredState && primaryGate.status == "ready" && canAutoPreviewPrimary && runtime.reportPreparationIsCurrent(visiblePreparation)) {
            context.setPreparedInputParameters(requestPayload) { runtime.reportPreparationIsCurrent(visiblePreparation) }
        }
    }
    val canPersistStateSnapshot=restoredStoredState && (trustedFrozen==null || frozenRestoredValues!=stateValues)
    LaunchedEffect(selectedMeasures, selectedDimensions, chartSpec, viewMode, staticFilters, dynamicGroups, dynamicFilterDrafts, reportOptions,canPersistStateSnapshot) {
        if (!canPersistStateSnapshot) return@LaunchedEffect
        persistStoredStateToWindowForm(
            runtime = runtime,
            windowId = window.windowId,
            stateKey = builderStateKey,
            state = stateValues.toStoredReportBuilderState()
        )
    }

    fun applyChart(next: ReportBuilderChartSpecDef, persist: Boolean = true) {
        chartSpec = normalizeChartSpec(next)
        viewMode = "chart"
        if (persist) {
            val updated = upsertPreset(
                loadStoredPresets(preferences, presetStorageKey),
                StoredReportBuilderChartPreset(
                    title = next.title ?: generatedTitle(next, visibleMeasures, visibleDimensions),
                    settingsHash = settingsHash,
                    chartSpec = normalizeChartSpec(next),
                    updatedAt = System.currentTimeMillis()
                )
            )
            saveStoredPresets(preferences, presetStorageKey, updated)
            storedPresets = updated.filter { it.settingsHash == settingsHash }
        }
    }

    LaunchedEffect(restoredStoredState, explicitChartMode, config.result?.autoApplyDefaultChartOnResult, requestSignature) {
        if (!restoredStoredState || !explicitChartMode || config.result?.autoApplyDefaultChartOnResult != true) {
            return@LaunchedEffect
        }
        if (requestSignature.isBlank()) {
            return@LaunchedEffect
        }
        pendingAutoChartRequestSignature = requestSignature
    }

    LaunchedEffect(
        restoredStoredState,
        explicitChartMode,
        config.result?.autoApplyDefaultChartOnResult,
        control.loading,
        control.error,
        requestSignature,
        pendingAutoChartRequestSignature,
        chartSpec,
        aggregatedRows,
        selectedMeasures,
        selectedDimensions,
    ) {
        val completedFetch = lastObservedChartLoading && !control.loading && control.error.isNullOrBlank()
        lastObservedChartLoading = control.loading
        if (!restoredStoredState || !explicitChartMode || config.result?.autoApplyDefaultChartOnResult != true || !completedFetch) {
            return@LaunchedEffect
        }
        if (chartSpec != null || aggregatedRows.isEmpty()) {
            pendingAutoChartRequestSignature = ""
            return@LaunchedEffect
        }
        if (pendingAutoChartRequestSignature != requestSignature || lastAutoAppliedChartRequestSignature == requestSignature) {
            return@LaunchedEffect
        }
        val autoChartSpec = resolveAutoAppliedReportBuilderChartSpec(
            config = config,
            selectedMeasures = selectedMeasures,
            selectedDimensions = selectedDimensions,
        )
        pendingAutoChartRequestSignature = ""
        if (autoChartSpec == null) {
            return@LaunchedEffect
        }
        applyChart(autoChartSpec, persist = false)
        lastAutoAppliedChartRequestSignature = requestSignature
    }

    LaunchedEffect(restoredStoredState, control.loading, control.error, requestSignature, rows) {
        val completedFetch = lastObservedFilterLoading && !control.loading && control.error.isNullOrBlank()
        lastObservedFilterLoading = control.loading
        if (!restoredStoredState || !completedFetch) {
            return@LaunchedEffect
        }
        if (shouldAutoCollapseReportBuilderFilters(
                hasRows = rows.isNotEmpty(),
                completedRequestSignature = requestSignature,
                lastCollapsedRequestSignature = lastAutoCollapsedRequestSignature
            )
        ) {
            lastAutoCollapsedRequestSignature = requestSignature
            filtersExpanded = false
        }
    }

    ReportBuilderPanel(
        // Authored report runtime owns its title and subtitle. Avoid the nested,
        // duplicated heading visible in the previous phone layout.
        title = if (authoredDocument == null) config.title?.takeIf { it.isNotBlank() } ?: container.title else null,
        subtitle = if (authoredDocument == null) config.subtitle?.takeIf { it.isNotBlank() } ?: container.subtitle else null,
        compactPresentation = compactPresentation
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (runtime.reportRequestInspectionOnly) Text("Debug request inspection: ${visiblePreparation.status}. Report execution is disabled.", style = MaterialTheme.typography.bodySmall)
            if (!compactPresentation) {
                ChipSection(
                    title = "Measures",
                    items = visibleMeasures.map { reportBuilderMeasureLabel(it) to reportBuilderMeasureKey(it) },
                    selected = selectedMeasures,
                    onToggle = { key ->
                        selectedMeasures = toggleKey(selectedMeasures, key).ifEmpty { listOf(key) }
                    }
                )
                BreakdownSection(
                    title = "Breakdowns",
                    items = visibleDimensions.map { reportBuilderDimensionLabel(it) to reportBuilderDimensionKey(it) },
                    selected = selectedDimensions,
                    onAdd = { key ->
                        if (!selectedDimensions.contains(key)) {
                            selectedDimensions = selectedDimensions + key
                        }
                    },
                    onRemove = { key ->
                        val next = selectedDimensions.filterNot { it == key }
                        if (next.isNotEmpty()) {
                            selectedDimensions = next
                        }
                    }
                )
            }
            if (hasFilterControls) {
                ReportBuilderFilterSummary(
                    activeFilterCount = activeFilterCount + ReportBuilderOptions.normalize(config.reportOptions).count { effectiveReportOptions[it.name] != it.defaultValue },
                    expanded = filtersExpanded,
                    onToggle = { filtersExpanded = !filtersExpanded }
                )
            }
            if (filtersExpanded) {
                val options = ReportBuilderOptions.normalize(config.reportOptions)
                if (options.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Report options", style = MaterialTheme.typography.titleSmall)
                        TextButton(onClick = { reportOptions = emptyMap() }, enabled = options.any { effectiveReportOptions[it.name] != it.defaultValue }) { Text("Reset report options to defaults") }
                        options.forEach { option ->
                            val value = effectiveReportOptions[option.name]
                            Column {
                                if (option.type == "boolean") {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(option.label, modifier = Modifier.weight(1f))
                                        Switch(checked = value == JsonPrimitive(true), onCheckedChange = { reportOptions = reportOptions + (option.name to JsonPrimitive(it)) }, modifier = Modifier.semantics { contentDescription = option.label })
                                    }
                                } else if (option.values.isNotEmpty()) {
                                    var expanded by remember(option.name) { mutableStateOf(false) }
                                    Text(option.label)
                                    Box {
                                        TextButton(onClick = { expanded = true }) { Text(option.values.firstOrNull { it.first == value }?.second ?: "Select") }
                                        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                                            option.values.forEach { entry ->
                                                DropdownMenuItem(text = { Text(entry.second) }, onClick = { reportOptions = reportOptions + (option.name to entry.first); expanded = false })
                                            }
                                        }
                                    }
                                } else {
                                    OutlinedTextField(value = reportOptions[option.name]?.let(ReportBuilderOptions::text) ?: value?.let(ReportBuilderOptions::text).orEmpty(), onValueChange = { reportOptions = reportOptions + (option.name to JsonPrimitive(it)) }, label = { Text(option.label) })
                                }
                                if (option.description.isNotEmpty()) Text(option.description, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
                StaticFilterSection(config.staticFilters, staticFilters) { key, value ->
                    staticFilters = staticFilters.toMutableMap().apply { put(key, value) }
                }
                DynamicFilterBridgeSection(
                    groups = visibleDynamicGroups,
                    families = config.dynamicFilterFamilies,
                    unifiedFamilyRows = config.unifiedFamilyRows,
                    rowsByGroupId = dynamicGroups,
                    drafts = dynamicFilterDrafts,
                    isLookupAvailable = { groupId, filter ->
                        lookupDescriptors[reportBuilderLookupDescriptorKey(groupId, filter)] != null
                    },
                    onAddRow = { groupId, filterId ->
                        val row = ReportBuilderDynamicRowState(
                            id = java.util.UUID.randomUUID().toString(),
                            filterId = filterId,
                            enabled = true
                        )
                        dynamicGroups = dynamicGroups.toMutableMap().apply {
                            put(groupId, this[groupId].orEmpty() + row)
                        }
                    },
                    onChangeFilter = { groupId, rowId, filterId ->
                        dynamicGroups = dynamicGroups.toMutableMap().apply {
                            put(groupId, this[groupId].orEmpty().map { row ->
                                if (row.id == rowId) row.copy(filterId = filterId, selections = emptyList()) else row
                            })
                        }
                        dynamicFilterDrafts = dynamicFilterDrafts.toMutableMap().apply { remove(rowId) }
                    },
                    onToggleEnabled = { groupId, rowId ->
                        dynamicGroups = dynamicGroups.toMutableMap().apply {
                            put(groupId, this[groupId].orEmpty().map { row ->
                                if (row.id == rowId) row.copy(enabled = !row.enabled) else row
                            })
                        }
                    },
                    onRemoveRow = { groupId, rowId ->
                        dynamicGroups = dynamicGroups.toMutableMap().apply {
                            put(groupId, this[groupId].orEmpty().filterNot { it.id == rowId })
                        }
                        dynamicFilterDrafts = dynamicFilterDrafts.toMutableMap().apply { remove(rowId) }
                    },
                    onMoveRow = { fromGroupId, rowId, toGroupId, filterId, resetSelections ->
                        val row = dynamicGroups[fromGroupId].orEmpty().firstOrNull { it.id == rowId }
                        if (row != null) {
                            dynamicGroups = dynamicGroups.toMutableMap().apply {
                                put(fromGroupId, this[fromGroupId].orEmpty().filterNot { it.id == rowId })
                                put(
                                    toGroupId,
                                    this[toGroupId].orEmpty() + row.copy(
                                        filterId = filterId,
                                        selections = if (resetSelections) emptyList() else row.selections
                                    )
                                )
                            }
                            if (resetSelections) {
                                dynamicFilterDrafts = dynamicFilterDrafts.toMutableMap().apply { remove(rowId) }
                            }
                        }
                    },
                    onDraftChange = { rowId, value ->
                        dynamicFilterDrafts = dynamicFilterDrafts.toMutableMap().apply { put(rowId, value) }
                    },
                    onAddManualSelection = { groupId, rowId, filter ->
                        val selection = projectManualDynamicSelection(filter, dynamicFilterDrafts[rowId].orEmpty())
                        if (selection != null) {
                            dynamicGroups = dynamicGroups.toMutableMap().apply {
                                put(groupId, this[groupId].orEmpty().map { row ->
                                    if (row.id == rowId) {
                                        row.copy(
                                            selections = (row.selections + selection)
                                                .distinctBy { dynamicSelectionValueKey(it.value) }
                                        )
                                    } else {
                                        row
                                    }
                                })
                            }
                            dynamicFilterDrafts = dynamicFilterDrafts.toMutableMap().apply { put(rowId, "") }
                        }
                    },
                    onRemoveSelection = { groupId, rowId, selection ->
                        dynamicGroups = dynamicGroups.toMutableMap().apply {
                            put(groupId, this[groupId].orEmpty().map { row ->
                                if (row.id == rowId) row.copy(selections = row.selections.filterNot { it == selection }) else row
                            })
                        }
                    },
                    onPickSelection = { groupId, rowId, filter ->
                        coroutineScope.launch {
                            val descriptor = lookupDescriptors[reportBuilderLookupDescriptorKey(groupId, filter)]
                                ?: withContext(Dispatchers.Default) {
                                    lookupDescriptorForWindow(
                                        window = window,
                                        config = config,
                                        hookState = hookState,
                                        groupId = groupId,
                                        filter = filter
                                    )
                                }
                                ?: return@launch
                            val payload = runtime.openDialogAwaitResult(
                                windowId = window.windowId,
                                dialogId = descriptor.dialogId,
                                parameters = descriptor.parameters,
                                selectionMode = descriptor.selectionMode
                            ) ?: return@launch
                            val projected = projectLookupSelections(filter, payload)
                            if (projected.isEmpty()) return@launch
                            dynamicGroups = dynamicGroups.toMutableMap().apply {
                                put(groupId, this[groupId].orEmpty().map { row ->
                                    if (row.id == rowId) {
                                        row.copy(
                                            selections = if (filter.multiple == false) {
                                                listOf(projected.first())
                                            } else {
                                                (row.selections + projected)
                                                    .distinctBy { dynamicSelectionValueKey(it.value) }
                                            }
                                        )
                                    } else {
                                        row
                                    }
                                })
                            }
                        }
                    }
                )
            }

            if (authoredDocument == null && config.result?.chartCreationMode == "explicit" && chartSpec == null) {
                ChartTile(
                    title = "Create a chart from this table",
                    description = "Create a chart from the currently selected dimensions and measures.",
                    onCreate = {
                        quickChartSpec(visibleMeasures, visibleDimensions, selectedMeasures, selectedDimensions)?.let { applyChart(it) }
                    },
                    defaults = config.result.defaultChartSpecs,
                    onDefault = { applyChart(it) },
                    previous = storedPresets,
                    expanded = previousMenuExpanded,
                    onExpandedChange = { previousMenuExpanded = it },
                    onPrevious = { applyChart(it.chartSpec, persist = false) }
                )
            }

            if (authoredDocument == null && chartSpec != null) {
                if (compactPresentation) {
                    ReportBuilderCompactViewTabs(
                        viewMode = viewMode,
                        onViewModeChange = { viewMode = it }
                    )
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { viewMode = "table" }) { Text("Table") }
                        OutlinedButton(onClick = { viewMode = "chart" }) { Text("Chart") }
                        OutlinedButton(onClick = {
                            chartSpec = null
                            viewMode = "table"
                        }) {
                            Icon(Icons.Filled.Delete, contentDescription = null)
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Remove Chart")
                        }
                    }
                }
            }

            if (authoredDocument != null) {
                ReportBuilderAuthoredResult(
                    runtime = runtime,
                    window = window,
                    dashboardRoot = container,
                    config = config,
                    document = authoredDocument,
                    primaryRows = rows,
                    primaryControl = control,
                    primaryRequest = requestPayload,
                    runRequestId = JsonUtil.asStringMap(windowForm["reportRunRequest"])["id"]?.toString(),
                    preparation = visiblePreparation,
                    stateKey = builderStateKey
                )
            } else {
                ReportBuilderResultView(
                    viewMode = viewMode,
                    chartSpec = chartSpec,
                    chartDef = chartDef,
                    chartRows = chartRows,
                    control = control,
                    hasResolvedRows = control.loading || control.resolved || rows.isNotEmpty(),
                    tableRows = aggregatedRows,
                    tableColumns = selectedDimensions + selectedMeasures,
                    tableMeasureColumns = selectedMeasures.toSet(),
                    tableColumnLabels = reportColumnLabels,
                    compactPresentation = compactPresentation
                )
            }
        }
    }
}

/**
 * Table and chart are deliberately separate result views. On Android only the
 * selected view is composed, avoiding a desktop card-within-card layout and
 * keeping large chart/table trees out of memory when their tab is inactive.
 */
@Composable
private fun ReportBuilderResultView(
    viewMode: String,
    chartSpec: ReportBuilderChartSpecDef?,
    chartDef: ChartDef?,
    chartRows: List<Map<String, Any?>>,
    control: ControlState,
    hasResolvedRows: Boolean,
    tableRows: List<AggregatedRow>,
    tableColumns: List<String>,
    tableMeasureColumns: Set<String>,
    tableColumnLabels: Map<String, String>,
    compactPresentation: Boolean
) {
    if (viewMode == "chart" && chartSpec != null && chartDef != null) {
        ChartRenderer(
            rows = chartRows,
            chart = chartDef,
            control = control,
            hasResolvedRows = hasResolvedRows,
            // The sibling Table tab is the complete accessible data view. Do
            // not duplicate it beneath the chart and turn one tab into two.
            showDataFallback = false
        )
    } else {
        when {
            control.loading && tableRows.isEmpty() -> Text(
                "Loading report data…",
                color = Color(0xFF5F6B7C)
            )
            !control.error.isNullOrBlank() -> Text(
                reportBuilderLoadErrorMessage(control.error),
                color = Color(0xFFB42318)
            )
            else -> SimpleReportTable(
                rows = tableRows,
                columns = tableColumns,
                measureColumns = tableMeasureColumns,
                columnLabels = tableColumnLabels,
                compactPresentation = compactPresentation
            )
        }
    }
}

@Composable
private fun ReportBuilderCompactViewTabs(
    viewMode: String,
    onViewModeChange: (String) -> Unit
) {
    Surface(
        color = Color(0xFFF4F7FB),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, Color(0xFFDCE4EF), RoundedCornerShape(14.dp))
            .padding(4.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf("table" to "Table", "chart" to "Chart").forEach { (mode, label) ->
                val selected = viewMode == mode
                Surface(
                    color = if (selected) Color.White else Color.Transparent,
                    shape = RoundedCornerShape(11.dp),
                    shadowElevation = if (selected) 1.dp else 0.dp,
                    modifier = Modifier
                        .weight(1f)
                        .clickable { onViewModeChange(mode) }
                ) {
                    Text(
                        text = label,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (selected) Color(0xFF3F51D7) else Color(0xFF667085),
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun DynamicFilterBridgeSection(
    groups: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterGroupDef>,
    families: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterFamilyDef>,
    unifiedFamilyRows: Boolean,
    rowsByGroupId: Map<String, List<ReportBuilderDynamicRowState>>,
    drafts: Map<String, String>,
    isLookupAvailable: (String, ReportBuilderDynamicFilterDef) -> Boolean,
    onAddRow: (String, String) -> Unit,
    onChangeFilter: (String, String, String) -> Unit,
    onToggleEnabled: (String, String) -> Unit,
    onRemoveRow: (String, String) -> Unit,
    onMoveRow: (String, String, String, String, Boolean) -> Unit,
    onDraftChange: (String, String) -> Unit,
    onAddManualSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit,
    onRemoveSelection: (String, String, ReportBuilderDynamicSelectionState) -> Unit,
    onPickSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit
) {
    if (groups.isEmpty() && families.isEmpty()) return
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFFFAFBFD)),
        shape = RoundedCornerShape(14.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Advanced filters", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(
                "Add one filter line at a time. Committed values become request parameters for the report datasource.",
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF6A7280)
            )
            if (families.isNotEmpty()) {
                families.forEach { family ->
                    DynamicFilterFamilyCard(
                        family = family,
                        groups = groups,
                        unifiedFamilyRows = unifiedFamilyRows,
                        rowsByGroupId = rowsByGroupId,
                        drafts = drafts,
                        isLookupAvailable = isLookupAvailable,
                        onAddRow = onAddRow,
                        onChangeFilter = onChangeFilter,
                        onToggleEnabled = onToggleEnabled,
                        onRemoveRow = onRemoveRow,
                        onMoveRow = onMoveRow,
                        onDraftChange = onDraftChange,
                        onAddManualSelection = onAddManualSelection,
                        onRemoveSelection = onRemoveSelection,
                        onPickSelection = onPickSelection
                    )
                }
            } else if (groups.isNotEmpty()) {
                groups.forEach { group ->
                    DynamicFilterGroupFields(
                        title = group.label ?: group.id ?: "Group",
                        groupId = group.id ?: "",
                        filters = group.filters,
                        rowsByGroupId = rowsByGroupId,
                        drafts = drafts,
                        isLookupAvailable = isLookupAvailable,
                        onAddRow = onAddRow,
                        onChangeFilter = onChangeFilter,
                        onToggleEnabled = onToggleEnabled,
                        onRemoveRow = onRemoveRow,
                        onDraftChange = onDraftChange,
                        onAddManualSelection = onAddManualSelection,
                        onRemoveSelection = onRemoveSelection,
                        onPickSelection = onPickSelection
                    )
                }
            }
        }
    }
}

@Composable
private fun DynamicFilterFamilyCard(
    family: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterFamilyDef,
    groups: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterGroupDef>,
    unifiedFamilyRows: Boolean,
    rowsByGroupId: Map<String, List<ReportBuilderDynamicRowState>>,
    drafts: Map<String, String>,
    isLookupAvailable: (String, ReportBuilderDynamicFilterDef) -> Boolean,
    onAddRow: (String, String) -> Unit,
    onChangeFilter: (String, String, String) -> Unit,
    onToggleEnabled: (String, String) -> Unit,
    onRemoveRow: (String, String) -> Unit,
    onMoveRow: (String, String, String, String, Boolean) -> Unit,
    onDraftChange: (String, String) -> Unit,
    onAddManualSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit,
    onRemoveSelection: (String, String, ReportBuilderDynamicSelectionState) -> Unit,
    onPickSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit
) {
    if (unifiedFamilyRows) {
        DynamicFilterUnifiedFamilyCard(
            family = family,
            groups = groups,
            rowsByGroupId = rowsByGroupId,
            drafts = drafts,
            isLookupAvailable = isLookupAvailable,
            onAddRow = onAddRow,
            onChangeFilter = onChangeFilter,
            onToggleEnabled = onToggleEnabled,
            onRemoveRow = onRemoveRow,
            onMoveRow = onMoveRow,
            onDraftChange = onDraftChange,
            onAddManualSelection = onAddManualSelection,
            onRemoveSelection = onRemoveSelection,
            onPickSelection = onPickSelection
        )
        return
    }
    val includeFilters = groups.flatMap { it.filters }.filter { family.includeFilterIds.contains(it.id) }
    val excludeFilters = groups.flatMap { it.filters }.filter { family.excludeFilterIds.contains(it.id) }
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(family.label ?: family.id ?: "Family", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
            family.description?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = Color(0xFF6A7280))
            }
            if (includeFilters.isNotEmpty()) {
                DynamicFilterGroupFields("Include", "include", includeFilters, rowsByGroupId, drafts, isLookupAvailable, onAddRow, onChangeFilter, onToggleEnabled, onRemoveRow, onDraftChange, onAddManualSelection, onRemoveSelection, onPickSelection)
            }
            if (excludeFilters.isNotEmpty()) {
                DynamicFilterGroupFields("Exclude", "exclude", excludeFilters, rowsByGroupId, drafts, isLookupAvailable, onAddRow, onChangeFilter, onToggleEnabled, onRemoveRow, onDraftChange, onAddManualSelection, onRemoveSelection, onPickSelection)
            }
        }
    }
}

@Composable
private fun DynamicFilterUnifiedFamilyCard(
    family: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterFamilyDef,
    groups: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterGroupDef>,
    rowsByGroupId: Map<String, List<ReportBuilderDynamicRowState>>,
    drafts: Map<String, String>,
    isLookupAvailable: (String, ReportBuilderDynamicFilterDef) -> Boolean,
    onAddRow: (String, String) -> Unit,
    onChangeFilter: (String, String, String) -> Unit,
    onToggleEnabled: (String, String) -> Unit,
    onRemoveRow: (String, String) -> Unit,
    onMoveRow: (String, String, String, String, Boolean) -> Unit,
    onDraftChange: (String, String) -> Unit,
    onAddManualSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit,
    onRemoveSelection: (String, String, ReportBuilderDynamicSelectionState) -> Unit,
    onPickSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit
) {
    val options = remember(family, groups) { dynamicFamilyOptions(family, groups) }
    val rows = remember(family, rowsByGroupId, options) { dynamicFamilyRows(family, rowsByGroupId, options) }
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(family.label ?: family.id ?: "Family", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    family.description?.takeIf { it.isNotBlank() }?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = Color(0xFF6A7280))
                    }
                }
                val firstOption = options.firstOrNull()
                val firstFilter = firstOption?.includeFilter ?: firstOption?.excludeFilter
                if (firstOption != null && firstFilter?.id?.isNotBlank() == true) {
                    OutlinedButton(
                        onClick = {
                            onAddRow(
                                if (firstOption.includeFilter == null) "exclude" else "include",
                                firstFilter.id.orEmpty()
                            )
                        },
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = Color(0xFFF6F9FF),
                            contentColor = Color(0xFF263F72)
                        )
                    ) {
                        Icon(Icons.Filled.Add, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Add line")
                    }
                }
            }
            rows.forEach { item ->
                DynamicFilterUnifiedFamilyRow(
                    item = item,
                    options = options,
                    drafts = drafts,
                    isLookupAvailable = isLookupAvailable,
                    onChangeFilter = onChangeFilter,
                    onToggleEnabled = onToggleEnabled,
                    onRemoveRow = onRemoveRow,
                    onMoveRow = onMoveRow,
                    onDraftChange = onDraftChange,
                    onAddManualSelection = onAddManualSelection,
                    onRemoveSelection = onRemoveSelection,
                    onPickSelection = onPickSelection
                )
            }
        }
    }
}

@Composable
private fun DynamicFilterUnifiedFamilyRow(
    item: DynamicFamilyRow,
    options: List<DynamicFamilyOption>,
    drafts: Map<String, String>,
    isLookupAvailable: (String, ReportBuilderDynamicFilterDef) -> Boolean,
    onChangeFilter: (String, String, String) -> Unit,
    onToggleEnabled: (String, String) -> Unit,
    onRemoveRow: (String, String) -> Unit,
    onMoveRow: (String, String, String, String, Boolean) -> Unit,
    onDraftChange: (String, String) -> Unit,
    onAddManualSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit,
    onRemoveSelection: (String, String, ReportBuilderDynamicSelectionState) -> Unit,
    onPickSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit
) {
    val option = options.firstOrNull { it.key == item.optionKey } ?: options.firstOrNull() ?: return
    val filter = if (item.direction == "exclude") {
        option.excludeFilter ?: option.includeFilter
    } else {
        option.includeFilter ?: option.excludeFilter
    } ?: return
    var optionMenuExpanded by remember(item.row.id, options) { mutableStateOf(false) }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Color.White, RoundedCornerShape(12.dp))
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box {
                OutlinedButton(
                    onClick = { optionMenuExpanded = true },
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = Color(0xFFF6F9FF),
                        contentColor = Color(0xFF30404D)
                    )
                ) {
                    Text(option.label)
                    Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
                }
                DropdownMenu(expanded = optionMenuExpanded, onDismissRequest = { optionMenuExpanded = false }) {
                    options.forEach { candidate ->
                        DropdownMenuItem(
                            text = { Text(candidate.label) },
                            onClick = {
                                optionMenuExpanded = false
                                changeDynamicFamilyOption(
                                    row = item.row,
                                    currentDirection = item.direction,
                                    option = candidate,
                                    onChangeFilter = onChangeFilter,
                                    onMoveRow = onMoveRow
                                )
                            }
                        )
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DynamicFamilyDirectionChip(
                    label = "Include",
                    selected = item.direction == "include",
                    enabled = option.includeFilter != null,
                    onClick = {
                        moveDynamicFamilyRow(
                            row = item.row,
                            currentDirection = item.direction,
                            nextDirection = "include",
                            option = option,
                            resetSelections = false,
                            onMoveRow = onMoveRow
                        )
                    }
                )
                DynamicFamilyDirectionChip(
                    label = "Exclude",
                    selected = item.direction == "exclude",
                    enabled = option.excludeFilter != null,
                    onClick = {
                        moveDynamicFamilyRow(
                            row = item.row,
                            currentDirection = item.direction,
                            nextDirection = "exclude",
                            option = option,
                            resetSelections = false,
                            onMoveRow = onMoveRow
                        )
                    }
                )
            }
        }
        LookupSelectionControl(
            selections = item.row.selections,
            draft = drafts[item.row.id].orEmpty(),
            lookupLabel = filter.label ?: filter.id ?: "Value",
            placeholder = filter.manualPlaceholder ?: filter.label ?: "Enter value",
            manualEntry = filter.manualEntry == true,
            lookupAvailable = isLookupAvailable(item.direction, filter),
            enabled = item.row.enabled,
            onDraftChange = { next -> onDraftChange(item.row.id, next) },
            onCommitManual = { onAddManualSelection(item.direction, item.row.id, filter) },
            onPick = { onPickSelection(item.direction, item.row.id, filter) },
            onRemoveSelection = { selection -> onRemoveSelection(item.direction, item.row.id, selection) }
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { onToggleEnabled(item.direction, item.row.id) }) {
                Text(if (item.row.enabled) "On" else "Off")
            }
            OutlinedButton(onClick = { onRemoveRow(item.direction, item.row.id) }) {
                Icon(Icons.Filled.Delete, contentDescription = null)
            }
        }
    }
}

@Composable
private fun DynamicFamilyDirectionChip(
    label: String,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit
) {
    FilterChip(
        selected = selected,
        enabled = enabled,
        onClick = onClick,
        label = { Text(label) },
        colors = FilterChipDefaults.filterChipColors(
            selectedContainerColor = Color(0xFF2F6DE1),
            selectedLabelColor = Color.White
        )
    )
}

private fun dynamicFamilyOptions(
    family: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterFamilyDef,
    groups: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterGroupDef>
): List<DynamicFamilyOption> {
    val includeById = groups.firstOrNull { it.id == "include" }?.filters.orEmpty().associateBy { it.id.orEmpty() }
    val excludeById = groups.firstOrNull { it.id == "exclude" }?.filters.orEmpty().associateBy { it.id.orEmpty() }
    val options = linkedMapOf<String, DynamicFamilyOption>()

    fun register(direction: String, filterId: String, index: Int) {
        val filter = if (direction == "include") includeById[filterId] else excludeById[filterId]
        if (filter == null) return
        val key = filter.targetingFeatureKey?.trim()?.takeIf { it.isNotBlank() } ?: "pair:$index"
        val existing = options[key] ?: DynamicFamilyOption(
            key = key,
            label = filter.label ?: key
        )
        options[key] = if (direction == "include") {
            existing.copy(includeFilter = filter)
        } else {
            existing.copy(excludeFilter = filter)
        }
    }

    family.includeFilterIds.forEachIndexed { index, filterId -> register("include", filterId, index) }
    family.excludeFilterIds.forEachIndexed { index, filterId -> register("exclude", filterId, index) }
    return options.values.toList()
}

private fun dynamicFamilyRows(
    family: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterFamilyDef,
    rowsByGroupId: Map<String, List<ReportBuilderDynamicRowState>>,
    options: List<DynamicFamilyOption>
): List<DynamicFamilyRow> {
    val includeIds = family.includeFilterIds.toSet()
    val excludeIds = family.excludeFilterIds.toSet()
    val includeRows = rowsByGroupId["include"].orEmpty()
        .filter { includeIds.contains(it.filterId) }
        .map { row ->
            DynamicFamilyRow(
                row = row,
                direction = "include",
                optionKey = options.firstOrNull { it.includeFilter?.id == row.filterId }?.key.orEmpty()
            )
        }
    val excludeRows = rowsByGroupId["exclude"].orEmpty()
        .filter { excludeIds.contains(it.filterId) }
        .map { row ->
            DynamicFamilyRow(
                row = row,
                direction = "exclude",
                optionKey = options.firstOrNull { it.excludeFilter?.id == row.filterId }?.key.orEmpty()
            )
        }
    return includeRows + excludeRows
}

private fun changeDynamicFamilyOption(
    row: ReportBuilderDynamicRowState,
    currentDirection: String,
    option: DynamicFamilyOption,
    onChangeFilter: (String, String, String) -> Unit,
    onMoveRow: (String, String, String, String, Boolean) -> Unit
) {
    val targetDirection = if (currentDirection == "include") {
        if (option.includeFilter != null) "include" else "exclude"
    } else {
        if (option.excludeFilter != null) "exclude" else "include"
    }
    val targetFilter = if (targetDirection == "include") option.includeFilter else option.excludeFilter
    val filterId = targetFilter?.id?.takeIf { it.isNotBlank() } ?: return
    if (targetDirection == currentDirection) {
        onChangeFilter(currentDirection, row.id, filterId)
    } else {
        onMoveRow(currentDirection, row.id, targetDirection, filterId, true)
    }
}

private fun moveDynamicFamilyRow(
    row: ReportBuilderDynamicRowState,
    currentDirection: String,
    nextDirection: String,
    option: DynamicFamilyOption,
    resetSelections: Boolean,
    onMoveRow: (String, String, String, String, Boolean) -> Unit
) {
    if (currentDirection == nextDirection) return
    val targetFilter = if (nextDirection == "include") option.includeFilter else option.excludeFilter
    val filterId = targetFilter?.id?.takeIf { it.isNotBlank() } ?: return
    onMoveRow(currentDirection, row.id, nextDirection, filterId, resetSelections)
}

@Composable
private fun DynamicFilterGroupFields(
    title: String,
    groupId: String,
    filters: List<com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef>,
    rowsByGroupId: Map<String, List<ReportBuilderDynamicRowState>>,
    drafts: Map<String, String>,
    isLookupAvailable: (String, ReportBuilderDynamicFilterDef) -> Boolean,
    onAddRow: (String, String) -> Unit,
    onChangeFilter: (String, String, String) -> Unit,
    onToggleEnabled: (String, String) -> Unit,
    onRemoveRow: (String, String) -> Unit,
    onDraftChange: (String, String) -> Unit,
    onAddManualSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit,
    onRemoveSelection: (String, String, ReportBuilderDynamicSelectionState) -> Unit,
    onPickSelection: (String, String, ReportBuilderDynamicFilterDef) -> Unit
) {
    val rows = (rowsByGroupId[groupId] ?: emptyList()).filter { row ->
        filters.any { it.id == row.filterId }
    }
    val defaultFilterId = filters.firstOrNull()?.id.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.labelMedium, color = Color(0xFF607080), modifier = Modifier.weight(1f))
            if (defaultFilterId.isNotBlank()) {
                OutlinedButton(onClick = { onAddRow(groupId, defaultFilterId) }) {
                    Icon(Icons.Filled.Add, contentDescription = null)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Add line")
                }
            }
        }
        rows.forEach { row ->
            val filter = filters.firstOrNull { it.id == row.filterId } ?: return@forEach
            val rowId = row.id
            val lookupAvailable = isLookupAvailable(groupId, filter)
            var rowMenuExpanded by remember(rowId, filters) { mutableStateOf(false) }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(modifier = Modifier.weight(1f)) {
                        OutlinedButton(onClick = { rowMenuExpanded = true }) {
                            Text(filter.label ?: filter.id ?: "Filter")
                            Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
                        }
                        DropdownMenu(expanded = rowMenuExpanded, onDismissRequest = { rowMenuExpanded = false }) {
                            filters.forEach { candidate ->
                                DropdownMenuItem(
                                    text = { Text(candidate.label ?: candidate.id ?: "Filter") },
                                    onClick = {
                                        rowMenuExpanded = false
                                        candidate.id?.let { onChangeFilter(groupId, rowId, it) }
                                    }
                                )
                            }
                        }
                    }
                    OutlinedButton(onClick = { onToggleEnabled(groupId, rowId) }) {
                        Text(if (row.enabled) "On" else "Off")
                    }
                    OutlinedButton(onClick = { onRemoveRow(groupId, rowId) }) {
                        Icon(Icons.Filled.Delete, contentDescription = null)
                    }
                }
                LookupSelectionControl(
                    selections = row.selections,
                    draft = drafts[rowId].orEmpty(),
                    lookupLabel = filter.label ?: filter.id ?: "Value",
                    placeholder = filter.manualPlaceholder ?: filter.label ?: "Enter value",
                    manualEntry = filter.manualEntry == true,
                    lookupAvailable = lookupAvailable,
                    enabled = row.enabled,
                    onDraftChange = { next -> onDraftChange(rowId, next) },
                    onCommitManual = { onAddManualSelection(groupId, rowId, filter) },
                    onPick = { onPickSelection(groupId, rowId, filter) },
                    onRemoveSelection = { selection -> onRemoveSelection(groupId, rowId, selection) }
                )
            }
        }
    }
}

@Composable
private fun LookupSelectionControl(
    selections: List<ReportBuilderDynamicSelectionState>,
    draft: String,
    lookupLabel: String,
    placeholder: String,
    manualEntry: Boolean,
    lookupAvailable: Boolean,
    enabled: Boolean,
    onDraftChange: (String) -> Unit,
    onCommitManual: () -> Unit,
    onPick: () -> Unit,
    onRemoveSelection: (ReportBuilderDynamicSelectionState) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (selections.isNotEmpty()) {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                selections.forEach { chip ->
                    AssistChip(
                        onClick = { onRemoveSelection(chip) },
                        label = {
                            Text(
                                chip.label.ifBlank { dynamicSelectionValueText(chip.value) },
                                color = Color(0xFF755600)
                            )
                        },
                        trailingIcon = { Icon(Icons.Filled.Delete, contentDescription = null) },
                        colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFFFF7D8))
                    )
                }
            }
        }

        if (lookupAvailable) {
            OutlinedButton(
                onClick = onPick,
                enabled = enabled,
                modifier = Modifier.height(44.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = Color(0xFFEEF8F1),
                    contentColor = Color(0xFF1F3B2B),
                    disabledContainerColor = Color(0xFFE8F0EA),
                    disabledContentColor = Color(0xFF6A8273)
                )
            ) {
                Icon(Icons.Filled.Search, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Select $lookupLabel", maxLines = 1)
                Spacer(modifier = Modifier.width(4.dp))
                Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
            }
        } else if (manualEntry) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val inputShape = RoundedCornerShape(12.dp)
                BasicTextField(
                    value = draft,
                    onValueChange = onDraftChange,
                    enabled = enabled,
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = Color(0xFF1F3B2B)),
                    modifier = Modifier
                        .width(160.dp)
                        .height(44.dp)
                        .background(if (enabled) Color(0xFFEEF8F1) else Color(0xFFE8F0EA), inputShape)
                        .border(1.dp, Color(0xFFCFE0F0), inputShape)
                        .padding(horizontal = 12.dp, vertical = 11.dp),
                    decorationBox = { innerTextField ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (draft.isBlank()) {
                                Text(placeholder, style = MaterialTheme.typography.bodySmall, color = Color(0xFF6A8273))
                            }
                            innerTextField()
                        }
                    }
                )
                OutlinedButton(
                    onClick = onCommitManual,
                    enabled = enabled && draft.isNotBlank(),
                    modifier = Modifier.height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = Color(0xFF187A4F),
                        contentColor = Color.White,
                        disabledContainerColor = Color(0xFF8FB7A0),
                        disabledContentColor = Color.White
                    )
                ) {
                    Icon(Icons.Filled.Add, contentDescription = "Add value")
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Add")
                }
            }
        }
    }
}

@Composable
private fun ReportBuilderFilterSummary(
    activeFilterCount: Int,
    expanded: Boolean,
    onToggle: () -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Filters", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(
                "$activeFilterCount active",
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF6A7280)
            )
        }
        OutlinedButton(onClick = onToggle) {
            ForgeLayeredActionIcon(
                icon = Icons.Outlined.FilterAlt,
                contentDescription = null,
                accent = Color(0xFF0A9B98)
            )
            Spacer(modifier = Modifier.width(7.dp))
            Text(if (expanded) "Hide filters" else "Show filters")
        }
    }
}

@Composable
private fun StaticFilterSection(
    filters: List<ReportBuilderStaticFilterDef>,
    state: Map<String, Any?>,
    onChange: (String, Any?) -> Unit
) {
    if (filters.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Filters", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        filters.forEach { filter ->
            val key = filter.id ?: return@forEach
            val type = (filter.type ?: "").trim().lowercase()
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(filter.label ?: key, style = MaterialTheme.typography.labelMedium, color = Color(0xFF6A7280))
                if (type == "daterange") {
                    val current = state[key] as? Map<*, *> ?: emptyMap<String, String>()
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        DateRangeInput(
                            value = current["start"]?.toString().orEmpty(),
                            onValueChange = { next ->
                                onChange(key, mapOf("start" to next, "end" to current["end"]?.toString().orEmpty()))
                            },
                            placeholder = "Start"
                        )
                        DateRangeInput(
                            value = current["end"]?.toString().orEmpty(),
                            onValueChange = { next ->
                                onChange(key, mapOf("start" to current["start"]?.toString().orEmpty(), "end" to next))
                            },
                            placeholder = "End"
                        )
                    }
                } else {
                    val selected = (state[key] as? List<*>)?.map { it.toString() } ?: emptyList()
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        filter.options.forEach optionLoop@ { option ->
                            val optionValue = option.value?.toString()?.trim('"') ?: return@optionLoop
                            val optionLabel = option.label ?: optionValue
                            FilterChip(
                                selected = selected.contains(optionValue),
                                onClick = {
                                    val next = if (selected.contains(optionValue)) selected.filterNot { it == optionValue } else selected + optionValue
                                    onChange(key, next)
                                },
                                label = { Text(optionLabel) }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReportBuilderPanel(
    title: String?,
    subtitle: String?,
    compactPresentation: Boolean = false,
    content: @Composable () -> Unit
) {
    if (compactPresentation) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            title?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            }
            content()
        }
        return
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            title?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            }
            subtitle?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF6A7280))
            }
            content()
        }
    }
}

@Composable
private fun ReportBuilderPlaceholder(container: ContainerDef, message: String) {
    ReportBuilderPanel(title = container.title, subtitle = container.subtitle) {
        Text(message, color = Color(0xFF6A7280))
    }
}

@Composable
private fun ChipSection(
    title: String,
    items: List<Pair<String, String>>,
    selected: List<String>,
    onToggle: (String) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items.forEach { (label, key) ->
                FilterChip(
                    selected = selected.contains(key),
                    onClick = { onToggle(key) },
                    label = { Text(label) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = Color(0xFFE8F0FF)
                    )
                )
            }
        }
    }
}

@Composable
private fun BreakdownSection(
    title: String,
    items: List<Pair<String, String>>,
    selected: List<String>,
    onAdd: (String) -> Unit,
    onRemove: (String) -> Unit
) {
    var expanded by remember(items, selected) { mutableStateOf(false) }
    val selectedKeys = selected.toSet()
    val available = items.filterNot { selectedKeys.contains(it.second) }
    val selectedItems = selected.mapNotNull { key -> items.firstOrNull { it.second == key } }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        Box {
            OutlinedButton(
                onClick = { expanded = true },
                enabled = available.isNotEmpty()
            ) {
                Text(if (available.isEmpty()) "All breakdowns added" else "Add breakdown...")
                Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
            }
            DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                if (available.isEmpty()) {
                    DropdownMenuItem(text = { Text("All breakdowns added") }, onClick = { expanded = false })
                } else {
                    available.forEach { (label, key) ->
                        DropdownMenuItem(
                            text = { Text(label) },
                            onClick = {
                                expanded = false
                                onAdd(key)
                            }
                        )
                    }
                }
            }
        }
        if (selectedItems.isNotEmpty()) {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                selectedItems.forEach { (label, key) ->
                    val removable = selectedItems.size > 1
                    AssistChip(
                        onClick = { if (removable) onRemove(key) },
                        label = { Text(label) },
                        trailingIcon = if (removable) {
                            { Icon(Icons.Filled.Delete, contentDescription = null) }
                        } else null,
                        colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFE8F0FF))
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DateRangeInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    pickerEnabled: Boolean = false
) {
    var showPicker by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(10.dp)
    Box {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = true,
            readOnly = pickerEnabled,
            textStyle = MaterialTheme.typography.bodyMedium.copy(
                color = Color(0xFF1F3B2B),
                fontWeight = FontWeight.Medium
            ),
            modifier = Modifier
                .width(124.dp)
                .background(Color(0xFFEEF8F1), shape)
                .border(1.dp, Color(0xFFC7E0D0), shape)
                .padding(horizontal = 12.dp, vertical = 9.dp),
            decorationBox = { innerTextField ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (value.isBlank()) {
                        Text(
                            text = placeholder,
                            style = MaterialTheme.typography.bodyMedium,
                            color = Color(0xFF6A8273)
                        )
                    }
                    innerTextField()
                }
            }
        )
        if (pickerEnabled) {
            Box(modifier = Modifier.matchParentSize().clickable { showPicker = true })
        }
    }
    if (pickerEnabled && showPicker) {
        val initialMillis = runCatching {
            LocalDate.parse(value).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
        }.getOrNull()
        val pickerState = androidx.compose.material3.rememberDatePickerState(initialSelectedDateMillis = initialMillis)
        DatePickerDialog(
            onDismissRequest = { showPicker = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let { millis ->
                        onValueChange(Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate().toString())
                    }
                    showPicker = false
                }) { Text("Done") }
            },
            dismissButton = { TextButton(onClick = { showPicker = false }) { Text("Cancel") } }
        ) {
            DatePicker(state = pickerState)
        }
    }
}

@Composable
private fun ChartTile(
    title: String,
    description: String,
    onCreate: () -> Unit,
    defaults: List<ReportBuilderChartSpecDef>,
    onDefault: (ReportBuilderChartSpecDef) -> Unit,
    previous: List<StoredReportBuilderChartPreset>,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    onPrevious: (StoredReportBuilderChartPreset) -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFFF8FBFF)),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("Chart", style = MaterialTheme.typography.labelSmall, color = Color(0xFF607080))
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(description, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF4C6172))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onCreate,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Color(0xFFEAF3FF),
                        contentColor = Color(0xFF1A73F0)
                    ),
                    elevation = ButtonDefaults.buttonElevation(defaultElevation = 3.dp, pressedElevation = 1.dp),
                    shape = RoundedCornerShape(18.dp)
                ) {
                    ForgeLayeredActionIcon(
                        icon = Icons.AutoMirrored.Filled.ShowChart,
                        contentDescription = null,
                        accent = Color(0xFF1A73F0)
                    )
                    Spacer(modifier = Modifier.width(7.dp))
                    Text("Create Chart")
                }
                Box {
                    OutlinedButton(onClick = { onExpandedChange(!expanded) }) {
                        ForgeLayeredActionIcon(
                            icon = Icons.Outlined.History,
                            contentDescription = null,
                            accent = Color(0xFFE08A1E)
                        )
                        Spacer(modifier = Modifier.width(7.dp))
                        Text("Previous")
                        Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
                    }
                    DropdownMenu(expanded = expanded, onDismissRequest = { onExpandedChange(false) }) {
                        if (previous.isEmpty()) {
                            DropdownMenuItem(text = { Text("No matching saved charts") }, onClick = {})
                        } else {
                            previous.forEach { preset ->
                                DropdownMenuItem(
                                    text = { Text(preset.title) },
                                    onClick = {
                                        onExpandedChange(false)
                                        onPrevious(preset)
                                    }
                                )
                            }
                        }
                    }
                }
            }
            if (defaults.isNotEmpty()) {
                Text("Default charts", style = MaterialTheme.typography.labelMedium, color = Color(0xFF607080))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    defaults.forEach { spec ->
                        OutlinedButton(
                            onClick = { onDefault(spec) },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.AutoMirrored.Filled.ShowChart, contentDescription = null)
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                spec.title ?: generatedTitle(spec, emptyList(), emptyList()),
                                modifier = Modifier.weight(1f),
                                textAlign = TextAlign.Start,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }
    }
}

internal fun reportBuilderLoadErrorMessage(error: String?): String {
    val detail = error.orEmpty().trim()
    if (detail.isBlank()) return "Unable to load report data."
    if (detail.contains("timeout", ignoreCase = true) ||
        detail.contains("timed out", ignoreCase = true)
    ) {
        return "The report service did not respond. Try again."
    }
    return "Unable to load report data: $detail"
}

@Composable
private fun SimpleReportTable(
    rows: List<AggregatedRow>,
    columns: List<String>,
    measureColumns: Set<String>,
    columnLabels: Map<String, String>,
    compactPresentation: Boolean
) {
    if (rows.isEmpty()) {
        Text("No rows", color = Color(0xFF6A7280))
        return
    }
    val visibleRows = if (compactPresentation) rows.take(MAX_COMPACT_REPORT_ROWS) else rows
    val cellWidth = if (compactPresentation) 132.dp else 160.dp
    val tableWidth = cellWidth * columns.size.coerceAtLeast(1)
    val horizontalScrollState = rememberScrollState()
    val measureMaximums = remember(rows, measureColumns) {
        measureColumns.associateWith { column ->
            rows.maxOfOrNull { row -> reportBuilderNumericValue(row.values[column]) ?: 0.0 } ?: 0.0
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(horizontalScrollState)
        ) {
            Column(
                modifier = Modifier.width(tableWidth),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    modifier = Modifier
                        .width(tableWidth)
                        .background(Color(0xFFF6F8FB), RoundedCornerShape(12.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp)
                ) {
                    columns.forEach { column ->
                        Text(
                            text = columnLabels[column] ?: column,
                            modifier = Modifier.width(cellWidth),
                            style = MaterialTheme.typography.labelMedium,
                            color = Color(0xFF6A7280),
                            maxLines = 1
                        )
                    }
                }
                visibleRows.forEachIndexed { index, row ->
                    Row(
                        modifier = Modifier
                            .width(tableWidth)
                            .background(if (index % 2 == 0) Color.White else Color(0xFFFBFDFF), RoundedCornerShape(10.dp))
                            .padding(horizontal = 10.dp, vertical = 10.dp)
                    ) {
                        columns.forEach { column ->
                            val value = row.values[column]
                            val fraction = if (column in measureColumns) {
                                reportRuntimeDataBarFraction(value, measureMaximums[column] ?: 0.0)
                            } else {
                                null
                            }
                            ReportBuilderTableCell(
                                value = formatValue(value),
                                fraction = fraction,
                                modifier = Modifier.width(cellWidth)
                            )
                        }
                    }
                }
            }
        }
        if (visibleRows.size < rows.size) {
            Text(
                text = "Showing ${visibleRows.size} of ${rows.size} rows",
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF667085)
            )
        }
    }
}

@Composable
private fun ReportBuilderTableCell(
    value: String,
    fraction: Float?,
    modifier: Modifier = Modifier
) {
    Box(modifier = modifier) {
        if (fraction != null) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(32.dp)
                    .background(Color(0xFFF1F5F9), RoundedCornerShape(8.dp))
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth(fraction)
                    .height(32.dp)
                    .background(
                        Brush.horizontalGradient(listOf(Color(0xFFCFE0FB), Color(0xFF3F73EA))),
                        RoundedCornerShape(8.dp)
                    )
            )
        }
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (fraction != null) FontWeight.SemiBold else FontWeight.Normal,
            color = Color(0xFF18324A),
            maxLines = 1,
            modifier = Modifier.padding(
                horizontal = if (fraction != null) 8.dp else 0.dp,
                vertical = if (fraction != null) 6.dp else 0.dp
            )
        )
    }
}

private fun reportBuilderNumericValue(value: Any?): Double? = when (value) {
    is Number -> value.toDouble()
    is String -> value.replace(",", "").trim().toDoubleOrNull()
    else -> null
}

private const val MAX_COMPACT_REPORT_ROWS = 100

private fun defaultMeasureKeys(measures: List<ReportBuilderMeasureDef>, primaryMeasure: String? = null): List<String> {
    val explicit = measures.filter { it.defaultValue == true }.mapNotNull { reportBuilderMeasureKey(it).takeIf(String::isNotBlank) }
    if (explicit.isNotEmpty()) return explicit
    val primary = primaryMeasure?.trim().orEmpty()
    if (primary.isNotEmpty() && measures.any { reportBuilderMeasureKey(it) == primary }) {
        return listOf(primary)
    }
    return measures.firstNotNullOfOrNull { it.key ?: it.id }?.let(::listOf).orEmpty()
}

private fun defaultDimensionKeys(dimensions: List<ReportBuilderDimensionDef>): List<String> {
    val explicit = dimensions.filter { it.defaultValue == true || it.chartAxis == true }.mapNotNull { reportBuilderDimensionKey(it).takeIf(String::isNotBlank) }
    return if (explicit.isNotEmpty()) explicit else dimensions.firstNotNullOfOrNull { it.key ?: it.id }?.let(::listOf).orEmpty()
}

internal fun defaultReportBuilderStaticFilters(
    filters: List<ReportBuilderStaticFilterDef>,
    today: LocalDate = LocalDate.now()
): Map<String, Any?> {
    val result = linkedMapOf<String, Any?>()
    filters.forEach { filter ->
        val key = filter.id ?: return@forEach
        if ((filter.type ?: "").trim().equals("dateRange", ignoreCase = true)) {
            val raw = JsonUtil.asStringMap(filter.defaultValue?.let(JsonUtil::elementToAny))
            val explicitStart = raw["start"]?.toString().orEmpty()
            val explicitEnd = raw["end"]?.toString().orEmpty()
            val preset = raw["preset"]?.toString().orEmpty()
            result[key] = if (explicitStart.isNotBlank() || explicitEnd.isNotBlank()) {
                mapOf("start" to explicitStart, "end" to explicitEnd)
            } else {
                resolveReportBuilderRelativeDateRange(preset, today)
                    ?: mapOf("start" to "", "end" to "")
            }
        } else {
            val defaults = filter.options.filter { it.defaultValue == true }.mapNotNull { it.value?.toString()?.trim('"') }
            if (defaults.isNotEmpty()) {
                result[key] = defaults
            }
        }
    }
    return result
}

internal fun resolveReportBuilderRelativeDateRange(
    preset: String,
    today: LocalDate = LocalDate.now()
): Map<String, String>? {
    val normalized = preset.trim().lowercase().replace("_", "")
    val startOffset = when (normalized) {
        "today" -> 0L
        "yesterday" -> 1L
        "last3days", "3d" -> 2L
        "last7days", "7d" -> 6L
        "last30days", "30d" -> 29L
        else -> return null
    }
    val end = if (normalized == "yesterday") today.minusDays(1) else today
    val start = if (normalized == "yesterday") end else today.minusDays(startOffset)
    return mapOf("start" to start.toString(), "end" to end.toString())
}

private fun defaultDynamicFilterKeys(): List<String> {
    return emptyList()
}

internal fun reportBuilderMeasureKey(measure: ReportBuilderMeasureDef): String = measure.key ?: measure.id ?: ""
private fun reportBuilderMeasureLabel(measure: ReportBuilderMeasureDef): String = measure.label ?: reportBuilderMeasureKey(measure)
private fun reportBuilderDimensionKey(dimension: ReportBuilderDimensionDef): String = dimension.key ?: dimension.id ?: ""
private fun reportBuilderDimensionLabel(dimension: ReportBuilderDimensionDef): String = dimension.label ?: reportBuilderDimensionKey(dimension)

private fun toggleKey(current: List<String>, key: String): List<String> = if (current.contains(key)) current.filterNot { it == key } else current + key

private fun aggregateRows(
    rows: List<Map<String, Any?>>,
    dimensions: List<String>,
    measures: List<String>,
    config: DashboardReportBuilderDef
): List<AggregatedRow> {
    val grouped = linkedMapOf<String, MutableMap<String, Any?>>()
    val dimensionsByKey = config.dimensions.associateBy { reportBuilderDimensionKey(it) }
    val measuresByKey = (config.measures + config.computedMeasures).associateBy { reportBuilderMeasureKey(it) }
    rows.forEach { row ->
        val bucket = dimensions.joinToString("||") { key ->
            displayDimensionValue(row, dimensionsByKey[key], key)?.toString().orEmpty()
        }
        val existing = grouped.getOrPut(bucket) { linkedMapOf() }
        dimensions.forEach { key -> existing[key] = displayDimensionValue(row, dimensionsByKey[key], key) }
        measures.forEach measureLoop@{ key ->
            if (measuresByKey[key]?.compute != null) {
                return@measureLoop
            }
            val raw = SelectorUtil.resolve(row, key)
            val numeric = (raw as? Number)?.toDouble() ?: raw?.toString()?.toDoubleOrNull() ?: 0.0
            existing[key] = ((existing[key] as? Double) ?: (existing[key] as? Number)?.toDouble() ?: 0.0) + numeric
        }
    }
    return grouped.values.map { AggregatedRow(applyReportBuilderComputedMeasures(it, measures, config)) }
}

private fun displayDimensionValue(row: Map<String, Any?>, dimension: ReportBuilderDimensionDef?, key: String): Any? {
    val displayKey = dimension?.displayKey?.trim().orEmpty()
    if (displayKey.isNotBlank()) {
        SelectorUtil.resolve(row, displayKey)?.let { return it }
    }
    return SelectorUtil.resolve(row, key)
}

internal fun applyReportBuilderComputedMeasures(
    row: Map<String, Any?>,
    measures: List<String>,
    config: DashboardReportBuilderDef
): Map<String, Any?> {
    val next = row.toMutableMap()
    config.computedMeasures
        .filter { reportBuilderMeasureKey(it) in measures }
        .forEach { measure ->
            val compute = measure.compute ?: return@forEach
            if (!compute.type.equals("ratio", ignoreCase = true)) return@forEach
            val numerator = compute.numerator?.trim().orEmpty()
            val denominator = compute.denominator?.trim().orEmpty()
            if (numerator.isBlank() || denominator.isBlank()) return@forEach
            val denom = (next[denominator] as? Number)?.toDouble() ?: next[denominator]?.toString()?.toDoubleOrNull() ?: 0.0
            if (denom == 0.0) return@forEach
            val rawNumerator = (next[numerator] as? Number)?.toDouble() ?: next[numerator]?.toString()?.toDoubleOrNull() ?: 0.0
            var value = (rawNumerator / denom) * (compute.scale ?: 1.0)
            compute.decimals?.let { decimals ->
                val factor = 10.0.pow(maxOf(0, decimals).toDouble())
                value = round(value * factor) / factor
            }
            next[reportBuilderMeasureKey(measure)] = value
        }
    return next
}

private fun quickChartSpec(
    measures: List<ReportBuilderMeasureDef>,
    dimensions: List<ReportBuilderDimensionDef>,
    selectedMeasures: List<String>,
    selectedDimensions: List<String>
): ReportBuilderChartSpecDef? {
    val xField = selectedDimensions.firstOrNull() ?: return null
    val yField = selectedMeasures.firstOrNull() ?: return null
    val seriesField = selectedDimensions.drop(1).firstOrNull()
    return ReportBuilderChartSpecDef(
        title = "${resolveMeasureLabel(yField, measures)} by ${resolveDimensionLabel(xField, dimensions)}",
        type = "line",
        xField = xField,
        yFields = listOf(yField),
        seriesField = seriesField
    )
}

private val REPORT_BUILDER_AUTO_APPLY_SUPPORTED_CHART_TYPES = setOf("line", "bar", "area", "pie", "donut")

internal fun resolveAutoAppliedReportBuilderChartSpec(
    config: DashboardReportBuilderDef,
    selectedMeasures: List<String>,
    selectedDimensions: List<String>
): ReportBuilderChartSpecDef? {
    val result = config.result ?: return null
    if (result.autoApplyDefaultChartOnResult != true) {
        return null
    }
    val selectedMeasureSet = selectedMeasures.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    val selectedDimensionSet = selectedDimensions.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    return result.defaultChartSpecs
        .asSequence()
        .map(::normalizeChartSpec)
        .firstOrNull { spec ->
            val type = (spec.type ?: "line").trim().lowercase()
            if (type !in REPORT_BUILDER_AUTO_APPLY_SUPPORTED_CHART_TYPES) {
                return@firstOrNull false
            }
            val xField = spec.xField?.trim().orEmpty()
            if (xField.isEmpty() || xField !in selectedDimensionSet) {
                return@firstOrNull false
            }
            val yFields = spec.yFields.map { it.trim() }.filter { it.isNotEmpty() }
            if (yFields.size != 1 || yFields.any { it !in selectedMeasureSet }) {
                return@firstOrNull false
            }
            val seriesField = spec.seriesField?.trim().orEmpty()
            if (seriesField.isNotEmpty() && seriesField !in selectedDimensionSet) {
                return@firstOrNull false
            }
            if (type in setOf("pie", "donut") && seriesField.isNotEmpty()) {
                return@firstOrNull false
            }
            true
        }
}

private fun generatedTitle(
    spec: ReportBuilderChartSpecDef,
    measures: List<ReportBuilderMeasureDef>,
    dimensions: List<ReportBuilderDimensionDef>
): String {
    val yField = spec.yFields.firstOrNull().orEmpty()
    val xField = spec.xField.orEmpty()
    return "${resolveMeasureLabel(yField, measures)} by ${resolveDimensionLabel(xField, dimensions)}"
}

private fun resolveMeasureLabel(key: String, measures: List<ReportBuilderMeasureDef>): String =
    measures.firstOrNull { (it.key ?: it.id) == key }?.label ?: key

private fun resolveDimensionLabel(key: String, dimensions: List<ReportBuilderDimensionDef>): String =
    dimensions.firstOrNull { (it.key ?: it.id) == key }?.label ?: key

private fun normalizeChartSpec(spec: ReportBuilderChartSpecDef): ReportBuilderChartSpecDef =
    ReportBuilderChartSpecDef(
        title = spec.title,
        type = (spec.type ?: "line").trim().lowercase(),
        xField = spec.xField,
        yFields = spec.yFields.filter { it.isNotBlank() },
        seriesField = spec.seriesField?.takeIf { it.isNotBlank() }
    )

private fun buildSettingsHash(dimensions: List<String>, measures: List<String>): String {
    val signature = dimensions.joinToString("|") + "::" + measures.joinToString("|")
    var hash = 5381
    signature.forEach { ch ->
        hash = ((hash shl 5) + hash) + ch.code
    }
    return "rb_${hash.toUInt().toString(16)}"
}

private fun buildChartRows(rows: List<AggregatedRow>, chartSpec: ReportBuilderChartSpecDef?): List<Map<String, Any?>> {
    val spec = chartSpec ?: return emptyList()
    val xField = spec.xField ?: return emptyList()
    val yField = spec.yFields.firstOrNull() ?: return emptyList()
    val seriesField = spec.seriesField
    if (seriesField.isNullOrBlank()) {
        return rows.map { row ->
            mapOf(
                xField to row.values[xField].orEmptyString(),
                yField to (row.values[yField] ?: 0.0)
            )
        }
    }
    val grouped = linkedMapOf<String, MutableMap<String, Any?>>()
    rows.forEach { row ->
        val xValue = row.values[xField].orEmptyString()
        val seriesValue = row.values[seriesField].orEmptyString()
        val bucket = grouped.getOrPut(xValue) { linkedMapOf(xField to xValue) }
        bucket[seriesValue] = row.values[yField] ?: 0.0
    }
    return grouped.values.map { it.toMap() }
}

internal fun buildReportBuilderRequestPayload(
    config: com.viant.forgeandroid.runtime.DashboardReportBuilderDef,
    selectedMeasures: List<String>,
    selectedDimensions: List<String>,
    staticFilters: Map<String, Any?>,
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>,
    hookState: Map<String, Any?>,
    capturedNow: java.time.Instant = java.time.Instant.now(),
    capturedZone: java.time.ZoneId = java.time.ZoneId.systemDefault(),
    hookInvoker: (String, JsonObject) -> Map<String, Any?>?
): Map<String, Any?> {
    val canonicalState = JsonUtil.anyToElement(hookState).jsonObject.toMutableMap()
    canonicalState.putIfAbsent("selectedMeasures", JsonUtil.anyToElement(selectedMeasures))
    canonicalState.putIfAbsent("selectedDimensions", JsonUtil.anyToElement(selectedDimensions))
    canonicalState.putIfAbsent("staticFilters", JsonUtil.anyToElement(staticFilters))
    canonicalState.putIfAbsent("dynamicGroups", JsonUtil.anyToElement(dynamicGroups.mapValues { (_, rows) -> rows.map { row ->
        mapOf("filterId" to row.filterId, "enabled" to row.enabled, "selections" to row.selections.map { mapOf("value" to it.value) })
    } }))
    for (scopeKey in listOf("scopeParams", "staticFilters")) {
        val scope = (canonicalState[scopeKey] as? JsonObject)?.toMutableMap() ?: continue
        config.staticFilters.filter { it.type.equals("dateRange", ignoreCase = true) }.forEach { filter ->
            val range = scope[filter.id] as? JsonObject ?: return@forEach
            if (listOf("preset", "startExpression", "endExpression").any { range.containsKey(it) }) {
                val resolved = com.viant.forgeandroid.runtime.reportRelativeDates(range, capturedNow, capturedZone)
                scope[filter.id!!] = JsonObject(mapOf("start" to JsonPrimitive(resolved.first), "end" to JsonPrimitive(resolved.second)))
            }
        }
        canonicalState[scopeKey] = JsonObject(scope)
    }
    val baseRequest = JsonUtil.asStringMap(JsonUtil.elementToAny(
        com.viant.forgeandroid.runtime.buildCanonicalReportRequestBase(
            com.viant.forgeandroid.runtime.reportBuilderHookConfiguration(config), JsonObject(canonicalState))))
    val hookName = config.hooks?.buildRequest?.trim().orEmpty()
    if (hookName.isBlank()) {
        return baseRequest
    }
    val hookResult = hookInvoker(
        hookName,
        JsonObject(
            mapOf(
                "request" to JsonUtil.anyToElement(baseRequest),
                "state" to JsonObject(canonicalState),
                "config" to com.viant.forgeandroid.runtime.reportBuilderHookConfiguration(config)
            )
        )
    ) ?: error("The authored report request hook could not be executed: $hookName")
    return hookResult
}

internal fun applyReportBuilderChartDataPolicy(
    config: com.viant.forgeandroid.runtime.DashboardReportBuilderDef,
    request: Map<String, Any?>
): Map<String, Any?> {
    val mode = (config.result?.chartDataMode ?: "").trim().lowercase()
    if (mode != "fullquery") {
        return request
    }
    val rowLimit = maxOf(1, config.result?.chartRowLimit ?: config.result?.chartDataLimit ?: 1000)
    return request.toMutableMap().apply {
        put("limit", rowLimit)
        put("offset", 0)
    }.toMap()
}

internal fun mergeReportBuilderPrefillIntoRequest(
    config: DashboardReportBuilderDef,
    request: Map<String, Any?>,
    windowForm: Map<String, Any?>
): Map<String, Any?> {
    val prefill = JsonUtil.asStringMap(windowForm["prefill"])
    if (prefill.isEmpty()) return request

    val next = request.toMutableMap()
    config.staticFilters.forEach { filter ->
        if (!(filter.type ?: "").equals("dateRange", ignoreCase = true)) return@forEach
        val startPath = filter.startParamPath ?: "${filter.paramPath ?: "filters.${filter.id}"}.start"
        val endPath = filter.endParamPath ?: "${filter.paramPath ?: "filters.${filter.id}"}.end"
        val start = prefill["from"] ?: prefill["From"]
        val end = prefill["to"] ?: prefill["To"]
        if (reportScopeValueEmpty(resolveNestedValue(next, startPath)) && start?.toString()?.isNotBlank() == true) {
            setNestedValue(next, startPath, start.toString())
        }
        if (reportScopeValueEmpty(resolveNestedValue(next, endPath)) && end?.toString()?.isNotBlank() == true) {
            setNestedValue(next, endPath, end.toString())
        }
    }

    val scopedPrefill = listOf("scope", "inventory")
        .map { JsonUtil.asStringMap(prefill[it]) }
    config.dynamicFilterGroups.flatMap { it.filters }.forEach { filter ->
        val id = filter.id?.trim().orEmpty()
        val path = filter.paramPath?.trim().orEmpty()
        if (id.isEmpty() || path.isEmpty() || !reportScopeValueEmpty(resolveNestedValue(next, path))) return@forEach
        val singularId = id.removeSuffix("s")
        val raw = sequenceOf(prefill[id], prefill[singularId])
            .plus(scopedPrefill.asSequence().flatMap { scope -> sequenceOf(scope[id], scope[singularId]) })
            .firstOrNull { value ->
                when (value) {
                    null -> false
                    is Collection<*> -> value.isNotEmpty()
                    else -> value.toString().isNotBlank()
                }
            } ?: return@forEach
        val values = (if (raw is Collection<*>) raw.filterNotNull() else listOf(raw)).mapNotNull { entry ->
            val record = entry as? Map<*, *>
            val selector = filter.valueSelector?.trim()?.takeIf(String::isNotEmpty) ?: "value"
            val projected = if (record == null) entry else record[selector] ?: record["value"] ?: record["id"] ?: record[singularId]
            projected?.let { dynamicSelectionRequestValue(filter, JsonUtil.anyToElement(it)) }
        }
        if (values.isEmpty()) return@forEach
        val mapped: Any? = if (filter.multiple == true || filter.emitArray == true) values else values.first()
        setNestedValue(next, path, mapped)
    }
    return next.toMap()
}

private fun reportScopeValueEmpty(value: Any?): Boolean = when (value) {
    null -> true
    is String -> value.isBlank()
    is Collection<*> -> value.isEmpty()
    is Map<*, *> -> value.isEmpty()
    else -> false
}


internal fun reportBuilderInitialIntentBindings(config: DashboardReportBuilderDef, windowForm: Map<String, Any?>): List<com.viant.forgeandroid.runtime.ReportIntentBinding> {
    val expected = mergeReportBuilderPrefillIntoRequest(config, emptyMap(), windowForm)
    val prefill = JsonUtil.asStringMap(windowForm["prefill"])
    if (prefill.values.any { !reportScopeValueEmpty(it) } && expected.isEmpty()) error("The report configuration cannot bind the submitted intent")
    val bindings = mutableListOf<com.viant.forgeandroid.runtime.ReportIntentBinding>()
    fun visit(value: Any?, prefix: String) {
        if (value is Map<*, *>) value.forEach { (key, child) -> visit(child, if (prefix.isBlank()) key.toString() else "$prefix.$key") }
        else if (!reportScopeValueEmpty(value)) bindings += com.viant.forgeandroid.runtime.ReportIntentBinding(prefix, JsonUtil.anyToElement(value))
    }
    visit(expected, "")
    return bindings
}

private fun normalizeDynamicFilterValue(
    filter: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef,
    rawValue: String
): String? {
    val trimmed = rawValue.trim()
    if (trimmed.isEmpty()) return null
    val valueType = (filter.manualValueType ?: "").trim().lowercase()
    return when (valueType) {
        "int", "integer" -> trimmed.takeIf { it.matches(Regex("^-?\\d+$")) }
        else -> trimmed
    }
}

private fun coerceDynamicFilterRequestValue(
    filter: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef,
    rawValue: String
): Any {
    val valueType = (filter.manualValueType ?: "").trim().lowercase()
    return when (valueType) {
        "int", "integer" -> rawValue.toInt()
        else -> rawValue
    }
}

private fun dynamicSelectionRequestValue(
    filter: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef,
    value: JsonElement
): Any? {
    return when (val any = JsonUtil.elementToAny(value)) {
        null -> null
        is Number -> any
        is String -> coerceDynamicFilterRequestValue(filter, any)
        else -> any
    }
}

private fun dynamicSelectionValueText(value: JsonElement): String =
    JsonUtil.elementToAny(value)?.toString().orEmpty()

private fun dynamicSelectionValueKey(value: JsonElement): String = value.toString()

private fun projectManualDynamicSelection(
    filter: com.viant.forgeandroid.runtime.ReportBuilderDynamicFilterDef,
    rawValue: String
): ReportBuilderDynamicSelectionState? {
    val normalized = normalizeDynamicFilterValue(filter, rawValue) ?: return null
    val valueType = (filter.manualValueType ?: "").trim().lowercase()
    val value = when (valueType) {
        "int", "integer" -> JsonPrimitive(normalized.toInt())
        else -> JsonPrimitive(normalized)
    }
    val label = normalized
    val valueSelector = filter.valueSelector?.takeIf { it.isNotBlank() } ?: "value"
    val labelSelector = filter.labelSelector?.takeIf { it.isNotBlank() } ?: "label"
    return ReportBuilderDynamicSelectionState(
        value = value,
        label = label,
        record = linkedMapOf(
            valueSelector to value,
            labelSelector to JsonPrimitive(label)
        )
    )
}

internal fun applyReportBuilderInitializeStateHook(
    metadata: WindowMetadata?,
    config: DashboardReportBuilderDef,
    values: ReportBuilderStateValues,
    windowForm: Map<String, Any?>
): ReportBuilderStateValues {
    val prefill = JsonUtil.asStringMap(windowForm["prefill"])
    val scope = JsonUtil.asStringMap(JsonUtil.elementToAny(values.authoredState["scopeParams"] ?: JsonNull)).toMutableMap()
    fun prefillValue(paths: JsonElement?): Any? {
        val candidates = if (paths is JsonArray) paths.toList() else listOfNotNull(paths)
        return candidates.firstNotNullOfOrNull { path -> (path as? JsonPrimitive)?.content?.let { resolveNestedValue(prefill, it) } }
    }
    val rawConfig = com.viant.forgeandroid.runtime.reportBuilderHookConfiguration(config)
    (rawConfig["predicates"] as? JsonArray)?.forEach { entry ->
        val predicate = entry as? JsonObject ?: return@forEach
        val id = (predicate["id"] as? JsonPrimitive)?.content ?: return@forEach
        val date = (predicate["kind"] as? JsonPrimitive)?.content.equals("dateRange", true)
        if (!date && predicate["pinned"] != JsonPrimitive(true)) return@forEach
        val mapping = predicate["prefill"]
        if (date) {
            val spec = mapping as? JsonObject ?: return@forEach
            val start = prefillValue(spec["start"])
            val end = prefillValue(spec["end"])
            val whole = prefillValue(spec["path"]) as? Map<*, *>
            val from = start ?: whole?.get("start") ?: whole?.get("from")
            val to = end ?: whole?.get("end") ?: whole?.get("to")
            if (from != null || to != null) {
                val current = JsonUtil.asStringMap(scope[id])
                scope[id] = mapOf("start" to (from?.toString() ?: current["start"]?.toString().orEmpty()), "end" to (to?.toString() ?: current["end"]?.toString().orEmpty()))
            }
        } else prefillValue((mapping as? JsonObject)?.get("path") ?: mapping)?.let { scope[id] = it }
    }
    val seeded = values.copy(authoredState = values.authoredState + ("scopeParams" to JsonUtil.anyToElement(scope)),
        staticFilters = values.staticFilters + scope)
    val hookName = config.hooks?.initializeState?.trim().orEmpty()
    if (hookName.isBlank()) {
        return seeded
    }
    val result = invokeReportBuilderHook(
        metadata = metadata,
        functionName = hookName,
        props = JsonObject(
            mapOf(
                "state" to JsonUtil.anyToElement(currentReportBuilderHookState(seeded)),
                "config" to reportPresetHookConfig(rawConfig, windowForm, metadata?.authorizationSnapshot.orEmpty()),
                "windowForm" to JsonUtil.anyToElement(windowForm)
            )
        )
    ) ?: error("The authored report initialization hook could not be executed: $hookName")
    return reportBuilderStateValuesFromHookResult(result, seeded, config)
}

internal fun reportBuilderPrefillSignature(windowForm: Map<String, Any?>): String {
    val prefill = JsonUtil.asStringMap(windowForm["prefill"]).takeIf { it.isNotEmpty() } ?: return ""
    val meta = JsonUtil.asStringMap(windowForm["__forge"])
    val revision = when (val raw = meta["prefillRevision"]) {
        is Number -> raw.toLong()
        is String -> raw.trim().toLongOrNull() ?: 0L
        else -> 0L
    }
    return com.viant.forgeandroid.runtime.reportPreparationFingerprint(JsonUtil.anyToElement(
        linkedMapOf("revision" to revision, "prefill" to prefill)))
}

/** Metadata-defined defaults used by the canonical web state initializer. */
internal fun reportBuilderDefaultAuthorState(config: DashboardReportBuilderDef): Map<String, JsonElement> {
    val raw = com.viant.forgeandroid.runtime.reportBuilderHookConfiguration(config)
    val result = raw["result"] as? JsonObject
    val request = raw["request"] as? JsonObject
    val orders = ((result?.get("orderFields") ?: raw["orderFields"]) as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
    val order = orders.firstOrNull { it["default"] == JsonPrimitive(true) } ?: orders.firstOrNull()
    return buildJsonObject {
        put("binding", raw["binding"] ?: JsonNull)
        put("primaryMeasure", raw["primaryMeasure"] ?: JsonPrimitive(""))
        put("groupBy", (raw["groupBy"] as? JsonObject)?.get("default") ?: JsonPrimitive(""))
        put("page", 1)
        put("pageSize", result?.get("pageSize") ?: request?.get("limit") ?: JsonPrimitive(50))
        put("orderField", order?.get("value") ?: order?.get("field") ?: JsonPrimitive(""))
        put("orderDir", order?.get("defaultDirection") ?: JsonPrimitive("desc"))
        put("scopeParams", JsonObject(emptyMap()))
        put("localCalculatedFields", raw["localCalculatedFields"] ?: JsonArray(emptyList()))
        put("localTableCalculations", raw["localTableCalculations"] ?: JsonArray(emptyList()))
    }
}

internal fun currentReportBuilderHookState(values: ReportBuilderStateValues): Map<String, Any?> {
    return values.authoredState.mapValues { JsonUtil.elementToAny(it.value) } + linkedMapOf(
        "scopeParams" to (JsonUtil.asStringMap(JsonUtil.elementToAny(values.authoredState["scopeParams"] ?: JsonNull)) + values.staticFilters),
        "selectedMeasures" to values.selectedMeasures,
        "selectedDimensions" to values.selectedDimensions,
        "chartSpec" to values.chartSpec?.let {
            JsonUtil.elementToAny(JsonUtil.json.encodeToJsonElement(ReportBuilderChartSpecDef.serializer(), it))
        },
        "reportOptions" to values.reportOptions.mapValues { JsonUtil.elementToAny(it.value) },
        "viewMode" to values.viewMode,
        "staticFilters" to values.staticFilters,
        "dynamicFilterValues" to legacyDynamicFilterValues(values.dynamicGroups),
        "activeDynamicFilterKeys" to legacyActiveDynamicFilterKeys(values.dynamicGroups),
        "dynamicGroups" to synthesizeDynamicGroups(values.dynamicGroups)
    )
}

private fun reportBuilderStateValuesFromHookResult(
    result: Map<String, Any?>,
    fallback: ReportBuilderStateValues,
    config: DashboardReportBuilderDef
): ReportBuilderStateValues {
    val dynamicGroups = if (result.containsKey("dynamicGroups")) {
        decodeDynamicGroups(result["dynamicGroups"], fallback.dynamicGroups)
    } else {
        fallback.dynamicGroups
    }
    val modernScope = JsonUtil.asStringMap(result["scopeParams"])
    val scopedStatic = fallback.staticFilters.toMutableMap().apply {
        config.staticFilters.forEach { filter -> filter.id?.let { id ->
            if (modernScope.containsKey(id)) put(id, modernScope[id])
            else if (result.containsKey("scopeParams")) remove(id)
        } }
    }
    return fallback.copy(
        authoredState = fallback.authoredState + result.mapValues { JsonUtil.anyToElement(it.value) },
        reportOptions = if (result.containsKey("reportOptions")) JsonUtil.asStringMap(result["reportOptions"]).mapValues { JsonUtil.anyToElement(it.value) } else fallback.reportOptions,
        selectedMeasures = result.stringListOrNull("selectedMeasures") ?: fallback.selectedMeasures,
        selectedDimensions = result.stringListOrNull("selectedDimensions") ?: fallback.selectedDimensions,
        chartSpec = if (result.containsKey("chartSpec")) {
            decodeChartSpec(result["chartSpec"]) ?: fallback.chartSpec
        } else {
            fallback.chartSpec
        },
        viewMode = result["viewMode"]?.toString()?.takeIf { it.isNotBlank() } ?: fallback.viewMode,
        staticFilters = if (result.containsKey("staticFilters")) {
            JsonUtil.asStringMap(result["staticFilters"])
        } else {
            scopedStatic
        },
        dynamicGroups = dynamicGroups,
        dynamicFilterDrafts = if (result.containsKey("dynamicFilterDrafts")) {
            JsonUtil.asStringMap(result["dynamicFilterDrafts"]).mapValues { (_, value) -> value?.toString().orEmpty() }
        } else {
            fallback.dynamicFilterDrafts
        }
    )
}

private fun Map<String, Any?>.stringListOrNull(key: String): List<String>? {
    if (!containsKey(key)) {
        return null
    }
    return when (val value = this[key]) {
        is List<*> -> value.mapNotNull { it?.toString()?.takeIf { entry -> entry.isNotBlank() } }
        else -> emptyList()
    }
}

private fun decodeChartSpec(value: Any?): ReportBuilderChartSpecDef? {
    if (value == null) {
        return null
    }
    return runCatching {
        JsonUtil.json.decodeFromJsonElement(
            ReportBuilderChartSpecDef.serializer(),
            JsonUtil.anyToElement(value)
        )
    }.getOrNull()
}

private fun decodeDynamicGroups(
    value: Any?,
    fallback: Map<String, List<ReportBuilderDynamicRowState>>
): Map<String, List<ReportBuilderDynamicRowState>> {
    return runCatching {
        JsonUtil.json.decodeFromJsonElement<Map<String, List<ReportBuilderDynamicRowState>>>(
            JsonUtil.anyToElement(value ?: emptyMap<String, Any?>())
        )
    }.getOrDefault(fallback)
}

internal fun StoredReportBuilderState.toReportBuilderStateValues(
    config: DashboardReportBuilderDef
): ReportBuilderStateValues {
    val measureKeys = (config.measures + config.computedMeasures)
        .map(::reportBuilderMeasureKey)
        .filter(String::isNotBlank)
        .toSet()
    val dimensionKeys = config.dimensions
        .map(::reportBuilderDimensionKey)
        .filter(String::isNotBlank)
        .toSet()
    val restoredMeasures = selectedMeasures.filter(measureKeys::contains)
    val restoredDimensions = selectedDimensions.filter(dimensionKeys::contains)
    val chartMeasures = chartSpec?.yFields.orEmpty().filter(measureKeys::contains)
    val chartDimensions = listOfNotNull(chartSpec?.xField, chartSpec?.seriesField)
        .filter(dimensionKeys::contains)
    val visibleMeasures = (config.measures + config.computedMeasures).filter { it.hidden != true }
    val visibleDimensions = config.dimensions.filter { it.hidden != true }
    return ReportBuilderStateValues(
        selectedMeasures = restoredMeasures.ifEmpty {
            chartMeasures.ifEmpty { defaultMeasureKeys(visibleMeasures, config.primaryMeasure) }
        },
        selectedDimensions = restoredDimensions.ifEmpty {
            chartDimensions.ifEmpty { defaultDimensionKeys(visibleDimensions) }
        },
        chartSpec = chartSpec,
        viewMode = viewMode,
        staticFilters = staticFilters.mapValues { it.value.toRuntimeValue() },
        reportOptions = ReportBuilderOptions.effective(config.reportOptions, reportOptions),
        dynamicGroups = migratedDynamicGroups(config, this),
        dynamicFilterDrafts = dynamicFilterDrafts,
        authoredState = authoredState
    )
}

private fun ReportBuilderStateValues.toStoredReportBuilderState(): StoredReportBuilderState {
    return StoredReportBuilderState(
        authoredState = authoredState,
        reportOptions = reportOptions,
        selectedMeasures = selectedMeasures,
        selectedDimensions = selectedDimensions,
        chartSpec = chartSpec,
        viewMode = viewMode,
        staticFilters = staticFilters.mapValues { (_, value) ->
            when (value) {
                is List<*> -> StoredStaticFilterValue.ListValue(value.map { it.toString() })
                is Map<*, *> -> StoredStaticFilterValue.DateRangeValue(
                    start = value["start"]?.toString().orEmpty(),
                    end = value["end"]?.toString().orEmpty()
                )
                else -> StoredStaticFilterValue.ListValue(emptyList())
            }
        },
        dynamicGroups = dynamicGroups,
        dynamicFilterDrafts = dynamicFilterDrafts,
        dynamicFilterValues = legacyDynamicFilterValues(dynamicGroups),
        dynamicFilterSelections = legacyDynamicFilterSelections(dynamicGroups),
        activeDynamicFilterKeys = legacyActiveDynamicFilterKeys(dynamicGroups)
    )
}

private fun synthesizeDynamicGroups(
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>
): Map<String, Any?> {
    return dynamicGroups.mapValues { (_, rows) ->
        rows.map { row ->
            linkedMapOf(
                "id" to row.id,
                "filterId" to row.filterId,
                "enabled" to row.enabled,
                "selections" to row.selections.map { selection ->
                    linkedMapOf(
                        "value" to JsonUtil.elementToAny(selection.value),
                        "label" to selection.label,
                        "group" to selection.group,
                        "record" to selection.record.mapValues { (_, value) -> JsonUtil.elementToAny(value) }
                    )
                }
            )
        }
    }
}

internal fun migratedDynamicGroups(
    config: com.viant.forgeandroid.runtime.DashboardReportBuilderDef,
    state: StoredReportBuilderState
): Map<String, List<ReportBuilderDynamicRowState>> {
    if (state.dynamicGroups.isNotEmpty()) {
        return state.dynamicGroups
    }
    val filterToGroup = config.dynamicFilterGroups.flatMap { group ->
        group.filters.mapNotNull { filter -> filter.id?.let { id -> id to (group.id ?: "") } }
    }.toMap()
    val activeKeys = state.activeDynamicFilterKeys.toSet()
    val result = linkedMapOf<String, MutableList<ReportBuilderDynamicRowState>>()
    activeKeys.forEach { filterKey ->
        val groupId = filterToGroup[filterKey].orEmpty()
        if (groupId.isBlank()) return@forEach
        val filter = config.dynamicFilterGroups
            .firstOrNull { it.id == groupId }
            ?.filters
            ?.firstOrNull { it.id == filterKey }
            ?: return@forEach
        val selections = state.dynamicFilterSelections[filterKey].orEmpty().ifEmpty {
            state.dynamicFilterValues[filterKey]
                ?.split(",")
                ?.map { it.trim() }
                ?.filter { it.isNotEmpty() }
                ?.mapNotNull { raw -> projectManualDynamicSelection(filter, raw) }
                .orEmpty()
        }
        result.getOrPut(groupId) { mutableListOf() }.add(
            ReportBuilderDynamicRowState(
                id = filterKey,
                filterId = filterKey,
                enabled = true,
                selections = selections
            )
        )
    }
    return result
}

internal fun legacyDynamicFilterValues(
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>
): Map<String, String> {
    val result = linkedMapOf<String, String>()
    dynamicGroups.values.flatten().forEach { row ->
        result[row.filterId] = row.selections.joinToString(",") { dynamicSelectionValueText(it.value) }
    }
    return result
}

internal fun legacyDynamicFilterSelections(
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>
): Map<String, List<ReportBuilderDynamicSelectionState>> {
    val result = linkedMapOf<String, List<ReportBuilderDynamicSelectionState>>()
    dynamicGroups.values.flatten().forEach { row ->
        result[row.filterId] = row.selections
    }
    return result
}

internal fun legacyActiveDynamicFilterKeys(
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>
): List<String> = dynamicGroups.values.flatten().map { it.filterId }.distinct()

private fun invokeReportBuilderWindowHook(
    window: com.viant.forgeandroid.runtime.WindowContext,
    functionName: String,
    props: JsonObject
): Map<String, Any?>? {
    return invokeReportBuilderHook(window.metadata.peek(), functionName, props)
}

private fun lookupDescriptorForWindow(
    window: com.viant.forgeandroid.runtime.WindowContext,
    config: com.viant.forgeandroid.runtime.DashboardReportBuilderDef,
    hookState: Map<String, Any?>,
    groupId: String,
    filter: ReportBuilderDynamicFilterDef
): ReportBuilderLookupDescriptor? {
    return lookupReportBuilderDescriptor(window.metadata.peek(), config, hookState, groupId, filter)
}

private fun buildLookupDescriptorsForWindow(
    window: com.viant.forgeandroid.runtime.WindowContext,
    config: com.viant.forgeandroid.runtime.DashboardReportBuilderDef,
    hookState: Map<String, Any?>
): Map<String, ReportBuilderLookupDescriptor> {
    val descriptors = linkedMapOf<String, ReportBuilderLookupDescriptor>()
    config.dynamicFilterGroups.forEach { group ->
        val groupId = group.id ?: return@forEach
        group.filters.forEach filterLoop@ { filter ->
            val key = reportBuilderLookupDescriptorKey(groupId, filter)
            if (key.isBlank()) {
                return@filterLoop
            }
            lookupDescriptorForWindow(
                window = window,
                config = config,
                hookState = hookState,
                groupId = groupId,
                filter = filter
            )?.let { descriptor ->
                descriptors[key] = descriptor
            }
        }
    }
    return descriptors
}

private fun reportBuilderLookupDescriptorKey(
    groupId: String,
    filter: ReportBuilderDynamicFilterDef
): String {
    val filterKey = filter.id ?: filter.dialogId ?: filter.label ?: return ""
    return "${groupId.trim()}|${filterKey.trim()}"
}

private fun projectLookupSelections(
    filter: ReportBuilderDynamicFilterDef,
    payload: Map<String, Any?>
): List<ReportBuilderDynamicSelectionState> {
    val records = when (val selection = payload["selection"]) {
        is List<*> -> selection.mapNotNull { JsonUtil.asStringMap(it).takeIf { map -> map.isNotEmpty() } }
        else -> {
            val selected = JsonUtil.asStringMap(payload["selected"]).takeIf { it.isNotEmpty() }
            listOfNotNull(selected ?: payload.takeIf { it.isNotEmpty() })
        }
    }

    val valueSelectors = lookupValueSelectors(filter)
    val labelSelectors = lookupLabelSelectors(filter)
    val groupSelectors = listOfNotNull(filter.groupSelector?.takeIf { it.isNotBlank() })

    return records.mapNotNull { record ->
        val rawValue = resolveLookupRecordValue(record, valueSelectors) ?: return@mapNotNull null
        val label = resolveLookupRecordValue(record, labelSelectors)?.toString()
            ?.takeIf { it.isNotBlank() }
            ?: rawValue.toString()
        val group = resolveLookupRecordValue(record, groupSelectors)?.toString().orEmpty()
        val compactRecord = linkedMapOf<String, JsonElement>()
        (filter.recordSelectors + listOfNotNull(filter.valueSelector, filter.labelSelector, filter.groupSelector))
            .filter { it.isNotBlank() }
            .distinct()
            .forEach { selector ->
                val value = resolveLookupRecordValue(record, listOf(selector)) ?: return@forEach
                compactRecord[selector] = JsonUtil.anyToElement(value)
            }
        ReportBuilderDynamicSelectionState(
            value = JsonUtil.anyToElement(rawValue),
            label = label,
            group = group,
            record = compactRecord
        )
    }
}

private fun lookupValueSelectors(filter: ReportBuilderDynamicFilterDef): List<String> {
    val selector = filter.valueSelector?.trim().orEmpty()
    if (selector.isEmpty()) return listOf("value", "id")
    return listOf(selector, selector.substringAfterLast('.'), "value", "id").distinct()
}

private fun lookupLabelSelectors(filter: ReportBuilderDynamicFilterDef): List<String> {
    val selector = filter.labelSelector?.trim().orEmpty()
    val valueSelector = filter.valueSelector?.trim().orEmpty()
    val selectors = mutableListOf<String>()
    if (selector.isNotEmpty()) {
        selectors += selector
        selectors += selector.substringAfterLast('.')
    }
    selectors += listOf("label", "name")
    if (valueSelector.isNotEmpty()) {
        selectors += valueSelector.substringAfterLast('.')
    }
    return selectors.filter { it.isNotBlank() }.distinct()
}

private fun resolveLookupRecordValue(record: Map<String, Any?>, selectors: List<String>): Any? {
    selectors.forEach { selector ->
        val trimmed = selector.trim()
        if (trimmed.isEmpty()) return@forEach
        val resolved = SelectorUtil.resolve(record, trimmed)
        if (resolved != null && resolved.toString().isNotEmpty()) {
            return resolved
        }
    }
    return null
}

@Suppress("UNCHECKED_CAST")
private fun setNestedValue(target: MutableMap<String, Any?>, path: String, value: Any?) {
    val parts = path.split('.').map { it.trim() }.filter { it.isNotEmpty() }
    if (parts.isEmpty()) return
    var current: MutableMap<String, Any?> = target
    parts.dropLast(1).forEach { part ->
        val next = current[part] as? MutableMap<String, Any?> ?: linkedMapOf<String, Any?>().also { current[part] = it }
        current = next
    }
    current[parts.last()] = value
}

private fun applyStaticFilters(
    rows: List<Map<String, Any?>>,
    filters: List<ReportBuilderStaticFilterDef>,
    state: Map<String, Any?>
): List<Map<String, Any?>> {
    return rows.filter { row ->
        filters.all { filter ->
            val key = filter.id ?: return@all true
            val type = (filter.type ?: "").trim().lowercase()
            if (type == "daterange") {
                val range = state[key] as? Map<*, *> ?: return@all true
                val start = range["start"]?.toString().orEmpty()
                val end = range["end"]?.toString().orEmpty()
                val eventDate = row["eventDate"]?.toString().orEmpty()
                if (start.isBlank() || end.isBlank() || eventDate.isBlank()) {
                    return@all true
                }
                val date = runCatching { LocalDate.parse(eventDate) }.getOrNull() ?: return@all true
                val from = runCatching { LocalDate.parse(start) }.getOrNull() ?: return@all true
                val to = runCatching { LocalDate.parse(end) }.getOrNull() ?: return@all true
                !date.isBefore(from) && !date.isAfter(to)
            } else {
                val selected = (state[key] as? List<*>)?.map { it.toString() } ?: return@all true
                if (selected.isEmpty()) {
                    return@all true
                }
                val value = row[key]?.toString() ?: return@all true
                selected.contains(value)
            }
        }
    }
}

internal fun shouldAutoCollapseReportBuilderFilters(
    hasRows: Boolean,
    completedRequestSignature: String,
    lastCollapsedRequestSignature: String
): Boolean {
    val signature = completedRequestSignature.trim()
    val lastCollapsedSignature = lastCollapsedRequestSignature.trim()
    return hasRows && signature.isNotEmpty() && signature != lastCollapsedSignature
}

internal fun activeReportBuilderFilterCount(
    staticFilters: List<ReportBuilderStaticFilterDef>,
    staticState: Map<String, Any?>,
    dynamicGroups: Map<String, List<ReportBuilderDynamicRowState>>,
    hiddenDynamicGroupIds: Set<String> = emptySet()
): Int {
    val staticCount = staticFilters.sumOf { filter ->
        val key = filter.id?.trim().orEmpty()
        if (key.isEmpty()) 0 else configuredStaticFilterCount(filter, staticState[key])
    }
    val hidden = hiddenDynamicGroupIds.map(String::trim).filter(String::isNotEmpty).toSet()
    val dynamicCount = dynamicGroups.filterKeys { it !in hidden }.values.sumOf { rows ->
        rows.count { row -> row.selections.isNotEmpty() }
    }
    return staticCount + dynamicCount
}

private fun configuredStaticFilterCount(filter: ReportBuilderStaticFilterDef, value: Any?): Int {
    val type = (filter.type ?: "").trim().lowercase()
    if (type == "daterange") {
        val range = value as? Map<*, *> ?: return 0
        val start = range["start"]?.toString().orEmpty()
        val end = range["end"]?.toString().orEmpty()
        return if (start.isBlank() && end.isBlank()) 0 else 1
    }
    return when (value) {
        null -> 0
        is List<*> -> value.count { it != null && it.toString().isNotBlank() }
        is Array<*> -> value.count { it != null && it.toString().isNotBlank() }
        else -> if (value.toString().isBlank()) 0 else 1
    }
}

private fun buildChartDef(
    rows: List<AggregatedRow>,
    chartSpec: ReportBuilderChartSpecDef?,
    measures: List<ReportBuilderMeasureDef>,
    dimensions: List<ReportBuilderDimensionDef>
): ChartDef? {
    val spec = chartSpec ?: return null
    val xField = spec.xField ?: return null
    val yField = spec.yFields.firstOrNull() ?: return null
    val seriesField = spec.seriesField
    val values = if (seriesField.isNullOrBlank()) {
        val label = resolveMeasureLabel(yField, measures)
        listOf(ChartValueOption(name = label, label = label, value = yField))
    } else {
        rows.mapNotNull { it.values[seriesField]?.toString() }.distinct().map { value ->
            ChartValueOption(name = value, value = value)
        }
    }
    val xLabel = resolveDimensionLabel(xField, dimensions)
    val yLabel = resolveMeasureLabel(yField, measures)
    return ChartDef(
        xAxis = ChartAxisDef(dataKey = xField, label = xLabel),
        yAxis = com.viant.forgeandroid.runtime.ChartAxisDef(label = yLabel),
        series = ChartSeriesDef(values = values),
        type = spec.type ?: "line"
    )
}

private fun loadStoredPresets(preferences: android.content.SharedPreferences, key: String): List<StoredReportBuilderChartPreset> {
    val raw = preferences.getString(key, null) ?: return emptyList()
    return runCatching {
        Json.decodeFromString<List<StoredReportBuilderChartPreset>>(raw)
    }.getOrDefault(emptyList())
}

private fun saveStoredPresets(preferences: android.content.SharedPreferences, key: String, presets: List<StoredReportBuilderChartPreset>) {
    preferences.edit().putString(key, Json.encodeToString(presets)).apply()
}

internal fun loadStoredStateFromWindowForm(
    runtime: ForgeRuntime,
    windowId: String,
    stateKey: String
): StoredReportBuilderState? {
    val stored = resolveNestedValue(runtime.windowFormValue(windowId), stateKey) ?: return null
    return runCatching {
        val raw = JsonUtil.anyToElement(stored).jsonObject
        val projected=raw.toMutableMap()
        (raw["staticFilters"] as? JsonObject)?.let { filters ->
            projected["staticFilters"]=JsonObject(filters.mapValues { (_,value) ->
                val objectValue=value as? JsonObject
                if(objectValue!=null && objectValue["type"]==null && (objectValue["kind"] as? JsonPrimitive)?.content.equals("dateRange",true)) {
                    JsonUtil.json.encodeToJsonElement(StoredStaticFilterValue.serializer(),StoredStaticFilterValue.DateRangeValue(
                        (objectValue["start"] as? JsonPrimitive)?.content.orEmpty(),(objectValue["end"] as? JsonPrimitive)?.content.orEmpty()))
                } else value
            })
        }
        Json { ignoreUnknownKeys = true }.decodeFromJsonElement<StoredReportBuilderState>(JsonObject(projected)).copy(authoredState = raw.filterKeys { it != "authoredState" })
    }.getOrNull()
}

internal fun persistStoredStateToWindowForm(
    runtime: ForgeRuntime,
    windowId: String,
    stateKey: String,
    state: StoredReportBuilderState
) {
    val payload = linkedMapOf<String, Any?>()
    setNestedValue(
        payload,
        stateKey,
        JsonUtil.elementToAny(
            JsonObject(state.authoredState + JsonUtil.json.encodeToJsonElement(StoredReportBuilderState.serializer(), state).jsonObject.filterKeys { it != "authoredState" })
        )
    )
    runtime.setWindowFormValue(windowId, payload)
}

internal fun reportBuilderVariantStateKey(baseKey: String, builderRef: String?): String {
    val base = baseKey.trim()
    val ref = builderRef?.trim().orEmpty()
    if (base.isBlank() || ref.isBlank()) {
        return base
    }
    // Keep this key byte-for-byte compatible with Forge web. Hosted conversation
    // snapshots are produced by the web runtime and use `base:builderRef`; using a
    // dotted/sanitized Android-only key makes those authoritative states invisible.
    return "$base:$ref"
}

private fun upsertPreset(
    current: List<StoredReportBuilderChartPreset>,
    next: StoredReportBuilderChartPreset
): List<StoredReportBuilderChartPreset> {
    return listOf(next) + current.filterNot {
        it.title == next.title && it.settingsHash == next.settingsHash
    }
}

private fun Any?.orEmptyString(): String = this?.toString().orEmpty()

private fun StoredStaticFilterValue.toRuntimeValue(): Any = when (this) {
    is StoredStaticFilterValue.ListValue -> values
    is StoredStaticFilterValue.DateRangeValue -> mapOf("start" to start, "end" to end)
}

private fun formatValue(value: Any?): String = when (value) {
    null -> "-"
    is Double -> if (value >= 1000.0) String.format(Locale.US, "%.1fK", value / 1000.0) else String.format(Locale.US, "%.0f", value)
    is Float -> if (value >= 1000f) String.format(Locale.US, "%.1fK", value / 1000f) else String.format(Locale.US, "%.0f", value)
    is Number -> {
        val numeric = value.toDouble()
        if (numeric >= 1000.0) String.format(Locale.US, "%.1fK", numeric / 1000.0) else String.format(Locale.US, "%.0f", numeric)
    }
    else -> value.toString().let { formatChartAxisLabel(it, null) }
}

internal fun resolveNestedValue(values: Map<String, Any?>, path: String): Any? {
    val parts = path.split('.').map { it.trim() }.filter { it.isNotEmpty() }
    if (parts.isEmpty()) return null
    var current: Any? = values
    for (part in parts) {
        current = JsonUtil.asStringMap(current)[part]
        if (current == null) return null
    }
    return current
}
