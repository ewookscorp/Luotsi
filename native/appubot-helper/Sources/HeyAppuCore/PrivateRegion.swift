import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A process instance: its pid and when it started. A pid alone can be taken by another app once the first one
/// exits; the pair can't.
public struct ProcessStamp: Hashable, Sendable {
    public var pid: Int32
    /// seconds since 1970, to the microsecond
    public var started: Double

    public init(pid: Int32, started: Double) {
        self.pid = pid
        self.started = started
    }

    /// The same instance, allowing for the millisecond the start time is rounded to on the wire.
    public func matches(_ other: ProcessStamp?) -> Bool {
        guard let other else { return false }
        return other.pid == pid && abs(other.started - started) < 0.002
    }
}

/// The part of the screen a frame shows, in global points (top-left origin), and the frame's size in pixels.
public struct FrameArea: Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double
    public var pixelsWide: Int
    public var pixelsHigh: Int

    public init(x: Double, y: Double, width: Double, height: Double, pixelsWide: Int, pixelsHigh: Int) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.pixelsWide = pixelsWide
        self.pixelsHigh = pixelsHigh
    }

    /// points per frame pixel
    public var scale: Double { pixelsWide > 0 ? width / Double(pixelsWide) : 1 }

    /// The frame's size for an area: `backing` pixels per point, the long edge at most `maxEdge`.
    public static func size(width: Double, height: Double, backing: Double, maxEdge: Int) -> (Int, Int) {
        var w = width * max(backing, 1), h = height * max(backing, 1)
        let long = max(w, h)
        if long > Double(maxEdge), long > 0 {
            let k = Double(maxEdge) / long
            w *= k
            h *= k
        }
        return (max(1, Int(w.rounded())), max(1, Int(h.rounded())))
    }

    /// A rectangle in global points as frame pixels, rounded outward, grown by `margin` pixels and clipped to the
    /// frame. Nil when it doesn't touch the frame.
    public func pixels(of r: CGRect, margin: Int = 0) -> Rect? {
        guard width > 0, height > 0, SecureRules.usable(r) else { return nil }
        let sx = Double(pixelsWide) / width, sy = Double(pixelsHigh) / height
        let x0 = Int(((Double(r.minX) - x) * sx).rounded(.down)) - margin
        let y0 = Int(((Double(r.minY) - y) * sy).rounded(.down)) - margin
        let x1 = Int(((Double(r.maxX) - x) * sx).rounded(.up)) + margin
        let y1 = Int(((Double(r.maxY) - y) * sy).rounded(.up)) + margin
        let cx0 = max(0, x0), cy0 = max(0, y0), cx1 = min(pixelsWide, x1), cy1 = min(pixelsHigh, y1)
        guard cx1 > cx0, cy1 > cy0 else { return nil }
        return Rect(x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0)
    }
}

/// One on-screen window: its bounds in global points, its owner, and the fields that decide whether it counts.
public struct ScreenWindow: Equatable, Sendable {
    public var id: UInt32
    public var pid: Int32
    public var bounds: CGRect
    public var layer: Int
    public var alpha: Double
    public var onScreen: Bool
    public var owner: String?

    public init(id: UInt32, pid: Int32, bounds: CGRect, layer: Int = 0, alpha: Double = 1, onScreen: Bool = true, owner: String? = nil) {
        self.id = id
        self.pid = pid
        self.bounds = bounds
        self.layer = layer
        self.alpha = alpha
        self.onScreen = onScreen
        self.owner = owner
    }
}

/// Private mode's rules: one app, bound to its process instance, its windows cropped and everything else black. With
/// no window of that app on screen there is no frame at all; nothing ever falls back to the whole screen.
public enum PrivateRegion {
    /// The app's ordinary windows (layer 0, on screen, at least 8 points each way), the ones a frame keeps.
    public static func windows(of pid: Int32, in list: [ScreenWindow]) -> [ScreenWindow] {
        list.filter { $0.pid == pid && $0.layer == 0 && $0.onScreen && $0.alpha > 0 && $0.bounds.width >= 8 && $0.bounds.height >= 8 }
    }

    /// The crop: the box around the app's windows on this display, `pad` points wider, rounded outward and clipped
    /// to the display. Nil without such a window there.
    public static func crop(windows: [ScreenWindow], display: CGRect, pad: Double = 8) -> CGRect? {
        let on = windows.map(\.bounds).filter { $0.intersects(display) }
        guard let first = on.first else { return nil }
        let box = on.dropFirst().reduce(first) { $0.union($1) }
        let x0 = max(Double(display.minX), (Double(box.minX) - pad).rounded(.down))
        let y0 = max(Double(display.minY), (Double(box.minY) - pad).rounded(.down))
        let x1 = min(Double(display.maxX), (Double(box.maxX) + pad).rounded(.up))
        let y1 = min(Double(display.maxY), (Double(box.maxY) + pad).rounded(.up))
        guard x1 - x0 >= 16, y1 - y0 >= 16 else { return nil }
        return CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0)
    }

    /// The frame pixels to keep: the app's windows in the frame. Everything else is blacked out, whatever the capture
    /// filter let through. Empty: no window in the frame, so the frame isn't sent.
    public static func keep(windows: [ScreenWindow], area: FrameArea) -> [Rect] {
        windows.compactMap { area.pixels(of: $0.bounds) }
    }

    /// The window a real click at a point would land on: the front-most window there on any layer, from a list in
    /// front-to-back order (as the window server gives it). Windows with no alpha take no clicks.
    public static func top(at p: CGPoint, stack: [ScreenWindow]) -> ScreenWindow? {
        stack.first { $0.alpha > 0 && $0.bounds.contains(p) }
    }

    /// Private Drive refuses a pointer event unless the front-most window at its point is the shared app's: a point
    /// in a gap, on the padding, or on another app's window (a panel, a banner, the Dock, the menu bar) would reach
    /// another app. Returns the window in the way (nil for a gap) when refused.
    public static func refuses(_ p: CGPoint, pid: Int32, stack: [ScreenWindow]) -> (refused: Bool, blocker: ScreenWindow?) {
        let hit = top(at: p, stack: stack)
        if let hit, hit.pid == pid { return (false, nil) }
        return (true, hit)
    }
}
