package com.viant.forgeandroid.runtime

import kotlinx.coroutines.CancellationException

data class NativeDraftState(val baseline: Map<String, Any?>) {
    fun dirty(form: Map<String, Any?>) = form != baseline
    fun accepted(form: Map<String, Any?>) = copy(baseline = form.toMap())
    fun submitExtras(form: Map<String, Any?>) = mapOf("data" to form)
    fun resetExtras() = mapOf("values" to baseline)
}

internal fun draftSchemaFailure(
    validation: DraftFormValidationDef?,
    form: Map<*, *>,
    schemas: Map<String, ResourceSchemaDef>,
): Exception? {
    if (validation == null) return null
    val ref = validation.schemaRef?.trim().orEmpty()
    if (ref.isEmpty() || !schemas[ref]?.type.equals("object", ignoreCase = true)) {
        return IllegalArgumentException("Draft validation schema is unavailable: ${ref.ifEmpty { "(missing schemaRef)" }}.")
    }
    return try {
        ResourceModelRuntime.validate(form, ref, schemas)
        null
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        failure
    }
}
