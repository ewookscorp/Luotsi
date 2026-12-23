import Foundation
import AppKit
import ApplicationServices
import HeyAppuCore

/// One element of an app's live accessibility tree as the element table reads it: its attributes read in one call,
/// each element given a short time to answer so a slow app can't stall the walk.
final class LiveNode: ElementNode {
    let element: AXUIElement
    private let attrs: [String: AnyObject]

    static let names: [String] = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, "AXPlaceholderValue",
                                  kAXHelpAttribute, kAXIdentifierAttribute, kAXValueAttribute, kAXEnabledAttribute, kAXFocusedAttribute,
                                  kAXPositionAttribute, kAXSizeAttribute]

    init(_ element: AXUIElement) {
        self.element = element
        AXUIElementSetMessagingTimeout(element, 0.25)
        var values: CFArray?
        var out: [String: AnyObject] = [:]
        if AXUIElementCopyMultipleAttributeValues(element, LiveNode.names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &values) == .success,
           let list = values as? [AnyObject], list.count == LiveNode.names.count {
            for (i, name) in LiveNode.names.enumerated() where CFGetTypeID(list[i]) != AXValueGetTypeID() || AXValueGetType(list[i] as! AXValue) != .axError {
                out[name] = list[i]
            }
        }
        attrs = out
    }

    private func text(_ name: String) -> String { axString(attrs[name], limit: 2000) ?? "" }

    var role: String { text(kAXRoleAttribute) }
    var subrole: String { text(kAXSubroleAttribute) }
    var title: String { text(kAXTitleAttribute) }
    var label: String { text(kAXDescriptionAttribute) }
    var placeholder: String { text("AXPlaceholderValue") }
    var help: String { text(kAXHelpAttribute) }
    var ident: String { text(kAXIdentifierAttribute) }
    var value: String? {
        guard let v = attrs[kAXValueAttribute] else { return nil }
        if let s = axString(v, limit: 2000) { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return nil
    }
    var enabled: Bool { axBool(attrs[kAXEnabledAttribute]) ?? true }
    var focused: Bool { axBool(attrs[kAXFocusedAttribute]) ?? false }
    var frame: CGRect? {
        guard let p = axPoint(attrs[kAXPositionAttribute]), let s = axSize(attrs[kAXSizeAttribute]) else { return nil }
        return CGRect(origin: p, size: s)
    }
    var children: [LiveNode] {
        // nothing under a password field is ever read
        if SecureRules.isSecure(role: role, subrole: subrole) { return [] }
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &v) == .success, let list = v as? [AXUIElement] else { return [] }
        return list.prefix(500).map(LiveNode.init)
    }
    func same(as other: LiveNode) -> Bool { CFEqual(element, other.element) }

    func check(pid: pid_t) -> ElementCheck? {
        guard !role.isEmpty, let f = frame else { return nil }
        return ElementCheck(pid: pid, role: ElementWalk.role(role, subrole: subrole), name: [title, label, placeholder, ident].map { ElementWalk.lineForName($0) }.joined(separator: "\u{1F}"),
                            frame: f, enabled: enabled)
    }
}

extension ElementWalk {
    /// A name part as a table row holds it (one line, capped), so a re-read compares like for like.
    static func lineForName(_ s: String) -> String {
        String(s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ").prefix(textLimit))
    }
}

enum Tables {
    static let lock = NSLock()
    static var store = TableStore<LiveNode>()
    static var lastRows: [Int32: [ElementRow<LiveNode>]] = [:]

    /// The app's open menus, popovers, sheets and dialogs, found with a few reads and no walk: those hanging off the
    /// app (context and pop-up menus), dialog windows and what sits directly in a window, the open menu of the menu
    /// bar, and the container the focused element is in. Each with the dialog text it sits in.
    static func transient(app: LiveNode, windows: [LiveNode]) -> [(node: LiveNode, dialog: String)] {
        var out: [(node: LiveNode, dialog: String)] = []
        func add(_ n: LiveNode, dialog: String = "") {
            guard ElementWalk.layer(role: n.role, subrole: n.subrole) != nil, let f = n.frame, f.width > 1, f.height > 1 else { return }
            if out.contains(where: { $0.node.same(as: n) }) { return }
            out.append((n, dialog))
        }
        app.children.forEach { add($0) }
        for w in windows {
            add(w)
            let dialog = ElementWalk.layer(role: w.role, subrole: w.subrole).map { _ in ElementWalk.dialogText(w) } ?? ""
            w.children.forEach { add($0, dialog: dialog) }
        }
        if let bar = asAXElement(axAttr(app.element, kAXMenuBarAttribute)) {
            for item in LiveNode(bar).children where axBool(axAttr(item.element, kAXSelectedAttribute)) == true { item.children.forEach { add($0) } }
        }
        var p = asAXElement(axAttr(app.element, kAXFocusedUIElementAttribute))
        for _ in 0..<16 {
            guard let el = p else { break }
            let n = LiveNode(el)
            if ElementWalk.layer(role: n.role, subrole: n.subrole) != nil { add(n); break }
            if n.role == "AXApplication" || n.role == "AXWindow" { break }
            p = asAXElement(axAttr(el, kAXParentAttribute))
        }
        return out
    }
}

/// ha_elements {app: {pid, started_at?}, area: {x, y, width, height, pixels_wide, pixels_high}, frame_seq?}: the
/// app's element table for a frame showing `area` (global points, and the frame's size in pixels). Rows are in frame
/// pixels, open menus, popovers, sheets and dialogs first; password fields and what is under them are never listed.
/// `unchanged`: the same rows as this app's table before (they are still sent, and their ids still work).
func cmdHeyAppuElements(_ p: Params) throws -> Any {
    try requireAX()
    let stamp = try ProcessStamp.from(try p.dict("app"))
    guard let a = try p.dict("area") else { throw HelperError.invalid("'area' is required") }
    func num(_ k: String) throws -> Double {
        guard let n = (a[k] as? NSNumber)?.doubleValue, n.isFinite else { throw HelperError.invalid("area.\(k) is required") }
        return n
    }
    let area = FrameArea(x: try num("x"), y: try num("y"), width: try num("width"), height: try num("height"),
                         pixelsWide: Int(try num("pixels_wide")), pixelsHigh: Int(try num("pixels_high")))
    guard area.width > 0, area.height > 0, area.pixelsWide > 0, area.pixelsHigh > 0 else { throw HelperError.invalid("the area is empty") }
    Electron.enable(pid: stamp.pid)
    let app = LiveNode(AXUIElementCreateApplication(stamp.pid))
    let windows = axWindows(app.element).map(LiveNode.init)
    let end = ProcessInfo.processInfo.systemUptime + 1.5
    let t = ElementWalk.table(windows: windows, transient: Tables.transient(app: app, windows: windows), area: area,
                              late: { ProcessInfo.processInfo.systemUptime > end })
    guard stamp.alive else { throw HelperError("not_found", "the app quit while its table was read") }
    Tables.lock.lock()
    let unchanged = Tables.lastRows[stamp.pid].map { ElementWalk.same($0, t.rows) } ?? false
    Tables.lastRows = [stamp.pid: t.rows]
    let id = Tables.store.add(pid: stamp.pid, rows: t.rows)
    Tables.lock.unlock()
    var r: [String: Any] = ["id": id, "app": stamp.json, "rows": t.rows.map(\.json)]
    if let seq = try p.int("frame_seq") { r["frame_seq"] = seq }
    if t.truncated { r["truncated"] = true }
    if unchanged { r["unchanged"] = true }
    return r
}

/// A row of a table shown before, read again now: nil and why when it is no longer the element that was shown.
func recheckedRow(table: String, n: Int) -> (pid: pid_t, node: LiveNode, row: ElementRow<LiveNode>)? {
    Tables.lock.lock()
    defer { Tables.lock.unlock() }
    guard let found = Tables.store.row(table, n) else { return nil }
    return (found.pid, LiveNode(found.row.ref.element), found.row)
}
