import Foundation
import AppKit
import CoreGraphics
import HeyAppuCore

/// Hey Appu's standing tap: listens to the person's keyboard and mouse for as long as Hey Appu is on, and never holds
/// or changes an event. One Esc is said (it stops speech and clears drawings); Esc twice within a second stops
/// everything, here at once (what is sending stops, what is held is let go) and in the app. While a run sends
/// (`busy`), the person touching the mouse or keyboard is a takeover (Drive pauses), by the tolerance asked for.
/// The helper's own events carry its marker and are never the person's. When macOS turns the tap off (it was slow,
/// or the person's secure input), it is turned back on and the app is told.
final class StandingTap: @unchecked Sendable {
    static let shared = StandingTap()

    private let lock = NSLock()
    private var tap: CFMachPort?
    private var arbiter = TakeoverArbiter()
    private var busy = false
    private var lastTakeover = 0.0

    static let mask: CGEventMask = {
        let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseUp,
                                    .rightMouseUp, .otherMouseUp, .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
                                    .scrollWheel]
        return types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    }()

    /// The modifier bits that make the state, sides folded together (a remapper's own keyboard reads the same).
    static let modifierBits: UInt64 = CGEventFlags.maskAlphaShift.rawValue | CGEventFlags.maskShift.rawValue | CGEventFlags.maskControl.rawValue
        | CGEventFlags.maskAlternate.rawValue | CGEventFlags.maskCommand.rawValue | CGEventFlags.maskSecondaryFn.rawValue

    var running: Bool {
        lock.lock()
        defer { lock.unlock() }
        return tap != nil
    }

    func start(tolerance: Tolerance) throws -> [String: Any] {
        lock.lock()
        arbiter.use(tolerance)
        let already = tap != nil
        lock.unlock()
        if already { return ["on": true, "already": true] }
        guard CGPreflightListenEventAccess() || AXIsProcessTrusted() else {
            heyAppuEvent("tap", ["on": false, "reason": "no-permission"])
            throw HelperError.denied("the stop needs Input Monitoring for the app that started this helper")
        }
        let box = Box<CFMachPort?>(nil)
        let ready = DispatchSemaphore(value: 0)
        let thread = Thread {
            guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                            eventsOfInterest: StandingTap.mask, callback: standingTapCallback, userInfo: nil) else {
                ready.signal()
                return
            }
            box.value = t
            CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, t, 0), .commonModes)
            CGEvent.tapEnable(tap: t, enable: true)
            ready.signal()
            CFRunLoopRun()
        }
        thread.name = "hey-appu-tap"
        thread.qualityOfService = .userInteractive
        thread.start()
        ready.wait()
        guard let made = box.value else {
            heyAppuEvent("tap", ["on": false, "reason": "no-permission"])
            throw HelperError.denied("could not listen to the keyboard: grant Input Monitoring to the app that started this helper")
        }
        lock.lock()
        tap = made
        lock.unlock()
        heyAppuEvent("tap", ["on": true])
        return ["on": true]
    }

    func stop() -> [String: Any] {
        lock.lock()
        let t = tap
        tap = nil
        busy = false
        lock.unlock()
        guard let t else { return ["on": false] }
        CGEvent.tapEnable(tap: t, enable: false)
        CFMachPortInvalidate(t)
        heyAppuEvent("tap", ["on": false])
        return ["on": false, "stopped": true]
    }

    func setBusy(_ on: Bool) {
        lock.lock()
        busy = on
        lock.unlock()
    }

    /// The tap's thread: every event, as fast as possible.
    fileprivate func seen(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            lock.lock()
            let t = tap
            lock.unlock()
            if let t {
                CGEvent.tapEnable(tap: t, enable: true)
                heyAppuEvent("tap", ["on": true, "reason": "disabled-by-system"])
            }
            return
        }
        guard let input = StandingTap.reduce(type, event, time: ProcessInfo.processInfo.systemUptime) else { return }
        lock.lock()
        let decision = arbiter.observe(input, busy: busy)
        let sending = busy
        var say = false
        if case .takeover = decision, input.time - lastTakeover >= 0.25 {
            lastTakeover = input.time
            say = true
        }
        lock.unlock()
        let at = wallMs(uptime: input.time).rounded()
        switch decision {
        case .none:
            break
        case .escape(let count):
            if count == 2 && sending {
                Interrupt.raise()
                DispatchQueue.global(qos: .userInteractive).async { _ = releaseInput() }
            }
            heyAppuEvent("escape", ["count": count, "at": at])
        case .takeover(let pointer):
            if say { heyAppuEvent("takeover", ["input": pointer ? "mouse" : "key", "at": at]) }
        }
    }

    static func reduce(_ type: CGEventType, _ event: CGEvent, time: Double) -> SeenInput? {
        let kind: SeenInput.Kind
        switch type {
        case .keyDown: kind = .keyDown
        case .keyUp: kind = .keyUp
        case .flagsChanged: kind = .flagsChanged
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: kind = .mouseDown
        case .leftMouseUp, .rightMouseUp, .otherMouseUp: kind = .mouseUp
        case .mouseMoved: kind = .mouseMove
        case .leftMouseDragged, .rightMouseDragged, .otherMouseDragged: kind = .mouseDrag
        case .scrollWheel: kind = .scroll
        default: return nil
        }
        let key = kind == .keyDown || kind == .keyUp
        let pointer = !(key || kind == .flagsChanged)
        let p = event.location
        return SeenInput(kind: kind, keyCode: key ? UInt16(truncatingIfNeeded: event.getIntegerValueField(.keyboardEventKeycode)) : nil,
                         ours: event.getIntegerValueField(.eventSourceUserData) == ownEventMark, time: time,
                         x: pointer ? Double(p.x) : nil, y: pointer ? Double(p.y) : nil,
                         flags: kind == .flagsChanged ? event.flags.rawValue & modifierBits : nil)
    }
}

private let standingTapCallback: CGEventTapCallBack = { _, type, event, _ in
    StandingTap.shared.seen(type, event)
    return Unmanaged.passUnretained(event)
}

/// ha_tap_start {tolerance?}: the standing tap (Esc, Esc twice, takeovers). Needs Input Monitoring.
func cmdHeyAppuTapStart(_ p: Params) throws -> Any {
    let name = try p.string("tolerance") ?? "standard"
    guard let t = Tolerance(rawValue: name) else { throw HelperError.invalid("tolerance must be sensitive, standard or assistive") }
    return try StandingTap.shared.start(tolerance: t)
}

/// ha_tap_busy {busy}: a run is sending (takeovers count, Esc twice stops what is sending here), or it isn't.
func cmdHeyAppuTapBusy(_ p: Params) throws -> Any {
    guard let busy = try p.bool("busy") else { throw HelperError.invalid("'busy' is required") }
    StandingTap.shared.setBusy(busy)
    return ["busy": busy]
}

func cmdHeyAppuTapStop(_ p: Params) throws -> Any {
    StandingTap.shared.stop()
}
