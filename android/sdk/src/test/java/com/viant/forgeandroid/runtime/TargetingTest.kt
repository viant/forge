package com.viant.forgeandroid.runtime

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals

class TargetingTest {
    @Test
    fun appliesBroadOverridesBeforeExactPlatformFormFactorOverrides() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "layout": { "kind": "base" },
                  "containers": [{ "id": "base" }],
                  "targetOverrides": {
                    "app": {
                      "layout": { "surface": "app" }
                    },
                    "mobile": {
                      "layout": { "kind": "mobile" },
                      "containers": [{ "id": "mobileTabs" }]
                    },
                    "phone": {
                      "layout": { "density": "phone" }
                    },
                    "android": {
                      "layout": { "platform": "android" }
                    },
                    "android:phone": {
                      "layout": { "kind": "androidPhone" },
                      "containers": [{ "id": "androidPhoneTabs" }]
                    },
                    "androidPhone": {
                      "layout": { "alias": "androidPhone" }
                    }
                  }
                }
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "android", formFactor = "phone", surface = "app")
        )!!.jsonObject
        val content = resolved["view"]!!.jsonObject["content"]!!.jsonObject
        val layout = content["layout"]!!.jsonObject
        val containers = content["containers"] as JsonArray

        assertEquals("androidPhone", layout["kind"]!!.jsonPrimitive.content)
        assertEquals("phone", layout["density"]!!.jsonPrimitive.content)
        assertEquals("app", layout["surface"]!!.jsonPrimitive.content)
        assertEquals("android", layout["platform"]!!.jsonPrimitive.content)
        assertEquals("androidPhone", layout["alias"]!!.jsonPrimitive.content)
        assertEquals("androidPhoneTabs", containers.first().jsonObject["id"]!!.jsonPrimitive.content)
        assertEquals(null, content["targetOverrides"])
    }

    @Test
    fun leavesWebDesktopOnBaseWhenOnlyMobileOverridesExist() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "id": "builder",
                  "title": "Base",
                  "layout": { "mode": "desktop" },
                  "targetOverrides": {
                    "mobile": {
                      "title": "Mobile",
                      "layout": { "mode": "mobile" }
                    },
                    "phone": {
                      "layout": { "density": "phone" }
                    },
                    "tablet": {
                      "layout": { "density": "tablet" }
                    },
                    "android:phone": {
                      "title": "Android Phone"
                    }
                  }
                }
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "web", formFactor = "desktop", surface = "browser")
        )!!.jsonObject["view"]!!.jsonObject["content"]!!.jsonObject
        val layout = resolved["layout"]!!.jsonObject

        assertEquals("Base", resolved["title"]!!.jsonPrimitive.content)
        assertEquals("desktop", layout["mode"]!!.jsonPrimitive.content)
        assertEquals(null, layout["density"])
        assertEquals(null, resolved["targetOverrides"])
    }

    @Test
    fun appliesNestedReportBuilderOverridesForPhoneAndTabletTargets() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "kind": "dashboard.reportBuilder",
                  "id": "builder",
                  "reportBuilder": {
                    "filterPresentation": "rail-left",
                    "unifiedFamilyRows": false
                  },
                  "targetOverrides": {
                    "mobile": {
                      "reportBuilder": {
                        "filterPresentation": "drawer-left"
                      }
                    },
                    "phone": {
                      "reportBuilder": {
                        "unifiedFamilyRows": true
                      }
                    },
                    "tablet": {
                      "reportBuilder": {
                        "filterPresentation": "rail-left"
                      }
                    },
                    "androidTablet": {
                      "reportBuilder": {
                        "unifiedFamilyRows": true
                      }
                    }
                  }
                }
              }
            }
            """.trimIndent()
        )

        val phone = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "android", formFactor = "phone", surface = "app")
        )!!.jsonObject["view"]!!.jsonObject["content"]!!.jsonObject
        val phoneBuilder = phone["reportBuilder"]!!.jsonObject
        assertEquals("drawer-left", phoneBuilder["filterPresentation"]!!.jsonPrimitive.content)
        assertEquals(true, phoneBuilder["unifiedFamilyRows"]!!.jsonPrimitive.boolean)
        assertEquals(null, phone["targetOverrides"])

        val tablet = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "android", formFactor = "tablet", surface = "app")
        )!!.jsonObject["view"]!!.jsonObject["content"]!!.jsonObject
        val tabletBuilder = tablet["reportBuilder"]!!.jsonObject
        assertEquals("rail-left", tabletBuilder["filterPresentation"]!!.jsonPrimitive.content)
        assertEquals(true, tabletBuilder["unifiedFamilyRows"]!!.jsonPrimitive.boolean)
        assertEquals(null, tablet["targetOverrides"])
    }

    @Test
    fun appliesNestedReportBuilderVariantOverridesForMobileTargets() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "kind": "dashboard.reportBuilder",
                  "id": "builder",
                  "reportBuilders": {
                    "forecasting": {
                      "dataSourceRef": "forecasting_data",
                      "reportBuilder": {
                        "filterPresentation": "rail-left",
                        "unifiedFamilyRows": false
                      },
                      "targetOverrides": {
                        "mobile": {
                          "reportBuilder": {
                            "filterPresentation": "drawer-left"
                          }
                        },
                        "phone": {
                          "reportBuilder": {
                            "unifiedFamilyRows": true
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "android", formFactor = "phone", surface = "app")
        )!!.jsonObject["view"]!!.jsonObject["content"]!!.jsonObject
        val forecasting = resolved["reportBuilders"]!!.jsonObject["forecasting"]!!.jsonObject
        val builder = forecasting["reportBuilder"]!!.jsonObject

        assertEquals("drawer-left", builder["filterPresentation"]!!.jsonPrimitive.content)
        assertEquals(true, builder["unifiedFamilyRows"]!!.jsonPrimitive.boolean)
        assertEquals(null, forecasting["targetOverrides"])
    }

    @Test
    fun treatsFoldableFormFactorAsMobileForBroadOverrides() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "layout": { "kind": "base" },
                  "targetOverrides": {
                    "mobile": {
                      "layout": { "kind": "mobile" }
                    },
                    "foldable": {
                      "layout": { "density": "foldable" }
                    },
                    "mobile:foldable": {
                      "layout": { "mode": "hingeAware" }
                    }
                  }
                }
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "", formFactor = "foldable")
        )!!.jsonObject["view"]!!.jsonObject["content"]!!.jsonObject
        val layout = resolved["layout"]!!.jsonObject

        assertEquals("mobile", layout["kind"]!!.jsonPrimitive.content)
        assertEquals("foldable", layout["density"]!!.jsonPrimitive.content)
        assertEquals("hingeAware", layout["mode"]!!.jsonPrimitive.content)
    }

    @Test
    fun trimsTargetSpecsAndContextBeforeMatching() {
        val payload = Json.parseToJsonElement(
            """
            {
              "view": {
                "content": {
                  "containers": [
                    {
                      "id": "normalized",
                      "target": {
                        "platforms": [" android "],
                        "formFactors": [" phone "],
                        "capabilities": [" lookup "]
                      }
                    },
                    {
                      "id": "excluded",
                      "target": {
                        "excludePlatforms": [" android "]
                      }
                    }
                  ]
                }
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(
                platform = " android ",
                formFactor = " phone ",
                surface = " app ",
                capabilities = setOf(" lookup ")
            )
        )!!.jsonObject
        val containers = resolved["view"]!!.jsonObject["content"]!!.jsonObject["containers"] as JsonArray

        assertEquals(listOf("normalized"), containers.map { it.jsonObject["id"]!!.jsonPrimitive.content })
    }

    @Test
    fun preservesBusinessTargetFieldsInsideMaterializedDatasetRows() {
        val payload = Json.parseToJsonElement(
            """
            {
              "reportFill": {
                "kind": "reportFill",
                "datasets": [{
                  "id": "configured_goal",
                  "rows": [{
                    "goalType": "Scale / impressions",
                    "target": "Not configured",
                    "status": "Behind",
                    "targetOverrides": { "source": "business data" }
                  }],
                  "provenance": { "rowCount": 1 }
                }]
              }
            }
            """.trimIndent()
        )

        val resolved = MetadataResolver.resolve(
            payload,
            ForgeTargetContext(platform = "android", formFactor = "phone", surface = "app")
        )!!.jsonObject
        val row = resolved["reportFill"]!!.jsonObject["datasets"]!!.jsonArray
            .single().jsonObject["rows"]!!.jsonArray.single().jsonObject

        assertEquals("Not configured", row["target"]!!.jsonPrimitive.content)
        assertEquals("business data", row["targetOverrides"]!!.jsonObject["source"]!!.jsonPrimitive.content)
    }
    @Test
    fun preservesGroupedMeasureOutputColumnDuringTargetResolution() {
        val fixture = Json.parseToJsonElement(
            """
            {"view":{"content":{"containers":[{"id":"grouped","derivedDataSource":{"sources":["readings"],"pipeline":[{"operation":"group","groupBy":["station"],"measures":[{"target":"firstReading","source":"reading","operation":"first"}]}]}},{"id":"webOnly","target":"web"}]}}}
            """.trimIndent()
        )
        val result = requireNotNull(MetadataResolver.resolve(fixture, ForgeTargetContext(platform = "android")))
        val containers = result.jsonObject.getValue("view").jsonObject.getValue("content").jsonObject.getValue("containers").jsonArray
        assertEquals(1, containers.size)
        val step = containers.single().jsonObject.getValue("derivedDataSource").jsonObject.getValue("pipeline").jsonArray.single()
        val measure = step.jsonObject.getValue("measures").jsonArray.single().jsonObject
        assertEquals("firstReading", measure.getValue("target").jsonPrimitive.content)
    }
}
