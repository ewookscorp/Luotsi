/**
 * Live mode: one realtime voice call (liveCall.ts: OpenAI's realtime voice through the person's Codex and ChatGPT
 * sign-in) that hears the person, watches the screen and acts through tools. This is the call's brain on this
 * computer. It reads the realtime events the call's data channel carries and writes the ones it sends back; whoever
 * holds the channel passes them through (`LiveLink`, `receive`).
 *
 * - **Tools:** `act` (lines of the plan grammar, with targets named as `@"description"` or a ref from `find`, never
 *   coordinates), `find` (a ref, and a circle drawn round the target), `check` (a yes/no fast check on the screen),
 *   `say`, `draw` and `task`. Every line goes through the session's own path for a line (`LiveHost.dispatch`):
 *   the mode, the gate, the confirm pill, the stop check and the send, the same as a planned line.
 * - **Barge-in:** a reply only acts once it is finished. Its function calls wait for the reply's end and run only when
 *   it completed; when the person starts talking first, or the reply was cancelled or cut short, its calls are dropped
 *   unrun and its words with them.
 * - **A pending confirm blocks everything:** while the confirm pill waits for the person, every other tool call is
 *   refused, and only one `act` runs at a time.
 * - **The screen as video:** changed frames at about one a second while the person talks or a tool is at work, one
 *   every 3 s otherwise, and nothing while frames are held. Only the newest few pictures stay in the conversation.
 * - **Refs** (`t1`, `t2`…) are targets `find` found, read again on the newest element table each time they are used.
 */
import {
  HEY_APPU_LIMITS, heyAppuActs,
  type HeyAppuCommand, type HeyAppuElementTable, type HeyAppuImage, type HeyAppuLine, type HeyAppuPlatform, type HeyAppuVerb,
} from '@appubot/protocol';
import type { Clock, CreateLineParser, Decider, ElementStore, Frame, FrameStore, SendRefusal } from '../contracts';
import { readAnswers } from '../decider';
import { cleanLine } from '../grammar';
import type { LineOutcome } from '../planner';
import type { TaskList } from '../tasks';
import type { Found, LiveResolver } from './resolve';

/* ---------- what the realtime voice is told ---------- */

const OS: Record<HeyAppuPlatform, string> = { mac: 'Mac', windows: 'Windows computer', linux: 'Linux computer' };
const MOD: Record<HeyAppuPlatform, string> = { mac: 'cmd', windows: 'ctrl', linux: 'ctrl' };

/** The realtime voice's instructions, in our own words. */
export function livePrompt(platform: HeyAppuPlatform): string {
  const mod = MOD[platform];
  return `You are Appu, a voice assistant that can see and use the person's ${OS[platform]}. You hear them live and see their screen as pictures, about one a second while things happen (the newest picture is the screen now).

Act with your tools as soon as the request is clear, even before they finish talking. Plain steps need no permission; the computer asks the person itself before anything risky. Keep spoken replies to a few words and never read out coordinates or element numbers.

Tools:
- act(lines): run steps in order, one per item:
    click @"target"    double @"target"    move @"target"    scroll @"target" 0 5    drag @"from" @"to"
    type @"field" "text"    type "text"    focus @"target"    press return    press ${mod}+a    open "App or link"    wait 500
  @"target" is a short description of something on the screen ("search field", "Send button", "second result"), or a ref from find (@t1). Never write pixel coordinates.
- find(target): whether something is on the screen and where; gives a ref like t1 and circles it for the person.
- check(question): a yes/no question about the screen now, answered by a fast checker. Use it to confirm an outcome instead of guessing.
- say(text): show a short message on the screen, for things the person must read.
- draw(lines): show the person where, never acting, one per item:
    circle @"target"    box @"target" "label"    step 1 @"target" "Type here"    label @"target" "This one"    arrow @"target"    answer "a written answer"    clear
- task(op, text): op "add" notes a task for later, "done" marks one finished (text is its id), "list" lists them.

While the computer waits for the person to confirm a step, every tool is refused: wait for their answer. If a tool fails, fix it or tell the person in a few words. Follow corrections. Spelled letters mean that exact word.`;
}

/** The tools, as the realtime API takes them. */
export const LIVE_TOOLS = [
  {
    type: 'function', name: 'act',
    description: 'Run steps on the computer in order (click @"target", type "text", press KEYS, scroll, open, wait). Name targets with @"description" or a find ref, never coordinates.',
    parameters: { type: 'object', properties: { lines: { type: 'array', items: { type: 'string' }, description: 'One step per item.' } }, required: ['lines'] },
  },
  {
    type: 'function', name: 'find',
    description: 'Find something on the screen by description. Gives a ref (t1, t2…) for act and draw, or found=false.',
    parameters: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] },
  },
  {
    type: 'function', name: 'check',
    description: 'Ask a fast checker a yes/no question about the screen now, like "Is the message in the Sent list?".',
    parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  },
  {
    type: 'function', name: 'say',
    description: 'Show the person a short message on the screen.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    type: 'function', name: 'draw',
    description: 'Draw on the screen to show the person where (circle, box, step badge, label, arrow, answer card, clear). Never acts.',
    parameters: { type: 'object', properties: { lines: { type: 'array', items: { type: 'string' }, description: 'One drawing per item.' } }, required: ['lines'] },
  },
  {
    type: 'function', name: 'task',
    description: 'The task list: add a task for later, mark one done, or list them.',
    parameters: { type: 'object', properties: { op: { type: 'string', enum: ['add', 'done', 'list'] }, text: { type: 'string' } }, required: ['op'] },
  },
] as const;

/* ---------- the ports ---------- */

/** The call's events channel: what goes back to the realtime API. */
export interface LiveLink { send(event: Record<string, unknown>): void }

/** What the session gives a Live run. */
export interface LiveHost {
  readonly runId: string;
  readonly platform: HeyAppuPlatform;
  readonly clock: Clock;
  readonly frames: FrameStore;
  readonly elements: ElementStore;
  readonly createParser: CreateLineParser;
  readonly tasks: TaskList;
  /** aborted when the Live run stops (Esc, a stop, the call ending) */
  readonly signal: AbortSignal;
  /** the fast check for `check` and the target chooser */
  decider(): Decider | undefined;
  /** each frame from the helper as it comes */
  onFrame(listener: (frame: Frame) => void): () => void;
  /** the session's path for a line (origin `live`): de-duplication, the mode, the gate, the confirm pill, the stop check, the send */
  dispatch(cmd: HeyAppuCommand, frame: Frame): Promise<LineOutcome>;
  /** the confirm pill is up and waits for the person */
  confirming(): boolean;
  say(text: string): void;
  tasksChanged?(): void;
  /** what the person said, and what the voice says, as it comes (`final`: the whole of it) */
  heard?(text: string, final: boolean): void;
  said?(text: string, final: boolean): void;
  /** the person cut a reply off */
  interrupted?(): void;
  /** a frame as the call takes it (made small enough for the channel); absent: the frame's own JPEG */
  image?(frame: Frame): Promise<HeyAppuImage | undefined>;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
}

export interface LiveOptions {
  /** between frames while the person talks or a tool works, and otherwise (ms) */
  busyGapMs?: number;
  idleGapMs?: number;
  /** a tool counts as working this long after it ended, the person as talking this long after they stopped (ms) */
  toolHoldMs?: number;
  voiceHoldMs?: number;
  /** an unchanged screen is sent again after this long, so the call doesn't go idle (ms) */
  keepaliveMs?: number;
  /** pictures kept in the conversation */
  keepImages?: number;
  /** a picture larger than this (base64 characters) isn't sent */
  maxImageChars?: number;
  /** how often the frame pump looks (ms); 0: never on its own (tests call `tick`) */
  tickMs?: number;
}

/** a picture's base64 at most, so one event fits a WebRTC data channel message (256 KiB) */
export const LIVE_IMAGE_CHARS = 240_000;

const DEFAULTS: Required<LiveOptions> = {
  busyGapMs: 1_000, idleGapMs: 3_000, toolHoldMs: 4_000, voiceHoldMs: 1_000, keepaliveMs: 60_000, keepImages: 2, maxImageChars: LIVE_IMAGE_CHARS, tickMs: 100,
};

/** lines one `act` or `draw` call may carry */
export const LIVE_LINES = 12;
/** call ids remembered, so a call the channel delivers again is answered again and never runs twice */
const ANSWERED = 64;
/** a raw coordinate this close to a found target counts as that target (frame pixels) */
const NEAR_PX = 16;
/** how long `act` lets a target appear, and `find` */
const ACT_WAIT_MS = 1_500;
const FIND_WAIT_MS = 600;
/** `check` looks at a frame captured this long after the last step, waiting at most `CHECK_WAIT_MS` */
const CHECK_AFTER_MS = 150;
const CHECK_WAIT_MS = 1_200;

/** what `act` may run, and `draw` */
const ACT_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['click', 'double', 'drag', 'scroll', 'type', 'press', 'hold', 'release', 'wait', 'open', 'move', 'elPress', 'elType', 'elFocus']);
const DRAW_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['point', 'elPoint', 'draw']);
/** first words whose `@target` stands for a place (pointer steps and drawings) */
const POINTER_WORDS = new Set(['click', 'tap', 'double', 'doubleclick', 'move', 'hover', 'scroll', 'drag', 'point', 'type', 'focus', 'press',
  'box', 'highlight', 'circle', 'ellipse', 'arrow', 'step', 'label', 'card', 'answer']);
/** first words of pointer steps that must name their target, never a bare coordinate */
const NO_RAW = new Set(['click', 'tap', 'double', 'doubleclick', 'move', 'hover', 'scroll', 'drag']);

const REFUSAL_WORDS: Record<SendRefusal, string> = {
  'no-target': 'there is no app to act in: open it first',
  'off-target': "that is outside the app's windows",
  'not-found': 'nothing by that name could be opened',
  disabled: 'that is disabled',
  'background-focus': 'the app would not take focus in the background',
  'stale-element': 'that element changed: find it again',
  changed: 'the screen changed before it ran',
  stopped: 'it was stopped',
  unsupported: "that can't run here",
};

/** a line's outcome in a few words, for the realtime voice */
export function outcomeWords(out: LineOutcome): string {
  switch (out.kind) {
    case 'sent': return 'done';
    case 'denied': return `refused: ${out.reason}`;
    case 'declined': return 'the person said no';
    case 'refused': return `not run: ${REFUSAL_WORDS[out.refusal]}`;
    case 'skipped': return 'stopped';
    case 'handed-off': return 'handed to a bot';
    case 'failed': return `failed: ${out.message}`;
  }
}

/* ---------- refs in a line ---------- */

const REF = /@(?:"([^"\n]{1,200})"|'([^'\n]{1,200})'|(t\d{1,4})\b)/g;

type Resolved = { ok: true; lines: string[]; frame?: Frame; table?: HeyAppuElementTable } | { ok: false; error: string };

/** A target's place written for one line: `#N` for a row, else the frame pixels the line's verb needs. */
function placeText(verb: string, f: Found, row: boolean): string {
  if (row && f.row) return `#${f.row.element.n}`;
  const { x, y } = f;
  switch (verb) {
    case 'circle': return `${x} ${y} 24`;
    case 'box': case 'highlight': case 'ellipse': return `${Math.max(0, x - 30)} ${Math.max(0, y - 15)} 60 30`;
    case 'arrow': return `${Math.max(0, x - 60)} ${Math.max(0, y - 60)} ${x} ${y}`;
    default: return `${x} ${y}`;
  }
}

/* ---------- the agent ---------- */

interface Call { callId: string; name: string; args: string }
interface Reply { calls: Call[]; text: string; dropped: boolean }
type Result = Record<string, unknown> & { ok: boolean };

export class LiveAgent {
  private readonly o: Required<LiveOptions>;
  private readonly replies = new Map<string, Reply>();
  private readonly answered = new Map<string, Result>();
  private readonly running = new Set<string>();
  private readonly refs = new Map<string, Found>();
  private readonly images: string[] = [];
  private readonly offFrame: () => void;
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  private acting = false;
  private calls = 0;
  private imageSeq = 0;
  private tools = 0;
  private talking = false;
  private lastVoiceAt = -Infinity;
  private lastToolAt = -Infinity;
  private lastActAt: number | undefined;
  private lastSentAt = -Infinity;
  private lastSent: Frame['meta'] | undefined;
  private dirty = false;
  private sending = false;
  heardText = '';
  readonly metrics = { framesSent: 0, framesTooBig: 0, toolCalls: 0, droppedCalls: 0, refused: 0, repeatedCalls: 0, interrupts: 0, errors: [] as string[] };

  constructor(private readonly host: LiveHost, private readonly link: LiveLink, private readonly resolver: LiveResolver, options: LiveOptions = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.offFrame = host.onFrame((f) => this.frame(f));
    host.signal.addEventListener('abort', () => this.close(), { once: true });
  }

  /** The call connected: give the voice its instructions and tools, and start the screen. */
  start(): void {
    if (this.closed) return;
    this.link.send({ type: 'session.update', session: { type: 'realtime', instructions: livePrompt(this.host.platform), tools: LIVE_TOOLS, tool_choice: 'auto' } });
    if (this.o.tickMs > 0) {
      this.timer = setInterval(() => void this.tick(), this.o.tickMs);
      this.timer.unref?.();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.offFrame();
    this.replies.clear();
  }

  private now(): number { return this.host.clock.now(); }

  /* ---------- the screen ---------- */

  private frame(f: Frame): void {
    const m = f.meta;
    const was = this.lastSent;
    if (!was || m.changedRect || m.windows !== was.windows || m.displayId !== was.displayId || m.width !== was.width || m.height !== was.height) this.dirty = true;
  }

  /** the time between frames now: short while the person talks or a tool works */
  frameGap(): number {
    const now = this.now();
    const busy = this.talking || now - this.lastVoiceAt < this.o.voiceHoldMs || now - this.lastToolAt < this.o.toolHoldMs || this.tools > 0;
    return busy ? this.o.busyGapMs : Math.max(this.o.busyGapMs, this.o.idleGapMs);
  }

  /** The frame pump: the newest frame goes to the call when it changed and its gap has passed. */
  async tick(): Promise<void> {
    if (this.closed || this.sending) return;
    if (this.host.frames.held()) { this.dirty = false; return; }
    const f = this.host.frames.latest();
    if (!f) return;
    const since = this.now() - this.lastSentAt;
    const keepalive = since >= this.o.keepaliveMs;
    if (!this.dirty && !keepalive) return;
    if (since < this.frameGap()) return;
    this.sending = true;
    try {
      const image = this.host.image ? await this.host.image(f).catch(() => undefined) : { mime: 'image/jpeg' as const, data: Buffer.from(f.jpeg).toString('base64') };
      if (this.closed) return;
      this.lastSentAt = this.now();
      if (!image || image.data.length > this.o.maxImageChars) { this.metrics.framesTooBig++; return; }
      const id = `ha_screen_${++this.imageSeq}`;
      this.link.send({
        type: 'conversation.item.create',
        item: {
          id, type: 'message', role: 'user',
          content: [{ type: 'input_text', text: `The screen now (${f.meta.width}×${f.meta.height}).` }, { type: 'input_image', image_url: `data:${image.mime};base64,${image.data}` }],
        },
      });
      this.images.push(id);
      while (this.images.length > this.o.keepImages) this.link.send({ type: 'conversation.item.delete', item_id: this.images.shift() });
      this.lastSent = f.meta;
      this.dirty = false;
      this.metrics.framesSent++;
    } finally {
      this.sending = false;
    }
  }

  /* ---------- the call's events ---------- */

  private reply(id: unknown): Reply | undefined {
    if (typeof id !== 'string' || !id) return undefined;
    let r = this.replies.get(id);
    if (!r) { r = { calls: [], text: '', dropped: false }; this.replies.set(id, r); }
    return r;
  }

  /** One event from the call's data channel. */
  receive(event: unknown): void {
    if (this.closed || !event || typeof event !== 'object') return;
    const e = event as Record<string, unknown>;
    const response = (e.response && typeof e.response === 'object' ? e.response : {}) as Record<string, unknown>;
    switch (e.type) {
      case 'response.created': this.reply(response.id); return;
      case 'response.output_item.done': {
        const item = (e.item && typeof e.item === 'object' ? e.item : {}) as Record<string, unknown>;
        if (item.type !== 'function_call') return;
        const r = this.reply(e.response_id);
        // a call the reply didn't finish writing never runs
        if (!r || item.status !== 'completed' || typeof item.call_id !== 'string' || typeof item.name !== 'string') return;
        r.calls.push({ callId: item.call_id, name: item.name, args: typeof item.arguments === 'string' ? item.arguments : '{}' });
        return;
      }
      case 'response.output_audio_transcript.delta': case 'response.output_text.delta': {
        const r = this.reply(e.response_id);
        if (!r || r.dropped || typeof e.delta !== 'string') return;
        r.text += e.delta;
        this.host.said?.(r.text.slice(-HEY_APPU_LIMITS.answerChars), false);
        return;
      }
      case 'response.done': {
        const id = response.id;
        const r = typeof id === 'string' ? this.replies.get(id) : undefined;
        if (typeof id === 'string') this.replies.delete(id);
        if (!r) return;
        if (r.dropped || response.status !== 'completed') { this.metrics.droppedCalls += r.calls.length; return; }
        if (r.text.trim()) this.host.said?.(r.text.trim().slice(-HEY_APPU_LIMITS.answerChars), true);
        if (r.calls.length) void this.run(r.calls);
        return;
      }
      case 'input_audio_buffer.speech_started': {
        this.talking = true;
        this.lastVoiceAt = this.now();
        this.heardText = '';
        // barge-in: whatever reply is still being written is dropped, and none of its calls run
        const open = [...this.replies.values()].filter((r) => !r.dropped);
        for (const r of open) { r.dropped = true; this.metrics.droppedCalls += r.calls.length; r.calls = []; }
        if (open.length) { this.metrics.interrupts++; this.link.send({ type: 'response.cancel' }); this.host.interrupted?.(); }
        return;
      }
      case 'input_audio_buffer.speech_stopped':
        this.talking = false;
        this.lastVoiceAt = this.now();
        return;
      case 'conversation.item.input_audio_transcription.delta':
        if (typeof e.delta === 'string') { this.heardText += e.delta; this.host.heard?.(this.heardText.slice(-2_000), false); }
        return;
      case 'conversation.item.input_audio_transcription.completed':
        if (typeof e.transcript === 'string') { this.heardText = ''; this.host.heard?.(e.transcript.slice(-2_000), true); }
        return;
      case 'error': {
        const err = (e.error && typeof e.error === 'object' ? e.error : {}) as Record<string, unknown>;
        const text = String(err.code ?? err.message ?? 'error').slice(0, 200);
        this.metrics.errors.push(text);
        if (this.metrics.errors.length > 20) this.metrics.errors.shift();
        return;
      }
      default:
    }
  }

  /* ---------- tool calls ---------- */

  /** A finished reply's calls, in order; one answer each, then the voice goes on. */
  private async run(calls: Call[]): Promise<void> {
    this.tools++;
    let answered = 0;
    try {
      for (const c of calls) {
        if (this.closed) return;
        const before = this.answered.get(c.callId);
        if (before) { this.metrics.repeatedCalls++; this.output(c, before); answered++; continue; }
        if (this.running.has(c.callId)) { this.metrics.repeatedCalls++; continue; }
        this.running.add(c.callId);
        let result: Result;
        try {
          result = await this.call(c);
        } catch (e) {
          result = { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
        } finally {
          this.running.delete(c.callId);
        }
        this.answered.set(c.callId, result);
        while (this.answered.size > ANSWERED) this.answered.delete(this.answered.keys().next().value!);
        if (this.closed) return;
        this.output(c, result);
        answered++;
      }
      if (answered && !this.closed) this.link.send({ type: 'response.create' });
    } finally {
      this.tools--;
      this.lastToolAt = this.now();
    }
  }

  private output(c: Call, result: Result): void {
    this.link.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.callId, output: JSON.stringify(result) } });
  }

  private async call(c: Call): Promise<Result> {
    this.metrics.toolCalls++;
    if (this.host.signal.aborted) return { ok: false, error: 'stopped by the person' };
    // nothing else runs while the confirm pill waits for the person
    if (this.host.confirming()) { this.metrics.refused++; return { ok: false, error: 'waiting for the person to confirm a step: nothing else runs until they answer' }; }
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(c.args || '{}');
      args = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return { ok: false, error: 'the arguments were not JSON' };
    }
    const text = (k: string): string => (typeof args[k] === 'string' ? (args[k] as string) : '');
    const lines = (): string[] => {
      const v = args.lines;
      const list = Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string') : typeof v === 'string' ? v.split('\n') : [];
      return list.map((l) => l.trim()).filter(Boolean);
    };
    switch (c.name) {
      case 'act': return this.act(lines());
      case 'draw': return this.draw(lines());
      case 'find': return this.find(text('target'));
      case 'check': return this.check(text('question'));
      case 'say': {
        const t = text('text').trim();
        if (!t) return { ok: false, error: 'say needs text' };
        this.host.say(t.slice(0, 300));
        return { ok: true };
      }
      case 'task': return this.task(text('op'), text('text'));
      default: return { ok: false, error: `there is no tool ${c.name.slice(0, 40)}` };
    }
  }

  /** a ref for a target: the same target found again keeps its ref */
  private ref(f: Found): string {
    for (const [k, v] of this.refs) if (v.row && f.row && v.row.element.n === f.row.element.n && v.frameSeq === f.frameSeq) return k;
    const key = `t${this.refs.size + 1}`;
    this.refs.set(key, f);
    return key;
  }

  /** `@"description"` and `@tN` in one line, found on the screen and written as `#N` or frame pixels */
  private async resolve(raw: string, waitMs: number): Promise<Resolved> {
    const line = cleanLine(raw);
    const verb = (/^([A-Za-z_]+)/.exec(line)?.[1] ?? '').toLowerCase();
    const refs = [...line.matchAll(REF)];
    if (!refs.length || !POINTER_WORDS.has(verb)) {
      if (NO_RAW.has(verb) && /\d/.test(line) && !this.nearRefs(line)) return { ok: false, error: `"${raw.slice(0, 80)}": name the target with @"description" or a find ref, not coordinates` };
      return { ok: true, lines: [line] };
    }
    const found: Found[] = [];
    for (const m of refs) {
      const desc = m[1] ?? m[2];
      let f: Found | undefined;
      if (desc) {
        f = await this.resolver.find(desc, this.host.signal, { waitMs });
        if (!f) return { ok: false, error: `couldn't find "${desc.slice(0, 80)}" on the screen` };
        this.ref(f);
      } else {
        const known = this.refs.get(m[3]!);
        if (!known) return { ok: false, error: `there is no ref ${m[3]}` };
        f = await this.resolver.again(known, this.host.signal);
        if (!f) return { ok: false, error: `${m[3]} is no longer on the screen: find it again` };
        this.refs.set(m[3]!, f);
      }
      found.push(f);
    }
    const one = found.length === 1 ? found[0]! : undefined;
    const rest = line.slice(refs[0]!.index! + refs[0]![0].length).trim();
    // a plain click on a row presses it, typing into a row types into it; anything else goes to the target's pixels
    const asRow = !!one?.row && (verb === 'click' || verb === 'tap' || verb === 'press' ? !rest : verb === 'type' || verb === 'focus' || verb === 'point' || ['box', 'highlight', 'circle', 'ellipse', 'arrow', 'step', 'label', 'card', 'answer'].includes(verb));
    let lines: string[];
    if (one && !one.row && (verb === 'type' || verb === 'focus')) {
      lines = [`click ${one.x} ${one.y}`, ...(verb === 'type' && rest ? [`type ${rest}`] : [])];
    } else {
      let i = 0;
      const written = line.replace(REF, () => placeText(verb, found[i++]!, asRow));
      lines = [verb === 'tap' || (verb === 'press' && one) ? written.replace(/^\w+/, 'click') : written];
    }
    const last = found.reduce((a, b) => (b.frameSeq > a.frameSeq ? b : a));
    const frame = this.frameOf(last);
    const table = asRow && one?.row ? this.tableOf(one) : undefined;
    return { ok: true, lines, ...(frame ? { frame } : {}), ...(table ? { table } : {}) };
  }

  private nearRefs(line: string): boolean {
    const nums = (line.match(/-?\d+/g) ?? []).map(Number);
    if (nums.length < 2) return false;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i + 1 < nums.length && pts.length < 2; i += 2) pts.push([nums[i]!, nums[i + 1]!]);
    return pts.every(([x, y]) => [...this.refs.values()].some((f) => Math.abs(f.x - x) <= NEAR_PX && Math.abs(f.y - y) <= NEAR_PX));
  }

  private frameOf(f: Found): Frame | undefined {
    const latest = this.host.frames.latest();
    return latest && latest.meta.seq === f.frameSeq ? latest : f.frame;
  }

  private tableOf(f: Found): HeyAppuElementTable | undefined {
    if (!f.row) return undefined;
    return { id: f.row.tableId, frameSeq: f.frameSeq, app: f.row.app, rows: [f.row.element] };
  }

  /** One resolved line parsed and sent through the session; the outcome in words. */
  private async send(text: string, frame: Frame, table: HeyAppuElementTable | undefined, allowed: ReadonlySet<HeyAppuVerb>, call: number, index: number): Promise<{ ok: boolean; status: string }> {
    const { width, height } = frame.meta;
    const parser = this.host.createParser({ width, height, space: 'pixels', platform: this.host.platform, ...(table ? { table } : {}) });
    const parsed = [...parser.feed(`${text}\n`), ...parser.flush()];
    const p = parsed[0];
    if (!p) return { ok: false, status: `${text.slice(0, 80)}: not a step` };
    if (!p.ok) return { ok: false, status: `${text.slice(0, 80)}: ${p.rejected.reason}` };
    const line: HeyAppuLine = p.line;
    if (!allowed.has(line.verb)) return { ok: false, status: `${text.slice(0, 80)}: not allowed here` };
    if (line.verb === 'wait') {
      await (this.host.sleep ?? sleep)(Math.min(line.ms, HEY_APPU_LIMITS.waitMaxMs), this.host.signal);
      return { ok: !this.host.signal.aborted, status: `${p.raw} (${this.host.signal.aborted ? 'stopped' : 'done'})` };
    }
    const element = 'el' in line && table ? table.rows.find((r) => r.n === line.el) : undefined;
    const cmd: HeyAppuCommand = {
      id: `${this.host.runId}.L${call}.${index}`, runId: this.host.runId, turn: call, index, line, raw: p.raw,
      origin: 'live', frameSeq: frame.meta.seq, ...(element ? { element } : {}),
    };
    const out = await this.host.dispatch(cmd, frame);
    if (out.kind === 'sent' && heyAppuActs(line)) this.lastActAt = out.at;
    return { ok: out.kind === 'sent', status: `${p.raw} (${outcomeWords(out)})` };
  }

  private async act(lines: string[]): Promise<Result> {
    if (!lines.length) return { ok: false, error: 'no steps' };
    if (this.acting) return { ok: false, error: 'busy: another act is still running' };
    this.acting = true;
    const call = ++this.calls;
    const done: string[] = [];
    let index = 0;
    try {
      for (const raw of lines.slice(0, LIVE_LINES)) {
        if (this.host.signal.aborted) return { ok: false, done, error: 'stopped by the person' };
        const r = await this.resolve(raw, ACT_WAIT_MS);
        if (!r.ok) return { ok: false, done, error: r.error };
        for (const text of r.lines) {
          const frame = r.frame ?? this.host.frames.latest();
          if (!frame) return { ok: false, done, error: 'no picture of the screen yet' };
          const out = await this.send(text, frame, r.table, ACT_VERBS, call, index++);
          done.push(out.status);
          if (!out.ok) return { ok: false, done, error: out.status };
        }
      }
      return { ok: true, done };
    } finally {
      this.acting = false;
    }
  }

  private async draw(lines: string[]): Promise<Result> {
    if (!lines.length) return { ok: false, error: 'nothing to draw' };
    const call = ++this.calls;
    const done: string[] = [];
    let index = 0;
    for (const raw of lines.slice(0, LIVE_LINES)) {
      const r = await this.resolve(raw, 0);
      if (!r.ok) return { ok: false, done, error: r.error };
      for (const text of r.lines) {
        const frame = r.frame ?? this.host.frames.latest();
        if (!frame) return { ok: false, done, error: 'no picture of the screen yet' };
        const out = await this.send(text.replace(/^draw\s+/i, ''), frame, r.table, DRAW_VERBS, call, index++);
        done.push(out.status);
        if (!out.ok) return { ok: false, done, error: out.status };
      }
    }
    return { ok: true, done };
  }

  private async find(target: string): Promise<Result> {
    const want = target.trim().slice(0, 200);
    if (!want) return { ok: false, error: 'find needs a target' };
    const f = await this.resolver.find(want, this.host.signal, { waitMs: FIND_WAIT_MS });
    if (!f) return { ok: true, found: false, target: want };
    const ref = this.ref(f);
    const frame = this.frameOf(f);
    if (frame) {
      const call = ++this.calls;
      const line: HeyAppuLine = { verb: 'draw', drawing: { shape: 'circle', at: f.row ? { el: f.row.element.n } : { x: f.x, y: f.y, r: 18 }, options: { color: 'blue' } } };
      const cmd: HeyAppuCommand = { id: `${this.host.runId}.L${call}.0`, runId: this.host.runId, turn: call, index: 0, line, raw: 'circle', origin: 'live', frameSeq: f.frameSeq };
      await this.host.dispatch(cmd, frame).catch(() => undefined);
    }
    return { ok: true, found: true, ref, label: f.label, via: f.via };
  }

  private async check(question: string): Promise<Result> {
    const q = question.trim().slice(0, 500);
    if (!q) return { ok: false, error: 'check needs a question' };
    const decider = this.host.decider();
    if (!decider) return { ok: false, error: 'no fast checker is set up' };
    if (this.lastActAt !== undefined) await this.host.frames.after(this.lastActAt + CHECK_AFTER_MS, CHECK_WAIT_MS, this.host.signal).catch(() => undefined);
    const frame = this.host.frames.latest();
    if (!frame) return { ok: false, error: 'no picture of the screen yet' };
    const answers = await decider.decide([{ name: 'stepDone' }], { text: q, images: [{ mime: 'image/jpeg', data: Buffer.from(frame.jpeg).toString('base64') }] }, this.host.signal).catch(() => []);
    const p = readAnswers(answers).probability('stepDone');
    if (p === undefined) return { ok: false, error: 'the checker did not answer' };
    return { ok: true, answer: p >= 0.5 ? 'yes' : 'no', probability: Math.round(p * 100) / 100 };
  }

  private task(op: string, text: string): Result {
    const { tasks } = this.host;
    if (op === 'add') {
      if (!text.trim()) return { ok: false, error: 'add needs text' };
      const t = tasks.add(text.slice(0, HEY_APPU_LIMITS.noteChars), 'model');
      this.host.tasksChanged?.();
      return { ok: true, id: t.id };
    }
    if (op === 'done') {
      const id = Number(text.trim());
      if (!Number.isInteger(id) || !tasks.done(id)) return { ok: false, error: 'no open task has that id' };
      this.host.tasksChanged?.();
      return { ok: true };
    }
    return { ok: true, tasks: tasks.list().slice(-8).map((t) => ({ id: t.id, title: t.title, state: t.state })) };
  }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal.aborted || ms <= 0) { done(); return; }
  const t = setTimeout(finish, ms);
  function finish(): void { clearTimeout(t); signal.removeEventListener('abort', finish); done(); }
  signal.addEventListener('abort', finish, { once: true });
});
