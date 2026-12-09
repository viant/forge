package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

data class ForgeTargetContext(
    val platform: String,
    val formFactor: String? = null,
    val surface: String? = null,
    val capabilities: Set<String> = emptySet()
)

object MetadataResolver {
    fun resolve(element: JsonElement, targetContext: ForgeTargetContext): JsonElement? {
        return resolveValue(element, targetContext)
    }

    private fun resolveValue(element: JsonElement, targetContext: ForgeTargetContext): JsonElement? {
        return when (element) {
            is JsonArray -> {
                val items = element.mapNotNull { resolveValue(it, targetContext) }
                JsonArray(items)
            }
            is JsonObject -> resolveObject(element, targetContext)
            else -> element
        }
    }

    private fun resolveObject(node: JsonObject, targetContext: ForgeTargetContext): JsonElement? {
        if (!matchesTarget(node["target"], targetContext)) {
            return null
        }

        var working = JsonObject(node.toMap())
        applicableOverrides(working["targetOverrides"], targetContext).forEach { override ->
            working = deepMerge(working, override)
        }

        val result = linkedMapOf<String, JsonElement>()
        working.forEach { (key, value) ->
            if (shouldStripTargetingKey(key, value)) {
                return@forEach
            }
            // Materialized dataset rows are application data, not metadata.
            // Fields such as `target` and `targetOverrides` inside a row must
            // survive verbatim instead of being interpreted as host targeting.
            if (key == "rows" && isMaterializedDatasetNode(working)) {
                result[key] = value
                return@forEach
            }
            if (key == "measures" && working["operation"] == JsonPrimitive("group") && value is JsonArray) {
                // A grouped measure's target names an output column.
                result[key] = value
                return@forEach
            }
            val resolved = resolveValue(value, targetContext)
            if (resolved != null) {
                result[key] = resolved
            }
        }
        return JsonObject(result)
    }

    private fun isMaterializedDatasetNode(node: JsonObject): Boolean =
        node["rows"] is JsonArray &&
            (node["provenance"] is JsonObject || node["dataSourceRef"] != null)

    private fun applicableOverrides(raw: JsonElement?, targetContext: ForgeTargetContext): List<JsonObject> {
        val obj = raw as? JsonObject ?: return emptyList()
        val keys = targetOverrideKeys(targetContext)
        val result = mutableListOf<JsonObject>()
        val seen = mutableSetOf<String>()
        for (key in keys) {
            if (!seen.add(key)) continue
            val candidate = obj[key] as? JsonObject ?: continue
            result += candidate
        }
        return result
    }

    private fun targetOverrideKeys(targetContext: ForgeTargetContext): List<String> {
        val platform = targetContext.platform.trim()
        val formFactor = targetContext.formFactor?.trim().orEmpty()
        val surface = targetContext.surface?.trim().orEmpty()
        val mobilePlatforms = setOf("android", "ios")
        val mobileFormFactors = setOf("phone", "tablet", "foldable")
        val isMobile = platform in mobilePlatforms || formFactor in mobileFormFactors
        val keys = mutableListOf<String>()
        if (surface.isNotBlank()) {
            keys += "surface:$surface"
            keys += surface
        }
        if (isMobile) {
            keys += "mobile"
        }
        if (formFactor.isNotBlank()) {
            keys += "formFactor:$formFactor"
            keys += formFactor
        }
        if (platform.isNotBlank()) {
            keys += platform
        }
        if (isMobile && formFactor.isNotBlank()) {
            keys += "mobile.$formFactor"
            keys += "mobile:$formFactor"
            keys += "mobile/$formFactor"
        }
        if (platform.isNotBlank() && formFactor.isNotBlank()) {
            keys += "$platform.$formFactor"
            keys += "$platform/$formFactor"
            keys += "$platform:$formFactor"
            keys += platformFormFactorAlias(platform, formFactor)
        }
        return keys
    }

    private fun platformFormFactorAlias(platform: String, formFactor: String): String {
        return platform + formFactor.substring(0, 1).uppercase() + formFactor.substring(1)
    }

    private fun matchesTarget(raw: JsonElement?, targetContext: ForgeTargetContext): Boolean {
        val spec = normalizeTarget(raw) ?: return true
        val platform = targetContext.platform.trim()
        val formFactor = targetContext.formFactor?.trim().orEmpty()
        val capabilities = targetContext.capabilities.map { it.trim() }.filter { it.isNotBlank() }.toSet()

        if (spec.platforms.isNotEmpty() && platform !in spec.platforms) {
            return false
        }
        if (spec.excludePlatforms.isNotEmpty() && platform in spec.excludePlatforms) {
            return false
        }
        if (spec.formFactors.isNotEmpty()) {
            if (formFactor !in spec.formFactors) {
                return false
            }
        }
        if (spec.capabilities.isNotEmpty()) {
            for (capability in spec.capabilities) {
                if (capability !in capabilities) {
                    return false
                }
            }
        }
        return true
    }

    private fun normalizeTarget(raw: JsonElement?): NormalizedTarget? {
        return when (raw) {
            null, JsonNull -> null
            is JsonPrimitive -> {
                val text = raw.contentOrNull?.trim().orEmpty()
                if (text.isBlank()) null else NormalizedTarget(platforms = listOf(text))
            }
            is JsonArray -> normalizedTargetOrNull(
                NormalizedTarget(
                    platforms = raw.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotBlank() }
                )
            )
            is JsonObject -> normalizedTargetOrNull(
                NormalizedTarget(
                    platforms = stringList(raw["platforms"]),
                    excludePlatforms = stringList(raw["excludePlatforms"]),
                    formFactors = stringList(raw["formFactors"]),
                    capabilities = stringList(raw["capabilities"])
                )
            )
            else -> null
        }
    }

    private fun normalizedTargetOrNull(target: NormalizedTarget): NormalizedTarget? {
        if (
            target.platforms.isEmpty() &&
            target.excludePlatforms.isEmpty() &&
            target.formFactors.isEmpty() &&
            target.capabilities.isEmpty()
        ) {
            return null
        }
        return target
    }

    private fun shouldStripTargetingKey(key: String, value: JsonElement): Boolean {
        return when (key) {
            "target" -> normalizeTarget(value) != null
            "targetOverrides" -> value is JsonObject && value.isNotEmpty() && value.values.all { it is JsonObject }
            else -> false
        }
    }

    private fun stringList(element: JsonElement?): List<String> {
        return when (element) {
            is JsonArray -> element.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotBlank() }
            is JsonPrimitive -> listOfNotNull(element.contentOrNull?.trim()?.takeIf { it.isNotBlank() })
            else -> emptyList()
        }
    }

    private fun deepMerge(base: JsonObject, override: JsonObject): JsonObject {
        val result = base.toMutableMap()
        override.forEach { (key, value) ->
            val current = result[key]
            result[key] = if (current is JsonObject && value is JsonObject) {
                deepMerge(current, value)
            } else {
                value
            }
        }
        return JsonObject(result)
    }
}

private data class NormalizedTarget(
    val platforms: List<String> = emptyList(),
    val excludePlatforms: List<String> = emptyList(),
    val formFactors: List<String> = emptyList(),
    val capabilities: List<String> = emptyList()
)
