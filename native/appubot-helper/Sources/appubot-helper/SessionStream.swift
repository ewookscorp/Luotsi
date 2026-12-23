/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import Foundation
import AppKit
import CoreImage
import CoreMedia
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers
import HeyAppuCore

/// Hey Appu's frames: one ScreenCaptureKit stream for the session, of the display under the pointer or, in Private
/// mode, of one app. Each frame is checked by the change gate (a whole grid of luma points), so an unchanged screen
/// sends only a heartbeat a second; a changed one goes out at most four times a second with the rectangle that
/// changed. Password fields are blacked out before a frame is encoded, and a frame that can't be made safe is held,
/// never sent (SecureFields). Every frame says when its pixels were on screen. Luotsi's own windows are left out
/// unless the person lets the model see them.
final class SessionStream: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    static let lock = NSLock()
    static var current: SessionStream?

    struct Options {
        var fps = 4.0
        var maxEdge = 1280
        var quality = 0.7
        var heartbeat = 1.0
    }

    let options: Options
    let display: DisplayInfo
    /// Private mode's app (its process instance); nil for the whole display
    let bound: ProcessStamp?
    /// what the stream was started with: a start with the same leaves it running
    var key = ""
    private let queue = DispatchQueue(label: "appubot.hey-appu.stream", qos: .userInitiated)
    private var stream: SCStream?
    private let ci = CIContext(options: [.cacheIntermediates: false])
    private let stateLock = NSLock()
    private var stopped = false

    // the stream's queue only
    private var area: FrameArea
    private var areaPending = false
    private var areaSince: UInt64 = 0
    private var lastAreaCheck = 0.0
    private var gate = ChangeGate()
    private var pace: FramePace
    private var pending: Rect?
    private var hold = HoldState()
    private var seq = 0
    /// the newest picture and when it was on screen: a heartbeat resends it when the screen has been still (the
    /// stream itself goes quiet then), and a change held back by the pace goes out with it
    private var last: (buffer: CVPixelBuffer, captured: Double)?
    private var timer: DispatchSourceTimer?

    init(display: DisplayInfo, bound: ProcessStamp?, options: Options) {
        self.display = display
        self.bound = bound
        self.options = options
        pace = FramePace(fps: options.fps, heartbeat: options.heartbeat)
        area = SessionStream.area(display: display, crop: nil, maxEdge: options.maxEdge)
        super.init()
    }

    static func area(display: DisplayInfo, crop: CGRect?, maxEdge: Int) -> FrameArea {
        let r = crop ?? display.bounds
        let (w, h) = FrameArea.size(width: Double(r.width), height: Double(r.height), backing: display.scale, maxEdge: maxEdge)
        return FrameArea(x: Double(r.minX), y: Double(r.minY), width: Double(r.width), height: Double(r.height), pixelsWide: w, pixelsHigh: h)
    }

    func configuration(_ a: FrameArea) -> SCStreamConfiguration {
        let cfg = SCStreamConfiguration()
        cfg.width = a.pixelsWide
        cfg.height = a.pixelsHigh
        let full = display.bounds
        if a.x != Double(full.minX) || a.y != Double(full.minY) || a.width != Double(full.width) || a.height != Double(full.height) {
            cfg.sourceRect = CGRect(x: a.x - Double(full.minX), y: a.y - Double(full.minY), width: a.width, height: a.height)
        }
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, options.fps.rounded())))
        cfg.pixelFormat = kCVPixelFormatType_32BGRA
        cfg.showsCursor = true
        cfg.queueDepth = 5
        return cfg
    }

    func start(filter: SCContentFilter) throws {
        if let pid = bound?.pid, let crop = PrivateRegion.crop(windows: PrivateRegion.windows(of: pid, in: screenWindows()), display: display.bounds) {
            area = SessionStream.area(display: display, crop: crop, maxEdge: options.maxEdge)
        }
        let s = SCStream(filter: filter, configuration: configuration(area), delegate: self)
        try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        let sem = DispatchSemaphore(value: 0)
        let failed = Box<Error?>(nil)
        s.startCapture { err in failed.value = err; sem.signal() }
        if sem.wait(timeout: .now() + 5) == .timedOut { throw HelperError("timeout", "the screen stream did not start") }
        if let e = failed.value { throw HelperError("capture_failed", "screen stream: \(e.localizedDescription)") }
        stream = s
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + 0.25, repeating: 0.25)
        t.setEventHandler { [weak self] in self?.tick() }
        t.resume()
        timer = t
    }

    private func tick() {
        guard !isStopped, let last else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard pace.decide(changed: pending != nil, now: now) != .no else { return }
        emit(last.buffer, captured: last.captured, now: now)
    }

    func stop() {
        stateLock.lock()
        stopped = true
        let s = stream
        stream = nil
        let t = timer
        timer = nil
        stateLock.unlock()
        t?.cancel()
        s?.stopCapture { _ in }
    }

    var isStopped: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return stopped
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        stop()
        heyAppuEvent("stream", ["on": false, "reason": "stopped", "message": error.localizedDescription])
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, !isStopped, sb.isValid, let pb = sb.imageBuffer else { return }
        let info = (CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first
        let status = (info?[.status] as? Int).flatMap(SCFrameStatus.init(rawValue:))
        guard status == nil || status == .complete || status == .idle else { return }
        let displayTime = (info?[.displayTime] as? NSNumber)?.uint64Value
        followApp()
        // a frame made with the area before a switch is never masked or mapped with the new one
        if areaPending { return }
        if let t = displayTime, t < areaSince { return }
        let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
        guard w == area.pixelsWide, h == area.pixelsHigh else { return }
        if status != .idle {
            CVPixelBufferLockBaseAddress(pb, .readOnly)
            let grid = CVPixelBufferGetBaseAddress(pb).map { ChangeGate.grid(bytes: $0, width: w, height: h, bytesPerRow: CVPixelBufferGetBytesPerRow(pb)) }
            CVPixelBufferUnlockBaseAddress(pb, .readOnly)
            if let grid, let changed = gate.feed(grid, width: w, height: h) { pending = pending.map { $0.union(changed) } ?? changed }
        }
        let now = ProcessInfo.processInfo.systemUptime
        let captured = displayTime.map { wallMs(hostTicks: $0) } ?? Date().timeIntervalSince1970 * 1000
        last = (pb, captured)
        guard pace.decide(changed: pending != nil, now: now) != .no else { return }
        emit(pb, captured: captured, now: now)
    }

    private func held(_ why: HeldReason, now: Double) {
        if let change = hold.hold(why, at: now) { say(change) }
    }

    private func say(_ change: HoldState.Change) {
        switch change {
        case .held(let why, let since): heyAppuEvent("held", ["reason": why.rawValue, "since": wallMs(uptime: since).rounded()])
        case .released: heyAppuEvent("released", ["at": (Date().timeIntervalSince1970 * 1000).rounded()])
        }
    }

    private func emit(_ pb: CVPixelBuffer, captured: Double, now: Double) {
        let scope: SecureFieldGuard.Scope
        var keep: [Rect]?
        var windows = 0
        let list = screenWindows()
        if let bound {
            guard bound.alive else {
                held(.noWindow, now: now)
                heyAppuEvent("stream", ["on": false, "reason": "app-exited"])
                stop()
                return
            }
            let own = PrivateRegion.windows(of: bound.pid, in: list)
            let kept = PrivateRegion.keep(windows: own, area: area)
            guard !kept.isEmpty else { return held(.noWindow, now: now) }
            keep = kept
            windows = kept.count
            scope = .app(bound.pid)
        } else {
            let mine = getpid(), parent = getppid()
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            scope = .screen(front: front == mine || front == parent ? nil : front)
            let screen = CGRect(x: area.x, y: area.y, width: area.width, height: area.height)
            windows = list.filter { $0.layer == 0 && $0.onScreen && $0.alpha > 0 && $0.bounds.intersects(screen) && $0.bounds.width >= 8 && $0.bounds.height >= 8 }.count
        }
        let fields: [CGRect]
        switch SecureFields.guardian.verdict(scope) {
        case .hold(let why): return held(why, now: now)
        case .mask(let f): fields = f
        }
        let masks = fields.compactMap { area.pixels(of: $0, margin: 2) }
        guard let jpeg = encode(pb, masks: masks, keep: keep), !isStopped else { return }
        // the app may have quit while the frame was made
        if let bound, !bound.alive { return }
        if let change = hold.sent() { say(change) }
        pace.sent(at: now)
        seq += 1
        var meta: [String: Any] = [
            "seq": seq, "width": area.pixelsWide, "height": area.pixelsHigh, "captured_at": captured.rounded(),
            "display_id": Int(display.id), "origin": ["x": Int(area.x.rounded()), "y": Int(area.y.rounded())], "scale": area.scale, "windows": windows,
        ]
        if let changed = pending { meta["changed_rect"] = changed.json }
        if !masks.isEmpty {
            meta["masked"] = masks.count
            meta["secure"] = masks.prefix(64).map(\.json)
        }
        if bound != nil { meta["private"] = true }
        pending = nil
        heyAppuEvent("frame", ["meta": meta, "jpeg": jpeg.base64EncodedString()])
    }

    /// Black out the password fields (frame pixels, top-left origin); in Private mode, everything outside `keep` too.
    private func encode(_ pb: CVPixelBuffer, masks: [Rect], keep: [Rect]?) -> Data? {
        let img = CIImage(cvPixelBuffer: pb)
        let height = Int(img.extent.height)
        func flip(_ r: Rect) -> CGRect { CGRect(x: r.x, y: height - r.y - r.h, width: r.w, height: r.h) }
        var out = img
        if let keep {
            var black = CIImage(color: .black).cropped(to: img.extent)
            for r in keep { black = img.cropped(to: flip(r)).composited(over: black) }
            out = black
        }
        for r in masks { out = CIImage(color: .black).cropped(to: flip(r)).composited(over: out) }
        guard let cg = ci.createCGImage(out, from: img.extent) else { return nil }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: options.quality] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? data as Data : nil
    }

    /// Private mode: follow the app's windows (moved, resized, a dialog opened) at most once a second. With no window
    /// the crop stays where it was; frames are held meanwhile, never widened to the display.
    private func followApp() {
        guard let pid = bound?.pid, let s = stream, !areaPending else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastAreaCheck >= 1 else { return }
        lastAreaCheck = now
        guard let crop = PrivateRegion.crop(windows: PrivateRegion.windows(of: pid, in: screenWindows()), display: display.bounds) else { return }
        let next = SessionStream.area(display: display, crop: crop, maxEdge: options.maxEdge)
        guard next != area else { return }
        areaPending = true
        s.updateConfiguration(configuration(next)) { [weak self] error in
            let applied = mach_absolute_time()
            self?.queue.async {
                guard let self else { return }
                if error == nil {
                    self.last = nil
                    self.area = next
                    self.areaSince = applied
                    self.gate.reset()
                    self.pending = nil
                }
                self.areaPending = false
            }
        }
    }
}

/// Every window on screen, front to back, as HeyAppuCore reads them.
func screenWindows() -> [ScreenWindow] {
    windowList(onScreenOnly: true).map {
        ScreenWindow(id: $0.id, pid: $0.pid, bounds: $0.bounds, layer: $0.layer, alpha: $0.alpha, onScreen: $0.onScreen, owner: $0.app)
    }
}

/// ha_stream_start {display_id?, private?: {pid, started_at?}, see_appu?, exclude_pids?, fps?, max_edge?, quality?}: the
/// session's frames, as `frame` events ({meta, jpeg}); `held` and `released` say when frames stop and start again
/// because a password field couldn't be hidden. Without `display_id`, the display under the pointer. With `private`,
/// only that app, bound to its process instance: cropped to its windows (8 points around), black outside them, and no
/// frame at all while it shows no window. `exclude_pids`: Luotsi's own processes, left out unless `see_appu`. A start
/// with the same parameters while the stream runs leaves it running (`already`).
func cmdHeyAppuStreamStart(_ p: Params) throws -> Any {
    guard #available(macOS 13.0, *) else { throw HelperError("unsupported", "Hey Appu's frames need macOS 13") }
    guard CGPreflightScreenCaptureAccess() else { throw HelperError.denied("Screen Recording permission is not granted") }
    // a frame can't be checked for password fields without Accessibility, so none is made
    guard AXIsProcessTrusted() else {
        heyAppuEvent("held", ["reason": HeldReason.noAccessibility.rawValue, "since": (Date().timeIntervalSince1970 * 1000).rounded()])
        throw HelperError.denied("Accessibility is off: password fields can't be hidden, so no frames are sent")
    }
    var options = SessionStream.Options()
    if let fps = try p.double("fps") { options.fps = min(4, max(1, fps)) }
    if let edge = try p.int("max_edge") { options.maxEdge = min(1280, max(320, edge)) }
    if let q = try p.double("quality") { options.quality = min(0.9, max(0.3, q)) }
    let bound = p.has("private") ? try ProcessStamp.from(try p.dict("private")) : nil
    let seeAppu = try p.bool("see_appu") ?? false
    let exclude = Set(((try p.array("exclude_pids")) ?? []).compactMap { ($0 as? NSNumber)?.int32Value } + [getpid()])
    let displayParam = try p.int("display_id")
    let key = [String(describing: displayParam), bound.map { "\($0.pid)/\($0.started)" } ?? "-", "\(seeAppu)",
               exclude.sorted().map(String.init).joined(separator: ","), "\(options.fps)/\(options.maxEdge)/\(options.quality)"].joined(separator: "|")
    SessionStream.lock.lock()
    let running = SessionStream.current.flatMap { !$0.isStopped && $0.key == key ? $0 : nil }
    SessionStream.lock.unlock()
    if let running { return streamReply(running, already: true) }
    let displays = activeDisplays()
    guard !displays.isEmpty else { throw HelperError.notFound("no display") }
    guard let content = sckShareableContent() else { throw HelperError("capture_failed", "the screen's contents could not be listed") }
    var display: DisplayInfo
    if let id = try p.int("display_id") {
        display = try resolveDisplay(id, displays)
    } else {
        let at = currentCursor()
        display = displays.first(where: { $0.bounds.contains(at) }) ?? displays[0]
    }
    let filter: SCContentFilter
    if let bound {
        guard let app = content.applications.first(where: { $0.processID == bound.pid }) else {
            throw HelperError.notFound("the app to share has no windows to show")
        }
        if let first = PrivateRegion.windows(of: bound.pid, in: screenWindows()).first, let d = displayFor(rect: first.bounds, displays) { display = d }
        guard let sc = content.displays.first(where: { $0.displayID == display.id }) else { throw HelperError.notFound("display \(display.id) can't be captured") }
        filter = SCContentFilter(display: sc, including: [app], exceptingWindows: [])
    } else {
        guard let sc = content.displays.first(where: { $0.displayID == display.id }) else { throw HelperError.notFound("display \(display.id) can't be captured") }
        let own = seeAppu ? [] : content.applications.filter { exclude.contains($0.processID) }
        filter = SCContentFilter(display: sc, excludingApplications: own, exceptingWindows: [])
    }
    let next = SessionStream(display: display, bound: bound, options: options)
    next.key = key
    SessionStream.lock.lock()
    let old = SessionStream.current
    SessionStream.current = nil
    SessionStream.lock.unlock()
    old?.stop()
    try next.start(filter: filter)
    SessionStream.lock.lock()
    SessionStream.current = next
    SessionStream.lock.unlock()
    heyAppuEvent("stream", ["on": true, "display_id": Int(display.id), "private": bound != nil])
    return streamReply(next, already: false)
}

private func streamReply(_ s: SessionStream, already: Bool) -> [String: Any] {
    var r: [String: Any] = ["display_id": Int(s.display.id), "bounds": rectDict(s.display.bounds), "scale": s.display.scale]
    if let bound = s.bound { r["private"] = bound.json }
    if already { r["already"] = true }
    return r
}

func cmdHeyAppuStreamStop(_ p: Params) throws -> Any {
    SessionStream.lock.lock()
    let s = SessionStream.current
    SessionStream.current = nil
    SessionStream.lock.unlock()
    s?.stop()
    SecureFields.guardian.reset()
    Electron.restore()
    return ["stopped": s != nil]
}
