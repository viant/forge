package com.viant.forgeandroid.runtime

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlin.test.Test
import kotlin.test.assertEquals

class ImmediateOrdinaryReadTest {
    @Test fun completeReadImmediatelyAfterIncompleteReadReachesLoader() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val runtime = ForgeRuntime(emptyMap(), scope)
        val definition = DataSourceDef(parameters = listOf(ParameterDef(name = "Id", input = "windowForm", location = "id", required = true)))
        val state = runtime.openWindowInline("sample", metadata = WindowMetadata(dataSources = mapOf("reader" to definition)))
        val source = runtime.windowContext(state.windowId).context("reader")
        val result = CompletableDeferred<Map<String, Any?>>()
        runtime.registerDataSourceLoader {
            result.complete(it.resolvedInputs)
            ForgeRuntime.DataSourceFetchResult()
        }
        val submitted = AtomicBoolean(false)
        val recovering = CompletableDeferred<Unit>()
        val stop = source.input.observeChanges { input ->
            if (!input.fetch && submitted.compareAndSet(true, false)) {
                runtime.setWindowFormValue(state.windowId, mapOf("id" to 42))
                source.fetchCollection()
                recovering.complete(Unit)
            }
        }
        try {
            submitted.set(true)
            source.fetchCollection()
            withTimeout(5_000) { recovering.await() }
            assertEquals(mapOf("Id" to 42), withTimeout(5_000) { result.await() })
        } finally {
            stop()
            scope.cancel()
        }
    }
}
