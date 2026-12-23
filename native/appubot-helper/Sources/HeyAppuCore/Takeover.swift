import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// How readily Drive pauses when the person touches the mouse: `sensitive` on two pointer moves in a quarter second,
/// `standard` on three, `assistive` on three in half a second that also travel 48 points in a straight line, so a
/// head pointer or a gamepad drifting in place never pauses a run while a deliberate move still does. Clicks, keys,
/// scrolls and drags pause in every tolerance.
public enum Tolerance: String, CaseIterable, Sendable {
    case sensitive, standard, assistive

    public var moves: Int { self == .sensitive ? 2 : 3 }
    public var window: Double { self == .assistive ? 0.5 : 0.25 }
    public var travel: Double { self == .assistive ? 48 : 0 }
}

/// One event the standing tap saw, reduced to what the arbiter reads. `ours`: the helper posted it (its own marker).
public struct SeenInput: Equatable, Sendable {
    public enum Kind: String, Sendable { case keyDown, keyUp, flagsChanged, mouseDown, mouseUp, mouseMove, mouseDrag, scroll }
    public var kind: Kind
    public var keyCode: UInt16?
    public var ours: Bool
    /// seconds, any monotonic clock
    public var time: Double
    public var x: Double?
    public var y: Double?
    /// the modifier state after a `flagsChanged`, sides folded together
    public var flags: UInt64?

    public init(kind: Kind, keyCode: UInt16? = nil, ours: Bool = false, time: Double, x: Double? = nil, y: Double? = nil, flags: UInt64? = nil) {
        self.kind = kind
        self.keyCode = keyCode
        self.ours = ours
        self.time = time
        self.x = x
        self.y = y
        self.flags = flags
    }
}

/// What the standing tap makes of the person's input. Esc is told apart first: one Esc stops speech and clears the
/// drawings, a second within `escapeWindow` stops everything. While a run is sending (`busy`), anything else the
/// person does is a takeover; at rest nothing is. Events the helper posted itself are never the person's. A
/// modifier change that leaves the modifier state as it was is not input either: key remappers post those when the
/// front app changes.
public struct TakeoverArbiter: Sendable {
    public enum Decision: Equatable, Sendable {
        case none
        case escape(count: Int)
        case takeover(pointer: Bool)
    }

    public static let escapeKeyCode: UInt16 = 53
    public var escapeWindow: Double
    public private(set) var tolerance: Tolerance
    private var lastEscape: Double?
    private var moves: [(time: Double, x: Double?, y: Double?)] = []
    private var lastFlags: UInt64 = 0

    public init(tolerance: Tolerance = .standard, escapeWindow: Double = 1.0) {
        self.tolerance = tolerance
        self.escapeWindow = escapeWindow
    }

    public mutating func use(_ t: Tolerance) {
        tolerance = t
        moves.removeAll()
    }

    public mutating func observe(_ e: SeenInput, busy: Bool) -> Decision {
        if e.ours { return .none }
        if e.kind == .flagsChanged, let f = e.flags {
            let same = f == lastFlags
            lastFlags = f
            if same { return .none }
        }
        if e.kind == .keyDown, e.keyCode == Self.escapeKeyCode {
            if let last = lastEscape, e.time - last >= 0, e.time - last <= escapeWindow {
                lastEscape = nil
                return .escape(count: 2)
            }
            lastEscape = e.time
            return .escape(count: 1)
        }
        guard busy else {
            moves.removeAll()
            return .none
        }
        switch e.kind {
        case .keyDown, .flagsChanged:
            return .takeover(pointer: false)
        case .mouseDown, .scroll, .mouseDrag:
            return .takeover(pointer: true)
        case .mouseMove:
            moves = moves.filter { e.time - $0.time <= tolerance.window } + [(e.time, e.x, e.y)]
            guard moves.count >= tolerance.moves else { return .none }
            guard tolerance.travel > 0 else { moves.removeAll(); return .takeover(pointer: true) }
            if let a = moves.first, let ax = a.x, let ay = a.y, let bx = e.x, let by = e.y, hypot(bx - ax, by - ay) < tolerance.travel {
                return .none
            }
            moves.removeAll()
            return .takeover(pointer: true)
        case .keyUp, .mouseUp:
            return .none
        }
    }
}
