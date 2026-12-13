import ForgeIOSRuntime
import XCTest

final class ToolbarMenuItemsTests: XCTestCase {
    func testMergesLoadedRowsWithAuthoredChildrenAndBindsOnlyAuthoredActions() throws {
        let menu = try JSONDecoder().decode(ToolbarItemDef.self, from: Data("""
        {"id":"options","menuItems":[{"id":"fixed","label":"Alpha 10"}],
         "menuItemsFrom":{"field":"choices.rows","on":[{"event":"onClick","handler":"fixture.open","args":["prefix"]}]}}
        """.utf8))
        let rows = try JSONDecoder().decode(JSONValue.self, from: Data("""
        [{"id":"fixed","label":"Duplicate"},{"id":"z","label":"Zeta","priority":-1},
         {"id":"a","label":"alpha 2","value":"scope","disabled":true,"on":[{"handler":"different"}]},{"id":"invalid"}]
        """.utf8))
        XCTAssertEqual(menu.resolvedMenuItems(windowForm: [:]).map(\.id), ["fixed"])
        let items = menu.resolvedMenuItems(windowForm: ["choices": .object(["rows": rows])])
        XCTAssertEqual(items.map(\.id), ["z", "a", "fixed"])
        XCTAssertEqual(items[1].on.first?.action, "fixture.open")
        XCTAssertEqual(items[1].on.first?.args, ["prefix", "a", "scope"])
        XCTAssertEqual(items[1].disabled, true)
    }
}
