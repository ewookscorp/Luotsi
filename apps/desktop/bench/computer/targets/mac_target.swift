// A window for the computer-use benchmark to work in (macOS, AppKit). Same arguments, reports and commands as
// linux_target.py:
//
//   mac_target target|user X Y WIDTH HEIGHT        (X and Y from the top-left of the main display)
//
// and one more role, for Hey Appu's tests:
//
//   mac_target heyappu X Y WIDTH HEIGHT
//
// a window of everyday controls: Search (search, search_submit), Message (text), Send with a confirmation sheet
// (send_asked, sent, send_cancelled), Archive (archived), More with Rename, Duplicate and Delete… (menu_open,
// menu_closed, menu_item, delete_asked, deleted, delete_cancelled) and Sign in with a popover of Username and Password
// (popover_open, popover_closed, signin, secure_focus). Its commands: reset, open_popover, open_menu, front, frame
// (the window's frame and each control's label and frame, in points from the top-left of the main display),
// focus_password (password_focused), relabel (Archive becomes Archive all: relabelled) and hang SECONDS (hanging,
// then answering).
//
// Build: swiftc -O mac_target.swift -o .build/mac_target (run.mts does it).
import AppKit

let arguments = CommandLine.arguments
let role = arguments.count > 1 ? arguments[1] : "target"
func number(_ index: Int, _ fallback: Double) -> CGFloat {
    CGFloat(arguments.count > index ? Double(arguments[index]) ?? fallback : fallback)
}
let place = NSRect(x: number(2, 60), y: number(3, 90), width: number(4, 620), height: number(5, 460))

let output = FileHandle.standardOutput
let outputLock = NSLock()
func say(_ event: String, _ more: [String: Any] = [:]) {
    var line = more
    line["t"] = Date().timeIntervalSince1970 * 1000
    line["ev"] = event
    guard var data = try? JSONSerialization.data(withJSONObject: line) else { return }
    data.append(0x0A)
    outputLock.lock()
    output.write(data)
    outputLock.unlock()
}

final class TopDown: NSView {
    override var isFlipped: Bool { true }
}

final class Bench: NSObject, NSApplicationDelegate, NSWindowDelegate, NSTextFieldDelegate, NSSearchFieldDelegate, NSMenuDelegate, NSPopoverDelegate {
    var window: NSWindow!
    let field = NSTextField(frame: .zero)
    let scroller = NSScrollView(frame: .zero)
    let count = NSTextField(labelWithString: "Pressed 0")
    var clicks = 0
    var lastText = ""
    var fieldFocused = false
    var lastPointer = CGPoint(x: -1, y: -1)
    var screenHeight: CGFloat { NSScreen.screens.first?.frame.height ?? 0 }

    // the heyappu role's controls
    let search = NSSearchField(frame: .zero)
    let archiveCount = NSTextField(labelWithString: "Archived 0")
    let more = NSButton(title: "More", target: nil, action: nil)
    let moreMenu = NSMenu(title: "More")
    let signInOpen = NSButton(title: "Sign in", target: nil, action: nil)
    let popover = NSPopover()
    let username = NSTextField(frame: .zero)
    let password = NSSecureTextField(frame: .zero)
    var labelled: [(String, NSView)] = []
    var sendAlert: NSAlert?
    var deleteAlert: NSAlert?
    var archives = 0
    var lastSearch = ""
    var secureFocused = false
    var menuOpen = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let frame = NSRect(x: place.minX, y: screenHeight - place.minY - place.height, width: place.width, height: place.height)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.setFrame(frame, display: false)
        window.title = role == "target" ? "Bench Target" : role == "heyappu" ? "Bench Hey Appu" : "Bench User"
        window.delegate = self
        window.isReleasedWhenClosed = false
        let content = TopDown(frame: NSRect(x: 0, y: 0, width: place.width, height: place.height))
        window.contentView = content
        let width = content.bounds.width

        let band = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 28))
        band.wantsLayer = true
        band.layer?.backgroundColor = (role == "target" ? NSColor(srgbRed: 1, green: 0, blue: 1, alpha: 1) : role == "heyappu" ? NSColor(srgbRed: 0.2, green: 0.4, blue: 1, alpha: 1) : NSColor(srgbRed: 0, green: 0.75, blue: 0.25, alpha: 1)).cgColor
        band.autoresizingMask = [.width]
        content.addSubview(band)

        field.frame = NSRect(x: 16, y: role == "target" ? 78 : 40, width: 300, height: 24)
        field.setAccessibilityLabel("Field")
        field.delegate = self
        content.addSubview(field)

        if role == "target" {
            let press = NSButton(title: "Press", target: self, action: #selector(pressed))
            press.frame = NSRect(x: 16, y: 38, width: 120, height: 30)
            content.addSubview(press)
            // the count shows: a window that reacts to a click changes, as real ones do
            count.frame = NSRect(x: 150, y: 44, width: 300, height: 18)
            content.addSubview(count)
            let rows = TopDown(frame: NSRect(x: 0, y: 0, width: width - 48, height: 200 * 28))
            for index in 0..<200 {
                let row = NSButton(title: "Row \(index)", target: self, action: #selector(rowPressed(_:)))
                row.tag = index
                row.frame = NSRect(x: 8, y: CGFloat(index) * 28, width: 200, height: 26)
                rows.addSubview(row)
            }
            scroller.frame = NSRect(x: 16, y: 112, width: width - 32, height: content.bounds.height - 128)
            scroller.autoresizingMask = [.width, .height]
            scroller.hasVerticalScroller = true
            scroller.documentView = rows
            content.addSubview(scroller)
            scroller.contentView.postsBoundsChangedNotifications = true
            NotificationCenter.default.addObserver(self, selector: #selector(scrolled), name: NSView.boundsDidChangeNotification, object: scroller.contentView)
            _ = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                say("key", ["key": event.charactersIgnoringModifiers ?? ""])
                return event
            }
            window.orderFrontRegardless()
        } else if role == "heyappu" {
            buildHeyAppu(content)
            window.orderFrontRegardless()
        } else {
            // the person's window: nothing the bot sends may land here
            _ = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { event in
                say("stray", ["what": "click"])
                return event
            }
            _ = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                say("stray", ["what": "key"])
                return event
            }
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        }

        let timer = Timer(timeInterval: 0.004, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(timer, forMode: .common)
        Thread.detachNewThread {
            while let line = readLine() {
                let words = line.split(separator: " ").map(String.init)
                DispatchQueue.main.async { self.command(words) }
            }
            exit(0)
        }
        say("ready")
    }

    /// The field's text however it got there (typing, or an accessibility write, which tells no delegate), and for
    /// the person's window the real pointer.
    func tick() {
        let text = field.currentEditor()?.string ?? field.stringValue
        if text != lastText {
            lastText = text
            if role == "target" || role == "heyappu" { say("text", ["value": text]) } else if !text.isEmpty { say("stray", ["what": "text", "value": text]) }
        }
        guard role == "user" else {
            let focused = field.currentEditor() != nil
            if focused != fieldFocused {
                fieldFocused = focused
                say("field", ["on": focused])
            }
            if role == "heyappu" { heyAppuTick() }
            return
        }
        let at = NSEvent.mouseLocation
        let pointer = CGPoint(x: at.x.rounded(), y: (screenHeight - at.y).rounded())
        if pointer != lastPointer {
            lastPointer = pointer
            say("cursor", ["x": pointer.x, "y": pointer.y])
        }
    }

    func command(_ words: [String]) {
        guard let name = words.first else { return }
        switch name {
        case "reset":
            window.makeFirstResponder(nil)
            if role == "heyappu" { resetHeyAppu() }
            field.stringValue = ""
            lastText = ""
            scroller.contentView.scroll(to: .zero)
            scroller.reflectScrolledClipView(scroller.contentView)
            say("reset")
        case "buttons":
            // whether the window server holds the left button down (one a click left pressed stays so for every app)
            say("buttons", ["hid": CGEventSource.buttonState(.hidSystemState, button: .left), "session": CGEventSource.buttonState(.combinedSessionState, button: .left), "pressed": NSEvent.pressedMouseButtons])
        case "hid":
            // a click as a mouse makes it, through the window server's own event stream: "hid X Y"
            if words.count >= 3, let x = Double(words[1]), let y = Double(words[2]) {
                let at = CGPoint(x: x, y: y)
                for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
                    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
                    usleep(30_000)
                }
                say("hid")
            }
        case "front":
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        case "park":
            if words.count >= 3, let x = Double(words[1]), let y = Double(words[2]) {
                CGWarpMouseCursorPosition(CGPoint(x: x, y: y))
                lastPointer = CGPoint(x: x.rounded(), y: y.rounded())
            }
        case "open_popover" where role == "heyappu":
            if !popover.isShown { popover.show(relativeTo: signInOpen.bounds, of: signInOpen, preferredEdge: .maxY) }
        case "open_menu" where role == "heyappu":
            // from the run loop, not this queue: the menu's tracking loop must leave the queue free for later commands
            if !menuOpen { perform(#selector(popMore), with: nil, afterDelay: 0) }
        case "frame" where role == "heyappu":
            sayFrame()
        case "focus_password" where role == "heyappu":
            // the popover open and its password field holding the focus, with a few characters in it
            if !popover.isShown { popover.show(relativeTo: signInOpen.bounds, of: signInOpen, preferredEdge: .maxY) }
            password.stringValue = "hunter2"
            password.window?.makeKeyAndOrderFront(nil)
            password.window?.makeFirstResponder(password)
            say("password_focused")
        case "relabel" where role == "heyappu":
            // Archive is renamed under a table that listed it: a press written against that table is stale
            if let archive = labelled.first(where: { $0.0 == "archive" })?.1 as? NSButton {
                archive.title = "Archive all"
                archive.setAccessibilityLabel("Archive all")
            }
            say("relabelled")
        case "hang" where role == "heyappu":
            // the app stops answering (its main thread is busy) for this many seconds
            let seconds = words.count > 1 ? Double(words[1]) ?? 1 : 1
            say("hanging", ["s": seconds])
            Thread.sleep(forTimeInterval: seconds)
            say("answering")
        default:
            break
        }
    }

    @objc func pressed() {
        clicks += 1
        count.stringValue = "Pressed \(clicks)"
        say("click", ["n": clicks])
    }

    @objc func rowPressed(_ sender: NSButton) {
        // the row that was pressed shows: a bot can tell that its press did something
        count.stringValue = "Pressed \(clicks), last row pressed: Row \(sender.tag)"
        say("row", ["n": sender.tag])
    }

    @objc func scrolled() {
        // with how much of the list shows and how long it is: where a row is can be worked out from them
        say("scroll", ["pos": Int(scroller.contentView.bounds.origin.y.rounded()), "view": Int(scroller.contentView.bounds.height.rounded()), "total": 200 * 28])
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.insertNewline(_:)) {
            // the search field says so from its action, which a key and an accessibility confirm both send
            if !(role == "heyappu" && control === search) { say("enter") }
        }
        return false
    }

    @objc func searchSubmitted() {
        say("search_submit", ["value": search.stringValue])
    }

    func buildHeyAppu(_ content: NSView) {
        let width = content.bounds.width
        search.frame = NSRect(x: 16, y: 40, width: min(300, width - 32), height: 24)
        search.placeholderString = "Search"
        search.setAccessibilityLabel("Search")
        search.delegate = self
        search.sendsWholeSearchString = true
        search.target = self
        search.action = #selector(searchSubmitted)
        content.addSubview(search)

        field.frame = NSRect(x: 16, y: 78, width: 300, height: 24)
        field.placeholderString = "Message"
        field.setAccessibilityLabel("Message")
        let send = NSButton(title: "Send", target: self, action: #selector(sendPressed))
        send.frame = NSRect(x: 326, y: 75, width: 90, height: 30)
        send.setAccessibilityLabel("Send")
        content.addSubview(send)

        let archive = NSButton(title: "Archive", target: self, action: #selector(archivePressed))
        archive.frame = NSRect(x: 16, y: 116, width: 120, height: 30)
        archive.setAccessibilityLabel("Archive")
        content.addSubview(archive)
        archiveCount.frame = NSRect(x: 150, y: 122, width: 200, height: 18)
        archiveCount.setAccessibilityLabel("Archived")
        content.addSubview(archiveCount)

        more.target = self
        more.action = #selector(morePressed)
        more.frame = NSRect(x: 16, y: 156, width: 120, height: 30)
        more.setAccessibilityLabel("More")
        content.addSubview(more)
        for (index, title) in ["Rename", "Duplicate", "Delete…"].enumerated() {
            let item = NSMenuItem(title: title, action: #selector(menuPicked(_:)), keyEquivalent: "")
            item.target = self
            item.tag = index
            moreMenu.addItem(item)
        }
        moreMenu.delegate = self

        signInOpen.target = self
        signInOpen.action = #selector(signInPressed)
        signInOpen.frame = NSRect(x: 150, y: 156, width: 120, height: 30)
        signInOpen.setAccessibilityLabel("Sign in")
        content.addSubview(signInOpen)

        let pane = TopDown(frame: NSRect(x: 0, y: 0, width: 240, height: 124))
        username.frame = NSRect(x: 16, y: 16, width: 208, height: 24)
        username.placeholderString = "Username"
        username.setAccessibilityLabel("Username")
        pane.addSubview(username)
        password.frame = NSRect(x: 16, y: 50, width: 208, height: 24)
        password.placeholderString = "Password"
        password.setAccessibilityLabel("Password")
        pane.addSubview(password)
        let submit = NSButton(title: "Sign in", target: self, action: #selector(signIn))
        submit.frame = NSRect(x: 124, y: 84, width: 100, height: 30)
        submit.keyEquivalent = "\r"
        submit.setAccessibilityLabel("Sign in")
        pane.addSubview(submit)
        let holder = NSViewController(nibName: nil, bundle: nil)
        holder.view = pane
        popover.contentViewController = holder
        popover.contentSize = pane.frame.size
        popover.behavior = .semitransient
        // closes at once, so popover_closed comes before whatever closed it reports
        popover.animates = false
        popover.delegate = self

        labelled = [("search", search), ("message", field), ("send", send), ("archive", archive), ("archive_count", archiveCount), ("more", more), ("signin_open", signInOpen), ("username", username), ("password", password), ("signin_submit", submit)]
    }

    /// The search text however it got there, and whether the password field holds the focus.
    func heyAppuTick() {
        let query = search.currentEditor()?.string ?? search.stringValue
        if query != lastSearch {
            lastSearch = query
            say("search", ["value": query])
        }
        let secure = popover.isShown && password.currentEditor() != nil
        if secure != secureFocused {
            secureFocused = secure
            say("secure_focus", ["on": secure])
        }
    }

    func resetHeyAppu() {
        // sheets closed here are not answers: their handlers see the alert gone and report nothing
        sendAlert = nil
        deleteAlert = nil
        for sheet in window.sheets { window.endSheet(sheet, returnCode: .cancel) }
        moreMenu.cancelTracking()
        username.window?.makeFirstResponder(nil)
        if popover.isShown { popover.close() }
        search.stringValue = ""
        lastSearch = ""
        username.stringValue = ""
        password.stringValue = ""
        archives = 0
        archiveCount.stringValue = "Archived 0"
        if secureFocused {
            secureFocused = false
            say("secure_focus", ["on": false])
        }
    }

    func sayFrame() {
        let top = screenHeight
        func box(_ rect: NSRect) -> [String: Any] {
            ["x": Double(rect.minX), "y": Double(top - rect.maxY), "w": Double(rect.width), "h": Double(rect.height)]
        }
        func located(_ id: String, _ view: NSView) -> [String: Any] {
            var entry: [String: Any] = ["id": id, "label": view.accessibilityLabel() ?? "", "shown": false]
            if let host = view.window, host.isVisible {
                entry.merge(box(host.convertToScreen(view.convert(view.bounds, to: nil)))) { _, new in new }
                entry["shown"] = true
            }
            return entry
        }
        var controls = labelled.map { located($0.0, $0.1) }
        // an open sheet's buttons, so a test can answer it
        for alert in [sendAlert, deleteAlert].compactMap({ $0 }) where alert.window.isVisible {
            for button in alert.buttons { controls.append(located("sheet_" + button.title.lowercased(), button)) }
        }
        var fields = box(window.frame)
        fields["controls"] = controls
        say("frame", fields)
    }

    @objc func sendPressed() {
        guard sendAlert == nil else { return }
        say("send_asked", ["message": field.currentEditor()?.string ?? field.stringValue])
        let alert = NSAlert()
        alert.messageText = "Send this message?"
        alert.addButton(withTitle: "Send")
        alert.addButton(withTitle: "Cancel")
        sendAlert = alert
        alert.beginSheetModal(for: window) { [weak self] response in
            guard let self, self.sendAlert === alert else { return }
            self.sendAlert = nil
            if response == .alertFirstButtonReturn {
                say("sent", ["message": self.field.currentEditor()?.string ?? self.field.stringValue])
            } else {
                say("send_cancelled")
            }
        }
    }

    @objc func archivePressed() {
        archives += 1
        archiveCount.stringValue = "Archived \(archives)"
        say("archived", ["n": archives])
    }

    @objc func morePressed() {
        // after the press returns: an accessibility press is not held up for as long as the menu stays open
        if !menuOpen { perform(#selector(popMore), with: nil, afterDelay: 0) }
    }

    @objc func popMore() {
        guard !menuOpen else { return }
        _ = moreMenu.popUp(positioning: nil, at: NSPoint(x: 0, y: more.isFlipped ? more.bounds.maxY + 4 : -4), in: more)
    }

    @objc func menuPicked(_ sender: NSMenuItem) {
        say("menu_item", ["title": sender.title])
        if sender.tag == 2 { askDelete() }
    }

    func askDelete() {
        guard deleteAlert == nil else { return }
        say("delete_asked")
        let alert = NSAlert()
        alert.messageText = "Delete item?"
        alert.informativeText = "This can't be undone."
        alert.alertStyle = .warning
        alert.addButton(withTitle: "Delete")
        alert.addButton(withTitle: "Cancel")
        deleteAlert = alert
        alert.beginSheetModal(for: window) { [weak self] response in
            guard let self, self.deleteAlert === alert else { return }
            self.deleteAlert = nil
            say(response == .alertFirstButtonReturn ? "deleted" : "delete_cancelled")
        }
    }

    @objc func signInPressed() {
        if popover.isShown {
            popover.performClose(nil)
        } else {
            popover.show(relativeTo: signInOpen.bounds, of: signInOpen, preferredEdge: .maxY)
        }
    }

    @objc func signIn() {
        let user = username.currentEditor()?.string ?? username.stringValue
        let secret = password.currentEditor()?.string ?? password.stringValue
        say("signin", ["user": user, "passwordLength": secret.count])
        popover.performClose(nil)
    }

    func menuWillOpen(_ menu: NSMenu) {
        menuOpen = true
        say("menu_open")
    }

    func menuDidClose(_ menu: NSMenu) {
        menuOpen = false
        say("menu_closed")
    }

    func popoverDidShow(_ notification: Notification) { say("popover_open") }
    func popoverDidClose(_ notification: Notification) { say("popover_closed") }

    func windowDidBecomeKey(_ notification: Notification) { say("focus", ["on": true]) }
    func windowDidResignKey(_ notification: Notification) { say("focus", ["on": false]) }
    func windowWillClose(_ notification: Notification) { exit(0) }
}

let app = NSApplication.shared
let bench = Bench()
app.delegate = bench
app.setActivationPolicy(.regular)
app.run()
