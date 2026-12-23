import XCTest
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HeyAppuCore

final class TakeoverTests: XCTestCase {
    func esc(_ t: Double, ours: Bool = false) -> SeenInput { SeenInput(kind: .keyDown, keyCode: 53, ours: ours, time: t) }

    /// `n` pointer moves spread over `span` seconds, travelling `travel` points in a line; the last decision.
    func drift(_ a: inout TakeoverArbiter, _ n: Int, span: Double, travel: Double) -> TakeoverArbiter.Decision {
        var last = TakeoverArbiter.Decision.none
        for i in 0..<n {
            let k = n > 1 ? Double(i) / Double(n - 1) : 0
            last = a.observe(SeenInput(kind: .mouseMove, time: 10 + span * k, x: 500 + travel * k, y: 300), busy: true)
        }
        return last
    }

    func testOneEscapeThenTwoWithinASecond() {
        var a = TakeoverArbiter()
        XCTAssertEqual(a.observe(esc(1), busy: false), .escape(count: 1))
        XCTAssertEqual(a.observe(esc(1.9), busy: false), .escape(count: 2))
        // the pair is used up: the next one starts again
        XCTAssertEqual(a.observe(esc(2.2), busy: false), .escape(count: 1))
    }

    func testEscapesMoreThanASecondApartAreSingles() {
        var a = TakeoverArbiter()
        XCTAssertEqual(a.observe(esc(1), busy: true), .escape(count: 1))
        XCTAssertEqual(a.observe(esc(2.01), busy: true), .escape(count: 1))
        XCTAssertEqual(a.observe(esc(2.5), busy: true), .escape(count: 2))
    }

    func testOurOwnEventsAreNeverThePersons() {
        var a = TakeoverArbiter()
        XCTAssertEqual(a.observe(esc(1, ours: true), busy: true), .none)
        XCTAssertEqual(a.observe(esc(1.2, ours: true), busy: true), .none)
        XCTAssertEqual(a.observe(SeenInput(kind: .mouseDown, ours: true, time: 2, x: 1, y: 1), busy: true), .none)
        XCTAssertEqual(a.observe(SeenInput(kind: .keyDown, keyCode: 0, ours: true, time: 3), busy: true), .none)
    }

    func testAtRestNothingIsATakeover() {
        var a = TakeoverArbiter()
        XCTAssertEqual(a.observe(SeenInput(kind: .mouseDown, time: 1, x: 0, y: 0), busy: false), .none)
        XCTAssertEqual(a.observe(SeenInput(kind: .keyDown, keyCode: 0, time: 2), busy: false), .none)
        var b = TakeoverArbiter()
        var d = TakeoverArbiter.Decision.none
        for i in 0..<10 { d = b.observe(SeenInput(kind: .mouseMove, time: Double(i) * 0.01, x: Double(i) * 50, y: 0), busy: false) }
        XCTAssertEqual(d, .none)
    }

    func testKeysClicksScrollsAndDragsTakeOverInEveryTolerance() {
        for t in Tolerance.allCases {
            var a = TakeoverArbiter(tolerance: t)
            XCTAssertEqual(a.observe(SeenInput(kind: .mouseDown, time: 1, x: 0, y: 0), busy: true), .takeover(pointer: true))
            XCTAssertEqual(a.observe(SeenInput(kind: .keyDown, keyCode: 0, time: 2), busy: true), .takeover(pointer: false))
            XCTAssertEqual(a.observe(SeenInput(kind: .scroll, time: 3, x: 0, y: 0), busy: true), .takeover(pointer: true))
            XCTAssertEqual(a.observe(SeenInput(kind: .mouseDrag, time: 4, x: 0, y: 0), busy: true), .takeover(pointer: true))
            XCTAssertEqual(a.observe(SeenInput(kind: .keyUp, keyCode: 0, time: 5), busy: true), .none)
            XCTAssertEqual(a.observe(SeenInput(kind: .mouseUp, time: 6, x: 0, y: 0), busy: true), .none)
        }
    }

    func testStandardCountsThreeMovesInAQuarterSecondAtAnyDistance() {
        var a = TakeoverArbiter(tolerance: .standard)
        XCTAssertEqual(drift(&a, 2, span: 0.2, travel: 500), .none)
        a = TakeoverArbiter(tolerance: .standard)
        XCTAssertEqual(drift(&a, 3, span: 0.2, travel: 0), .takeover(pointer: true))
        a = TakeoverArbiter(tolerance: .standard)
        XCTAssertEqual(drift(&a, 3, span: 0.26, travel: 100), .none)
        a = TakeoverArbiter(tolerance: .standard)
        XCTAssertEqual(drift(&a, 3, span: 0.24, travel: 100), .takeover(pointer: true))
    }

    func testSensitiveStopsOnTwoMoves() {
        var a = TakeoverArbiter(tolerance: .sensitive)
        XCTAssertEqual(drift(&a, 1, span: 0, travel: 0), .none)
        a = TakeoverArbiter(tolerance: .sensitive)
        XCTAssertEqual(drift(&a, 2, span: 0.2, travel: 0), .takeover(pointer: true))
        a = TakeoverArbiter(tolerance: .sensitive)
        XCTAssertEqual(drift(&a, 2, span: 0.26, travel: 50), .none)
    }

    func testAssistiveIgnoresDriftAndJitterButNotADeliberateMove() {
        var a = TakeoverArbiter(tolerance: .assistive)
        XCTAssertEqual(drift(&a, 20, span: 0.45, travel: 47.9), .none)
        a = TakeoverArbiter(tolerance: .assistive)
        XCTAssertEqual(drift(&a, 20, span: 0.45, travel: 48.1), .takeover(pointer: true))
        a = TakeoverArbiter(tolerance: .assistive)
        var seen: [TakeoverArbiter.Decision] = []
        for i in 0..<200 {
            let wobble = Double(i % 2 == 0 ? 10 : -10)
            seen.append(a.observe(SeenInput(kind: .mouseMove, time: Double(i) * 0.02, x: 400 + wobble, y: 300 - wobble), busy: true))
        }
        XCTAssertFalse(seen.contains(.takeover(pointer: true)))
        a = TakeoverArbiter(tolerance: .assistive)
        XCTAssertEqual(drift(&a, 2, span: 0.1, travel: 400), .none)
    }

    func testARepeatedModifierStateIsNotInput() {
        var a = TakeoverArbiter()
        let cmd: UInt64 = 0x100000
        XCTAssertEqual(a.observe(SeenInput(kind: .flagsChanged, time: 1, flags: 0), busy: true), .none)
        XCTAssertEqual(a.observe(SeenInput(kind: .flagsChanged, time: 2, flags: cmd), busy: true), .takeover(pointer: false))
        XCTAssertEqual(a.observe(SeenInput(kind: .flagsChanged, time: 3, flags: cmd), busy: true), .none)
        XCTAssertEqual(a.observe(SeenInput(kind: .flagsChanged, time: 4, flags: 0), busy: true), .takeover(pointer: false))
    }

    func testChangingToleranceStartsCountingAgain() {
        var a = TakeoverArbiter(tolerance: .standard)
        _ = a.observe(SeenInput(kind: .mouseMove, time: 1, x: 0, y: 0), busy: true)
        _ = a.observe(SeenInput(kind: .mouseMove, time: 1.05, x: 0, y: 0), busy: true)
        a.use(.assistive)
        XCTAssertEqual(a.tolerance, .assistive)
        XCTAssertEqual(a.observe(SeenInput(kind: .mouseMove, time: 1.1, x: 100, y: 0), busy: true), .none)
    }
}
