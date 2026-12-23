import Foundation
import AppKit
import ApplicationServices
import HeyAppuCore

/// Sends Hey Appu's lines, already gated by the app, one at a time. Each line carries the stop generation it was made
/// in: one made before the last stop is never sent. A line that can't go the way its mode allows is refused with a
/// reason and nothing is sent, so the planner can hear why.
///
/// - Background: inside the target app, the person's pointer and keyboard stay theirs. Element lines act through
///   accessibility; pointer lines are events posted to the app's own window; text is written into the focused field
///   through accessibility and read back (keys posted to the app where a field takes no such write); a select-all is
///   checked in the field, and the text right after it replaces the whole field in place, refused if anything moved.
/// - Drive: the real pointer and keyboard. In Private mode a click lands only where the shared app's window is the
///   front-most window at that point, and keys go to the shared app's process alone, only while it is in front:
///   checked before every key and every piece of typed text.
/// - `ax_only` (typing the gate let through on its fast path): accessibility or nothing, never a click or keys.
final class HeyAppuSender: @unchecked Sendable {
    static let shared = HeyAppuSender()

    /// the last checked select-all, good for the next line only
    private var selected: (all: SelectedAll, element: AXUIElement)?

    func forget() { selected = nil }

    struct Refused: Error {
        let reason: String
        let detail: String
    }

    func send(_ p: Params) throws -> [String: Any] {
        let selection = selected
        selected = nil
        let gen = try p.int("gen") ?? 0
        guard !Generation.stale(gen) else { throw Refused(reason: "stopped", detail: "a stop came after this line was made") }
        try Interrupt.check()
        let mode = try p.string("mode") ?? "background"
        guard mode == "background" || mode == "drive" else { throw Refused(reason: "unsupported", detail: "\(mode) sends nothing") }
        guard let line = try p.dict("line"), let verb = line["verb"] as? String else { throw HelperError.invalid("'line' with its 'verb' is required") }
        let lp = Params(line)
        var app: ProcessStamp?
        if p.has("app") {
            guard let found = try? ProcessStamp.from(try p.dict("app")) else { throw Refused(reason: "no-target", detail: "the app quit") }
            app = found
        }
        let isPrivate = try p.bool("private") ?? false
        if isPrivate && app == nil { throw Refused(reason: "no-target", detail: "Private mode has no app") }
        let axOnly = try p.bool("ax_only") ?? false
        let drive = mode == "drive"

        switch verb {
        case "elPress", "elFocus", "elType":
            return try element(verb, lp, p, app: app, drive: drive, axOnly: axOnly, selection: selection)
        case "type":
            let text = try lp.reqString("text")
            if let selection { return try replace(selection, text: text, app: app) }
            return try type(text, app: app, drive: drive, isPrivate: isPrivate, axOnly: axOnly)
        case "press":
            guard let keys = try lp.stringList("keys"), !keys.isEmpty else { throw HelperError.invalid("press needs its keys") }
            return try press(keys, app: app, drive: drive, isPrivate: isPrivate)
        case "click", "double", "move", "drag", "scroll":
            guard !axOnly else { throw Refused(reason: "unsupported", detail: "accessibility only: no pointer") }
            return try pointer(verb, lp, app: app, drive: drive, isPrivate: isPrivate)
        case "hold", "release":
            return try holdOrRelease(verb, lp, app: app, drive: drive, isPrivate: isPrivate)
        default:
            throw Refused(reason: "unsupported", detail: "the helper doesn't send '\(verb)' lines")
        }
    }

    // MARK: - pointer

    private func at(_ lp: Params, _ key: String = "at") throws -> CGPoint {
        guard let pt = try lp.point(key), pt.x.isFinite, pt.y.isFinite else { throw HelperError.invalid("'\(key)' (screen points) is required") }
        return pt
    }

    /// The app's window under a point: its front-most window there (any of its own layers), for posted events.
    private func window(of pid: pid_t, at pt: CGPoint) -> WinInfo? {
        windowList(onScreenOnly: true).first { $0.pid == pid && $0.alpha > 0 && $0.bounds.contains(pt) }
    }

    /// Private Drive: a real event at `pt` must land on the shared app's window, front-most there.
    private func onShared(_ pt: CGPoint, _ app: ProcessStamp) throws {
        guard app.alive else { throw Refused(reason: "no-target", detail: "the shared app quit") }
        let r = PrivateRegion.refuses(pt, pid: app.pid, stack: screenWindows())
        if r.refused { throw Refused(reason: "off-target", detail: r.blocker == nil ? "that point is not on the app's window" : "another window is in the way") }
    }

    private func pointer(_ verb: String, _ lp: Params, app: ProcessStamp?, drive: Bool, isPrivate: Bool) throws -> [String: Any] {
        let button = try lp.string("button") ?? "left"
        if drive {
            var points = [CGPoint]()
            if verb == "drag" { points = [try at(lp, "from"), try at(lp, "to")] } else { points = [try at(lp)] }
            if isPrivate, let app, verb != "move" { for pt in points { try onShared(pt, app) } }
            let t = nowMs()
            switch verb {
            case "click", "double":
                let given = try lp.int("count") ?? 1
                let count = verb == "double" ? 2 : given
                _ = try cmdClick(Params(["x": points[0].x, "y": points[0].y, "button": button, "count": count]))
            case "move":
                _ = try cmdMouseMove(Params(["x": points[0].x, "y": points[0].y]))
            case "drag":
                _ = try cmdDrag(Params(["from": ["x": points[0].x, "y": points[0].y], "to": ["x": points[1].x, "y": points[1].y], "button": button]))
            default:
                let dx = try lp.double("dx") ?? 0, dy = try lp.double("dy") ?? 0
                _ = try cmdScroll(Params(["x": points[0].x, "y": points[0].y, "dx": dx, "dy": dy, "lines": true, "clicks": true]))
            }
            return ["route": "real", "at": t]
        }
        guard let app else { throw Refused(reason: "no-target", detail: "no app to send it to") }
        switch verb {
        case "move":
            return ["route": "none", "at": nowMs()]
        case "drag":
            throw Refused(reason: "unsupported", detail: "a drag needs Drive")
        default:
            let pt = try at(lp)
            guard let win = window(of: app.pid, at: pt) else { throw Refused(reason: "off-target", detail: "the app has no window at that point") }
            let t = nowMs()
            let r: [String: Any]
            if verb == "scroll" {
                let dx = try lp.double("dx") ?? 0, dy = try lp.double("dy") ?? 0
                let route = ProcessInput.canAim ? "wheel" : "scroll_bar"
                r = try asSent(cmdWindowScroll(Params(["pid": Int(app.pid), "window_id": Int(win.id), "x": pt.x, "y": pt.y,
                                                       "dx": dx, "dy": dy, "route": route, "clicks": true])))
            } else {
                let given = try lp.int("count") ?? 1
                let count = verb == "double" ? 2 : given
                r = try asSent(cmdWindowClick(Params(["pid": Int(app.pid), "window_id": Int(win.id), "x": pt.x, "y": pt.y, "button": button, "count": count])))
            }
            let route = r["route"] as? String
            return ["route": route == "process_events" ? "posted" : "ax", "at": t]
        }
    }

    /// An answer of the window commands as this line's: their `unsupported` means nothing was sent.
    private func asSent(_ f: @autoclosure () throws -> Any) throws -> [String: Any] {
        do {
            return (try f() as? [String: Any]) ?? [:]
        } catch let e as HelperError where e.code == "unsupported" {
            throw Refused(reason: "unsupported", detail: e.message)
        } catch let e as HelperError where e.code == "not_found" {
            throw Refused(reason: "not-found", detail: e.message)
        }
    }

    // MARK: - keys

    /// A chord's key code and flags: modifiers first, then one key; a letter or a sign goes through the person's layout.
    func chord(_ keys: [String]) throws -> (code: CGKeyCode, flags: CGEventFlags) {
        var flags = try parseModifiers(Array(keys.dropLast()))
        let key = keys[keys.count - 1]
        if key.count == 1, let s = KeyLayout.shared.stroke(for: key), !(key.first?.isWhitespace ?? false) {
            if s.shift { flags.insert(.maskShift) }
            if s.option { flags.insert(.maskAlternate) }
            if let ch = key.first, ch.isLetter, key != key.lowercased() { flags.insert(.maskShift) }
            return (s.code, flags)
        }
        guard let rk = resolveKey(key) else { throw Refused(reason: "unsupported", detail: "no key '\(key)'") }
        flags.formUnion(rk.extraFlags)
        return (rk.code, flags)
    }

    /// The app's focused window, made its key window if it isn't (an app only takes posted keys in its key window).
    private func keyWindow(_ pid: pid_t) -> CGWindowID? {
        let ax = AXUIElementCreateApplication(pid)
        guard let w = asAXElement(axAttr(ax, kAXFocusedWindowAttribute)) ?? axWindows(ax).first, let id = axWindowID(w) else { return nil }
        if !windowIsFront(pid: pid, windowID: id) {
            ProcessInput.setKey(true, pid: pid, window: id)
            sleepMs(8)
        }
        return id
    }

    /// Private Drive: the shared app must be in front (a click may still be bringing it there: up to half a second, before
    /// anything is sent) and alive.
    private func sharedInFront(_ app: ProcessStamp, wait: Bool) throws {
        let deadline = Date().addingTimeInterval(wait ? 0.5 : 0)
        while true {
            guard app.alive else { throw Refused(reason: "no-target", detail: "the shared app quit") }
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.pid { return }
            if Date() >= deadline { throw Refused(reason: "off-target", detail: "the shared app is not in front: keys would reach another app") }
            usleep(20_000)
        }
    }

    private func press(_ keys: [String], app: ProcessStamp?, drive: Bool, isPrivate: Bool) throws -> [String: Any] {
        let (code, flags) = try chord(keys)
        if !drive, flags == .maskCommand, code == (KeyLayout.shared.stroke(for: "a")?.code ?? 0), let app {
            return try selectAll(app)
        }
        if drive {
            var to: pid_t?
            if isPrivate, let app {
                try sharedInFront(app, wait: true)
                to = app.pid
            }
            let t = nowMs()
            try pressKey(code, flags: flags, holdMs: 12, to: to)
            return ["route": "real", "at": t]
        }
        guard let app else { throw Refused(reason: "no-target", detail: "no app to send it to") }
        if flags.isEmpty, code == 0x24 || code == 0x4C, let el = asAXElement(axAttr(AXUIElementCreateApplication(app.pid), kAXFocusedUIElementAttribute)),
           axActions(el).contains(kAXConfirmAction), AXUIElementPerformAction(el, kAXConfirmAction as CFString) == .success {
            return ["route": "ax", "at": nowMs()]
        }
        guard keyWindow(app.pid) != nil else { throw Refused(reason: "background-focus", detail: "the app has no window to take keys") }
        let t = nowMs()
        try pressKey(code, flags: flags, holdMs: 12, to: app.pid)
        return ["route": "posted", "at": t]
    }

    private func holdOrRelease(_ verb: String, _ lp: Params, app: ProcessStamp?, drive: Bool, isPrivate: Bool) throws -> [String: Any] {
        let key = try lp.reqString("key")
        let t = nowMs()
        if key == "all" {
            releaseInput()
            return ["route": drive ? "real" : "posted", "at": t]
        }
        if key == "mouse" {
            guard drive else { throw Refused(reason: "unsupported", detail: "holding the mouse needs Drive") }
            let button = try lp.string("button") ?? "left"
            if verb == "hold" {
                if isPrivate, let app { try onShared(currentCursor(), app) }
                _ = try cmdMouseDown(Params(["button": button]))
            } else {
                _ = try cmdMouseUp(Params(["button": button]))
            }
            return ["route": "real", "at": t]
        }
        let (code, flags) = try chord([key])
        var to: pid_t?
        if drive {
            if isPrivate, let app {
                if verb == "hold" { try sharedInFront(app, wait: true) }
                to = app.pid
            }
        } else {
            guard let app else { throw Refused(reason: "no-target", detail: "no app to send it to") }
            if verb == "hold" { guard keyWindow(app.pid) != nil else { throw Refused(reason: "background-focus", detail: "the app has no window to take keys") } }
            to = app.pid
        }
        try postKey(code, down: verb == "hold", flags: verb == "hold" ? flags : [], to: to)
        return ["route": drive ? "real" : "posted", "at": t]
    }

    // MARK: - text

    private func focusedField(_ pid: pid_t) -> AXUIElement? {
        let ax = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(ax, 0.5)
        return asAXElement(axAttr(ax, kAXFocusedUIElementAttribute))
    }

    private func isTextField(_ el: AXUIElement) -> Bool {
        let role = axString(axAttr(el, kAXRoleAttribute)) ?? "", sub = axString(axAttr(el, kAXSubroleAttribute)) ?? ""
        return textEntryRoles.contains(role) && !SecureRules.isSecure(role: role, subrole: sub)
    }

    private func type(_ text: String, app: ProcessStamp?, drive: Bool, isPrivate: Bool, axOnly: Bool) throws -> [String: Any] {
        let pieces = TextInput.chunks(text)
        if drive && !axOnly {
            var to: pid_t?
            if isPrivate, let app {
                try sharedInFront(app, wait: true)
                to = app.pid
            }
            let t = nowMs()
            var sent = 0
            for (i, piece) in pieces.enumerated() {
                do { try Interrupt.check() } catch { throw HelperError("interrupted", "stopped: typed \(sent) of \(text.count) characters") }
                if let app, isPrivate, i > 0 { try sharedInFront(app, wait: false) }
                try typePiece(piece, to: to)
                sent += piece.count
            }
            return ["route": "real", "at": t]
        }
        guard let app else { throw Refused(reason: "no-target", detail: "no app to type into") }
        let t = nowMs()
        if let field = focusedField(app.pid), axPid(field) == app.pid, isTextField(field) || !axOnly, let done = writeText(text, into: field) {
            if done.verified || !axOnly { return ["route": "ax", "at": t, "verified": done.verified] }
        }
        if axOnly { throw Refused(reason: "background-focus", detail: "the field takes no text through accessibility; nothing was typed") }
        guard keyWindow(app.pid) != nil else { throw Refused(reason: "background-focus", detail: "the app has no window to take keys") }
        var sent = 0
        for piece in pieces {
            do { try Interrupt.check() } catch { throw HelperError("interrupted", "stopped: typed \(sent) of \(text.count) characters") }
            try typePiece(piece, to: app.pid)
            sent += piece.count
        }
        return ["route": "posted", "at": t]
    }

    /// One piece of text as key events: Return and Tab as their keys, everything else as the characters themselves
    /// (whatever the layout).
    private func typePiece(_ piece: String, to pid: pid_t?) throws {
        for ch in piece {
            if ch == "\n" || ch == "\r\n" || ch == "\r" { try pressKey(0x24, flags: [], holdMs: 5, to: pid) }
            else if ch == "\t" { try pressKey(0x30, flags: [], holdMs: 5, to: pid) }
            else { try postUnicode(Array(String(ch).utf16), to: pid) }
            sleepMs(2)
        }
    }

    private func range(_ el: AXUIElement) -> (location: Int, length: Int)? {
        guard let v = axValueStruct(axAttr(el, kAXSelectedTextRangeAttribute)), AXValueGetType(v) == .cfRange else { return nil }
        var r = CFRange(location: 0, length: 0)
        return AXValueGetValue(v, .cfRange, &r) ? (r.location, r.length) : nil
    }

    /// Cmd+A in the background: the whole text of the focused field selected through accessibility and read back.
    private func selectAll(_ app: ProcessStamp) throws -> [String: Any] {
        guard let field = focusedField(app.pid), axPid(field) == app.pid, isTextField(field),
              axBool(axAttr(field, kAXEnabledAttribute)) != false, let value = axAttr(field, kAXValueAttribute) as? String else {
            throw Refused(reason: "background-focus", detail: "no text field has the focus to select in")
        }
        var all = CFRange(location: 0, length: value.utf16.count)
        guard axSettable(field, kAXSelectedTextRangeAttribute), let v = AXValueCreate(.cfRange, &all),
              AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, v) == .success,
              let now = range(field), now.location == 0, now.length == all.length else {
            throw Refused(reason: "changed", detail: "the selection could not be checked in the field")
        }
        selected = (SelectedAll(pid: app.pid, started: app.started, field: Int(CFHash(field)), value: value), field)
        return ["route": "ax", "at": nowMs()]
    }

    /// The text after a checked select-all: the whole field replaced in place, refused if anything changed in between,
    /// and read back. A write that can't be read back is never tried again as an addition.
    private func replace(_ s: (all: SelectedAll, element: AXUIElement), text: String, app: ProcessStamp?) throws -> [String: Any] {
        guard let app else { throw Refused(reason: "changed", detail: "no app") }
        let field = focusedField(app.pid)
        let now = SelectedAll.Now(pid: app.pid, started: ProcessStamp.of(app.pid)?.started, field: field.map { CFEqual($0, s.element) ? s.all.field : Int(CFHash($0)) },
                                  value: axAttr(s.element, kAXValueAttribute) as? String, selection: range(s.element))
        if let why = s.all.refusal(now) { throw Refused(reason: "changed", detail: why) }
        let t = nowMs()
        let expected = TextInput.normalized(text)
        guard let attribute = [kAXSelectedTextAttribute, kAXValueAttribute].first(where: { axSettable(s.element, $0) }),
              AXUIElementSetAttributeValue(s.element, attribute as CFString, text as CFString) == .success else {
            throw Refused(reason: "changed", detail: "the field took no text")
        }
        for _ in 0..<20 {
            if let v = axAttr(s.element, kAXValueAttribute) as? String, TextInput.normalized(v) == expected { return ["route": "ax", "at": t, "verified": true] }
            sleepMs(10)
        }
        throw HelperError("uncertain", "the field's text could not be read back after the replace; look before typing again")
    }

    // MARK: - element lines

    private func element(_ verb: String, _ lp: Params, _ p: Params, app: ProcessStamp?, drive: Bool, axOnly: Bool,
                         selection: (all: SelectedAll, element: AXUIElement)?) throws -> [String: Any] {
        guard let el = try p.dict("element"), let table = el["table"] as? String, let n = (el["n"] as? NSNumber)?.intValue else {
            throw HelperError.invalid("an element line needs its 'element' {table, n}")
        }
        guard let found = recheckedRow(table: table, n: n) else { throw Refused(reason: "stale-element", detail: "that table is gone") }
        guard let app, found.pid == app.pid, app.alive else { throw Refused(reason: "off-target", detail: "the element is not in the target app") }
        let then = ElementCheck(pid: found.pid, role: found.row.role, name: found.row.name, frame: found.row.frame, enabled: found.row.enabled)
        if let why = then.changed(found.node.check(pid: found.pid)) { throw Refused(reason: "stale-element", detail: why) }
        let node = found.node
        if verb != "elFocus", !node.enabled { throw Refused(reason: "disabled", detail: "it is disabled") }
        let t = nowMs()
        let isText = textEntryRoles.contains(node.role)
        func focus() -> Bool {
            axSettable(node.element, kAXFocusedAttribute) && AXUIElementSetAttributeValue(node.element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success
        }
        func clickCentre() throws -> [String: Any] {
            guard !axOnly else { throw Refused(reason: "background-focus", detail: "accessibility only, and it took no focus") }
            guard let f = node.frame else { throw Refused(reason: "stale-element", detail: "it has no place") }
            return try pointer("click", Params(["at": ["x": f.midX, "y": f.midY], "button": "left", "count": 1]), app: app, drive: drive,
                               isPrivate: try p.bool("private") ?? false)
        }
        switch verb {
        case "elFocus":
            if focus() { return ["route": "ax", "at": t] }
            return try clickCentre()
        case "elPress":
            if isText { if focus() { return ["route": "ax", "at": t] } }
            else if axActions(node.element).contains(kAXPressAction) {
                let err = AXUIElementPerformAction(node.element, kAXPressAction as CFString)
                if err == .success { return ["route": "ax", "at": t] }
                if err == .cannotComplete { throw HelperError("uncertain", "the app did not answer in time: it may or may not have taken the press") }
            }
            return try clickCentre()
        default:
            let text = try lp.reqString("text")
            if let selection, CFEqual(selection.element, node.element) { return try replace(selection, text: text, app: app) }
            if !focus() { _ = try clickCentre() }
            if let done = writeText(text, into: node.element), done.verified || !axOnly {
                return ["route": "ax", "at": t, "verified": done.verified]
            }
            if axOnly { throw Refused(reason: "background-focus", detail: "the field takes no text through accessibility; nothing was typed") }
            return try type(text, app: app, drive: drive, isPrivate: try p.bool("private") ?? false, axOnly: false)
        }
    }
}

// MARK: - focus reports

/// What has the focus after a line, tagged with the line's id: the gate reads it (a Return into a search field is
/// not one into a message), and a report for an older line doesn't count. Password fields are reported as secure,
/// with no name.
func reportFocus(cmdId: String, pid: pid_t?) {
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.08) {
        let source: AXUIElement
        if let pid {
            source = AXUIElementCreateApplication(pid)
        } else {
            source = AXUIElementCreateSystemWide()
        }
        AXUIElementSetMessagingTimeout(source, 0.25)
        guard let el = asAXElement(axAttr(source, kAXFocusedUIElementAttribute)) else { return }
        AXUIElementSetMessagingTimeout(el, 0.25)
        let node = LiveNode(el)
        let owner = axPid(el) ?? pid ?? 0
        guard let stamp = ProcessStamp.of(owner) else { return }
        let secure = SecureRules.isSecure(role: node.role, subrole: node.subrole)
        var report: [String: Any] = ["cmd_id": cmdId, "at": (Date().timeIntervalSince1970 * 1000).rounded(), "app": stamp.json,
                                     "role": ElementWalk.role(node.role, subrole: node.subrole), "secure": secure,
                                     "name": secure ? "" : ElementWalk.lineForName([node.title, node.label, node.placeholder].first { !$0.isEmpty } ?? "")]
        var up = asAXElement(axAttr(el, kAXParentAttribute))
        for _ in 0..<24 {
            guard let a = up else { break }
            let n = LiveNode(a)
            if n.role == "AXApplication" { break }
            if ElementWalk.layer(role: n.role, subrole: n.subrole).map({ $0 == "sheet" || $0 == "dialog" || $0 == "alert" }) == true {
                report["dialog"] = ElementWalk.dialogText(n)
                break
            }
            if n.role == "AXWindow" { break }
            up = asAXElement(axAttr(a, kAXParentAttribute))
        }
        heyAppuEvent("focus", report)
    }
}

/// ha_send {id, gen, mode, line, app?, private?, element?, ax_only?}: one gated line. `line` is the line with its
/// places already in screen points (`at`, `from`, `to`). Answers {route, at} when it was sent, or {refused,
/// detail} when nothing was. A `focus` event follows with what has the focus after it.
func cmdHeyAppuSend(_ p: Params) throws -> Any {
    let id = try p.string("id") ?? ""
    do {
        var r = try HeyAppuSender.shared.send(p)
        r["ok"] = true
        var pid: pid_t?
        if let app = try? p.dict("app"), let n = (app["pid"] as? NSNumber)?.int32Value { pid = n }
        let drive = try p.string("mode") == "drive"
        let shared = try p.bool("private") ?? false
        if !id.isEmpty { reportFocus(cmdId: id, pid: drive && !shared ? nil : pid) }
        return r
    } catch let e as HeyAppuSender.Refused {
        return ["ok": false, "refused": e.reason, "detail": e.detail, "route": "none"] as [String: Any]
    }
}
