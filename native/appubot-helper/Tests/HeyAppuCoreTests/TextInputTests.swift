import XCTest
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HeyAppuCore

final class TextInputTests: XCTestCase {
    func testTypingGoesOutInPiecesOfTwentyUnitsWithoutSplittingACharacter() {
        let text = String(repeating: "a", count: 45)
        XCTAssertEqual(TextInput.chunks(text).map(\.count), [20, 20, 5])
        let emoji = String(repeating: "a", count: 19) + "👍🏽" + "b"
        let parts = TextInput.chunks(emoji)
        XCTAssertEqual(parts.joined(), emoji)
        XCTAssertEqual(parts[0], String(repeating: "a", count: 19))
        XCTAssertTrue(parts.allSatisfy { $0.utf16.count <= 20 })
        XCTAssertEqual(TextInput.chunks(""), [])
        XCTAssertEqual(TextInput.chunks("नमस्ते दुनिया").joined(), "नमस्ते दुनिया")
    }

    func testEditorsTextIsComparedFolded() {
        XCTAssertEqual(TextInput.normalized("a\r\nb\rc\u{00A0}d"), "a\nb\nc d")
    }

    func testAReplaceAfterSelectAllIsRefusedWhenAnythingMoved() {
        let s = SelectedAll(pid: 7, started: 100.5, field: 42, value: "draft")
        let ok = SelectedAll.Now(pid: 7, started: 100.5, field: 42, value: "draft", selection: (0, 5))
        XCTAssertNil(s.refusal(ok))
        var n = ok
        n.pid = 8
        XCTAssertEqual(s.refusal(n), "the app changed")
        n = ok
        n.started = 200
        XCTAssertEqual(s.refusal(n), "the app changed")
        n = ok
        n.field = 43
        XCTAssertEqual(s.refusal(n), "the focus moved")
        n = ok
        n.value = "drafts"
        XCTAssertEqual(s.refusal(n), "the text changed")
        n = ok
        n.value = "DRAFT"
        XCTAssertEqual(s.refusal(n), "the text changed")
        n = ok
        n.selection = (0, 4)
        XCTAssertEqual(s.refusal(n), "the selection changed")
        n = ok
        n.selection = nil
        XCTAssertEqual(s.refusal(n), "the selection changed")
    }
}
