import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HeyAppuCore

final class PrivateRegionTests: XCTestCase {
    let display = CGRect(x: 0, y: 0, width: 1512, height: 982)

    func testTheCropIsTheAppsWindowsPaddedAndClipped() {
        let wins = [ScreenWindow(id: 1, pid: 7, bounds: CGRect(x: 100.5, y: 50, width: 400, height: 300)),
                    ScreenWindow(id: 2, pid: 7, bounds: CGRect(x: 600, y: 80, width: 200, height: 100))]
        XCTAssertEqual(PrivateRegion.crop(windows: wins, display: display), CGRect(x: 92, y: 42, width: 716, height: 316))
        let edge = [ScreenWindow(id: 3, pid: 7, bounds: CGRect(x: 0, y: 0, width: 300, height: 200))]
        XCTAssertEqual(PrivateRegion.crop(windows: edge, display: display), CGRect(x: 0, y: 0, width: 308, height: 208))
    }

    func testNoWindowMeansNoCropAndNoFrame() {
        XCTAssertNil(PrivateRegion.crop(windows: [], display: display))
        let elsewhere = [ScreenWindow(id: 1, pid: 7, bounds: CGRect(x: 2000, y: 0, width: 400, height: 300))]
        XCTAssertNil(PrivateRegion.crop(windows: elsewhere, display: display))
        let area = FrameArea(x: 0, y: 0, width: 1512, height: 982, pixelsWide: 1280, pixelsHigh: 831)
        XCTAssertEqual(PrivateRegion.keep(windows: elsewhere, area: area), [])
    }

    func testOnlyTheAppsOrdinaryWindowsCount() {
        let list = [ScreenWindow(id: 1, pid: 7, bounds: CGRect(x: 0, y: 0, width: 400, height: 300)),
                    ScreenWindow(id: 2, pid: 7, bounds: CGRect(x: 0, y: 0, width: 400, height: 300), layer: 3),
                    ScreenWindow(id: 3, pid: 7, bounds: CGRect(x: 0, y: 0, width: 400, height: 300), onScreen: false),
                    ScreenWindow(id: 4, pid: 7, bounds: CGRect(x: 0, y: 0, width: 4, height: 300)),
                    ScreenWindow(id: 5, pid: 8, bounds: CGRect(x: 0, y: 0, width: 400, height: 300))]
        XCTAssertEqual(PrivateRegion.windows(of: 7, in: list).map(\.id), [1])
    }

    func testTheKeptPixelsAreTheWindowsInTheFrame() {
        // a crop at 92,42 716x316 points, at 2 pixels a point
        let area = FrameArea(x: 92, y: 42, width: 716, height: 316, pixelsWide: 1280, pixelsHigh: 565)
        let wins = [ScreenWindow(id: 1, pid: 7, bounds: CGRect(x: 100, y: 50, width: 400, height: 300))]
        let keep = PrivateRegion.keep(windows: wins, area: area)
        XCTAssertEqual(keep.count, 1)
        let r = keep[0]
        XCTAssertEqual(r.x, 14)
        XCTAssertEqual(r.y, 14)
        XCTAssertGreaterThanOrEqual(r.w, 715)
        XCTAssertLessThanOrEqual(r.x + r.w, 1280)
    }

    func testPixelsOfARectangleGrowByTheMarginAndClip() {
        let area = FrameArea(x: 0, y: 0, width: 1000, height: 500, pixelsWide: 500, pixelsHigh: 250)
        XCTAssertEqual(area.scale, 2)
        XCTAssertEqual(area.pixels(of: CGRect(x: 100, y: 100, width: 50, height: 20), margin: 2), Rect(x: 48, y: 48, w: 29, h: 14))
        XCTAssertEqual(area.pixels(of: CGRect(x: -10, y: -10, width: 20, height: 20)), Rect(x: 0, y: 0, w: 5, h: 5))
        XCTAssertNil(area.pixels(of: CGRect(x: 2000, y: 0, width: 20, height: 20)))
        XCTAssertNil(area.pixels(of: CGRect(x: 0, y: 0, width: 0, height: 20)))
        XCTAssertEqual(FrameArea.size(width: 1512, height: 982, backing: 2, maxEdge: 1280).0, 1280)
        XCTAssertEqual(FrameArea.size(width: 300, height: 200, backing: 2, maxEdge: 1280).0, 600)
    }

    func testPrivateDriveRefusesPointsThatWouldReachAnotherApp() {
        // front to back: a banner of another app over the shared app's window, then the window, then another window
        let stack = [ScreenWindow(id: 9, pid: 99, bounds: CGRect(x: 300, y: 0, width: 200, height: 80), owner: "Banner"),
                     ScreenWindow(id: 1, pid: 7, bounds: CGRect(x: 100, y: 50, width: 400, height: 300)),
                     ScreenWindow(id: 2, pid: 8, bounds: CGRect(x: 0, y: 0, width: 1512, height: 982)),
                     ScreenWindow(id: 3, pid: 50, bounds: CGRect(x: 600, y: 600, width: 50, height: 50), alpha: 0)]
        XCTAssertFalse(PrivateRegion.refuses(CGPoint(x: 200, y: 200), pid: 7, stack: stack).refused)
        let covered = PrivateRegion.refuses(CGPoint(x: 350, y: 60), pid: 7, stack: stack)
        XCTAssertTrue(covered.refused)
        XCTAssertEqual(covered.blocker?.owner, "Banner")
        XCTAssertTrue(PrivateRegion.refuses(CGPoint(x: 50, y: 50), pid: 7, stack: stack).refused, "another app's window")
        let gap = PrivateRegion.refuses(CGPoint(x: 2000, y: 2000), pid: 7, stack: stack)
        XCTAssertTrue(gap.refused)
        XCTAssertNil(gap.blocker)
    }

    func testAProcessIsBoundByItsStartTimeToo() {
        let a = ProcessStamp(pid: 7, started: 1_700_000_000.123456)
        XCTAssertTrue(a.matches(ProcessStamp(pid: 7, started: 1_700_000_000.123)))
        XCTAssertFalse(a.matches(ProcessStamp(pid: 7, started: 1_700_000_100)), "the pid was taken by another app")
        XCTAssertFalse(a.matches(ProcessStamp(pid: 8, started: 1_700_000_000.123456)))
        XCTAssertFalse(a.matches(nil), "it exited")
    }
}
