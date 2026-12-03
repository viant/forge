package com.viant.forgeandroid.runtime

import kotlinx.serialization.*
import kotlinx.serialization.descriptors.*
import kotlinx.serialization.encoding.*
import kotlinx.serialization.json.*

object OptionDefSerializer : KSerializer<OptionDef> {
    override val descriptor = buildClassSerialDescriptor("OptionDef")
    override fun deserialize(decoder: Decoder): OptionDef {
        val jsonDecoder = decoder as JsonDecoder
        val value = jsonDecoder.decodeJsonElement().jsonObject
        val raw = value["value"]?.takeIf { it != JsonNull }
        fun condition(key: String) = value[key]?.takeIf { it != JsonNull }?.let {
            jsonDecoder.json.decodeFromJsonElement(DashboardConditionDef.serializer(), it)
        }
        return OptionDef(raw?.let(NativeWidgetContract::text), value["label"]?.jsonPrimitive?.contentOrNull,
            value["default"]?.jsonPrimitive?.booleanOrNull, raw, condition("visibleWhen"), condition("hiddenWhen"),
            condition("disabledWhen"))
    }
    override fun serialize(encoder: Encoder, value: OptionDef) {
        val jsonEncoder = encoder as JsonEncoder
        jsonEncoder.encodeJsonElement(JsonObject(buildMap {
            value.rawValue?.let { put("value", it) }; value.label?.let { put("label", JsonPrimitive(it)) }; value.default?.let { put("default", JsonPrimitive(it)) }
            value.visibleWhen?.let { put("visibleWhen", jsonEncoder.json.encodeToJsonElement(DashboardConditionDef.serializer(), it)) }
            value.hiddenWhen?.let { put("hiddenWhen", jsonEncoder.json.encodeToJsonElement(DashboardConditionDef.serializer(), it)) }
            value.disabledWhen?.let { put("disabledWhen", jsonEncoder.json.encodeToJsonElement(DashboardConditionDef.serializer(), it)) }
        }))
    }
}
