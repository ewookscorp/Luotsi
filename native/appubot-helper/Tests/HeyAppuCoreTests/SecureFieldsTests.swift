import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HeyAppuCore

final class SecureFieldsTests: XCTestCase {
    struct El { var role: AXRead<String>; var subrole: AXRead<String>; var frame: AXRead<CGRect> }

    func classify(_ focus: AXRead<El>) -> FocusedField {
        SecureRules.classify(focus: focus, role: { $0.role }, subrole: { $0.subrole }, frame: { $0.frame })
    }

    let field = CGRect(x: 100, y: 200, width: 240, height: 24)

    func testThePasswordFieldInFocusIsBlackedOut() {
        XCTAssertEqual(classify(.value(El(role: .value("AXTextField"), subrole: .value("AXSecureTextField"), frame: .value(field)))), .secure(field))
        XCTAssertEqual(classify(.value(El(role: .value("AXSecureTextField"), subrole: .absent, frame: .value(field)))), .secure(field))
    }

    func testAnOrdinaryFieldOrNothingFocusedIsNoMask() {
        XCTAssertEqual(classify(.value(El(role: .value("AXTextField"), subrole: .absent, frame: .value(field)))), .none)
        XCTAssertEqual(classify(.absent), .none)
    }

    func testEveryKindOfFailureHoldsTheFrame() {
        XCTAssertEqual(classify(.failed(-25200)), .unknown)
        XCTAssertEqual(classify(.failed(-25202)), .unknown, "an element that went away")
        XCTAssertEqual(classify(.failed(AXRead<El>.cannotComplete)), .hung)
        XCTAssertEqual(classify(.failed(AXRead<El>.apiDisabled)), .noAccess)
        XCTAssertEqual(classify(.value(El(role: .failed(-25201), subrole: .absent, frame: .value(field)))), .unknown, "an unreadable role")
        XCTAssertEqual(classify(.value(El(role: .value("AXTextField"), subrole: .failed(-25204), frame: .value(field)))), .hung)
        for bad in [CGRect(x: 0, y: 0, width: 0, height: 10), CGRect(x: CGFloat.nan, y: 0, width: 5, height: 5), CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 5)] {
            XCTAssertEqual(classify(.value(El(role: .value("AXSecureTextField"), subrole: .absent, frame: .value(bad)))), .noBounds)
        }
        XCTAssertEqual(classify(.value(El(role: .value("AXSecureTextField"), subrole: .absent, frame: .absent))), .noBounds)
    }

    func testAXReadSortsErrors() {
        if case .absent = AXRead<String>(code: -25212, nil) {} else { XCTFail("no value is absent") }
        if case .absent = AXRead<String>(code: -25205, nil) {} else { XCTFail("unsupported is absent") }
        if case .failed(-25204) = AXRead<String>(code: -25204, nil) {} else { XCTFail("cannot complete fails") }
        if case .failed = AXRead<String>(code: 0, nil) {} else { XCTFail("success without a value fails") }
        if case .value("x") = AXRead<String>(code: 0, "x") {} else { XCTFail("a value") }
    }

    final class Fake {
        var trusted = true
        var focus = FocusedField.none
        var scans: [Int32: FieldScan] = [:]
        var scanCalls = 0
        var t = 0.0
        var queued: [() -> Void] = []

        func guardFor() -> SecureFieldGuard {
            SecureFieldGuard(trusted: { self.trusted }, focused: { _ in self.focus },
                             scan: { self.scanCalls += 1; return self.scans[$0] ?? FieldScan() },
                             now: { self.t }, background: { self.queued.append($0) })
        }

        func runScans() {
            let q = queued
            queued = []
            q.forEach { $0() }
        }
    }

    func testWithoutAccessibilityNoFrameIsSent() {
        let f = Fake()
        f.trusted = false
        XCTAssertEqual(f.guardFor().verdict(.screen(front: 10)), .hold(.noAccessibility))
    }

    func testAFrontAppIsHeldUntilItsFirstScanAndThenMaskedWithIt() {
        let f = Fake()
        let other = CGRect(x: 10, y: 10, width: 100, height: 20)
        f.scans[10] = FieldScan(rects: [other])
        let g = f.guardFor()
        XCTAssertEqual(g.verdict(.screen(front: 10)), .hold(.scanFailed))
        f.runScans()
        XCTAssertEqual(g.verdict(.screen(front: 10)), .mask([other]))
        f.focus = .secure(field)
        XCTAssertEqual(g.verdict(.screen(front: 10)), .mask([field, other]))
    }

    func testAFailedScanHolds() {
        let f = Fake()
        f.scans[10] = FieldScan(failed: true)
        let g = f.guardFor()
        _ = g.verdict(.screen(front: 10))
        f.runScans()
        XCTAssertEqual(g.verdict(.screen(front: 10)), .hold(.scanFailed))
    }

    func testTheFocusedElementHoldsWhateverTheScanFound() {
        let f = Fake()
        let g = f.guardFor()
        _ = g.verdict(.screen(front: 10))
        f.runScans()
        f.focus = .unknown
        XCTAssertEqual(g.verdict(.screen(front: 10)), .hold(.focusUnknown))
        f.focus = .noBounds
        XCTAssertEqual(g.verdict(.screen(front: 10)), .hold(.focusUnknown))
        f.focus = .hung
        XCTAssertEqual(g.verdict(.app(10)), .hold(.appHung))
        f.focus = .noAccess
        XCTAssertEqual(g.verdict(.screen(front: 10)), .hold(.noAccessibility))
    }

    func testScansRefreshEveryHalfSecondOneAtATime() {
        let f = Fake()
        let g = f.guardFor()
        _ = g.verdict(.screen(front: 10))
        _ = g.verdict(.screen(front: 10))
        XCTAssertEqual(f.queued.count, 1, "one scan at a time")
        f.runScans()
        f.t = 0.3
        _ = g.verdict(.screen(front: 10))
        XCTAssertEqual(f.queued.count, 0)
        f.t = 0.5
        _ = g.verdict(.screen(front: 10))
        XCTAssertEqual(f.queued.count, 1)
        f.runScans()
        // another app in front starts again, held until its own scan
        XCTAssertEqual(g.verdict(.screen(front: 11)), .hold(.scanFailed))
    }

    func testNoFrontAppMasksOnlyTheFocusedField() {
        let f = Fake()
        f.focus = .secure(field)
        XCTAssertEqual(f.guardFor().verdict(.screen(front: nil)), .mask([field]))
    }

    func testAProbeThatHangsAnswersBusyInTime() {
        let one = OneAtATime<FocusedField>(label: "test")
        let gate = DispatchSemaphore(value: 0)
        let start = Date()
        XCTAssertEqual(one.run(limit: 0.1, busy: .hung) { gate.wait(); return .none }, .hung)
        XCTAssertLessThan(Date().timeIntervalSince(start), 0.25)
        let again = Date()
        XCTAssertEqual(one.run(limit: 0.1, busy: .hung) { .none }, .hung, "still running: answered at once")
        XCTAssertLessThan(Date().timeIntervalSince(again), 0.05)
        gate.signal()
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertEqual(one.run(limit: 0.1, busy: .hung) { .secure(CGRect(x: 1, y: 1, width: 2, height: 2)) }, .secure(CGRect(x: 1, y: 1, width: 2, height: 2)))
    }

    func testHoldsAreSaidOnceAndTheirEndToo() {
        var h = HoldState()
        XCTAssertEqual(h.hold(.focusUnknown, at: 5), .held(.focusUnknown, since: 5))
        XCTAssertNil(h.hold(.focusUnknown, at: 6))
        XCTAssertEqual(h.hold(.appHung, at: 7), .held(.appHung, since: 5), "since stays when the reason changes")
        XCTAssertEqual(h.sent(), .released)
        XCTAssertNil(h.sent())
        XCTAssertEqual(h.hold(.noWindow, at: 9), .held(.noWindow, since: 9))
    }
}
