import XCTest
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HeyAppuCore

final class ChangeGateTests: XCTestCase {
    let w = 1280, h = 800

    func flat(_ v: UInt8) -> [UInt8] { [UInt8](repeating: v, count: ChangeGate.cols * ChangeGate.rows) }

    func testTheFirstFrameIsAWholeChangeAndAnUnchangedOneIsNot() {
        var g = ChangeGate()
        XCTAssertEqual(g.feed(flat(100), width: w, height: h), Rect(x: 0, y: 0, w: w, h: h))
        XCTAssertNil(g.feed(flat(100), width: w, height: h))
        XCTAssertNil(g.feed(flat(106), width: w, height: h), "6 levels is noise")
        XCTAssertEqual(g.feed(flat(107), width: w, height: h), Rect(x: 0, y: 0, w: w, h: h))
    }

    func testASmallChangeReportsItsRectangle() {
        var g = ChangeGate()
        _ = g.feed(flat(50), width: w, height: h)
        var next = flat(50)
        // one grid cell: column 10, row 20 (5 px wide, 5 px high at 1280 x 800)
        next[20 * ChangeGate.cols + 10] = 200
        XCTAssertEqual(g.feed(next, width: w, height: h), Rect(x: 50, y: 100, w: 5, h: 5))
    }

    func testSlowDriftAddsUpAgainstTheLastReportedFrame() {
        var g = ChangeGate()
        _ = g.feed(flat(100), width: w, height: h)
        XCTAssertNil(g.feed(flat(103), width: w, height: h))
        XCTAssertNil(g.feed(flat(106), width: w, height: h))
        XCTAssertNotNil(g.feed(flat(109), width: w, height: h), "9 levels from the last reported frame")
        XCTAssertNil(g.feed(flat(110), width: w, height: h))
    }

    func testAResetMakesTheNextFrameWhole() {
        var g = ChangeGate()
        _ = g.feed(flat(1), width: w, height: h)
        g.reset()
        XCTAssertEqual(g.feed(flat(1), width: 640, height: 400), Rect(x: 0, y: 0, w: 640, h: 400))
    }

    func testTheGridReadsLumaFromBGRAPixels() {
        let pw = 512, ph = 320, row = pw * 4
        var px = [UInt8](repeating: 0, count: row * ph)
        // the top-left quarter is white
        for y in 0..<(ph / 2) { for x in 0..<(pw / 2) { for c in 0..<3 { px[y * row + x * 4 + c] = 255 } } }
        let grid = px.withUnsafeBytes { ChangeGate.grid(bytes: $0.baseAddress!, width: pw, height: ph, bytesPerRow: row) }
        XCTAssertEqual(grid[0], 255)
        XCTAssertEqual(grid[ChangeGate.cols - 1], 0)
        XCTAssertEqual(grid[(ChangeGate.rows - 1) * ChangeGate.cols], 0)
    }

    func testPaceSendsChangesAtMostFourTimesASecondAndAHeartbeatEverySecond() {
        var p = FramePace(fps: 4, heartbeat: 1)
        XCTAssertEqual(p.decide(changed: false, now: 0), .changed, "the first frame always goes")
        p.sent(at: 0)
        XCTAssertEqual(p.decide(changed: true, now: 0.2), .no)
        XCTAssertEqual(p.decide(changed: true, now: 0.25), .changed)
        XCTAssertEqual(p.decide(changed: false, now: 0.9), .no)
        XCTAssertEqual(p.decide(changed: false, now: 1.0), .heartbeat)
    }

    func testRectsJoin() {
        XCTAssertEqual(Rect(x: 0, y: 0, w: 10, h: 10).union(Rect(x: 20, y: 5, w: 5, h: 30)), Rect(x: 0, y: 0, w: 25, h: 35))
    }
}
