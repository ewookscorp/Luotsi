import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Tells a changed frame from an unchanged one cheaply: a 256 x 160 grid of luma samples (one every ~5 px of a
/// 1280 px frame), compared point by point with a threshold of 6 levels, so a few typed characters count and sensor
/// noise does not. A changed frame reports the rectangle that changed, in frame pixels. The grid it compares with is
/// the last one reported, so a slow fade that never moves a point by 6 between two frames still adds up to a change.
public struct ChangeGate: Sendable {
    public static let cols = 256
    public static let rows = 160
    public var threshold: Int
    public private(set) var reported: [UInt8]?

    public init(threshold: Int = 6) { self.threshold = threshold }

    /// The luma grid of 32-bit BGRA pixels, sampled at the centre of each cell.
    public static func grid(bytes: UnsafeRawPointer, width: Int, height: Int, bytesPerRow: Int) -> [UInt8] {
        var out = [UInt8](repeating: 0, count: cols * rows)
        guard width > 0, height > 0 else { return out }
        let p = bytes.assumingMemoryBound(to: UInt8.self)
        let xs = (0..<cols).map { min(width - 1, ($0 * width + width / 2) / cols) * 4 }
        for r in 0..<rows {
            let row = p + min(height - 1, (r * height + height / 2) / rows) * bytesPerRow
            for c in 0..<cols {
                let o = xs[c]
                // BGRA: blue, green, red weights of Rec. 601 in 1/256ths
                out[r * cols + c] = UInt8((Int(row[o]) * 29 + Int(row[o + 1]) * 150 + Int(row[o + 2]) * 77) >> 8)
            }
        }
        return out
    }

    /// The changed rectangle in a `width` x `height` frame, or nil when nothing moved past the threshold. The first
    /// grid, and one of another size, is a whole-frame change.
    public mutating func feed(_ grid: [UInt8], width: Int, height: Int) -> Rect? {
        guard let prev = reported, prev.count == grid.count else {
            reported = grid
            return Rect(x: 0, y: 0, w: width, h: height)
        }
        var minC = Int.max, minR = Int.max, maxC = -1, maxR = -1
        for i in 0..<grid.count where abs(Int(grid[i]) - Int(prev[i])) > threshold {
            let r = i / Self.cols, c = i % Self.cols
            minC = min(minC, c); maxC = max(maxC, c); minR = min(minR, r); maxR = max(maxR, r)
        }
        guard maxC >= 0 else { return nil }
        reported = grid
        let cw = Double(width) / Double(Self.cols), rh = Double(height) / Double(Self.rows)
        let x = Int(Double(minC) * cw), y = Int(Double(minR) * rh)
        return Rect(x: x, y: y, w: min(width, Int((Double(maxC + 1) * cw).rounded(.up))) - x, h: min(height, Int((Double(maxR + 1) * rh).rounded(.up))) - y)
    }

    /// Forget the last grid (the stream's size or area changed): the next frame is a whole change.
    public mutating func reset() { reported = nil }
}

/// A rectangle in whole frame pixels.
public struct Rect: Equatable, Hashable, Sendable {
    public var x: Int
    public var y: Int
    public var w: Int
    public var h: Int
    public init(x: Int, y: Int, w: Int, h: Int) {
        self.x = x
        self.y = y
        self.w = w
        self.h = h
    }

    public var area: Int { max(0, w) * max(0, h) }

    /// The smallest rectangle holding both.
    public func union(_ o: Rect) -> Rect {
        let x0 = min(x, o.x), y0 = min(y, o.y)
        return Rect(x: x0, y: y0, w: max(x + w, o.x + o.w) - x0, h: max(y + h, o.y + o.h) - y0)
    }
    public var json: [String: Int] { ["x": x, "y": y, "w": w, "h": h] }
}

/// When to send a frame: a changed one at most `fps` times a second, an unchanged one only as a heartbeat after
/// `heartbeat` seconds without a frame.
public struct FramePace: Sendable {
    public var fps: Double
    public var heartbeat: Double
    public private(set) var lastSent: Double?

    public init(fps: Double = 4, heartbeat: Double = 1) {
        self.fps = fps
        self.heartbeat = heartbeat
    }

    public enum Send: Equatable, Sendable { case no, changed, heartbeat }

    /// `changed`: the gate saw a change in this frame (or in one held back since the last sent).
    public func decide(changed: Bool, now: Double) -> Send {
        guard let last = lastSent else { return .changed }
        let gap = now - last
        if changed { return gap >= 1 / max(fps, 0.1) - 0.0005 ? .changed : .no }
        return gap >= heartbeat ? .heartbeat : .no
    }

    public mutating func sent(at t: Double) { lastSent = t }
    public mutating func reset() { lastSent = nil }
}
