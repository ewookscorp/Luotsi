/**
 * Hey Appu's reader of UI Automation on Windows: what Cua's element walk doesn't say. One PowerShell process, started
 * once, compiles a small reader and answers a line per request (`id op arg` in, one JSON line out), each request on
 * its own thread so a hung app holds up only its own answer:
 * - `focus`: the focused element, system-wide: its process, kind, name, whether it is a password field and its
 *   bounds, and the title of the modal window it sits in;
 * - `scan <pid>`: the bounds of every password field in that process's top-level windows (never their values);
 * - `front`: the window in front, its process, and whether that process runs as administrator (then the hooks can't
 *   see input to it, so Esc can't stop Hey Appu there);
 * - `proc <pid>`: when a process started (ms since 1970) and whether it runs as administrator.
 * Bounds are physical screen pixels (the reader is per-monitor DPI aware, like Cua in the app's process).
 */
import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ScreenRect } from './screen';

export interface UiaFocus { pid: number; role: string; name: string; secure: boolean; rect?: ScreenRect; dialog?: string }
export interface UiaFront { hwnd: number; pid: number; elevated: boolean; started?: number }
export interface UiaProcess { started?: number; elevated: boolean }

/** How the reader's process is started (the app: spawnCommand of Windows PowerShell). */
export type SpawnReader = (exe: string, args: string[]) => ChildProcess;

export class UiaError extends Error {
  constructor(readonly code: 'timeout' | 'no-reader' | 'failed' | 'none', message: string) { super(message); }
}

/** The reader's C#, compiled once per start by PowerShell's Add-Type. */
export const UIA_READER_CS = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Automation;

public static class AppuUia {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int ret);

  static readonly object Gate = new object();
  static bool selfElevated;

  static void Say(string line) { lock (Gate) { Console.Out.WriteLine(line); Console.Out.Flush(); } }

  static string Q(string s) {
    if (s == null) return "null";
    var b = new StringBuilder("\"");
    foreach (var c in s) {
      if (c == '"' || c == '\\') { b.Append('\\'); b.Append(c); }
      else if (c < 32 || (c >= 0x2028 && c <= 0x2029)) b.Append("\\u" + ((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }

  static string R(Rect r) {
    if (r.IsEmpty || double.IsInfinity(r.Width) || double.IsNaN(r.Width) || r.Width <= 0 || r.Height <= 0) return "null";
    return "{\"x\":" + Math.Round(r.X) + ",\"y\":" + Math.Round(r.Y) + ",\"width\":" + Math.Round(r.Width) + ",\"height\":" + Math.Round(r.Height) + "}";
  }

  static bool Elevated(uint pid, out long started) {
    started = 0;
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return true;
    try {
      long c, e, k, u;
      if (GetProcessTimes(h, out c, out e, out k, out u)) started = (c - 116444736000000000L) / 10000;
      IntPtr t;
      if (!OpenProcessToken(h, 0x8, out t)) return true;
      try { int v, n; return GetTokenInformation(t, 20, out v, 4, out n) && v != 0; } finally { CloseHandle(t); }
    } finally { CloseHandle(h); }
  }

  static string Focus() {
    AutomationElement e = AutomationElement.FocusedElement;
    if (e == null) return "{\"none\":true}";
    var cur = e.Current;
    string dialog = null;
    try {
      var walker = TreeWalker.ControlViewWalker;
      for (var p = walker.GetParent(e); p != null && p != AutomationElement.RootElement; p = walker.GetParent(p)) {
        if (p.Current.ControlType != ControlType.Window) continue;
        object pat;
        if (p.TryGetCurrentPattern(WindowPattern.Pattern, out pat) && ((WindowPattern)pat).Current.IsModal) { dialog = p.Current.Name; break; }
      }
    } catch (Exception) { }
    return "{\"pid\":" + cur.ProcessId + ",\"role\":" + Q(cur.ControlType.ProgrammaticName.Replace("ControlType.", "")) + ",\"name\":" + Q(cur.IsPassword ? "" : cur.Name)
      + ",\"secure\":" + (cur.IsPassword ? "true" : "false") + ",\"rect\":" + R(cur.BoundingRectangle) + (dialog == null ? "" : ",\"dialog\":" + Q(dialog)) + "}";
  }

  static string Scan(int pid) {
    var cache = new CacheRequest();
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.TreeScope = TreeScope.Element;
    var rects = new List<string>();
    using (cache.Activate()) {
      var tops = AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, pid));
      var cond = new AndCondition(new PropertyCondition(AutomationElement.IsPasswordProperty, true), new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
      foreach (AutomationElement top in tops) {
        foreach (AutomationElement f in top.FindAll(TreeScope.Descendants, cond)) {
          string r = R(f.Cached.BoundingRectangle);
          if (r != "null") rects.Add(r);
        }
      }
    }
    return "{\"rects\":[" + string.Join(",", rects) + "]}";
  }

  static string Front() {
    IntPtr w = GetForegroundWindow();
    if (w == IntPtr.Zero) return "{\"none\":true}";
    uint pid;
    GetWindowThreadProcessId(w, out pid);
    long started;
    bool up = Elevated(pid, out started) && !selfElevated;
    return "{\"hwnd\":" + w.ToInt64() + ",\"pid\":" + pid + ",\"elevated\":" + (up ? "true" : "false") + (started > 0 ? ",\"started\":" + started : "") + "}";
  }

  static string Proc(uint pid) {
    long started;
    bool up = Elevated(pid, out started) && !selfElevated;
    return "{\"elevated\":" + (up ? "true" : "false") + (started > 0 ? ",\"started\":" + started : "") + "}";
  }

  public static void Run() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    long ignored;
    selfElevated = Elevated((uint)Process.GetCurrentProcess().Id, out ignored);
    Say("{\"ready\":true}");
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var parts = line.Trim().Split(' ');
      if (parts.Length < 2) continue;
      string id = parts[0], op = parts[1], arg = parts.Length > 2 ? parts[2] : "";
      ThreadPool.QueueUserWorkItem(delegate {
        string body;
        try {
          if (op == "focus") body = Focus();
          else if (op == "scan") body = Scan(int.Parse(arg));
          else if (op == "front") body = Front();
          else if (op == "proc") body = Proc(uint.Parse(arg));
          else body = "{\"error\":\"unknown\"}";
        } catch (Exception x) { body = "{\"error\":" + Q(x.GetType().Name) + "}"; }
        Say("{\"id\":" + id + ",\"r\":" + body + "}");
      });
    }
  }
}
`;

/** The PowerShell that compiles the reader and runs it on stdin and stdout. */
export const UIA_READER_PS = `$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
${UIA_READER_CS}
'@
[AppuUia]::Run()
`;

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const rect = (v: unknown): ScreenRect | undefined => {
  const o = v as Record<string, unknown> | null;
  const x = num(o?.x), y = num(o?.y), width = num(o?.width), height = num(o?.height);
  return x !== undefined && y !== undefined && width !== undefined && height !== undefined && width > 0 && height > 0 ? { x, y, width, height } : undefined;
};

/** The reader's client: one process for the app's life, started on first use and again after it exits. */
export class UiaReader {
  private child?: ChildProcess;
  private ready?: Promise<void>;
  private next = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(private readonly spawn: SpawnReader, private readonly opts: { exe: string; scriptPath: string; startMs?: number }) {}

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = this.spawn(this.opts.exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.opts.scriptPath]);
      } catch (e) {
        this.ready = undefined;
        reject(new UiaError('no-reader', String(e)));
        return;
      }
      this.child = child;
      const timer = setTimeout(() => { this.stop(); reject(new UiaError('no-reader', 'the UI Automation reader did not start')); }, this.opts.startMs ?? 20_000);
      const gone = (why: string): void => {
        clearTimeout(timer);
        if (this.child === child) { this.child = undefined; this.ready = undefined; }
        for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new UiaError('no-reader', why)); }
        this.pending.clear();
        reject(new UiaError('no-reader', why));
      };
      child.on('error', (e) => gone(String(e)));
      child.on('exit', () => gone('the UI Automation reader exited'));
      child.stdin?.on('error', () => undefined);
      if (!child.stdout) { gone('no output'); return; }
      createInterface({ input: child.stdout }).on('line', (line) => {
        let msg: Record<string, unknown>;
        try { msg = JSON.parse(line) as Record<string, unknown>; } catch { return; }
        if (msg.ready === true) { clearTimeout(timer); resolve(); return; }
        const id = num(msg.id);
        const p = id === undefined ? undefined : this.pending.get(id);
        if (!p) return;
        this.pending.delete(id!);
        clearTimeout(p.timer);
        const r = (msg.r ?? {}) as Record<string, unknown>;
        if (typeof r.error === 'string') p.reject(new UiaError('failed', r.error));
        else p.resolve(r);
      });
    });
    return this.ready;
  }

  private async ask(op: string, arg: string, timeoutMs: number): Promise<Record<string, unknown>> {
    await this.start();
    const child = this.child;
    if (!child?.stdin || child.stdin.destroyed) throw new UiaError('no-reader', 'the UI Automation reader is not running');
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new UiaError('timeout', `${op} took longer than ${timeoutMs} ms`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin!.write(`${id} ${op}${arg ? ` ${arg}` : ''}\n`);
    });
  }

  /** The focused element system-wide; UiaError 'none' when nothing has focus. */
  async focus(timeoutMs: number): Promise<UiaFocus> {
    const r = await this.ask('focus', '', timeoutMs);
    if (r.none === true) throw new UiaError('none', 'nothing has focus');
    const out: UiaFocus = { pid: num(r.pid) ?? 0, role: String(r.role ?? ''), name: String(r.name ?? ''), secure: r.secure === true };
    const at = rect(r.rect);
    if (at) out.rect = at;
    if (typeof r.dialog === 'string' && r.dialog) out.dialog = r.dialog;
    return out;
  }

  async scan(pid: number, timeoutMs: number): Promise<ScreenRect[]> {
    const r = await this.ask('scan', String(Math.trunc(pid)), timeoutMs);
    return Array.isArray(r.rects) ? r.rects.map(rect).filter((x): x is ScreenRect => !!x) : [];
  }

  async front(timeoutMs: number): Promise<UiaFront | undefined> {
    const r = await this.ask('front', '', timeoutMs);
    if (r.none === true) return undefined;
    const started = num(r.started);
    return { hwnd: num(r.hwnd) ?? 0, pid: num(r.pid) ?? 0, elevated: r.elevated === true, ...(started ? { started } : {}) };
  }

  async process(pid: number, timeoutMs: number): Promise<UiaProcess> {
    const r = await this.ask('proc', String(Math.trunc(pid)), timeoutMs);
    const started = num(r.started);
    return { elevated: r.elevated === true, ...(started ? { started } : {}) };
  }

  stop(): void {
    const c = this.child;
    this.child = undefined;
    this.ready = undefined;
    if (c) { c.stdin?.end(); c.kill(); }
  }
}
