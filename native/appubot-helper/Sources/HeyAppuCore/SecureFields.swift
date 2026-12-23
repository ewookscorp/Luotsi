import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Why frames are held rather than sent. The raw values are the wire's (`HeyAppuHeldReason`).
public enum HeldReason: String, Equatable, Sendable {
    /// the focused element can't be read, or a password field has no bounds to black out
    case focusUnknown = "focus-unknown"
    /// the app doesn't answer accessibility in time
    case appHung = "app-hung"
    /// the Accessibility permission is off: no frame can be checked
    case noAccessibility = "no-accessibility"
    /// Private mode's app shows no window
    case noWindow = "no-window"
    /// the front app's fields haven't been checked yet, or couldn't be
    case scanFailed = "scan-failed"
}

/// One accessibility read: a value, nothing there (no value, or an attribute the element doesn't have), or an
/// error with its code (`AXError`'s raw value).
public enum AXRead<T> {
    case value(T)
    case absent
    case failed(Int32)

    public static var apiDisabled: Int32 { -25211 }
    public static var cannotComplete: Int32 { -25204 }
    static var noValue: Int32 { -25212 }
    static var attributeUnsupported: Int32 { -25205 }

    /// From a call's error code and the value it gave: no value and unsupported attributes are `absent`, every
    /// other error is `failed`, and success without a value is a failure too.
    public init(code: Int32, _ value: T?) {
        if code == 0 {
            if let value { self = .value(value) } else { self = .failed(-25200) }
        } else if code == Self.noValue || code == Self.attributeUnsupported {
            self = .absent
        } else {
            self = .failed(code)
        }
    }
}

/// What the focused element means for a frame.
public enum FocusedField: Equatable, Sendable {
    /// nothing focused, or not a password field
    case none
    /// a password field, in global points
    case secure(CGRect)
    /// a password field whose bounds are missing, empty or not finite
    case noBounds
    /// an error or an unreadable role: it may be a password field
    case unknown
    /// the app didn't answer in time
    case hung
    /// no Accessibility permission
    case noAccess
}

public enum SecureRules {
    /// A password field (NSSecureTextField reports role AXTextField and subrole AXSecureTextField): never read,
    /// never listed, and nothing under it either.
    public static func isSecure(role: String, subrole: String) -> Bool {
        role == "AXSecureTextField" || subrole == "AXSecureTextField"
    }

    static func usable(_ r: CGRect) -> Bool {
        [r.origin.x, r.origin.y, r.size.width, r.size.height].allSatisfy(\.isFinite) && r.size.width > 0 && r.size.height > 0
    }

    /// The decision from the answers about the focused element, kept apart from the calls so every error is tested.
    public static func classify<E>(focus: AXRead<E>, role: (E) -> AXRead<String>, subrole: (E) -> AXRead<String>,
                                   frame: (E) -> AXRead<CGRect>) -> FocusedField {
        func failed(_ code: Int32) -> FocusedField {
            code == AXRead<E>.apiDisabled ? .noAccess : code == AXRead<E>.cannotComplete ? .hung : .unknown
        }
        let element: E
        switch focus {
        case .value(let e): element = e
        case .absent: return .none
        case .failed(let code): return failed(code)
        }
        var names: [String] = []
        for read in [role(element), subrole(element)] {
            switch read {
            case .value(let s): names.append(s)
            case .absent: names.append("")
            case .failed(let code): return failed(code)
            }
        }
        guard isSecure(role: names[0], subrole: names[1]) else { return .none }
        switch frame(element) {
        case .value(let f): return usable(f) ? .secure(f) : .noBounds
        case .absent: return .noBounds
        case .failed(let code): return code == AXRead<E>.apiDisabled ? .noAccess : code == AXRead<E>.cannotComplete ? .hung : .noBounds
        }
    }
}

/// A scan of one app's windows for password fields: their bounds, never their values. `capped`: it stopped at its
/// node or time budget, so fields past it weren't found. `failed`: the app's windows couldn't be read at all.
public struct FieldScan: Equatable, Sendable {
    public var rects: [CGRect]
    public var capped: Bool
    public var failed: Bool
    public init(rects: [CGRect] = [], capped: Bool = false, failed: Bool = false) {
        self.rects = rects
        self.capped = capped
        self.failed = failed
    }
}

/// Decides, for each frame, which password fields to black out or that the frame is held.
///
/// - The focused element is checked on every frame and fails closed: system-wide on the whole screen (a password
///   prompt in another process's panel counts), the shared app's in Private mode. A password field is blacked out;
///   an element that can't be read, an app that doesn't answer, or no permission holds the frame.
/// - The front app's other password fields come from a scan refreshed in the background every `ttl` seconds. A
///   frame of an app whose first scan hasn't finished, or failed, is held; later frames use the last scan of that app.
public final class SecureFieldGuard: @unchecked Sendable {
    public enum Scope: Equatable, Sendable {
        /// the whole display; `front`: the app the scan covers
        case screen(front: Int32?)
        /// Private mode: the shared app only
        case app(Int32)
    }

    public enum Verdict: Equatable, Sendable {
        case mask([CGRect])
        case hold(HeldReason)
    }

    public var trusted: () -> Bool
    public var focused: (Scope) -> FocusedField
    public var scan: (Int32) -> FieldScan
    public var now: () -> Double
    public var background: (@escaping () -> Void) -> Void
    public var onCapped: ((Int32) -> Void)?
    public let ttl: Double

    private let lock = NSLock()
    private var last: (pid: Int32, at: Double, scan: FieldScan)?
    private var scanning: Int32?
    private var trust: (at: Double, ok: Bool)?
    private var cappedSaid = Set<Int32>()

    public init(trusted: @escaping () -> Bool, focused: @escaping (Scope) -> FocusedField, scan: @escaping (Int32) -> FieldScan,
                now: @escaping () -> Double, background: @escaping (@escaping () -> Void) -> Void, ttl: Double = 0.5) {
        self.trusted = trusted
        self.focused = focused
        self.scan = scan
        self.now = now
        self.background = background
        self.ttl = ttl
    }

    public func verdict(_ scope: Scope) -> Verdict {
        guard isTrusted() else { return .hold(.noAccessibility) }
        var out: [CGRect] = []
        switch focused(scope) {
        case .none: break
        case .secure(let r): out.append(r)
        case .noBounds, .unknown: return .hold(.focusUnknown)
        case .hung: return .hold(.appHung)
        case .noAccess: return .hold(.noAccessibility)
        }
        let pid: Int32?
        switch scope {
        case .screen(let front): pid = front
        case .app(let p): pid = p
        }
        guard let pid else { return .mask(out) }
        lock.lock()
        let known = last?.pid == pid ? last?.scan : nil
        let due = scanning == nil && (known == nil || now() - (last?.at ?? 0) >= ttl)
        if due { scanning = pid }
        lock.unlock()
        if due {
            background { [self] in
                let found = scan(pid)
                lock.lock()
                last = (pid, now(), found)
                scanning = nil
                let say = found.capped && cappedSaid.insert(pid).inserted
                lock.unlock()
                if say { onCapped?(pid) }
            }
        }
        guard let known, !known.failed else { return .hold(.scanFailed) }
        return .mask(out + known.rects)
    }

    /// Forget the scans (the stream stopped).
    public func reset() {
        lock.lock()
        last = nil
        trust = nil
        lock.unlock()
    }

    private func isTrusted() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        let t = now()
        if let trust, t - trust.at < 1 { return trust.ok }
        let ok = trusted()
        trust = (t, ok)
        return ok
    }
}

/// Runs one probe at a time on its own queue and waits for it at most `limit` seconds. While a probe still runs (an
/// app that stopped answering), every later call answers `busy` at once, so frames are held, never sent unchecked.
public final class OneAtATime<T>: @unchecked Sendable {
    private let queue: DispatchQueue
    private let lock = NSLock()
    private var running = false

    public init(label: String) { queue = DispatchQueue(label: label) }

    public func run(limit: Double, busy: T, _ work: @escaping () -> T) -> T {
        lock.lock()
        if running {
            lock.unlock()
            return busy
        }
        running = true
        lock.unlock()
        let done = DispatchSemaphore(value: 0)
        let box = ResultBox<T>()
        queue.async { [self] in
            let r = work()
            lock.lock()
            box.value = r
            running = false
            lock.unlock()
            done.signal()
        }
        guard done.wait(timeout: .now() + limit) == .success else { return busy }
        lock.lock()
        defer { lock.unlock() }
        return box.value ?? busy
    }
}

final class ResultBox<T>: @unchecked Sendable { var value: T? }

/// Tells the session when frames start and stop being held: a change of reason is said once, and so is the first
/// frame that goes out again.
public struct HoldState: Sendable {
    public private(set) var reason: HeldReason?
    public private(set) var since: Double?

    public init() {}

    public enum Change: Equatable, Sendable {
        case held(HeldReason, since: Double)
        case released
    }

    public mutating func hold(_ why: HeldReason, at t: Double) -> Change? {
        let start = since ?? t
        since = start
        guard reason != why else { return nil }
        reason = why
        return .held(why, since: start)
    }

    public mutating func sent() -> Change? {
        defer {
            reason = nil
            since = nil
        }
        return reason == nil ? nil : .released
    }
}
