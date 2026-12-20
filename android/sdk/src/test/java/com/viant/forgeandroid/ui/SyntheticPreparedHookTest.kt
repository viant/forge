package com.viant.forgeandroid.ui

import com.viant.forgeandroid.runtime.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class SyntheticPreparedHookTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val fixture = json.parseToJsonElement(javaClass.getResource("/synthetic-request-only.json")!!.readText()).jsonObject
    private suspend fun evaluateScript(script: String): String {
        val process = ProcessBuilder("node", "-e", "process.stdout.write(String(eval(process.argv[1])))", script).start()
        val output = process.inputStream.bufferedReader().readText()
        val error = process.errorStream.bufferedReader().readText()
        check(process.waitFor() == 0) { error }
        return output
    }

    @Test fun selectedPresetUsesOnlyMetadataGrantsBeforeInitialization() {
        val raw = json.parseToJsonElement("""
            {"reportBuilder":{"hooks":{"initializeState":"init"},"reportDocumentTemplates":[
              {"id":"other","documentPatch":{"blocks":[{"id":"other"}]}},
              {"id":"starter","statePatch":{"scopeParams":{"hiddenWhen":{"source":"authorization","field":"principal.roles","contains":"detail"}}},"documentPatch":{"blocks":[
                {"id":"detail","visibleWhen":{"all":[{"source":"authorization","field":"principal.roles","contains":"detail"},
                  {"not":{"source":"authorization","field":"principal.roles","contains":"limited"}}]}},
                {"id":"basic","hiddenWhen":{"source":"authorization","field":"principal.roles","contains":"detail"}},
                {"id":"dynamic","visibleWhen":{"source":"form","field":"open","equals":true}}
              ]}}]}}
        """)
        val config = json.decodeFromJsonElement<DashboardReportBuilderVariantDef>(raw).reportBuilder!!
        val form = mapOf("sourceKind" to "preset", "sourceId" to "starter",
            "authorization" to mapOf("principal" to mapOf("roles" to listOf("detail"))))
        val initial = ReportBuilderStateValues(emptyList(), emptyList(), null, "table", emptyMap(), emptyMap())
        fun ids(roles: List<String>, inputs: Map<String, Any?> = form): List<String> {
            val metadata = WindowMetadata(
                authorizationSnapshot = mapOf("principal" to JsonUtil.anyToElement(mapOf("roles" to roles))),
                actions = ActionsDef(code = "({init:({config})=>({reportDocumentBlocks:config.reportDocumentTemplates[1].documentPatch.blocks})})"))
            val original = config.authoredConfiguration!!
            val projected = reportPresetHookConfig(original, inputs, metadata.authorizationSnapshot)
            fun statePatch(value: JsonObject) = value.getValue("reportDocumentTemplates").jsonArray[1].jsonObject["statePatch"]
            assertEquals(statePatch(original), statePatch(projected))
            val state = applyReportBuilderInitializeStateHook(metadata, config, initial, inputs)
            return state.authoredState.getValue("reportDocumentBlocks").jsonArray.map {
                it.jsonObject.getValue("id").jsonPrimitive.content
            }
        }
        ActionHookRuntime.testScriptEvaluator = ::evaluateScript
        try {
            assertEquals(listOf("basic", "dynamic"), ids(emptyList()))
            assertEquals(listOf("detail", "dynamic"), ids(listOf("detail")))
            assertEquals(listOf("dynamic"), ids(listOf("detail", "limited")))
            assertEquals(listOf("detail", "basic", "dynamic"), ids(emptyList(), form + ("reportDefinition" to emptyMap<String, Any>())))
            assertEquals(raw.jsonObject["reportBuilder"], config.authoredConfiguration)
        } finally { ActionHookRuntime.testScriptEvaluator = null }
    }

    @Test fun rawAuthoredConfigurationRoundTripsWithoutRuntimeWireFields() {
        val raw = buildJsonObject { put("reportBuilder", fixture.getValue("config")) }
        val variant = json.decodeFromJsonElement<DashboardReportBuilderVariantDef>(raw)
        assertEquals(fixture["config"], variant.reportBuilder!!.authoredConfiguration)
        val encoded = json.encodeToJsonElement(DashboardReportBuilderVariantDef.serializer(), variant).jsonObject
        assertEquals(raw, encoded)
        assertFalse(encoded.toString().contains("authoredConfiguration"))
    }
    @Test fun explicitEmptyCanonicalScopeDoesNotResurrectLegacyFilters() {
        val config = DashboardReportBuilderDef(
            staticFilters = listOf(ReportBuilderStaticFilterDef(id = "entityId")),
            hooks = ReportBuilderHooksDef(initializeState = "clearScope"))
        val initial = ReportBuilderStateValues(emptyList(), emptyList(), null, "table",
            mapOf("entityId" to 123), emptyMap(), authoredState = mapOf("scopeParams" to buildJsonObject { put("entityId", 123) }))
        ActionHookRuntime.testScriptEvaluator = { "{\"scopeParams\":{}}" }
        try {
            val result = applyReportBuilderInitializeStateHook(WindowMetadata(actions = ActionsDef(code = "({clearScope: () => ({scopeParams:{}})})")), config, initial, emptyMap())
            assertEquals(emptyMap<String, Any?>(), result.staticFilters)
            assertEquals(emptyMap<String, Any?>(), currentReportBuilderHookState(result)["scopeParams"])
        } finally { ActionHookRuntime.testScriptEvaluator = null }
    }
    @Test fun syntheticHooksRetainScopedIntentAndPublishedRequestWithoutAnyFetch() {
        val variant = json.decodeFromJsonElement<DashboardReportBuilderVariantDef>(buildJsonObject { put("reportBuilder", fixture.getValue("config")) })
        val config = lowerReportBuilderPredicates(variant.reportBuilder!!)
        val metadata = WindowMetadata(namespace = (fixture["namespace"] as? JsonPrimitive)?.content,
            actions = json.decodeFromJsonElement<ActionsDef>(fixture.getValue("actions")))
        val form = JsonUtil.asStringMap(JsonUtil.elementToAny(fixture.getValue("windowForm")))
        ActionHookRuntime.testScriptEvaluator = ::evaluateScript
        try {
            val initial = ReportBuilderStateValues(listOf("amount", "count"), listOf("day", "category"), null, "table", emptyMap(), emptyMap(), authoredState = reportBuilderDefaultAuthorState(config))
            val initialized = applyReportBuilderInitializeStateHook(metadata, config, initial, form)
            assertTrue(initialized.authoredState.containsKey("scopeParams"))
            assertTrue(initialized.authoredState.containsKey("binding"))
            val hookState = currentReportBuilderHookState(initialized)
            assertEquals("category", hookState["groupBy"])
            assertEquals(50L, (hookState["pageSize"] as Number).toLong())
            assertEquals("day", hookState["orderField"])
            assertEquals("asc", hookState["orderDir"])
            assertEquals("table", hookState["viewMode"])
            val invocationParameters = nativeReportBuilderParameters(JsonUtil.anyToElement(hookState).jsonObject, config.authoredConfiguration!!)
            assertEquals(JsonPrimitive(50), invocationParameters["pageSize"])
            assertEquals(JsonPrimitive("table"), invocationParameters["viewMode"])
            assertEquals(JsonPrimitive("asc"), invocationParameters["orderDir"])
            assertEquals(JsonPrimitive("category"), invocationParameters["groupBy"])
            val primary = buildReportBuilderRequestPayload(config, initialized.selectedMeasures, initialized.selectedDimensions, initialized.staticFilters, initialized.dynamicGroups, hookState) { name, props ->
                invokeReportBuilderHook(metadata, name, props)
            }
            val actual = JsonUtil.anyToElement(primary).jsonObject
            assertEquals(fixture.getValue("request"), actual)
            val chartRead = applyReportBuilderChartDataPolicy(config, primary)
            assertEquals(1000L, (chartRead["limit"] as Number).toLong())
            assertEquals(50L, (hookState["pageSize"] as Number).toLong())
            val identity = ReportPreparationIdentity("proof", "sampleBuilder", "1", "1")
            val prepared = PreparedReportRequest(identity, "ready", "sampleRows", actual, JsonUtil.anyToElement(hookState).jsonObject, publishedSources = config.dataSources)
            val source = config.dataSources.first { it.id == "summary" }
            val published = preparePublishedReportRequest(identity, prepared, source)
            assertEquals("ready", published.status)
            val expected = fixture.getValue("published").jsonArray.first().jsonObject.getValue("request")
            assertEquals(expected, published.request)
        } finally { ActionHookRuntime.testScriptEvaluator = null }
    }
}
