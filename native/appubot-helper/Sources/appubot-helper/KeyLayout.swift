import Foundation
import Carbon

/// Which key types a character on the person's own keyboard layout. Key codes are places on the keyboard, not
/// letters: on AZERTY the key at US "q" types "a", so a Cmd+A sent as the US code would be Cmd+Q. Letters and
/// punctuation in a chord go through this table; named keys (Return, arrows, F-keys) keep their fixed codes. On a
/// layout that types no Latin letters, the ASCII-capable layout fills in, so Cmd+C still copies.
///
/// The system's layout calls must run on the main thread: the table is built there (at first use and when the
/// layout changes) and read from any thread.
final class KeyLayout: @unchecked Sendable {
    static let shared = KeyLayout()

    struct Stroke: Equatable {
        let code: CGKeyCode
        let shift: Bool
        let option: Bool
    }

    private let lock = NSLock()
    private var table: [String: Stroke] = [:]
    private var built = false
    private var observer: NSObjectProtocol?

    private init() {
        observer = DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main
        ) { [weak self] _ in self?.rebuild() }
    }

    /// The key for one character on the current layout; nil when no single key types it.
    func stroke(for char: String) -> Stroke? {
        lock.lock()
        let ready = built
        lock.unlock()
        if !ready {
            if Thread.isMainThread { rebuild() } else { DispatchQueue.main.sync { self.rebuild() } }
        }
        lock.lock()
        defer { lock.unlock() }
        return table[char.lowercased()]
    }

    private func rebuild() {
        let kbd = UInt32(LMGetKbdType())
        var next: [String: Stroke] = [:]
        if let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue() { next = KeyLayout.table(source, kbd) }
        if let ascii = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue() {
            for (k, v) in KeyLayout.table(ascii, kbd) where next[k] == nil { next[k] = v }
        }
        lock.lock()
        table = next
        built = true
        lock.unlock()
    }

    private static func table(_ source: TISInputSource, _ kbd: UInt32) -> [String: Stroke] {
        guard let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
        let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
        let shiftMod = UInt32((shiftKey >> 8) & 0xff), optionMod = UInt32((optionKey >> 8) & 0xff)
        let layers: [(UInt32, Bool, Bool)] = [(0, false, false), (shiftMod, true, false), (optionMod, false, true), (shiftMod | optionMod, true, true)]
        return data.withUnsafeBytes { (buf: UnsafeRawBufferPointer) -> [String: Stroke] in
            guard let layout = buf.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return [:] }
            var out: [String: Stroke] = [:]
            // the main keys on every layer before the keypad, so a keypad key never stands in for a shifted one
            for codes in [Array(0...50) + [93, 94], Array(65..<128)] as [[UInt16]] {
                for (mod, shift, option) in layers {
                    for code in codes {
                        var dead: UInt32 = 0
                        var chars = [UniChar](repeating: 0, count: 4)
                        var len = 0
                        guard UCKeyTranslate(layout, code, UInt16(kUCKeyActionDown), mod, kbd, OptionBits(kUCKeyTranslateNoDeadKeysMask),
                                             &dead, chars.count, &len, &chars) == noErr, len == 1 else { continue }
                        let s = String(utf16CodeUnits: chars, count: len).lowercased()
                        guard s.count == 1, let u = s.unicodeScalars.first, u.value >= 0x20, out[s] == nil else { continue }
                        out[s] = Stroke(code: CGKeyCode(code), shift: shift, option: option)
                    }
                }
            }
            return out
        }
    }
}
