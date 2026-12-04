package com.viant.forgeandroid.runtime

import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal fun ForgeRuntime.treeChildrenParameters(context: DataSourceContext, binding: TreeEditorLazyChildren): Map<String, Any?> {
    val resolved = parameterResolver.resolveOperation(binding.parameters, context).inbound
    return mutationTargetParameters(resolved[binding.dataSourceRef] ?: resolved[""].orEmpty())
}

internal suspend fun ForgeRuntime.readTreeEditorChildren(
    context: DataSourceContext, binding: TreeEditorLazyChildren, parent: Any, current: () -> Boolean,
): List<Map<String, Any?>> {
    val window = context.window
    val metadata = window.metadata.peek()
    require(metadata?.dataSources?.containsKey(binding.dataSourceRef) == true) { "Tree children datasource is unavailable." }
    val transport = selectionReadTransport
    val scope = treeChildrenParameters(context, binding)
    require(parameterResolver.requiredRefreshInputsReady(binding.parameters, scope)) { "Tree children scope is unavailable." }
    val rootInput = context.input.peek()
    val input = requireNotNull(SelectorUtil.setFormFile(scope, binding.parentParameter, parent)) {
        "Tree children parent input is invalid."
    }
    fun stillCurrent(): Boolean {
        val liveInput = context.input.peek()
        return current() && window.metadata.peek() === metadata && selectionReadTransport === transport &&
            rootInput.parameters == liveInput.parameters && rootInput.filter == liveInput.filter &&
            treeChildrenParameters(context, binding) == scope
    }
    if (!stillCurrent()) throw CancellationException("Tree scope was superseded.")
    val rows = withContext(Dispatchers.IO) {
        if (!stillCurrent()) throw CancellationException("Tree scope was superseded.")
        readSelectedRows(window, binding.dataSourceRef, input, UUID.randomUUID().toString())
    }
    currentCoroutineContext().ensureActive()
    if (!stillCurrent()) throw CancellationException("Tree scope was superseded.")
    return rows
}
