package com.viant.forgeandroid.ui

import com.viant.forgeandroid.runtime.*
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.evaluate
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import kotlin.test.*

/** The same synthetic library and paged choice reader are used by the rendered control. */
class TableFiltersTest {
    private val assets = File("../../testdata/table-source-binding")
    private val metadata = JsonUtil.json.decodeFromString<WindowMetadata>(assets.resolve("filters.json").readText())
    private val pages = JsonUtil.json.parseToJsonElement(assets.resolve("filter-pages.json").readText()).jsonArray.map { page ->
        page.jsonObject.getValue("rows").jsonArray.map { JsonUtil.asStringMap(JsonUtil.elementToAny(it)) }
    }
    private val table = metadata.view!!.content!!.containers.last().table!!
    private val fields = table.filterSets.single().template
    private val ref = fields.first().choiceSource!!
    private val definition = metadata.dataSources.getValue(ref)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val runtime = ForgeRuntime(emptyMap(), scope)
    private val calls = CopyOnWriteArrayList<ForgeRuntime.DataSourceFetchRequest>()
    private var respond: suspend (ForgeRuntime.DataSourceFetchRequest) -> List<Map<String, Any?>> = {
        if (it.dataSourceRef == ref) pages[it.input.page!! - 1] else emptyList()
    }

    @BeforeTest fun start() {
        runtime.registerDataSourceLoader {
            calls.add(it)
            ForgeRuntime.DataSourceFetchResult(rows = respond(it))
        }
    }

    @AfterTest fun stop() { scope.cancel() }

    private fun open(options: DataSourceDef = definition): DataSourceContext {
        val id = runtime.openWindowInline("library", metadata = metadata.copy(
            dataSources = metadata.dataSources + (ref to options))).windowId
        return runtime.windowContext(id).context("books")
    }

    @Test fun onFetchTransformsTheCompleteCollectionBeforeEitherProjection() = runBlocking {
        val previous = ActionHookRuntime.testScriptEvaluator
        val engine = QuickJs.create(Dispatchers.Default)
        ActionHookRuntime.testScriptEvaluator = { engine.evaluate<String>(it) }
        try {
            val source = definition.copy(on = listOf(ExecutionDef(event = "onFetch", handler = "Library.prepare")))
            suspend fun read(code: String): List<Map<String, Any?>> {
                val window = runtime.openWindowInline("library", metadata = metadata.copy(
                    actions = ActionsDef(code), dataSources = metadata.dataSources + (ref to source)))
                return runtime.readFilterOptions(runtime.windowContext(window.windowId).context("books"), ref)
            }
            val rows = read("""({prepare: ({collection}) => collection.map((book, i) => ({
                ...book, title: book.title + collection.length, id: i === 1 ? null : book.id
            }))})""")
            assertEquals(listOf(14L to "Marsh3", 12L to "Tides3"), filterOptions(fields[0], rows))
            assertEquals(listOf(5L to "East", 8L to "West"), filterOptions(fields[1], rows))
            assertEquals(2, calls.size)
            assertFails { read("""({prepare: () => { throw new Error('Invalid choices'); }})""") }
            assertEquals(4, calls.size)
        } finally {
            engine.close()
            ActionHookRuntime.testScriptEvaluator = previous
        }
    }

    @Test fun projectionAndSingleServerRefresh() = runBlocking {
        val source = open()
        source.input.set(InputState(filter = mapOf("Name" to "kept"), page = 4))
        val choices = source.window.context(ref)
        val initial = choices.input.peek()
        val rows = runtime.readFilterOptions(source, ref)
        assertSame(initial, choices.input.peek())
        assertTrue(choices.collection.peek().isEmpty())
        assertEquals(listOf(mapOf("skip" to 0, "take" to 2), mapOf("skip" to 2, "take" to 2)), calls.map { it.resolvedInputs })
        assertEquals(listOf(13L to "Estuary", 14L to "Marsh", 12L to "Tides"), filterOptions(fields[0], rows))
        assertEquals(listOf(5L to "East", 8L to "West"), filterOptions(fields[1], rows))
        val filter = mapOf("BookId" to listOf(13L, 14L), "BranchId" to listOf(8L))
        applyTableFilters(source, fields, filter)
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertEquals(3, calls.size)
        assertEquals(1, calls.last().input.page)
        assertEquals(filter + ("Name" to "kept"), calls.last().input.filter)
        applyTableFilters(source, fields, emptyMap())
        withTimeout(3000) { source.input.flow.first { !it.fetch } }
        assertEquals(4, calls.size)
        assertEquals(mapOf("Name" to "kept"), calls.last().input.filter)
    }

    @Test fun mappedAndUnmappedChoicesAndHiddenFields() {
        val raw = listOf(mapOf("value" to 3, "label" to "First"), mapOf("value" to "3", "label" to "Last"),
            mapOf("value" to 4, "label" to ""), mapOf("label" to "Missing"))
        val field = FilterFieldDef(optionsDataSourceRef = ref)
        assertEquals(listOf(3L to "First", "3" to "Last", 4L to "4"), filterOptions(field, raw))
        assertEquals(listOf(4L to "4", "3" to "Last"), filterOptions(field.copy(optionLabelField = "label"), raw))
        assertNull(field.copy(options = listOf(OptionDef("static"))).choiceSource)
        val source = open()
        assertEquals("quick", tableFilterSets(TableDef(), source) { true }.single().name)
        assertEquals("inventory", tableFilterSets(table, source) { true }.single().name)
        val hidden = table.copy(filterSets = listOf(table.filterSets.single().copy(hiddenWhen = DashboardConditionDef())))
        assertTrue(tableFilterSets(hidden, source) { true }.isEmpty())
        assertTrue(calls.isEmpty())
    }

    @Test fun noPartialResultOnInvalidPagesOrBound() = runBlocking {
        val source = open()
        respond = { request -> listOf("a", "b").map { mapOf("isbn" to "$it-${request.input.page}") } }
        assertFailsWith<IllegalStateException> { runtime.readFilterOptions(source, ref) }
        assertEquals(3, calls.size)
        respond = { pages.first() }
        assertFailsWith<IllegalArgumentException> { runtime.readFilterOptions(source, ref) }
        assertEquals(5, calls.size)
        respond = { pages.flatten() }
        assertFailsWith<IllegalArgumentException> { runtime.readFilterOptions(source, ref) }
        respond = { listOf(mapOf("missing" to 1)) }
        assertFailsWith<IllegalStateException> { runtime.readFilterOptions(source, ref) }
        val bad = definition.paging!!
        for (paging in listOf(bad.copy(maxPages = null), bad.copy(enabled = false), bad.copy(mode = "cursor"), bad.copy(size = 0))) {
            assertFailsWith<IllegalArgumentException> { runtime.readFilterOptions(open(definition.copy(paging = paging)), ref) }
        }
        assertEquals(7, calls.size)
        assertTrue(source.window.context(ref).collection.peek().isEmpty())
    }

    @Test fun errorsRetainIdentityAndRetryStartsAtPageOne() = runBlocking {
        val source = open()
        val error = HttpResponseException(403, "GET", "/choices", "denied", "choices")
        respond = { if (it.input.page == 2 && !it.bypassCache) throw error else pages[it.input.page!! - 1] }
        assertSame(error, assertFails { runtime.readFilterOptions(source, ref) })
        assertEquals(3, runtime.readFilterOptions(source, ref, bypassCache = true).size)
        assertEquals(listOf(0,2,0,2), calls.map { it.resolvedInputs["skip"] })
        assertEquals(listOf(false,false,true,true), calls.map { it.bypassCache })
    }

    @Test fun cancelledOrSupersededReadsDoNotFollowPages() = runBlocking {
        for (mode in listOf("close", "actor", "input", "scope")) {
            val source = open()
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            respond = { entered.complete(Unit); release.await(); pages.first() }
            val work = async { runCatching { runtime.readFilterOptions(source, ref) } }
            withTimeout(3000) { entered.await() }
            when (mode) {
                "close" -> work.cancel()
                "actor" -> runtime.updatePreviewPrincipal(source.window.windowId, setOf("other"), emptySet())
                "input" -> source.input.set(InputState(page = 5))
                "scope" -> runtime.setWindowFormValues(source.window.windowId, mapOf("scope" to 2))
            }
            release.complete(Unit)
            if (mode == "close") assertFailsWith<CancellationException> { work.await() }
            else assertIs<DataSourceRuntime.HookSuperseded>(work.await().exceptionOrNull())
        }
        assertEquals(4, calls.size)
    }
}
