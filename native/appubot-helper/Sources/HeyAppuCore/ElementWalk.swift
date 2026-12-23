import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A node of an app's accessibility tree as the element table reads it: the live tree in the helper, a small tree
/// of values in tests.
public protocol ElementNode {
    var role: String { get }
    var subrole: String { get }
    var title: String { get }
    /// the description (AXDescription)
    var label: String { get }
    var placeholder: String { get }
    var help: String { get }
    var ident: String { get }
    var value: String? { get }
    var enabled: Bool { get }
    var focused: Bool { get }
    /// global points; nil when it has none (off screen, a closed menu)
    var frame: CGRect? { get }
    var children: [Self] { get }
    func same(as other: Self) -> Bool
}

/// One row of a table as the session gets it, and what the helper keeps of it to check before acting.
public struct ElementRow<Ref> {
    public var n: Int
    public var role: String
    public var title: String
    public var label: String
    public var placeholder: String
    public var help: String
    public var ident: String
    public var value: String
    public var enabled: Bool
    public var focused: Bool
    public var ancestor: String
    public var dialog: String
    public var layer: String
    /// global points
    public var frame: CGRect
    /// frame pixels of the frame the table was read for
    public var box: Rect
    public var actionable: Bool
    public var ref: Ref

    /// What it is called, without its value: typing into a field doesn't make the field another element.
    public var name: String { [title, label, placeholder, ident].joined(separator: "\u{1F}") }

    public var json: [String: Any] {
        var o: [String: Any] = ["n": n, "role": role, "enabled": enabled, "layer": layer, "x": box.x, "y": box.y, "w": box.w, "h": box.h]
        for (k, v) in [("title", title), ("label", label), ("placeholder", placeholder), ("help", help), ("ident", ident), ("value", value),
                       ("ancestor", ancestor), ("dialog", dialog)] where !v.isEmpty { o[k] = v }
        if focused { o["focused"] = true }
        return o
    }

    /// Same row as shown: the parts the session sees.
    func shownSame(_ o: ElementRow<Ref>) -> Bool {
        role == o.role && name == o.name && value == o.value && enabled == o.enabled && focused == o.focused && layer == o.layer
            && dialog == o.dialog && ancestor == o.ancestor && box == o.box
    }
}

public enum ElementWalk {
    public static let rowLimit = 150
    public static let textLimit = 120
    public static let dialogLimit = 300

    static let textRoles: Set<String> = ["AXTextField", "AXTextArea", "AXSearchField", "AXComboBox"]
    static let pressRoles: Set<String> = [
        "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem", "AXMenuBarItem", "AXLink",
        "AXDisclosureTriangle", "AXTab", "AXSlider", "AXIncrementor", "AXColorWell", "AXSegmentedControl", "AXCell", "AXRow",
    ]
    static let listed: Set<String> = textRoles.union(pressRoles).union(["AXStaticText", "AXImage", "AXHeading"])

    /// The role as the session reads it, the same words on every system: `button`, `textfield`, `searchfield`, `text`…
    public static func role(_ role: String, subrole: String) -> String {
        if role == "AXTextField" && subrole == "AXSearchField" { return "searchfield" }
        if role == "AXCheckBox" && subrole == "AXSwitch" { return "switch" }
        switch role {
        case "AXStaticText": return "text"
        case "AXRadioButton": return "radio"
        case "AXPopUpButton": return "popup"
        case "AXDisclosureTriangle": return "disclosure"
        case "AXMenuBarItem": return "menubaritem"
        default:
            let bare = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
            return String(bare.lowercased().prefix(48))
        }
    }

    /// An open menu, popover, sheet, dialog or alert: on top of the app for a moment, so it is listed first and marked.
    public static func layer(role: String, subrole: String) -> String? {
        switch role {
        case "AXMenu": return "menu"
        case "AXPopover": return "popover"
        case "AXSheet": return "sheet"
        case "AXDialog": return "dialog"
        default:
            switch subrole {
            case "AXDialog", "AXSystemDialog", "AXApplicationDialog": return "dialog"
            case "AXApplicationAlertDialog", "AXAlert": return "alert"
            default: return nil
            }
        }
    }

    static func isDialog(role: String, subrole: String) -> Bool {
        let l = layer(role: role, subrole: subrole)
        return l == "sheet" || l == "dialog" || l == "alert"
    }

    static func line(_ s: String, _ limit: Int) -> String {
        let one = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
        return String(one.prefix(limit))
    }

    /// A dialog's title and the text in it, on one line: static texts from a bounded walk, never under a password field.
    public static func dialogText<N: ElementNode>(_ d: N, maxNodes: Int = 80) -> String {
        var parts = [d.title.isEmpty ? d.label : d.title]
        var stack = Array(d.children.reversed())
        var seen = 0
        while let n = stack.popLast(), seen < maxNodes {
            seen += 1
            if SecureRules.isSecure(role: n.role, subrole: n.subrole) { continue }
            if n.role == "AXStaticText", let v = n.value, !v.isEmpty { parts.append(v) }
            stack.append(contentsOf: n.children.reversed())
        }
        var met = Set<String>()
        let unique = parts.map { line($0, dialogLimit) }.filter { !$0.isEmpty && met.insert($0).inserted }
        return String(unique.joined(separator: " ").prefix(dialogLimit))
    }

    /// The rows of one app's table for a frame showing `area`.
    ///
    /// `transient` are the app's open menus, popovers, sheets and dialogs (with the dialog text each sits in), walked
    /// first so no cap cuts them for what is behind; `windows` are walked after, skipping those containers. Password
    /// fields and everything under them are never listed. Rows outside the frame are left out. Rows are ordered:
    /// open containers first, then within each, enabled controls, disabled ones, then text and pictures, each in
    /// reading order; at most `limit`, numbered from 1.
    public static func table<N: ElementNode>(windows: [N], transient: [(node: N, dialog: String)], area: FrameArea,
                                             limit: Int = rowLimit, maxNodes: Int = 4000, late: () -> Bool = { false })
        -> (rows: [ElementRow<N>], truncated: Bool)
    {
        var found: [ElementRow<N>] = []
        var stack: [(node: N, ancestor: String, dialog: String, layer: String?, root: Bool)] = windows.reversed().map { ($0, "", "", nil, false) }
        stack += transient.reversed().map { ($0.node, "", $0.dialog, layer(role: $0.node.role, subrole: $0.node.subrole), true) }
        var seen = 0
        var cut = false
        let gather = limit * 3
        while let (n, ancestor, dialog, inherited, root) = stack.popLast() {
            guard seen < maxNodes, found.count < gather, !late() else { cut = true; break }
            seen += 1
            if !root, transient.contains(where: { $0.node.same(as: n) }) { continue }
            let r = n.role, sub = n.subrole
            if SecureRules.isSecure(role: r, subrole: sub) { continue }
            let layerName = layer(role: r, subrole: sub) ?? inherited
            let title = line(n.title, textLimit), label = line(n.label, textLimit)
            if listed.contains(r), let f = n.frame, f.width > 1, f.height > 1, let box = area.pixels(of: f) {
                let placeholder = line(n.placeholder, textLimit), help = line(n.help, textLimit), ident = line(n.ident, textLimit)
                let value = r == "AXStaticText" || textRoles.contains(r) || r == "AXSlider" || r == "AXCheckBox" || r == "AXRadioButton"
                    || r == "AXPopUpButton" || r == "AXComboBox" ? line(n.value ?? "", textLimit) : ""
                let named = !(title.isEmpty && label.isEmpty && placeholder.isEmpty && ident.isEmpty && value.isEmpty)
                let pressable = pressRoles.contains(r) || textRoles.contains(r)
                if named || (pressable && !(help.isEmpty && ancestor.isEmpty)) {
                    let unnamed = title.isEmpty && label.isEmpty && placeholder.isEmpty && help.isEmpty && ident.isEmpty
                    found.append(ElementRow(n: 0, role: role(r, subrole: sub), title: title, label: label, placeholder: placeholder,
                                            help: help, ident: ident, value: value, enabled: n.enabled, focused: n.focused,
                                            ancestor: unnamed ? ancestor : "", dialog: dialog, layer: layerName ?? "window",
                                            frame: f, box: box, actionable: pressable, ref: n))
                }
            }
            if !textRoles.contains(r) {
                let own = title.isEmpty ? label : title
                let childAncestor = r == "AXWindow" ? "" : (own.isEmpty ? ancestor : own)
                let childDialog = isDialog(role: r, subrole: sub) ? dialogText(n) : dialog
                stack.append(contentsOf: n.children.reversed().map { ($0, childAncestor, childDialog, layerName, false) })
            }
        }
        let (rows, capped) = numbered(found, limit: limit)
        return (rows, cut || capped)
    }

    /// The order and numbers of a table's rows.
    public static func numbered<R>(_ rows: [ElementRow<R>], limit: Int = rowLimit) -> ([ElementRow<R>], Bool) {
        func group(_ e: ElementRow<R>) -> Int { (e.layer == "window" ? 3 : 0) + (e.actionable ? (e.enabled ? 0 : 1) : 2) }
        let sorted = rows.enumerated().sorted { a, b in
            (group(a.element), a.element.box.y / 8, a.element.box.x, a.offset) < (group(b.element), b.element.box.y / 8, b.element.box.x, b.offset)
        }.map(\.element)
        var out = Array(sorted.prefix(max(0, limit)))
        for i in out.indices { out[i].n = i + 1 }
        return (out, rows.count > out.count)
    }

    /// The same rows as the table before: the session may say "unchanged" instead of sending them again.
    public static func same<R>(_ a: [ElementRow<R>], _ b: [ElementRow<R>]) -> Bool {
        a.count == b.count && zip(a, b).allSatisfy { $0.shownSame($1) }
    }
}

/// What a row was when it was shown, and the check right before acting on it.
public struct ElementCheck: Equatable, Sendable {
    public var pid: Int32
    public var role: String
    public var name: String
    /// global points
    public var frame: CGRect
    public var enabled: Bool

    public init(pid: Int32, role: String, name: String, frame: CGRect, enabled: Bool) {
        self.pid = pid
        self.role = role
        self.name = name
        self.frame = frame
        self.enabled = enabled
    }

    /// Frames may differ this much (points) from rounding alone.
    public static let tolerance = 1.0

    /// Nil when `now` is still the element that was shown; otherwise why it isn't.
    public func changed(_ now: ElementCheck?) -> String? {
        guard let now else { return "it is gone" }
        if now.pid != pid { return "it is in another app" }
        if now.role != role { return "its role changed" }
        if now.name != name { return "its name changed" }
        let a = [frame.minX, frame.minY, frame.width, frame.height], b = [now.frame.minX, now.frame.minY, now.frame.width, now.frame.height]
        for i in 0..<4 where abs(Double(a[i] - b[i])) > Self.tolerance { return "it moved" }
        return nil
    }
}

/// The last few tables, so a line written against a table shown a moment ago still finds its row (then re-checked).
public struct TableStore<Ref> {
    public let capacity: Int
    private var order: [String] = []
    private var tables: [String: (pid: Int32, rows: [ElementRow<Ref>])] = [:]
    private var counter = 0

    public init(capacity: Int = 8) { self.capacity = capacity }

    public mutating func add(pid: Int32, rows: [ElementRow<Ref>]) -> String {
        counter += 1
        let id = "t\(counter)"
        tables[id] = (pid, rows)
        order.append(id)
        while order.count > capacity { tables[order.removeFirst()] = nil }
        return id
    }

    public func rows(_ id: String) -> [ElementRow<Ref>]? { tables[id]?.rows }

    public func row(_ id: String, _ n: Int) -> (pid: Int32, row: ElementRow<Ref>)? {
        guard let t = tables[id], let r = t.rows.first(where: { $0.n == n }) else { return nil }
        return (t.pid, r)
    }

    public var latest: String? { order.last }

    public mutating func clear() {
        order.removeAll()
        tables.removeAll()
    }
}
