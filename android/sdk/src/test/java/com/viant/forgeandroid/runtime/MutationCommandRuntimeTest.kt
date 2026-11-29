package com.viant.forgeandroid.runtime

import com.viant.forgeandroid.ui.startControlMutation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class MutationCommandRuntimeTest {
    @Test
    fun `sparse resource payload keeps explicit clears and omits untouched fields`() = runBlocking {
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val metadata = JsonUtil.json.decodeFromString<WindowMetadata>("""
            {"view":{"content":{}},"dataSources":{"draft":{"autoFetch":false},"writer":{"autoFetch":false}},
             "schemas":{"record":{"type":"object","identity":["id"],"properties":{
               "id":{"type":"integer"},"title":{"type":"string"},
               "description":{"type":"string","nullable":true},"caption":{"type":"string","nullable":true}}}},
             "resourceModels":{"record":{"schemaRef":"record",
               "write":{"dataSourceRef":"writer","inputPath":"record","mode":"changed"},
               "fields":{"id":{},"title":{},"description":{"write":"details.description"},"caption":{"empty":"omit"}}}}}
        """.trimIndent())
        val command = JsonUtil.json.decodeFromString<MutationCommandDef>("""
            {"commandId":"save-record","dataSourceRef":"writer","payload":{"modelRef":"record",
              "baseline":{"scope":"extras","selector":"loaded"},
              "fields":{"id":{"scope":"form","selector":"id"},"title":{"scope":"form","selector":"title"},
                "description":{"scope":"form","selector":"description"},"caption":{"scope":"form","selector":"caption"}}}}
        """.trimIndent())
        val window = runtime.windowContext(runtime.openWindowInline("sparse", metadata = metadata).windowId)
        val source = window.context("draft")
        val requests = mutableListOf<Map<String, Any?>>()
        runtime.registerDataSourceLoader { request ->
            assertEquals("writer", request.dataSourceRef)
            requests += request.input.parameters
            ForgeRuntime.DataSourceFetchResult()
        }
        val baseline = mapOf("id" to 7, "title" to "Previous", "caption" to "Old caption")
        val draft = mapOf("id" to 7, "title" to "New title")
        suspend fun submit(previous: Map<String, Any?>, edits: Map<String, Any?>, expected: String) {
            source.setForm(edits)
            val result = runtime.mutationCommands.execute(runtime, window, source, command, extras = mapOf("loaded" to previous))
            assertEquals("succeeded", result.status)
            assertEquals(JsonUtil.json.parseToJsonElement(expected), JsonUtil.anyToElement(requests.last()))
        }
        val titleOnly = """{"record":{"id":7,"title":"New title"}}"""
        val withClear = """{"record":{"id":7,"title":"New title","details":{"description":null}}}"""
        submit(baseline, draft, titleOnly)
        submit(baseline + ("description" to "Stored description"), draft, titleOnly)
        submit(baseline + ("description" to "Stored description"), draft + ("description" to null), withClear)
        submit(baseline + ("description" to null), draft + ("description" to null), titleOnly)
        submit(baseline, draft + mapOf("description" to null, "caption" to null), withClear)
        assertEquals(5, requests.size)
    }

    @Test
    fun `native draft schema validates submitted form before writer dispatch`() = runBlocking {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val runtime = ForgeRuntime(emptyMap(), scope)
        val checks = listOf(ResourceInvariantDef(
            assertion = DashboardConditionDef(field = "title", notEmpty = true),
            message = "Enter a title.",
        ))
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            dataSources = mapOf("draft" to DataSourceDef(), "writer" to DataSourceDef()),
            schemas = mapOf("draft" to ResourceSchemaDef(type = "object", invariants = checks)),
        )
        val window = runtime.windowContext(runtime.openWindowInline("draft-schema", metadata = metadata).windowId)
        val source = window.context("draft")
        val spec = JsonUtil.json.decodeFromString<DraftFormSpec>(
            """{"validation":{"schemaRef":"draft"},"submit":{"dataSourceRef":"writer"}}"""
        )
        val command = requireNotNull(spec.submit)
        var writes = 0
        runtime.registerDataSourceLoader { request ->
            if (request.dataSourceRef == "writer") writes++
            ForgeRuntime.DataSourceFetchResult()
        }
        suspend fun submit(form: Map<String, Any?>, draft: DraftFormSpec = spec): MutationCommandResult {
            source.setForm(form)
            return startControlMutation(runtime, window, source, command, mapOf("data" to form),
                scope, null, draftForm = draft, confirm = { true }).await()
        }
        val invalid = submit(mapOf("title" to ""))
        assertFalse(invalid.accepted)
        assertTrue(invalid.error.orEmpty().contains("Enter a title."))
        val missing = submit(mapOf("title" to "Available"), spec.copy(validation = DraftFormValidationDef("missing")))
        assertEquals("Draft validation schema is unavailable: missing.", missing.error)
        assertEquals(0, writes)
        assertEquals("succeeded", submit(mapOf("title" to "Available")).status)
        assertEquals(1, writes)
    }

    @Test
    fun `window state receives the writer result and preserves false and null`() = runBlocking {
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(view = ViewDef(content = ContentDef()),
            dataSources = mapOf("draft" to DataSourceDef(), "writer" to DataSourceDef()))
        val state = runtime.openWindowInline("test", "Receipt", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        var requests = 0
        runtime.registerDataSourceLoader {
            requests++
            ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("record" to mapOf("id" to 17), "flag" to false, "optional" to null)))
        }
        val command = MutationCommandDef(dataSourceRef = "writer", timeoutMs = 8_000, resultState = mapOf(
            "recordId" to listOf("0.record.id", "0.id"), "flag" to listOf("0.flag"),
            "optional" to listOf("0.optional", "0.flag"), "missing" to listOf("0.missing")))
        val result = runtime.mutationCommands.execute(runtime, window, window.context("draft"), command)
        assertEquals("succeeded", result.status)
        val form = window.peekWindowForm()
        assertEquals(17, (form["recordId"] as Number).toInt())
        assertEquals(false, form["flag"])
        assertTrue(form.containsKey("optional") && form["optional"] == null)
        assertEquals(listOf("resultState"), result.warnings.map { it.stage })
        assertEquals(1, requests)
    }

    @Test
    fun `selection confirmation matches web contract`() = runBlocking {
        val runtime = MutationCommandRuntime()
        val command = MutationCommandDef(
            confirmSelection = SelectionConfirmationDef(
                action = "Remove", singularLabel = "Creative", pluralLabel = "Creatives",
                labelField = "name", identityField = "id", maxItems = 2,
                suffix = "Inventory is retained."
            ),
            dataSourceRef = "writer"
        )
        assertEquals(
            "Remove 3 Creatives: Alpha (7), Beta (8), +1 more? Inventory is retained.",
            runtime.resolveConfirmation(command, mapOf("selectedRows" to listOf(
                mapOf("id" to 7, "name" to "Alpha"), mapOf("id" to 8, "name" to "Beta"), mapOf("id" to 9, "name" to "Gamma")
            )))
        )
    }

    @Test
    fun `command executes once and reconciles committed rows`() = runBlocking {
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            dataSources = mapOf("source" to DataSourceDef(), "writer" to DataSourceDef(), "records" to DataSourceDef())
        )
        val state = runtime.openWindowInline("test", "Test", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        val source = window.context("source")
        val records = window.context("records")
        records.collection.set(listOf(mapOf("id" to 1, "name" to "before", "retained" to true)))
        val requests = mutableListOf<ForgeRuntime.DataSourceFetchRequest>()
        runtime.registerDataSourceLoader { request ->
            requests += request
            if (request.dataSourceRef == "writer") {
                ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("id" to 1, "name" to "after")))
            } else ForgeRuntime.DataSourceFetchResult()
        }
        val command = MutationCommandDef(
            commandId = "save-record",
            timeoutMs = 120_000,
            invocationParameter = "invocationId",
            dataSourceRef = "writer",
            successState = JsonObject(mapOf("saved" to JsonPrimitive(true))),
            reconcile = ReconcileSpec(mode = "merge", dataSourceRef = "records", identityField = "id")
        )

        val result = runtime.mutationCommands.execute(
            runtime,
            window,
            source,
            command,
            extras = mapOf("id" to 1, "name" to "after")
        )

        assertTrue(result.accepted)
        assertEquals("succeeded", result.status)
        assertTrue(result.invocationId.isNotBlank())
        assertEquals("after", records.collection.peek().first()["name"])
        assertEquals(true, records.collection.peek().first()["retained"])
        assertEquals(true, window.peekWindowForm()["saved"])
        assertEquals(1, requests.count { it.dataSourceRef == "writer" })
        assertEquals(result.invocationId, requests.last().input.parameters["invocationId"])
        assertEquals(MutationWriterStatus.Succeeded, runtime.mutationCommands.state(window.windowId, command).writerStatus)
    }

    @Test
    fun `validation and cancelled confirmation never invoke writer`() = runBlocking {
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            dataSources = mapOf("source" to DataSourceDef(), "writer" to DataSourceDef())
        )
        val state = runtime.openWindowInline("test", "Test", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        val source = window.context("source")
        source.form.set(mapOf("allowed" to false))
        var calls = 0
        runtime.registerDataSourceLoader { calls += 1; ForgeRuntime.DataSourceFetchResult() }
        val invalid = MutationCommandDef(
            commandId = "invalid",
            invalidMessage = "Not allowed",
            dataSourceRef = "writer",
            validateWhen = DashboardConditionDef(source = "form", field = "allowed", equals = JsonPrimitive(true))
        )
        assertEquals("invalid", runtime.mutationCommands.execute(runtime, window, source, invalid).status)

        val confirmation = MutationCommandDef(commandId = "confirm", confirm = "Continue?", dataSourceRef = "writer")
        val cancelled = runtime.mutationCommands.execute(runtime, window, source, confirmation) { false }
        assertEquals("cancelled", cancelled.status)
        assertEquals(0, calls)
    }

    @Test
    fun `timeout remains guarded until authoritative resolution`() = runBlocking {
        val runtime = ForgeRuntime(emptyMap(), CoroutineScope(Dispatchers.Unconfined))
        val metadata = WindowMetadata(
            view = ViewDef(content = ContentDef()),
            dataSources = mapOf("source" to DataSourceDef(), "writer" to DataSourceDef())
        )
        val state = runtime.openWindowInline("test", "Test", metadata = metadata)
        val window = runtime.windowContext(state.windowId)
        val source = window.context("source")
        runtime.registerDataSourceLoader { delay(5_000); ForgeRuntime.DataSourceFetchResult() }
        val command = MutationCommandDef(commandId = "slow", timeoutMs = 1_000, dataSourceRef = "writer")

        val result = runtime.mutationCommands.execute(runtime, window, source, command)

        assertEquals("indeterminate", result.status)
        assertTrue(runtime.mutationCommands.state(window.windowId, command).guarded)
        assertTrue(runtime.mutationCommands.resolveIndeterminate(window.windowId, command))
        assertFalse(runtime.mutationCommands.state(window.windowId, command).guarded)
    }
}
