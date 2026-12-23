import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

public enum TextInput {
    /// Typed text goes out in pieces of at most `size` UTF-16 units, never splitting a character (an emoji, an
    /// accented letter made of two code points), so a stop between pieces leaves no half character behind.
    public static func chunks(_ text: String, size: Int = 20) -> [String] {
        var out: [String] = []
        var current = ""
        var units = 0
        for ch in text {
            let n = String(ch).utf16.count
            if units > 0 && units + n > size {
                out.append(current)
                current = ""
                units = 0
            }
            current.append(ch)
            units += n
        }
        if !current.isEmpty { out.append(current) }
        return out
    }

    /// Text as an editor reports it back: line ends folded to \n and no-break spaces to spaces.
    public static func normalized(_ s: String) -> String {
        s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").replacingOccurrences(of: "\u{00A0}", with: " ")
    }
}

/// A select-all that was checked in the field itself (an app in the background can let a posted Cmd+A go by), kept
/// for the one line after it: typing then replaces the whole text in place. The replace is refused when anything
/// moved in between: another process, another focused element, another value, or another selection.
public struct SelectedAll: Equatable, Sendable {
    public var pid: Int32
    public var started: Double
    /// the field's identity in the helper (its accessibility element's hash)
    public var field: Int
    public var length: Int
    public var valueHash: Int

    public init(pid: Int32, started: Double, field: Int, value: String) {
        self.pid = pid
        self.started = started
        self.field = field
        length = value.utf16.count
        valueHash = value.hashValue
    }

    /// What the field is now, read right before the replace.
    public struct Now: Equatable, Sendable {
        public var pid: Int32
        public var started: Double?
        public var field: Int?
        public var value: String?
        public var selection: (location: Int, length: Int)?

        public init(pid: Int32, started: Double?, field: Int?, value: String?, selection: (location: Int, length: Int)?) {
            self.pid = pid
            self.started = started
            self.field = field
            self.value = value
            self.selection = selection
        }

        public static func == (a: Now, b: Now) -> Bool {
            a.pid == b.pid && a.started == b.started && a.field == b.field && a.value == b.value
                && a.selection?.location == b.selection?.location && a.selection?.length == b.selection?.length
        }
    }

    /// Nil when the replace may go ahead; otherwise what changed.
    public func refusal(_ now: Now) -> String? {
        guard now.pid == pid, let s = now.started, abs(s - started) < 0.002 else { return "the app changed" }
        guard now.field == field else { return "the focus moved" }
        guard let v = now.value, v.utf16.count == length, v.hashValue == valueHash else { return "the text changed" }
        guard let sel = now.selection, sel.location == 0, sel.length == length else { return "the selection changed" }
        return nil
    }
}
