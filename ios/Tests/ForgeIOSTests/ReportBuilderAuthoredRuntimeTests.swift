import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

final class ReportBuilderAuthoredRuntimeTests: XCTestCase {
    func testSelectedPresetUsesOnlyMetadataGrantsBeforeInitialization() throws {
        let raw = try JSONDecoder().decode(JSONValue.self, from: Data("""
            {"reportDocumentTemplates":[
              {"id":"other","documentPatch":{"blocks":[{"id":"other"}]}},
              {"id":"starter","statePatch":{"scopeParams":{"hiddenWhen":{"source":"authorization","field":"principal.roles","contains":"detail"}}},"documentPatch":{"blocks":[
                {"id":"detail","visibleWhen":{"all":[{"source":"authorization","field":"principal.roles","contains":"detail"},
                  {"not":{"source":"authorization","field":"principal.roles","contains":"limited"}}]}},
                {"id":"basic","hiddenWhen":{"source":"authorization","field":"principal.roles","contains":"detail"}},
                {"id":"dynamic","visibleWhen":{"source":"form","field":"open","equals":true}}
              ]}}]}
            """.utf8))
        let form: [String: JSONValue] = [
            "sourceKind": .string("preset"), "sourceId": .string("starter"),
            "authorization": .object(["principal": .object(["roles": .array([.string("detail")])])])
        ]
        func ids(_ roles: [String]) throws -> [String] {
            let snapshot: [String: JSONValue] = ["principal": .object(["roles": .array(roles.map(JSONValue.string))])]
            let projected = try XCTUnwrap(reportPresetHookConfig(raw, form: form, snapshot: snapshot))
            let templates = try XCTUnwrap(projected.objectValue?["reportDocumentTemplates"]?.arrayValue)
            XCTAssertEqual(templates.first, raw.objectValue?["reportDocumentTemplates"]?.arrayValue?.first)
            XCTAssertEqual(templates.last?.objectValue?["statePatch"], raw.objectValue?["reportDocumentTemplates"]?.arrayValue?.last?.objectValue?["statePatch"])
            let blocks = try XCTUnwrap(templates.last?.objectValue?["documentPatch"]?.objectValue?["blocks"]?.arrayValue)
            XCTAssertNotNil(blocks.last?.objectValue?["visibleWhen"])
            return blocks.compactMap { $0.objectValue?["id"]?.stringValue }
        }
        XCTAssertEqual(try ids([]), ["basic", "dynamic"])
        XCTAssertEqual(try ids(["detail"]), ["detail", "dynamic"])
        XCTAssertEqual(try ids(["detail", "limited"]), ["dynamic"])
        for key in ["reportDefinition", "documentPatch", "reportDocument"] {
            var saved = form
            saved[key] = .object([:])
            XCTAssertEqual(try reportPresetHookConfig(raw, form: saved, snapshot: [:]), raw)
        }
    }

    func testAuthoredAdmissionCollectsEachSharedDatasetOnceIncludingNestedBlocks() throws {
        let document = try JSONDecoder().decode([String: JSONValue].self, from: Data(#"{"blocks":[{"id":"spend","kind":"kpiBlock","datasetRef":"summary"},{"id":"bids","kind":"kpiBlock","datasetRef":"summary"},{"id":"section","kind":"sectionBlock","blocks":[{"id":"trend","kind":"chartBlock","datasetRef":"daily"},{"id":"table","kind":"tableBlock","datasetRef":"daily"}]},{"id":"detail","kind":"tableBlock","datasetRef":"summary"}]}"#.utf8))
        XCTAssertEqual(reportBuilderAuthoredDatasetRefs(document), ["summary", "daily"])
    }

    func testChartFallbackPreservesPublishedFieldLabelsAndFormats() throws {
        let source = try JSONDecoder().decode([String: JSONValue].self, from: Data(#"{"blocks":[{"id":"trend","kind":"chartBlock","datasetRef":"daily","chartSpec":{"type":"line","xField":"date","yFields":["amount"]}}]}"#.utf8))
        let fields: [[String: JSONValue]] = [["key": .string("date"), "label": .string("Date")], ["key": .string("amount"), "label": .string("Amount"), "format": .string("currency")]]
        let materialized = materializeReportBuilderAuthoredDocument(source, fieldsByDataset: ["daily": fields])
        let block = try XCTUnwrap(materialized["blocks"]?.arrayValue?.first?.objectValue)
        let chart = try JSONDecoder().decode(ChartDef.self, from: JSONEncoder().encode(try XCTUnwrap(block["chartModel"])))
        XCTAssertEqual(chart.seriesDef?.values.first?.label, "Amount")
        XCTAssertEqual(chart.seriesDef?.values.first?.format, "currency")
        XCTAssertEqual(chart.yAxis?.format, "currency")
    }

    func testRestoredIntegerFilterSelectionIsCoercedBeforeFetch() throws {
        let filter = try JSONDecoder().decode(
            ReportBuilderDynamicFilterDef.self,
            from: Data(#"{"id":"order","manualValueType":"int"}"#.utf8)
        )

        XCTAssertEqual(
            ReportBuilderRenderer.coerceSelectionValue(filter: filter, rawValue: .string("2672373")),
            .number(2672373)
        )
        XCTAssertEqual(
            ReportBuilderRenderer.coerceSelectionValue(filter: filter, rawValue: .number(2672373)),
            .number(2672373)
        )
    }

    func testWindowPrefillScopesPublishedRequestWhenLegacySelectionIsDepthLimited() throws {
        let config = try JSONDecoder().decode(
            DashboardReportBuilderDef.self,
            from: Data(#"{"dataSources":[{"id":"delivery_summary","dataSourceRef":"metrics_ad_cube_report"}],"predicates":[{"id":"dateRange","kind":"dateRange","startParamPath":"filters.From","endParamPath":"filters.To"},{"id":"orderIds","kind":"dynamic","bucket":"scope","paramPath":"filters.orderIds","multiple":true,"emitArray":true,"manualValueType":"int"}]}"#.utf8)
        )
        let lowered = lowerReportBuilderPredicates(config)
        XCTAssertEqual(lowered.dataSources.map(\.id), ["delivery_summary"])
        let request = ReportBuilderRenderer.applyWindowFormPrefill(
            config: lowered,
            request: [:],
            windowForm: [
                "prefill": .object([
                    "from": .string("2026-07-27"),
                    "to": .string("2026-08-03"),
                    "orderIds": .array([.number(2672373)])
                ])
            ]
        )

        let filters = try XCTUnwrap(request["filters"]?.objectValue)
        XCTAssertEqual(filters["From"], .string("2026-07-27"))
        XCTAssertEqual(filters["To"], .string("2026-08-03"))
        XCTAssertEqual(filters["orderIds"], .array([.number(2672373)]))
    }

    func testReportBuilderDecodesPublishedDataSources() throws {
        let value: JSONValue = .object([
            "dataSources": .array([
                .object([
                    "id": .string("delivery_today"),
                    "dataSourceRef": .string("metrics_ad_cube_report"),
                    "request": .object([
                        "measures": .object(["totalSpend": .bool(true)]),
                        "dimensions": .object([:]),
                        "limit": .number(1)
                    ]),
                    "scope": .object([
                        "mode": .string("override"),
                        "relativeDateRange": .object([
                            "preset": .string("today"),
                            "startParamPath": .string("filters.From"),
                            "endParamPath": .string("filters.To")
                        ])
                    ]),
                    "fields": .array([
                        .object(["key": .string("eventDate"), "kind": .string("dimension")]),
                        .object(["key": .string("totalSpend"), "kind": .string("measure")])
                    ]),
                    "scopeParams": .array([
                        .object(["key": .string("orderIds"), "paramPath": .string("filters.orderIds")])
                    ])
                ])
            ])
        ])
        let config = try JSONDecoder().decode(
            DashboardReportBuilderDef.self,
            from: JSONEncoder().encode(value)
        )

        XCTAssertEqual(config.dataSources.count, 1)
        XCTAssertEqual(config.dataSources.first?.id, "delivery_today")
        XCTAssertEqual(config.dataSources.first?.dataSourceRef, "metrics_ad_cube_report")
        XCTAssertEqual(config.dataSources.first?.request["limit"], .number(1))
        XCTAssertEqual(config.dataSources.first?.fields.count, 2)
        XCTAssertEqual(config.dataSources.first?.scopeParams.count, 1)
    }

    func testAuthoredDocumentPrefersStateBlocksOverDepthLimitedDefinition() {
        let windowForm: [String: JSONValue] = [
            "reportDefinition": .object([
                "documentPatch": .object([
                    "title": .string("Operations"),
                    "blocks": .array([.object(["id": .string("truncated")])])
                ])
            ]),
            "reportBuilderState": .object([
                "reportDocumentBlocks": .array([
                    .object([
                        "id": .string("chart"),
                        "kind": .string("chartBlock"),
                        "chartSpec": .object(["xField": .string("eventDate")])
                    ])
                ])
            ])
        ]

        let document = reportBuilderAuthoredDocument(windowForm, stateKey: "reportBuilderState")

        XCTAssertEqual(document?["title"], .string("Operations"))
        XCTAssertEqual(document?["blocks"]?.arrayValue?.first?.objectValue?["id"], .string("chart"))
    }

    func testAuthoredDocumentRestoresNestedLegacyBuilderDocument() {
        let form: [String: JSONValue] = [
            "reportBuilder:metricsCubeBuilder": .object([
                "reportDocument": .object([
                    "title": .string("Order Performance Report"),
                    "blocks": .array([
                        .object(["id": .string("overview"), "kind": .string("sectionBlock")])
                    ])
                ]),
                "reportDocumentBlocks": .array([
                    .object(["id": .string("overview"), "kind": .string("sectionBlock"), "title": .string("Overview")])
                ])
            ])
        ]

        let document = reportBuilderAuthoredDocument(form, stateKey: "reportBuilder:metricsCubeBuilder")

        XCTAssertEqual(document?["title"], .string("Order Performance Report"))
        XCTAssertEqual(document?["blocks"]?.arrayValue?.first?.objectValue?["title"], .string("Overview"))
    }

    func testAuthoredDocumentUsesOnlySelectedStateKey() {
        let form: [String: JSONValue] = [
            "reportDefinition": .object(["documentPatch": .object(["title": .string("Preserved header"), "extension": .string("opaque"), "blocks": .array([.object(["id": .string("header")])])])]),
            "selected": .object(["reportDocumentBlocks": .array([.object(["id": .string("selected-block")])])]),
            "other": .object(["reportDocumentBlocks": .array([.object(["id": .string("wrong-block")])])])
        ]
        let selected = reportBuilderAuthoredDocument(form, stateKey: "selected")
        XCTAssertEqual(selected?["blocks"]?.arrayValue?.first?.objectValue?["id"], .string("selected-block"))
        XCTAssertEqual(selected?["extension"], .string("opaque"))
        XCTAssertEqual(reportBuilderAuthoredDocument(form, stateKey: "missing")?["blocks"]?.arrayValue?.first?.objectValue?["id"], .string("header"))
    }

    func testPublishedSourcesFollowDocumentOrderButFetchCheapKPIsFirst() {
        let document: [String: JSONValue] = [
            "blocks": .array([
                .object(["datasetRef": .string("detail")]),
                .object(["datasetRef": .string("today")]),
                .object(["datasetRef": .string("yesterday")])
            ])
        ]
        let config = DashboardReportBuilderDef(dataSources: [
            ReportBuilderPublishedDataSourceDef(
                id: "detail",
                dataSourceRef: "cube",
                request: ["dimensions": .object(["channel": .bool(true)]), "limit": .number(100)]
            ),
            ReportBuilderPublishedDataSourceDef(
                id: "today",
                dataSourceRef: "cube",
                request: ["dimensions": .object([:]), "limit": .number(1)]
            ),
            ReportBuilderPublishedDataSourceDef(
                id: "yesterday",
                dataSourceRef: "cube",
                request: ["dimensions": .object([:]), "limit": .number(1)]
            )
        ])

        XCTAssertEqual(
            reportBuilderPublishedSources(config: config, document: document).map(\.id),
            ["today", "yesterday", "detail"]
        )
    }

    func testPublishedSourcesDeduplicateRepeatedAuthoredDatasetReferences() {
        let document: [String: JSONValue] = [
            "blocks": .array([
                .object(["datasetRef": .string("delivery_summary_active_range")]),
                .object(["datasetRef": .string("delivery_summary_active_range")]),
                .object(["datasetRef": .string("delivery_summary_active_range")])
            ])
        ]
        let config = DashboardReportBuilderDef(dataSources: [
            ReportBuilderPublishedDataSourceDef(
                id: "delivery_summary_active_range",
                dataSourceRef: "metrics_ad_cube_report"
            ),
            ReportBuilderPublishedDataSourceDef(
                id: "delivery_summary_active_range",
                dataSourceRef: "metrics_ad_cube_report"
            )
        ])

        XCTAssertEqual(
            reportBuilderPublishedSources(config: config, document: document).map(\.id),
            ["delivery_summary_active_range"]
        )
    }

    func testPublishedSourcesPrioritizeFieldOnlyAggregateBeforeDetail() {
        let document: [String: JSONValue] = [
            "blocks": .array([
                .object(["datasetRef": .string("detail")]),
                .object(["datasetRef": .string("summary")])
            ])
        ]
        let config = DashboardReportBuilderDef(dataSources: [
            ReportBuilderPublishedDataSourceDef(
                id: "detail",
                dataSourceRef: "cube",
                fields: [
                    ["key": .string("eventDate"), "kind": .string("dimension")],
                    ["key": .string("totalSpend"), "kind": .string("measure")]
                ]
            ),
            ReportBuilderPublishedDataSourceDef(
                id: "summary",
                dataSourceRef: "cube",
                fields: [
                    ["key": .string("totalSpend"), "kind": .string("measure")],
                    ["key": .string("impressions"), "kind": .string("measure")]
                ]
            )
        ])

        XCTAssertEqual(
            reportBuilderPublishedSources(config: config, document: document).map(\.id),
            ["summary", "detail"]
        )
    }

    func testPublishedRequestRetainsEntityFiltersAndOverridesRelativeDateWindow() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-08-13T12:00:00Z"))
        let declaration = ReportBuilderPublishedDataSourceDef(
            id: "last7",
            dataSourceRef: "cube",
            request: [
                "measures": .object(["totalSpend": .bool(true)]),
                "filters": .object(["channelId": .array([.number(6)])])
            ],
            scope: [
                "mode": .string("override"),
                "relativeDateRange": .object([
                    "preset": .string("last_7_days"),
                    "startParamPath": .string("filters.From"),
                    "endParamPath": .string("filters.To")
                ])
            ]
        )

        let request = reportBuilderPublishedRequest(
            primaryRequest: [
                "filters": .object([
                    "orderId": .array([.number(2676237)]),
                    "From": .string("2026-01-01"),
                    "To": .string("2026-01-31")
                ])
            ],
            declaration: declaration,
            now: now,
            calendar: calendar
        )

        let filters = try XCTUnwrap(request["filters"]?.objectValue)
        XCTAssertEqual(filters["orderId"], .array([.number(2676237)]))
        XCTAssertEqual(filters["channelId"], .array([.number(6)]))
        XCTAssertEqual(filters["From"], .string("2026-08-07"))
        XCTAssertEqual(filters["To"], .string("2026-08-13"))
    }

    func testPublishedRequestDerivesDatasetShapeFromPublishedFieldCatalog() throws {
        let declaration = ReportBuilderPublishedDataSourceDef(
            id: "daily",
            dataSourceRef: "cube",
            fields: [
                ["key": .string("eventDate"), "kind": .string("dimension")],
                ["key": .string("totalSpend"), "kind": .string("measure")],
                ["key": .string("impressions"), "kind": .string("measure")],
                ["key": .string("ecpm"), "kind": .string("computedMeasure")]
            ]
        )

        let request = reportBuilderPublishedRequest(
            primaryRequest: [
                "dimensions": .object(["channelId": .bool(true)]),
                "measures": .object(["clicks": .bool(true)]),
                "filters": .object(["orderIds": .array([.number(2672373)])]),
                "limit": .number(25),
                "semanticSelection": .object(["entity": .string("line_delivery")])
            ],
            declaration: declaration
        )

        XCTAssertEqual(request["dimensions"], .object(["eventDate": .bool(true)]))
        XCTAssertEqual(request["measures"], .object([
            "totalSpend": .bool(true),
            "impressions": .bool(true)
        ]))
        XCTAssertEqual(request["filters"]?.objectValue?["orderIds"], .array([.number(2672373)]))
        XCTAssertNil(request["semanticSelection"])
        XCTAssertEqual(request["orderBy"], .array([.string("totalSpend desc")]))
    }

    func testPublishedComputedRowsMaterializeCtrAndEcpm() throws {
        let rows = reportBuilderMaterializeComputedRows(
            [[
                "clicks": .number(20),
                "impressions": .number(1_000),
                "totalSpend": .number(15),
                "ctr": .null,
                "ecpm": .null
            ]],
            fields: [],
            config: DashboardReportBuilderDef(computedMeasures: [
                ReportBuilderMeasureDef(
                    key: "ctr",
                    compute: ReportBuilderComputeDef(type: "ratio", numerator: "clicks", denominator: "impressions")
                ),
                ReportBuilderMeasureDef(
                    key: "ecpm",
                    compute: ReportBuilderComputeDef(type: "ratio", numerator: "totalSpend", denominator: "impressions", scale: 1_000)
                )
            ]),
            requiredFields: ["ctr", "ecpm"]
        )

        XCTAssertEqual(rows.first?["ctr"], .number(0.02))
        XCTAssertEqual(rows.first?["ecpm"], .number(15))
    }

    func testMaterializesAuthoredChartSpecForNativeReportRuntime() {
        let document: [String: JSONValue] = [
            "blocks": .array([
                .object([
                    "id": .string("delivery"),
                    "kind": .string("chartBlock"),
                    "title": .string("Delivery"),
                    "chartSpec": .object([
                        "type": .string("horizontal_bar"),
                        "xField": .string("channel"),
                        "yFields": .array([.string("spend"), .string("impressions")]),
                        "yLabel": .string("Observed")
                    ])
                ])
            ])
        ]

        let result = materializeReportBuilderAuthoredDocument(document)
        let chart = result["blocks"]?.arrayValue?.first?.objectValue?["chartModel"]?.objectValue

        XCTAssertEqual(chart?["type"], .string("horizontal_bar"))
        XCTAssertEqual(chart?["xAxis"]?.objectValue?["dataKey"], .string("channel"))
        XCTAssertEqual(chart?["series"]?.objectValue?["values"]?.arrayValue?.count, 2)
    }

    func testAuthoredReportErrorsStayUserFacing() {
        XCTAssertEqual(
            authoredReportLoadErrorMessage("upstream returned 504 Gateway Time-out"),
            "Report data took too long to load. Try refreshing."
        )
        XCTAssertEqual(
            authoredReportLoadErrorMessage("EOFException"),
            "Some report data could not be loaded. Try refreshing."
        )
    }
}
