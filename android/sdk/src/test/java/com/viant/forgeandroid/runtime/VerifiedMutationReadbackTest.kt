package com.viant.forgeandroid.runtime

import com.viant.forgeandroid.ui.startControlMutation
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.*

/** Synthetic inventory mutation through the compiled footer and native datasource request paths. */
class VerifiedMutationReadbackTest {
    private val acknowledged = mapOf("data" to listOf(mapOf("id" to 42)), "warning" to "retained")
    private val confirmed = mapOf("key" to 42, "tenant" to 9, "division" to "A", "label" to null)
    private fun inputs(id: Int = 42) = mapOf("items" to listOf(mapOf("id" to id, "name" to null)))

    private class Fixture(val scope: CoroutineScope, server: MockWebServer? = null, readerMethod: String = "POST", withSettlement: Boolean = false,
        requiredRefresh: Boolean? = null, private val deferredRefresh: Boolean = false) {
        val runtime = ForgeRuntime(if (server == null) emptyMap() else mapOf("fixture" to EndpointConfig(server.url("/").toString())), scope)
        private val settlement = if (withSettlement) """
             "actions":{"code":"({settle:({context,result,form})=>({settlement:result.status,invocation:result.invocationId,receipt:result.writerRecords[0].warning,readCount:result.readbackRows.length,prior:form.settlement||null,owner:context.signals.authorization.peek().principal.subject,errorPresent:!!result.error?.message})})"},
        """.trimIndent() else ""
        private val refreshBinding = requiredRefresh?.let {
            """"parameters":[{"name":"owner","in":"input","location":"related.parameters.owner","required":$it}],"""
        }.orEmpty()
        private val review = if (deferredRefresh) """"reviewedScope":[{"parameter":"owner","source":"windowForm","field":"tenantId"}],""" else ""
        private val refresh = if (deferredRefresh) ""","afterDialogAction":"done","bypassCache":true""" else ""
        private val done = if (deferredRefresh) """,{"id":"done","close":true}""" else ""
        val metadata = JsonUtil.json.decodeFromJsonElement(WindowMetadata.serializer(), normalizeWindowMetadataJson(
            JsonUtil.json.parseToJsonElement("""
            {"namespace":"Items","view":{"content":{}},"authorizationSnapshot":{"principal":{"subject":"owner"}},
             $settlement
             "dataSource":{"draft":{"autoFetch":false},"parent":{"autoFetch":false,"uniqueKey":[{"field":"key"}]},
                 "writer":{"autoFetch":false,"service":{"endpoint":"fixture","uri":"/v1/api/datasources/writer/fetch","method":"POST"}},
                 "reader":{"autoFetch":false,"service":{"endpoint":"fixture","uri":"/v1/api/datasources/reader/fetch","method":"$readerMethod"},
                           "params":{"ambient":"excluded"},"parameters":[{"name":"ambient","in":"windowForm","location":"tenantId","to":"query"}]},
                 "related":{"autoFetch":false,${refreshBinding}"service":{"endpoint":"fixture","uri":"/v1/api/datasources/related/fetch","method":"POST"}}},
             "dialogs":[{"id":"edit","dataSourceRef":"draft","fetchOnOpen":false,
               "actions":[{"id":"submit","label":"Apply","close":${!deferredRefresh},
                "mutationCommand":{"commandId":"submit","dataSourceRef":"writer","serializationGroup":"editor","confirm":"Apply?",
                 $review
                 "receiptIdentity":{"field":"id","submittedRows":"items"},
                 "reconcile":{"mode":"refetch","dataSourceRef":"reader","identityField":"key","resultPath":"0.data",
                   "verify":{"idsParameter":"acknowledgedIds","fields":{"name":"label","absent":"missingInReader"},"scope":[
                     {"field":"tenant","passToReader":true,"parameter":{"name":"tenantId","in":"windowForm","location":"tenantId"}},
                     {"field":"division","parameter":{"name":"division","in":"windowForm","location":"division","to":"reader"}}
                   ]}},
                 "resultState":{"writerWarning":["0.warning"]},"successState":{"completed":true},
                 "refresh":[{"dataSourceRef":"related"$refresh}]}}$done]}]}
            """.trimIndent())))
        val id = runtime.openWindowInline("items", "Items", metadata = metadata).windowId
        val window = runtime.windowContext(id)
        val source = window.context("draft")
        val action = metadata.dialogs.single().actions.first()
        val command = checkNotNull(action.footerCommand())
        init { setScope(); open() }
        fun setScope(tenant: Any? = 9) = runtime.setWindowFormValues(id, mapOf("tenantId" to tenant, "division" to "A"))
        fun open() = runtime.openDialog(id, "edit", if (deferredRefresh) mapOf("owner" to 9) else emptyMap())
        fun close() = runtime.closeDialogPublic(id, "edit")
        fun submit(extras: Map<String, Any?>, retry: String? = null, cmd: MutationCommandDef = command,
            confirm: suspend (String) -> Boolean = { true }) =
            startControlMutation(runtime, window, source, cmd, extras, scope, "edit", closeOnSuccess = action.close,
                retryVerificationInvocationId = retry, confirm = confirm)
        suspend fun state() = runtime.mutationCommands.state(id, command)
    }

    @Test fun verifiedRefreshOnlyRunsOnDoneForTheOriginalDialogScope() = runBlocking {
        for (scenario in listOf("done", "chrome", "scope changed", "replaced")) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val f = Fixture(scope, deferredRefresh = true)
                val requests = CopyOnWriteArrayList<String>()
                val refreshed = CompletableDeferred<Unit>()
                f.runtime.registerDataSourceLoader { request ->
                    requests += request.dataSourceRef
                    ForgeRuntime.DataSourceFetchResult(rows = when (request.dataSourceRef) {
                        "writer" -> listOf(acknowledged)
                        "reader" -> listOf(confirmed)
                        else -> {
                            assertFalse(f.window.dialogSignal("edit").peek().open)
                            assertTrue(request.bypassCache)
                            refreshed.complete(Unit)
                            emptyList()
                        }
                    })
                }
                val result = f.submit(inputs()).await()
                assertEquals("succeeded", result.status, "$scenario: ${result.error}")
                assertEquals(listOf("writer", "reader"), requests.toList(), scenario)
                if (scenario == "scope changed") f.setScope(10)
                if (scenario == "chrome" || scenario == "replaced") f.close()
                if (scenario == "replaced") f.open()
                if (scenario != "chrome") f.runtime.activatePlainFooter(f.window, "edit", f.metadata.dialogs.single().actions.last(), f.source)
                if (scenario == "done") withTimeout(3_000) { refreshed.await() }
                assertEquals(listOf("writer", "reader") + (if (scenario == "done") listOf("related") else emptyList()), requests.toList(), scenario)
            } finally { scope.cancel() }
        }
    }

    @Test fun commandRefreshChecksOnlyExplicitlyRequiredInputs() = runBlocking {
        val cases = listOf(Triple(true, null, false), Triple(true, listOf(" "), false),
            Triple(true, listOf(9L), true), Triple(true, false, true), Triple(true, 0L, true), Triple(false, null, true))
        for ((required, owner, expected) in cases) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val f = Fixture(scope, requiredRefresh = required)
                if (owner != null) f.window.context("related").setInputParameters(mapOf("owner" to owner))
                val requests = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
                f.runtime.registerDataSourceLoader { request ->
                    requests += request
                    ForgeRuntime.DataSourceFetchResult(rows = when (request.dataSourceRef) {
                        "writer" -> listOf(acknowledged)
                        "reader" -> listOf(confirmed)
                        else -> emptyList()
                    })
                }
                val result = f.submit(inputs()).await()
                assertEquals("succeeded", result.status, result.error)
                assertEquals(listOf("writer", "reader") + (if (expected) listOf("related") else emptyList()), requests.map { it.dataSourceRef })
                if (expected && owner != null) assertEquals(owner, requests.last().resolvedInputs["owner"])
            } finally { scope.cancel() }
        }
    }

    @Test fun retriesOnlyTheExactReaderAndRetainsOriginalNestedAcknowledgement() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            f.setScope(listOf(9))
            val requests = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
            var attempt = 0
            val failure = HttpResponseException(503, "POST", "http://fixture.invalid/reader")
            f.window.context("reader").collection.set(listOf(mapOf("key" to 99)))
            f.runtime.registerDataSourceLoader { request ->
                requests.add(request)
                when (request.dataSourceRef) {
                    "writer" -> ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged))
                    "reader" -> when (++attempt) {
                        1 -> throw failure
                        2 -> ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed - "label"))
                        else -> ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed))
                    }
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val first = f.submit(inputs()).await()
            assertEquals("verification_failed", first.status)
            assertTrue(first.accepted)
            assertSame(failure, first.cause)
            assertEquals("verify", first.warnings.single().stage)
            assertEquals(JsonUtil.anyToElement(listOf(acknowledged)).jsonArray, first.writerRecords)
            assertNull(first.readbackRows)
            assertEquals(MutationWriterStatus.Succeeded, f.state().writerStatus)
            assertEquals(MutationSyncStatus.VerificationFailed, f.state().syncStatus)
            assertTrue(f.state().guarded)
            assertTrue(f.state().retryAllowed)
            assertTrue(f.window.dialogSignal("edit").peek().open)
            assertFalse(f.window.peekWindowForm().containsKey("completed"))

            val missing = f.submit(inputs(), first.invocationId, confirm = { error("A retry must not reconfirm.") }).await()
            assertEquals("verification_failed", missing.status)
            assertEquals(first.invocationId, missing.invocationId)
            val result = f.submit(inputs(99), first.invocationId).await()
            assertEquals("succeeded", result.status)
            assertEquals(first.invocationId, result.invocationId)
            assertEquals(first.writerRecords, result.writerRecords)
            assertEquals(JsonUtil.anyToElement(listOf(confirmed)), JsonUtil.anyToElement(result.readbackRows))
            assertEquals(listOf("writer", "reader", "reader", "reader", "related"), requests.map { it.dataSourceRef })
            val reads = requests.filter { it.dataSourceRef == "reader" }
            assertEquals(3, reads.map { it.invocationId }.toSet().size)
            assertTrue(reads.all { it.invocationId != null && it.invocationId != first.invocationId && it.bypassCache })
            val exact = JsonUtil.anyToElement(mapOf("tenantId" to listOf(9), "acknowledgedIds" to listOf(42)))
            assertTrue(reads.all { JsonUtil.anyToElement(it.input.parameters) == exact && JsonUtil.anyToElement(it.resolvedInputs) == exact })
            assertEquals(listOf(mapOf("key" to 99)), f.window.context("reader").collection.peek())
            assertFalse(f.window.dialogSignal("edit").peek().open)
            assertEquals("retained", f.window.peekWindowForm()["writerWarning"])
        } finally { scope.cancel() }
    }

    @Test fun settledFormPatchUsesOriginalReceiptOnFailureAndReadOnlyRetry() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        ActionHookRuntime.testScriptEvaluator = { script ->
            val js = QuickJs.create(Dispatchers.Default)
            try { js.evaluate<String>(script) } finally { js.close() }
        }
        try {
            for (handler in listOf("settle", "missing")) {
                val f = Fixture(scope, withSettlement = true)
                val command = f.command.copy(settledFormPatch = handler)
                val requests = CopyOnWriteArrayList<String>()
                var reads = 0
                val readerError = HttpResponseException(503, "POST", "http://fixture.invalid/reader")
                f.runtime.registerDataSourceLoader { request ->
                    requests += request.dataSourceRef
                    when (request.dataSourceRef) {
                        "writer" -> ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged))
                        "reader" -> if (++reads == 1) throw readerError else ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed))
                        else -> ForgeRuntime.DataSourceFetchResult()
                    }
                }
                val failed = f.submit(inputs(), cmd = command).await()
                assertEquals("verification_failed", failed.status)
                assertSame(readerError, failed.cause)
                assertEquals(JsonUtil.anyToElement(listOf(acknowledged)).jsonArray, failed.writerRecords)
                val failureForm = f.source.peekForm()
                if (handler == "settle") {
                    assertEquals("verification_failed", failureForm["settlement"])
                    assertEquals(true, failureForm["errorPresent"])
                    assertEquals(0, (failureForm["readCount"] as Number).toInt())
                } else {
                    assertTrue(failureForm.isEmpty())
                    assertEquals(listOf("verify", "settledFormPatch"), failed.warnings.map { it.stage })
                }
                val succeeded = f.submit(inputs(99), failed.invocationId, command).await()
                assertEquals("succeeded", succeeded.status)
                assertEquals(failed.invocationId, succeeded.invocationId)
                assertEquals(failed.writerRecords, succeeded.writerRecords)
                assertEquals(JsonUtil.anyToElement(listOf(confirmed)), JsonUtil.anyToElement(succeeded.readbackRows))
                val successForm = f.source.peekForm()
                if (handler == "settle") {
                    assertEquals("succeeded", successForm["settlement"])
                    assertEquals("verification_failed", successForm["prior"])
                    assertEquals(failed.invocationId, successForm["invocation"])
                    assertEquals("retained", successForm["receipt"])
                    assertEquals(1, (successForm["readCount"] as Number).toInt())
                    assertEquals("owner", successForm["owner"])
                    assertEquals(false, successForm["errorPresent"])
                } else {
                    assertTrue(successForm.isEmpty())
                    assertEquals(listOf("settledFormPatch"), succeeded.warnings.map { it.stage })
                }
                assertEquals(listOf("writer", "reader", "reader", "related"), requests)
            }
        } finally {
            ActionHookRuntime.testScriptEvaluator = null
            scope.cancel()
        }
    }

    @Test fun requiredRefreshInputReachesHttpOnlyWhenBound() = runBlocking {
        for (warm in listOf(false, true)) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            MockWebServer().use { server ->
                try {
                    server.enqueue(MockResponse().setBody("""{"data":[{"data":[{"id":42}]}]}"""))
                    server.enqueue(MockResponse().setBody("""{"data":[{"key":42,"tenant":9,"division":"A","label":null}]}"""))
                    server.enqueue(MockResponse().setBody("""{"data":[]}"""))
                    server.start()
                    val f = Fixture(scope, server, requiredRefresh = true)
                    if (warm) f.window.context("related").setInputParameters(mapOf("owner" to listOf(9L)))
                    val result = f.submit(inputs()).await()
                    assertEquals("succeeded", result.status, result.error)
                    assertEquals(if (warm) 3 else 2, server.requestCount)
                    if (warm) {
                        val refresh = (1..3).map { server.takeRequest() }.last()
                        assertEquals("/v1/api/datasources/related/fetch", refresh.path)
                        val body = JsonUtil.json.parseToJsonElement(refresh.body.readUtf8()).jsonObject
                        assertEquals(JsonUtil.anyToElement(mapOf("owner" to listOf(9L))), body["inputs"])
                    }
                } finally { scope.cancel() }
            }
        }
    }

    private fun Fixture.strictCommand(): MutationCommandDef = command.copy(
        receiptIdentity = checkNotNull(command.receiptIdentity).copy(envelopeField = "data"),
        reconcile = checkNotNull(command.reconcile).copy(resultPath = null)
    )

    @Test fun strictReceiptAcceptsBothWireShapesAndRetriesOnlyReadback() = runBlocking {
        val flat = mapOf("id" to 42, "warning" to "retained")
        for (receipt in listOf(listOf(flat), listOf(acknowledged))) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            MockWebServer().use { server ->
                try {
                    val raw = JsonUtil.anyToElement(receipt).jsonArray
                    server.enqueue(MockResponse().setBody("""{"data":$raw}"""))
                    server.enqueue(MockResponse().setResponseCode(503))
                    server.enqueue(MockResponse().setBody("""{"data":[{"key":42,"tenant":9,"division":"A","label":null}]}"""))
                    server.enqueue(MockResponse().setBody("""{"data":[]}"""))
                    server.start()
                    val f = Fixture(scope, server)
                    val command = f.strictCommand()
                    val failed = f.submit(inputs(), cmd = command).await()
                    assertEquals("verification_failed", failed.status, failed.error)
                    assertEquals(raw, failed.writerRecords)
                    val verified = f.submit(inputs(99), retry = failed.invocationId, cmd = command).await()
                    assertEquals("succeeded", verified.status, verified.error)
                    assertEquals(raw, verified.writerRecords)
                    assertEquals(4, server.requestCount)
                    val requests = List(4) { server.takeRequest() }
                    assertEquals(listOf("writer", "reader", "reader", "related"), requests.map {
                        checkNotNull(it.path).substringAfter("/datasources/").substringBefore("/")
                    })
                    for (reader in requests.subList(1, 3)) {
                        val payload = JsonUtil.json.parseToJsonElement(reader.body.readUtf8()).jsonObject
                        assertEquals(JsonArray(listOf(JsonPrimitive(42))), payload["inputs"]?.jsonObject?.get("acknowledgedIds"))
                    }
                } finally { scope.cancel() }
            }
        }
    }

    @Test fun strictReceiptRejectsAmbiguousShapesAndConfiguration() = runBlocking {
        val flat = mapOf("id" to 42)
        val malformed = listOf(
            listOf(flat, acknowledged), listOf(acknowledged, acknowledged),
            listOf(acknowledged + flat), listOf(acknowledged + ("id" to null)),
            listOf(mapOf("data" to flat)), listOf(mapOf("data" to listOf("42"))),
            listOf(mapOf("data" to listOf(acknowledged))), listOf(mapOf("data" to listOf(flat, flat))),
            listOf(mapOf("data" to listOf(mapOf("id" to "42")))), listOf(mapOf("data" to listOf(emptyMap<String, Any?>())))
        )
        for (rows in malformed) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val f = Fixture(scope)
                val command = f.strictCommand()
                val requests = CopyOnWriteArrayList<String>()
                f.runtime.registerDataSourceLoader { request ->
                    requests += request.dataSourceRef
                    ForgeRuntime.DataSourceFetchResult(rows = rows)
                }
                val failed = f.submit(inputs(), cmd = command).await()
                assertEquals("indeterminate", failed.status)
                assertFalse(f.state().retryAllowed)
                f.submit(inputs(), retry = failed.invocationId, cmd = command).await()
                f.submit(inputs(), cmd = command).await()
                assertEquals(listOf("writer"), requests)
            } finally { scope.cancel() }
        }
        for ((field, path) in listOf("data.nested" to null, "__proto__" to null, "id" to null, "data" to "0.data")) {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val f = Fixture(scope)
                val strict = f.strictCommand()
                val command = strict.copy(
                    receiptIdentity = checkNotNull(strict.receiptIdentity).copy(envelopeField = field),
                    reconcile = checkNotNull(strict.reconcile).copy(resultPath = path)
                )
                val requests = CopyOnWriteArrayList<String>()
                f.runtime.registerDataSourceLoader { request ->
                    requests += request.dataSourceRef
                    ForgeRuntime.DataSourceFetchResult()
                }
                assertEquals("invalid", f.submit(inputs(), cmd = command).await().status)
                assertTrue(requests.isEmpty())
            } finally { scope.cancel() }
        }
    }

    @Test fun wireReaderPostsUncachedTypedIdsWithoutConfiguredAmbientParameters() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        MockWebServer().use { server ->
            try {
                server.enqueue(MockResponse().setBody("""{"data":[{"data":[{"id":42}],"warning":"retained"}]}"""))
                server.enqueue(MockResponse().setBody("""{"data":[{"key":42,"tenant":9,"division":"A","label":null}]}"""))
                server.enqueue(MockResponse().setBody("""{"data":[]}"""))
                server.start()
                val f = Fixture(scope, server)
                f.setScope(listOf("9"))
                val reconcile = checkNotNull(f.command.reconcile)
                val verify = checkNotNull(reconcile.verify)
                val scoped = verify.scope.map { binding ->
                    if (binding.passToReader) binding.copy(parameter = binding.parameter.copy(
                        codec = JsonObject(mapOf("name" to JsonPrimitive("int[]")))
                    )) else binding
                }
                val command = f.command.copy(reconcile = reconcile.copy(verify = verify.copy(scope = scoped)))
                val result = f.submit(inputs(), cmd = command).await()
                assertEquals("succeeded", result.status, result.error)
                val paths = (1..3).map { server.takeRequest() }
                assertEquals(listOf("/v1/api/datasources/writer/fetch","/v1/api/datasources/reader/fetch","/v1/api/datasources/related/fetch"), paths.map { it.path })
                val reader = paths[1]
                val body = JsonUtil.json.parseToJsonElement(reader.body.readUtf8()).jsonObject
                assertEquals("POST", reader.method)
                assertEquals("no-cache", reader.getHeader("Cache-Control"))
                assertEquals(JsonUtil.anyToElement(mapOf("tenantId" to listOf(9), "acknowledgedIds" to listOf(42))), body["inputs"])
                assertEquals(JsonUtil.anyToElement(mapOf("bypassCache" to true)), body["cache"])
                assertNotNull(body["invocationId"]?.jsonPrimitive?.contentOrNull)
                assertEquals(3, server.requestCount)
            } finally { scope.cancel() }
        }
    }

    @Test fun unusableScopeValuesStopBeforeAnyWriterOrReaderDispatch() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val requests = CopyOnWriteArrayList<String>()
            f.runtime.registerDataSourceLoader { request ->
                requests.add(request.dataSourceRef)
                ForgeRuntime.DataSourceFetchResult()
            }
            val invalid = listOf(null, "", "   ", listOf(9, 10), emptyList<Int>(), listOf(null),
                listOf(" "), listOf(listOf(9)), mapOf("id" to 9), listOf(mapOf("id" to 9)))
            for (tenant in invalid) {
                f.setScope(tenant)
                val result = f.submit(inputs()).await()
                assertEquals("invalid_payload", result.status, "Scope value: $tenant")
                assertEquals(MutationWriterStatus.NotInvoked, f.state().writerStatus)
            }
            f.runtime.setWindowFormValues(f.id, mapOf("division" to "A"), replace = true)
            assertEquals("invalid_payload", f.submit(inputs()).await().status)
            assertTrue(requests.isEmpty())
        } finally { scope.cancel() }
    }

    @Test fun eachPresentSubmittedFieldIsCheckedEvenWhenTwoFieldsMapToTheSameReaderPath() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val reconcile = checkNotNull(f.command.reconcile)
            val spec = checkNotNull(reconcile.verify)
            val command = f.command.copy(reconcile = reconcile.copy(verify = spec.copy(
                fields = linkedMapOf("name" to "label", "alias" to "label", "omitted" to "missing")
            )))
            val captured = mapOf("items" to listOf(mapOf("id" to 42, "name" to null,
                "alias" to "alternate", "unrelated" to mapOf("large" to "irrelevant"))))
            val prepared = checkNotNull(PreparedMutationReadback.prepare(command, captured, f.source, f.runtime.parameterResolver))
            val acknowledgedIds = JsonUtil.anyToElement(listOf(mapOf("id" to 42))).jsonArray
            // Each result matches one of the two explicitly submitted values;
            // checking either expectation alone would incorrectly succeed.
            assertFalse(prepared.matches(listOf(confirmed), acknowledgedIds))
            assertFalse(prepared.matches(listOf(confirmed + ("label" to "alternate")), acknowledgedIds))
        } finally { scope.cancel() }
    }

    @Test fun generatedIdentityAndExactRowAndScopeEvidenceAreChecked() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val spec = checkNotNull(f.command.reconcile)
            val command = f.command.copy(receiptIdentity = MutationReceiptIdentityDef("id", generated = true),
                reconcile = spec.copy(verify = checkNotNull(spec.verify).copy(submittedRows = "items")))
            val rows = ArrayDeque(listOf(listOf(confirmed, confirmed), listOf(confirmed + ("division" to "B")),
                listOf(confirmed + ("key" to 43)), listOf(confirmed)))
            var writerCalls = 0
            f.runtime.registerDataSourceLoader { request ->
                when (request.dataSourceRef) {
                    "writer" -> { writerCalls++; ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged)) }
                    "reader" -> ForgeRuntime.DataSourceFetchResult(rows = rows.removeFirst())
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val extra = mapOf("items" to listOf(mapOf("name" to null)))
            var result = f.submit(extra, cmd = command).await()
            repeat(3) {
                assertEquals("verification_failed", result.status)
                result = f.submit(extra, retry = result.invocationId, cmd = command).await()
            }
            assertEquals("succeeded", result.status)
            assertEquals(1, writerCalls)
        } finally { scope.cancel() }
    }

    @Test fun cancelledReadKeepsTheAcknowledgementForAReaderOnlyRetry() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val entered = CompletableDeferred<Unit>()
            val ids = CopyOnWriteArrayList<String>()
            var writerCalls = 0
            f.runtime.registerDataSourceLoader { request ->
                when (request.dataSourceRef) {
                    "writer" -> { writerCalls++; ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged)) }
                    "reader" -> {
                        ids.add(checkNotNull(request.invocationId))
                        if (ids.size == 1) {
                            entered.complete(Unit)
                            awaitCancellation()
                        }
                        ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed))
                    }
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val first = f.submit(inputs())
            withTimeout(5_000) { entered.await() }
            first.cancelAndJoin()
            val state = f.state()
            assertEquals(MutationCommandPhase.VerificationFailed, state.phase)
            assertEquals(MutationWriterStatus.Succeeded, state.writerStatus)
            assertContains(state.message, "cancelled")
            assertTrue(state.retryAllowed)
            val result = f.submit(inputs(), state.invocationId).await()
            assertEquals("succeeded", result.status)
            assertEquals(state.invocationId, result.invocationId)
            assertEquals(1, writerCalls)
            assertEquals(2, ids.toSet().size)
        } finally { scope.cancel() }
    }

    @Test fun directGetVerificationCannotDropTheIdArrayAndClaimSuccess() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        MockWebServer().use { server ->
            try {
                server.enqueue(MockResponse().setBody("""{"data":[{"data":[{"id":42}]}]}"""))
                server.start()
                val f = Fixture(scope, server, readerMethod = "GET")
                val result = f.submit(inputs()).await()
                assertEquals("verification_failed", result.status)
                assertEquals(MutationWriterStatus.Succeeded, f.state().writerStatus)
                assertContains(checkNotNull(result.cause).message.orEmpty(), "exact ID array")
                assertEquals(1, server.requestCount)
            } finally { scope.cancel() }
        }
    }

    @Test fun callerIdentitiesSurviveDisplayChangesDuringVerification() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val parent = f.window.context("parent")
            fun selection(label: String) = SelectionState(selected = mapOf("key" to 42, "label" to label))
            parent.setSelection(selection("Original"))
            f.close()
            f.runtime.openDialog(f.id, "edit", emptyMap(), callerDataSourceRef = "parent")
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            f.runtime.registerDataSourceLoader { request ->
                when (request.dataSourceRef) {
                    "writer" -> ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged))
                    "reader" -> {
                        entered.complete(Unit)
                        release.await()
                        ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed))
                    }
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val submitting = f.submit(inputs())
            withTimeout(5_000) { entered.await() }
            parent.setSelection(selection("Retitled"))
            f.source.setSelection(SelectionState(selected = mapOf("id" to "unrelated draft row")))
            release.complete(Unit)
            assertEquals("succeeded", submitting.await().status)
        } finally { scope.cancel() }
    }

    @Test fun rapidCallerSelectionAwayAndBackInvalidatesRetryButNotTheAcknowledgement() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val parent = f.window.context("parent")
            val selected = SelectionState(selected = mapOf("key" to 42, "label" to "Reviewed"))
            parent.setSelection(selected)
            f.close()
            f.runtime.openDialog(f.id, "edit", emptyMap(), callerDataSourceRef = "parent")
            val calls = CopyOnWriteArrayList<String>()
            f.runtime.registerDataSourceLoader { request ->
                calls.add(request.dataSourceRef)
                when (request.dataSourceRef) {
                    "writer" -> ForgeRuntime.DataSourceFetchResult(rows = listOf(acknowledged))
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val first = f.submit(inputs()).await()
            assertEquals("verification_failed", first.status)
            assertNotNull(first.writerRecords)
            // Both writes occur in the same coroutine turn, before any flow collector runs.
            parent.setSelection(SelectionState(selected = mapOf("key" to 43)))
            parent.setSelection(selected)
            val refused = f.submit(inputs(), first.invocationId).await()
            assertEquals("verification_failed", refused.status)
            assertNull(refused.writerRecords)
            assertFalse(f.state().retryAllowed)
            assertEquals(MutationWriterStatus.Succeeded, f.state().writerStatus)
            assertEquals(listOf("writer","reader"), calls)
        } finally { scope.cancel() }
    }

    @Test fun replacedDialogCannotReceiveOldReceiptAndCanSubmitAnExplicitNewRecord() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val f = Fixture(scope)
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val requests = CopyOnWriteArrayList<String>()
            var readerCalls = 0
            f.runtime.registerDataSourceLoader { request ->
                requests.add(request.dataSourceRef)
                when (request.dataSourceRef) {
                    "writer" -> {
                        val row = (request.input.parameters["items"] as List<*>).single() as Map<*, *>
                        ForgeRuntime.DataSourceFetchResult(rows = listOf(mapOf("data" to listOf(mapOf("id" to row["id"])))))
                    }
                    "reader" -> {
                        if (++readerCalls == 1) { entered.complete(Unit); release.await() }
                        val id = (request.input.parameters["acknowledgedIds"] as List<*>).single()
                        ForgeRuntime.DataSourceFetchResult(rows = listOf(confirmed + ("key" to id)))
                    }
                    else -> ForgeRuntime.DataSourceFetchResult()
                }
            }
            val original = f.submit(inputs())
            withTimeout(5_000) { entered.await() }
            assertEquals("suppressed", f.submit(inputs()).await().status)
            f.close()
            f.open()
            release.complete(Unit)
            val obsolete = original.await()
            assertEquals("verification_failed", obsolete.status)
            assertNull(obsolete.writerRecords)
            assertNull(obsolete.readbackRows)
            assertEquals("suppressed", f.submit(inputs(43), obsolete.invocationId).await().status)
            assertEquals("succeeded", f.submit(inputs(43)).await().status)
            assertEquals(listOf("writer","reader","writer","reader","related"), requests)
        } finally { scope.cancel() }
    }
}
