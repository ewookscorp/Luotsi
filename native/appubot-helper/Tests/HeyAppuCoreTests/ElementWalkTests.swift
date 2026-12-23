import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HeyAppuCore

/// A tree of values standing in for an app's accessibility tree.
final class Node: ElementNode {
    let role: String
    let subrole: String
    let title: String
    let label: String
    let placeholder: String
    let help: String
    let ident: String
    let value: String?
    let enabled: Bool
    let focused: Bool
    let frame: CGRect?
    var children: [Node]

    init(_ role: String, _ title: String = "", subrole: String = "", label: String = "", value: String? = nil, enabled: Bool = true,
         help: String = "", ident: String = "", frame: CGRect? = CGRect(x: 10, y: 10, width: 80, height: 20), _ children: [Node] = []) {
        self.role = role
        self.subrole = subrole
        self.title = title
        self.label = label
        placeholder = ""
        self.help = help
        self.ident = ident
        self.value = value
        self.enabled = enabled
        focused = false
        self.frame = frame
        self.children = children
    }

    func same(as other: Node) -> Bool { self === other }
}

final class ElementWalkTests: XCTestCase {
    let area = FrameArea(x: 0, y: 0, width: 1000, height: 800, pixelsWide: 1000, pixelsHigh: 800)

    func at(_ x: Double, _ y: Double) -> CGRect { CGRect(x: x, y: y, width: 80, height: 20) }

    func testOpenContainersComeFirstAndAreMarked() {
        let archive = Node("AXButton", "Archive", frame: at(10, 10))
        let more = Node("AXButton", "More", frame: at(100, 10))
        let delete = Node("AXMenuItem", "Delete…", frame: at(100, 40))
        let menu = Node("AXMenu", frame: CGRect(x: 100, y: 30, width: 120, height: 60), [delete])
        let window = Node("AXWindow", "Inbox", frame: area.cgRect, [archive, more])
        let t = ElementWalk.table(windows: [window], transient: [(menu, "")], area: area)
        XCTAssertEqual(t.rows.map(\.title), ["Delete…", "Archive", "More"])
        XCTAssertEqual(t.rows.map(\.layer), ["menu", "window", "window"])
        XCTAssertEqual(t.rows.map(\.n), [1, 2, 3])
        XCTAssertEqual(t.rows[0].role, "menuitem")
        XCTAssertFalse(t.truncated)
    }

    func testAContainerInsideItsWindowIsListedOnceAsItsLayer() {
        let ok = Node("AXButton", "Send", frame: at(300, 300))
        let sheet = Node("AXSheet", "Send this?", frame: CGRect(x: 250, y: 250, width: 300, height: 150), [Node("AXStaticText", value: "It goes to 12 people.", frame: at(260, 260)), ok])
        let window = Node("AXWindow", "Mail", frame: area.cgRect, [Node("AXButton", "Compose", frame: at(10, 10)), sheet])
        let t = ElementWalk.table(windows: [window], transient: [(sheet, "")], area: area)
        XCTAssertEqual(t.rows.filter { $0.title == "Send" }.count, 1)
        let send = t.rows.first { $0.title == "Send" }!
        XCTAssertEqual(send.layer, "sheet")
        XCTAssertEqual(send.dialog, "Send this? It goes to 12 people.")
        XCTAssertEqual(t.rows.first?.title, "Send", "the sheet's controls first")
    }

    func testPasswordFieldsAndEverythingUnderThemAreNeverListed() {
        let secret = Node("AXTextField", subrole: "AXSecureTextField", value: "hunter2", frame: at(10, 100), [Node("AXStaticText", value: "hunter2", frame: at(10, 100))])
        let secret2 = Node("AXSecureTextField", value: "pin", frame: at(10, 140))
        let user = Node("AXTextField", label: "User", value: "sam", frame: at(10, 60))
        let window = Node("AXWindow", "Sign in", frame: area.cgRect, [user, secret, secret2])
        let t = ElementWalk.table(windows: [window], transient: [], area: area)
        XCTAssertEqual(t.rows.map(\.label), ["User"])
        XCTAssertFalse(t.rows.contains { $0.value.contains("hunter2") || $0.value == "pin" })
    }

    func testEnabledControlsThenDisabledThenTextInReadingOrder() {
        let window = Node("AXWindow", "W", frame: area.cgRect, [
            Node("AXStaticText", value: "Hello", frame: at(10, 10)),
            Node("AXButton", "Later", enabled: false, frame: at(10, 50)),
            Node("AXButton", "Right", frame: at(300, 100)),
            Node("AXButton", "Left", frame: at(10, 102)),
            Node("AXButton", "Top", frame: at(500, 20)),
        ])
        let t = ElementWalk.table(windows: [window], transient: [], area: area)
        XCTAssertEqual(t.rows.map { $0.title.isEmpty ? $0.value : $0.title }, ["Top", "Left", "Right", "Later", "Hello"])
        XCTAssertFalse(t.rows[3].enabled)
    }

    func testRowsOutsideTheFrameAreLeftOutAndBoxesAreFramePixels() {
        let half = FrameArea(x: 0, y: 0, width: 1000, height: 800, pixelsWide: 500, pixelsHigh: 400)
        let window = Node("AXWindow", "W", frame: area.cgRect, [Node("AXButton", "In", frame: at(100, 100)), Node("AXButton", "Out", frame: at(1200, 100))])
        let t = ElementWalk.table(windows: [window], transient: [], area: half)
        XCTAssertEqual(t.rows.map(\.title), ["In"])
        XCTAssertEqual(t.rows[0].box, Rect(x: 50, y: 50, w: 40, h: 10))
        XCTAssertEqual(t.rows[0].frame, at(100, 100))
    }

    func testAtMost150RowsAndTheCutIsSaid() {
        let kids = (0..<400).map { Node("AXButton", "B\($0)", frame: at(Double($0 % 10) * 90, Double($0 / 10) * 18)) }
        let t = ElementWalk.table(windows: [Node("AXWindow", "W", frame: area.cgRect, kids)], transient: [], area: area)
        XCTAssertEqual(t.rows.count, 150)
        XCTAssertTrue(t.truncated)
        XCTAssertEqual(t.rows.last?.n, 150)
    }

    func testValuesAndNamesAreCappedAndOnOneLine() {
        let long = String(repeating: "x", count: 500)
        let window = Node("AXWindow", "W", frame: area.cgRect, [Node("AXTextField", label: "Note\nfor you", value: long, frame: at(10, 10))])
        let row = ElementWalk.table(windows: [window], transient: [], area: area).rows[0]
        XCTAssertEqual(row.value.count, 120)
        XCTAssertEqual(row.label, "Note for you")
        XCTAssertEqual(row.role, "textfield")
    }

    func testAnUnnamedControlTakesItsNearestNamedAncestor() {
        let icon = Node("AXButton", frame: at(10, 10))
        let group = Node("AXGroup", "Formatting", frame: area.cgRect, [icon])
        let lonely = Node("AXButton", frame: at(10, 60))
        let window = Node("AXWindow", "Document 1", frame: area.cgRect, [group, lonely])
        let t = ElementWalk.table(windows: [window], transient: [], area: area)
        XCTAssertEqual(t.rows.count, 1, "a control with no name and no named ancestor isn't listed (the window's title is not passed on)")
        XCTAssertEqual(t.rows[0].ancestor, "Formatting")
    }

    func testRolesReadTheSameOnEverySystem() {
        XCTAssertEqual(ElementWalk.role("AXTextField", subrole: "AXSearchField"), "searchfield")
        XCTAssertEqual(ElementWalk.role("AXStaticText", subrole: ""), "text")
        XCTAssertEqual(ElementWalk.role("AXCheckBox", subrole: "AXSwitch"), "switch")
        XCTAssertEqual(ElementWalk.role("AXPopUpButton", subrole: ""), "popup")
        XCTAssertEqual(ElementWalk.role("AXButton", subrole: ""), "button")
        XCTAssertEqual(ElementWalk.layer(role: "AXWindow", subrole: "AXDialog"), "dialog")
        XCTAssertEqual(ElementWalk.layer(role: "AXGroup", subrole: "AXApplicationAlertDialog"), "alert")
        XCTAssertNil(ElementWalk.layer(role: "AXWindow", subrole: "AXStandardWindow"))
    }

    func testTheSameRowsReadAsUnchanged() {
        let make = { Node("AXWindow", "W", frame: self.area.cgRect, [Node("AXButton", "A", frame: self.at(10, 10)), Node("AXTextField", label: "Q", value: "x", frame: self.at(10, 40))]) }
        let a = ElementWalk.table(windows: [make()], transient: [], area: area).rows
        let b = ElementWalk.table(windows: [make()], transient: [], area: area).rows
        XCTAssertTrue(ElementWalk.same(a, b))
        let c = ElementWalk.table(windows: [Node("AXWindow", "W", frame: area.cgRect, [Node("AXButton", "A", frame: at(10, 10)), Node("AXTextField", label: "Q", value: "xy", frame: at(10, 40))])], transient: [], area: area).rows
        XCTAssertFalse(ElementWalk.same(a, c))
    }

    func testTheWalkStopsAtItsBudget() {
        let kids = (0..<50).map { Node("AXButton", "B\($0)", frame: at(10, Double($0) * 10)) }
        let t = ElementWalk.table(windows: [Node("AXWindow", "W", frame: area.cgRect, kids)], transient: [], area: area, maxNodes: 10)
        XCTAssertTrue(t.truncated)
        XCTAssertLessThan(t.rows.count, 10)
    }

    func testAnElementIsReCheckedBeforeActing() {
        let then = ElementCheck(pid: 7, role: "button", name: "Send", frame: CGRect(x: 10, y: 10, width: 80, height: 20), enabled: true)
        XCTAssertNil(then.changed(then))
        var moved = then
        moved.frame.origin.x += 0.9
        XCTAssertNil(then.changed(moved), "rounding")
        moved.frame.origin.x += 0.5
        XCTAssertEqual(then.changed(moved), "it moved")
        var renamed = then
        renamed.name = "Delete"
        XCTAssertEqual(then.changed(renamed), "its name changed")
        var other = then
        other.pid = 8
        XCTAssertEqual(then.changed(other), "it is in another app")
        var role = then
        role.role = "link"
        XCTAssertEqual(then.changed(role), "its role changed")
        XCTAssertEqual(then.changed(nil), "it is gone")
    }

    func testTheLastEightTablesAreKept() {
        var store = TableStore<Int>()
        let row = ElementRow(n: 1, role: "button", title: "A", label: "", placeholder: "", help: "", ident: "", value: "", enabled: true, focused: false,
                             ancestor: "", dialog: "", layer: "window", frame: at(0, 0), box: Rect(x: 0, y: 0, w: 1, h: 1), actionable: true, ref: 0)
        let ids = (0..<10).map { _ in store.add(pid: 7, rows: [row]) }
        XCTAssertNil(store.row(ids[0], 1))
        XCTAssertNil(store.row(ids[1], 1))
        XCTAssertEqual(store.row(ids[2], 1)?.pid, 7)
        XCTAssertNil(store.row(ids[9], 2))
        XCTAssertEqual(store.latest, ids[9])
        XCTAssertEqual(Set(ids).count, 10, "ids are never reused")
    }
}

extension FrameArea {
    var cgRect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}
