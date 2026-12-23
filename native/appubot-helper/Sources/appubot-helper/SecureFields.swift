import Foundation
import AppKit
import ApplicationServices
import HeyAppuCore

/// Password fields to black out of Hey Appu's frames before they are encoded (their bounds only, never their
/// values), and the frames to hold when that can't be done. The rules are HeyAppuCore's SecureFieldGuard; this is
/// where they ask accessibility.
///
/// The focused element is asked system-wide on the whole screen (a password prompt in another process's panel
/// counts) and the shared app's in Private mode, on its own queue, waiting at most 0.1 s: an app that doesn't answer
/// holds frames until it does. The front app's windows are scanned for other password fields at most every half
/// second, at most 1,500 elements or 0.3 s, each element given 80 ms to answer.
///
/// Electron apps build their accessibility tree only when asked (AXManualAccessibility): it is switched on once
/// per process while frames are made, where it was off, and switched back off when the stream stops or the helper
/// quits. A Chromium page's focused field reports as the page itself, so its password fields rest on the scan,
/// which walks web content first.
enum SecureFields {
    static let messagingTimeout: Float = 0.08
    static let focusWait = 0.1
    static let prober = OneAtATime<FocusedField>(label: "appubot.hey-appu.focus")

    static let guardian = SecureFieldGuard(
        trusted: { AXIsProcessTrusted() },
        focused: { scope in prober.run(limit: focusWait, busy: .hung) { probe(scope) } },
        scan: { scan(pid: $0) },
        now: { ProcessInfo.processInfo.systemUptime },
        background: { DispatchQueue.global(qos: .utility).async(execute: $0) })

    static func probe(_ scope: SecureFieldGuard.Scope) -> FocusedField {
        let focus: AXRead<AXUIElement>
        switch scope {
        case .screen(let front):
            if let front { Electron.enable(pid: front) }
            focus = element(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute)
        case .app(let pid):
            Electron.enable(pid: pid)
            let app = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(app, messagingTimeout)
            focus = element(app, kAXFocusedUIElementAttribute)
        }
        if case .value(let e) = focus { AXUIElementSetMessagingTimeout(e, messagingTimeout) }
        return SecureRules.classify(focus: focus, role: { string($0, kAXRoleAttribute) }, subrole: { string($0, kAXSubroleAttribute) },
                                    frame: { frame($0) })
    }

    static func element(_ el: AXUIElement, _ name: String) -> AXRead<AXUIElement> {
        var v: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(el, name as CFString, &v)
        guard err == .success, let v else { return AXRead(code: err.rawValue, nil) }
        guard CFGetTypeID(v) == AXUIElementGetTypeID() else { return .failed(AXError.illegalArgument.rawValue) }
        return .value(v as! AXUIElement)
    }

    static func string(_ el: AXUIElement, _ name: String) -> AXRead<String> {
        var v: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(el, name as CFString, &v)
        guard err == .success else { return AXRead(code: err.rawValue, nil) }
        guard let s = v as? String else { return .failed(AXError.illegalArgument.rawValue) }
        return .value(s)
    }

    static func frame(_ el: AXUIElement) -> AXRead<CGRect> {
        var p: CFTypeRef?, s: CFTypeRef?
        let pe = AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &p)
        guard pe == .success else { return AXRead(code: pe.rawValue, nil) }
        let se = AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &s)
        guard se == .success else { return AXRead(code: se.rawValue, nil) }
        guard let point = axPoint(p as AnyObject?), let size = axSize(s as AnyObject?) else { return .failed(AXError.illegalArgument.rawValue) }
        return .value(CGRect(origin: point, size: size))
    }

    /// The password fields of one app's windows, web areas walked first. `failed` when its windows can't be read at all.
    static func scan(pid: pid_t, maxNodes: Int = 1500, deadline: Double = 0.3) -> FieldScan {
        Electron.enable(pid: pid)
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, messagingTimeout)
        let end = ProcessInfo.processInfo.systemUptime + deadline
        func late() -> Bool { ProcessInfo.processInfo.systemUptime >= end }
        var out = FieldScan()
        var windows: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &windows)
        if err == .noValue || err == .attributeUnsupported { return out }
        guard err == .success, let list = windows as? [AXUIElement] else {
            out.failed = true
            return out
        }
        func tagged(_ els: [AXUIElement]) -> [(AXUIElement, String)] {
            var t: [(AXUIElement, String)] = []
            for el in els {
                if late() { out.capped = true; break }
                AXUIElementSetMessagingTimeout(el, messagingTimeout)
                var role = ""
                if case .value(let r) = string(el, kAXRoleAttribute) { role = r }
                t.append((el, role))
            }
            return t.filter { $0.1 != "AXWebArea" } + t.filter { $0.1 == "AXWebArea" }
        }
        var stack = tagged(list)
        var seen = 0
        while let (el, role) = stack.popLast() {
            guard seen < maxNodes, !late() else { out.capped = true; break }
            seen += 1
            var sub = ""
            if case .value(let s) = string(el, kAXSubroleAttribute) { sub = s }
            if SecureRules.isSecure(role: role, subrole: sub) {
                if case .value(let f) = frame(el), f.width > 0, f.height > 0, f.origin.x.isFinite, f.origin.y.isFinite { out.rects.append(f) }
                continue
            }
            var kids: CFTypeRef?
            if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &kids) == .success, let k = kids as? [AXUIElement] {
                stack += tagged(k)
            }
        }
        return out
    }
}

/// AXManualAccessibility for Electron apps: read first, set only where it is off, and set back afterwards. Once per
/// process instance, so a process that took over a pid is asked again and never switched back by mistake.
enum Electron {
    private static let lock = NSLock()
    private static var asked = Set<ProcessStamp>()
    private static var switched: [ProcessStamp] = []
    private static let attribute = "AXManualAccessibility" as CFString

    static func enable(pid: pid_t) {
        guard let stamp = ProcessStamp.of(pid) else { return }
        lock.lock()
        defer { lock.unlock() }
        guard asked.insert(stamp).inserted, let bundle = NSRunningApplication(processIdentifier: pid)?.bundleURL else { return }
        let framework = bundle.appendingPathComponent("Contents/Frameworks/Electron Framework.framework")
        guard FileManager.default.fileExists(atPath: framework.path) else { return }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, SecureFields.messagingTimeout)
        var current: CFTypeRef?
        if AXUIElementCopyAttributeValue(app, attribute, &current) == .success, (current as? Bool) == true { return }
        guard AXUIElementSetAttributeValue(app, attribute, kCFBooleanTrue) == .success else { return }
        switched.append(stamp)
    }

    /// Back off in every process it was switched on in that still runs; called when the stream stops and at quit.
    static func restore() {
        lock.lock()
        defer { lock.unlock() }
        for stamp in switched where stamp.alive {
            let app = AXUIElementCreateApplication(stamp.pid)
            AXUIElementSetMessagingTimeout(app, SecureFields.messagingTimeout)
            AXUIElementSetAttributeValue(app, attribute, kCFBooleanFalse)
        }
        switched.removeAll()
        asked.removeAll()
    }
}
