import Foundation
import AppKit
import HeyAppuCore

// What Hey Appu's commands share in the helper: its events on stdout, process stamps, and the stop generation.

/// One of Hey Appu's unasked events: {"event":"heyappu","kind":…}. Times are ms since 1970.
func heyAppuEvent(_ kind: String, _ fields: [String: Any] = [:]) {
    var f = fields
    f["kind"] = kind
    Output.shared.event("heyappu", f)
}

/// ms since 1970 for a moment on the system's uptime clock (seconds, ProcessInfo.systemUptime's).
func wallMs(uptime: Double) -> Double {
    Date().timeIntervalSince1970 * 1000 - (ProcessInfo.processInfo.systemUptime - uptime) * 1000
}

/// ms since 1970 for a host-time instant (mach_absolute_time ticks, as ScreenCaptureKit stamps a frame with).
func wallMs(hostTicks: UInt64) -> Double {
    var tb = mach_timebase_info_data_t()
    guard mach_timebase_info(&tb) == 0, tb.denom != 0 else { return Date().timeIntervalSince1970 * 1000 }
    let nowTicks = mach_absolute_time()
    let ago = nowTicks >= hostTicks ? Double(nowTicks - hostTicks) * Double(tb.numer) / Double(tb.denom) / 1e6 : 0
    return Date().timeIntervalSince1970 * 1000 - ago
}

extension ProcessStamp {
    /// The process running under `pid` now, with its kernel start time; nil when none is.
    static func of(_ pid: pid_t) -> ProcessStamp? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0, size > 0, info.kp_proc.p_pid == pid else { return nil }
        let t = info.kp_proc.p_starttime
        return ProcessStamp(pid: pid, started: Double(t.tv_sec) + Double(t.tv_usec) / 1e6)
    }

    /// Still the same process instance running under its pid.
    var alive: Bool { matches(ProcessStamp.of(pid)) }

    /// From a request's {pid, started_at (ms since 1970)?}: the running process, and only that instance when a
    /// start time is given.
    static func from(_ d: [String: Any]?) throws -> ProcessStamp {
        guard let d, let pid = (d["pid"] as? NSNumber)?.int32Value, pid > 0 else { throw HelperError.invalid("an app needs its 'pid'") }
        guard let now = ProcessStamp.of(pid) else { throw HelperError("not_found", "no process \(pid) is running") }
        if let ms = (d["started_at"] as? NSNumber)?.doubleValue, !now.matches(ProcessStamp(pid: pid, started: ms / 1000)) {
            throw HelperError("not_found", "process \(pid) is not the app that was named (it exited and the pid was reused)")
        }
        return now
    }

    var json: [String: Any] {
        var o: [String: Any] = ["pid": Int(pid), "started_at": (started * 1000).rounded()]
        if let app = NSRunningApplication(processIdentifier: pid) {
            o["name"] = app.localizedName ?? ""
            if let b = app.bundleIdentifier { o["bundle_id"] = b }
        }
        return o
    }
}

/// The stop generation. Every Hey Appu line carries the generation it was made in; a stop raises the floor, and a
/// line made before it is never sent, even one already queued behind the stop.
enum Generation {
    private static var floor = 0
    private static let lock = NSLock()

    static func raise(to gen: Int) {
        lock.lock()
        floor = max(floor, gen)
        lock.unlock()
    }

    static func stale(_ gen: Int) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return gen < floor
    }
}

/// Is this protocol line Hey Appu's stop (`ha_release`)? Read as the line comes in, before its turn in the queue:
/// the floor goes up and whatever is still sending stops at once.
func heyAppuStop(_ line: String) -> Bool {
    guard line.contains("ha_release"),
          let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
          object["cmd"] as? String == "ha_release" else { return false }
    if let gen = ((object["params"] as? [String: Any])?["gen"] as? NSNumber)?.intValue { Generation.raise(to: gen) }
    return true
}

/// ha_release {gen}: lets go of every key and button (a button goes up where it went down), and drops the lines
/// made before `gen`.
func cmdHeyAppuRelease(_ p: Params) throws -> Any {
    if let gen = try p.int("gen") { Generation.raise(to: gen) }
    Interrupt.clear()
    HeyAppuSender.shared.forget()
    return ["released": releaseInput()] as [String: Any]
}
