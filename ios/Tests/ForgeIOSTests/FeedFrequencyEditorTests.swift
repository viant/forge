import XCTest
@testable import ForgeIOSRuntime
@testable import ForgeIOSUI

private actor FeedInteractionCapture {
    var value: ForgeInteraction?
    func set(_ value: ForgeInteraction) { self.value = value }
}

final class FeedFrequencyEditorTests: XCTestCase {
    func testParsesSharedFrequencyValueAndPluralUnit() {
        XCTAssertEqual(
            feedFrequencyParts("4 per 1 day", units: ["hour", "day", "week"]),
            FeedFrequencyParts(count: "4", interval: "1", unit: "day")
        )
        XCTAssertEqual(
            feedFrequencyParts("3.5 per 2 weeks", units: ["hour", "day", "week"]),
            FeedFrequencyParts(count: "3.5", interval: "2", unit: "week")
        )
    }

    func testBlankSharedFrequencyDefaultsToDay() {
        XCTAssertEqual(
            feedFrequencyParts("", units: ["hour", "day", "week"]),
            FeedFrequencyParts(count: "", interval: "1", unit: "day")
        )
    }

    func testFormatsSharedFrequencyValueAndKeepsBlankCountEmpty() {
        XCTAssertEqual(formatFeedFrequency(FeedFrequencyParts(count: "4", interval: "1", unit: "day")), "4 per 1 day")
        XCTAssertEqual(formatFeedFrequency(FeedFrequencyParts(count: "", interval: "1", unit: "day")), "")
    }

    func testEditableTableMetadataRoundTripsRemovalAndNestedEditorConditions() throws {
        let json = """
        {"id":"rows","kind":"dashboard.editableTable","allowRemove":false,
         "columns":[{"key":"value","editor":{"type":"text","disabledWhen":{"any":[
           {"source":"row","field":"state.locked","equals":true},
           {"source":"windowForm","field":"locked","equals":true}
         ]}}},{"key":"static","editor":false},{"key":"legacy"}]}
        """
        let decoded = try JSONDecoder().decode(ContainerDef.self, from: Data(json.utf8))
        let roundTrip = try JSONDecoder().decode(ContainerDef.self, from: JSONEncoder().encode(decoded))
        let inherited = dashboardContainerInheritingDataSource(roundTrip, dashboardRoot: ContainerDef(dataSourceRef: "items"))
        XCTAssertEqual(inherited.dataSourceRef, "items")
        XCTAssertEqual(inherited.allowRemove, false)
        let column = try XCTUnwrap(inherited.columns.first)
        let lockedRow: [String: JSONValue] = ["state": .object(["locked": .bool(true)])]
        let unlockedRow: [String: JSONValue] = ["state": .object(["locked": .bool(false)])]
        XCTAssertFalse(isCellEnabled(column, row: unlockedRow, windowForm: nil))
        XCTAssertFalse(isCellEnabled(column, row: lockedRow, windowForm: ["locked": .bool(false)]))
        XCTAssertTrue(isCellEnabled(column, row: unlockedRow, windowForm: ["locked": .bool(false)]))
        XCTAssertFalse(isCellEnabled(column, row: unlockedRow, windowForm: ["locked": .bool(true)]))
        XCTAssertFalse(isCellEnabled(roundTrip.columns[1], row: [:], windowForm: nil))
        XCTAssertTrue(isCellEnabled(roundTrip.columns[2], row: [:], windowForm: nil))
        XCTAssertNil(ContainerDef(id: "default", kind: "dashboard.editableTable").allowRemove)
    }

    func testEditableTablePatchChecksLiveRowAndWindowFormBeforeWriting() async throws {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(
            key: "editable",
            title: "Editable",
            metadata: WindowMetadata(dataSources: ["rows": DataSourceDef()])
        )
        let json = """
        {"key":"value","editor":{"disabledWhen":{"any":[
          {"source":"row","field":"locked","equals":true},
          {"source":"windowForm","field":"locked","equals":true}
        ]}}}
        """
        let column = try JSONDecoder().decode(ColumnDef.self, from: Data(json.utf8))
        let rows: [[String: JSONValue]] = [
            ["value": .string("Alpha"), "locked": .bool(true)],
            ["value": .string("Beta"), "locked": .bool(false)]
        ]
        await runtime.setDataSourceCollection(windowID: window.id, dataSourceRef: "rows", rows: rows)

        func edit(rowIndex: Int) async throws {
            try await dispatchEditableFeedCellPatch(
                runtime: runtime, windowID: window.id, dataSourceRef: "rows",
                column: column, rowIndex: rowIndex, value: .string("Updated")
            )
        }

        try await edit(rowIndex: 0)
        await runtime.setWindowFormValue(windowID: window.id, values: ["locked": .bool(true)])
        try await edit(rowIndex: 1)
        let locked = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "rows")
        XCTAssertEqual(locked, rows)

        await runtime.setWindowFormValue(windowID: window.id, values: ["locked": .bool(false)])
        try await edit(rowIndex: 1)
        let unlocked = await runtime.dataSourceCollection(windowID: window.id, dataSourceRef: "rows")
        XCTAssertEqual(unlocked[0], rows[0])
        XCTAssertEqual(unlocked[1]["value"], .string("Updated"))
    }

    func testEditableTablePatchEmitsInspectableFeedChange() async throws {
        let runtime = ForgeRuntime()
        let window = await runtime.openWindowInline(
            key: "feed-catalog-conversation",
            title: "Catalog",
            metadata: WindowMetadata()
        )
        await runtime.registerFeedPatchHandler { _, _ in true }
        let capture = FeedInteractionCapture()
        await runtime.registerInteractionObserver { interaction in
            await capture.set(interaction)
        }

        try await dispatchEditableFeedPatchAndEmit(
            runtime: runtime,
            windowID: window.id,
            operation: FeedPatchOperation(
                dataSourceRef: "frequency",
                op: "replace",
                path: "/collection/0/Freq~1Cap",
                value: .string("7 per 1 day")
            )
        )

        let interaction = await capture.value
        XCTAssertEqual(interaction?.kind, "feed.form_changed")
        XCTAssertEqual(interaction?.windowKey, "feed-catalog-conversation")
        XCTAssertEqual(interaction?.dataSourceRef, "frequency")
        XCTAssertEqual(interaction?.detail["field"], .string("Freq/Cap"))
        XCTAssertEqual(interaction?.detail["path"], .string("/collection/0/Freq~1Cap"))
        XCTAssertEqual(interaction?.detail["value"], .string("7 per 1 day"))
    }
}
