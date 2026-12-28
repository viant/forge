import Foundation
import JavaScriptCore
import XCTest
@testable import ForgeIOSRuntime

final class ActionHookUUIDTests: XCTestCase {
    func testUIInvocationGeneratesFreshCanonicalV4Identifiers() async throws {
        let code = #"""
        ({begin:({context})=>{
          context.signals.form.value={ids:[crypto.randomUUID(),globalThis.crypto.randomUUID(),window.crypto.randomUUID()]};
          return true;
        }})
        """#
        let metadata = WindowMetadata(namespace: "Editor", dataSources: ["draft": DataSourceDef()], actions: ActionsDef(code: code))
        let runtime = ForgeRuntime()
        let id = await runtime.openWindowInline(key: "editor", title: "Draft", metadata: metadata).id
        let context = ExecutionContext(windowID: id, dataSourceRef: "draft")
        var seen = Set<String>()
        for _ in 0..<2 {
            let result = await runtime.execute(ExecutionDef(action: "Editor.begin", event: "onOpen"), context: context)
            XCTAssertEqual(result, .bool(true))
            let draft = await runtime.dataSourceForm(windowID: id, dataSourceRef: "draft")
            let values = try XCTUnwrap(draft["ids"]?.arrayValue)
            XCTAssertEqual(values.count, 3)
            for value in values {
                let text = try XCTUnwrap(value.stringValue)
                let uuid = try XCTUnwrap(UUID(uuidString: text))
                XCTAssertEqual(uuid.uuidString.lowercased(), text)
                XCTAssertEqual(uuid.uuid.6 >> 4, 4)
                XCTAssertEqual(uuid.uuid.8 >> 6, 2)
                XCTAssertTrue(seen.insert(text).inserted)
            }
        }
    }

    func testExistingCryptoAndNativeGeneratorArePreserved() throws {
        let context = try XCTUnwrap(JSContext())
        context.evaluateScript("globalThis.crypto={existing:true};const original=crypto;")
        ActionHookRuntime.installUUID(in: context)
        XCTAssertTrue(context.evaluateScript("crypto===original && crypto.existing && typeof crypto.randomUUID==='function'").toBool())
        context.evaluateScript("const generator=()=>42;crypto.randomUUID=generator;")
        ActionHookRuntime.installUUID(in: context)
        XCTAssertTrue(context.evaluateScript("crypto===original && crypto.randomUUID===generator").toBool())
    }
}
