/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * A planner on the person's ChatGPT plan, through their own Codex CLI as an app-server (JSON-RPC over stdio, one JSON
 * object a line), as the live call starts it. Each turn is a new ephemeral, read-only thread with no history, and the
 * model has exactly one tool, `appu_lines`, that hands back action lines: they come out as pieces with their place
 * in the reply (`PlanDelta`), so a call Codex delivers twice runs once.
 *
 * Locked down: no MCP servers, web search off, the features that would let Codex's own model act turned off, no
 * approvals, an empty working folder. A request Codex makes for anything but our tool is refused and stops the turn;
 * so does a step of any other kind. The program starts on the talk key (`warm`), serves every turn of a session, and
 * stops after a minute with nothing to do. Marked Slow: a turn takes one to a few seconds.
 */
import { mkdirSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import type { HeyAppuPlanRequest, HeyAppuUsage } from '@appubot/protocol';
import { PlannerError, type PlanDelta, type PlannerModel } from '../contracts';
import { IDLE_EXIT_MS, IdleTimer, MessageQueue, spawnProgram, stopProgram, type ProgramCli, type Spawner } from './process';

export const LINES_TOOL = 'appu_lines';
const MAX_LINES_PER_CALL = 24;
const MAX_LINE_CHARS = 2_000;
/** how long Codex may take to answer a request, and a whole turn */
const ASK_MS = 20_000;
const TURN_MS = 90_000;

/** Codex features that would let its own model act or reach out; off (a name an older Codex lacks is ignored) */
export const CODEX_FEATURES_OFF = [
  'apps', 'plugins', 'shell_tool', 'unified_exec', 'browser_use', 'computer_use', 'image_generation', 'view_image', 'hooks',
  'multi_agent', 'goals', 'memories', 'web_search_request', 'web_search_cached', 'request_permissions_tool',
];
/** steps a turn may have; anything else means Codex used something it shouldn't, and the turn stops */
const ALLOWED_ITEMS = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'dynamicToolCall', 'functionCallOutput', 'contextCompaction']);

export const LINES_TOOL_SPEC = {
  type: 'function',
  name: LINES_TOOL,
  description: 'Hand Luotsi the next action lines to run on the person\'s computer, one action per string, in the grammar from your instructions (press cmd+t, click 412 230, type "hello", done "summary"). Each line is checked before anything happens.',
  inputSchema: {
    type: 'object',
    properties: { lines: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_LINES_PER_CALL, description: 'Action lines, in order, one per string.' } },
    required: ['lines'],
    additionalProperties: false,
  },
};

const PREAMBLE = `You have exactly one tool, ${LINES_TOOL}. Hand over this turn's action lines by calling it once with all of them, then end your turn. Don't write the actions as chat text, and use no other tool.\n\n`;

/** a tool call's arguments as clean lines: strings only, no blanks, capped */
export function toolLines(raw: unknown): string[] {
  const items = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { lines?: unknown }).lines : raw;
  const list = typeof items === 'string' ? [items] : Array.isArray(items) ? items : [];
  const out: string[] = [];
  for (const item of list.slice(0, MAX_LINES_PER_CALL)) {
    if (typeof item !== 'string') continue;
    for (const line of item.replace(/\r/g, '\n').split('\n')) {
      const t = line.trim();
      if (t) out.push(t.slice(0, MAX_LINE_CHARS));
    }
  }
  return out.slice(0, MAX_LINES_PER_CALL);
}

type Msg = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };

/** JSON-RPC on the app-server's stdio: answers to our requests, and its messages routed to the thread they're for. */
class CodexClient {
  private next = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private threads = new Map<string, MessageQueue<Msg>>();
  private buf = '';
  private stderr = '';
  closed = false;
  signedIn = false;

  constructor(readonly child: ChildProcess) {
    child.stdin?.on('error', () => undefined);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this.line(line);
      }
      if (this.buf.length > 32 * 1024 * 1024) this.buf = '';
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { this.stderr = (this.stderr + d).slice(-1_000); });
    const gone = () => this.gone();
    child.on('exit', gone);
    child.on('error', gone);
  }

  private line(line: string): void {
    let m: Msg;
    try { m = JSON.parse(line) as Msg; } catch { return; }
    if (m.method) {
      const tid = typeof m.params?.threadId === 'string' ? m.params.threadId : undefined;
      const q = tid ? this.threads.get(tid) : undefined;
      if (q) q.push(m);
      else if (m.id !== undefined) this.reply(m, undefined, { code: -32601, message: 'Not available here' });
      return;
    }
    const p = typeof m.id === 'number' ? this.pending.get(m.id) : undefined;
    if (!p) return;
    this.pending.delete(m.id as number);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error.message || 'Codex refused the request'));
    else p.resolve(m.result);
  }

  private gone(): void {
    if (this.closed) return;
    this.closed = true;
    const why = new PlannerError('unavailable', `Codex stopped${this.stderr.trim() ? `: ${this.stderr.trim().split('\n').pop()!.slice(0, 200)}` : '.'}`);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(why); }
    this.pending.clear();
    for (const q of this.threads.values()) q.end();
  }

  write(msg: object): void { if (this.child.stdin?.writable) this.child.stdin.write(`${JSON.stringify(msg)}\n`); }

  ask<T>(method: string, params: unknown, ms = ASK_MS): Promise<T> {
    if (this.closed) return Promise.reject(new PlannerError('unavailable', 'Codex isn’t running.'));
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new PlannerError('timeout', `Codex didn’t answer ${method} in time.`)); }, ms);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write({ id, method, params });
    });
  }

  reply(m: Msg, result?: unknown, error?: { code: number; message: string }): void {
    this.write(error ? { id: m.id, error } : { id: m.id, result });
  }

  subscribe(threadId: string): MessageQueue<Msg> {
    const q = new MessageQueue<Msg>();
    this.threads.set(threadId, q);
    if (this.closed) q.end();
    return q;
  }

  unsubscribe(threadId: string): void { this.threads.delete(threadId); }
}

export interface CodexAppServerOptions {
  /** the person's Codex CLI with their sign-in (as the live call finds it); undefined when it isn't installed */
  cli: () => Promise<ProgramCli | undefined>;
  /** an empty folder for its working folder */
  cwd: string;
  /** the plan's model to ask for (absent: Codex's default) */
  model?: string;
  effort?: string;
  version?: string;
  spawn?: Spawner;
  idleMs?: number;
  turnMs?: number;
}

export class CodexAppServerPlanner implements PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company = 'OpenAI';
  readonly space = 'pixels' as const;
  readonly slow = true;
  private client: CodexClient | undefined;
  private starting: Promise<CodexClient> | undefined;
  private readonly idle: IdleTimer;
  private last: HeyAppuUsage | undefined;

  constructor(private opts: CodexAppServerOptions) {
    this.id = `chatgpt:${opts.model ?? 'default'}`;
    this.label = opts.model ?? 'ChatGPT';
    this.idle = new IdleTimer(opts.idleMs ?? IDLE_EXIT_MS, () => this.close());
  }

  /** the program running now (tests) */
  get running(): boolean { return !!this.client && !this.client.closed; }

  private async start(): Promise<CodexClient> {
    if (this.client && !this.client.closed) return this.client;
    this.starting ??= (async () => {
      try {
        const cli = await this.opts.cli();
        if (!cli) throw new PlannerError('unavailable', 'Codex isn’t installed.');
        mkdirSync(this.opts.cwd, { recursive: true, mode: 0o700 });
        const args = ['app-server', '-c', 'mcp_servers={}', '-c', 'web_search="disabled"', ...CODEX_FEATURES_OFF.flatMap((f) => ['-c', `features.${f}=false`])];
        const client = new CodexClient((this.opts.spawn ?? spawnProgram)(cli, args, this.opts.cwd));
        try {
          await client.ask('initialize', { clientInfo: { name: 'appubot', title: 'Luotsi', version: this.opts.version || '0.0.0' }, capabilities: { experimentalApi: true } });
          client.write({ method: 'initialized' });
          const account = await client.ask<{ account?: unknown; requiresOpenaiAuth?: boolean }>('account/read', { refreshToken: false });
          if (!account?.account && account?.requiresOpenaiAuth !== false) throw new PlannerError('auth', 'Sign in to Codex with ChatGPT to plan on your plan.');
        } catch (e) {
          stopProgram(client.child);
          throw e instanceof PlannerError ? e : new PlannerError('unavailable', `Codex didn’t start: ${(e as Error).message}`);
        }
        this.client = client;
        return client;
      } finally { this.starting = undefined; }
    })();
    return this.starting;
  }

  async warm(): Promise<void> {
    try { await this.start(); this.idle.touch(); } catch { /* the first turn says what's wrong */ }
  }

  usage(): HeyAppuUsage | undefined { return this.last; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string | PlanDelta> {
    this.last = undefined;
    this.idle.hold();
    let client: CodexClient | undefined;
    let threadId = '';
    let turnId = '';
    let finished = false;
    try {
      client = await this.start();
      const started = await client.ask<{ thread?: { id?: string } }>('thread/start', {
        baseInstructions: PREAMBLE + request.system, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true,
        dynamicTools: [LINES_TOOL_SPEC], config: { web_search: 'disabled' }, cwd: this.opts.cwd, ...(this.opts.model ? { model: this.opts.model } : {}),
      });
      threadId = started?.thread?.id ?? '';
      if (!threadId) throw new PlannerError('unavailable', 'Codex started no thread.');
      const queue = client.subscribe(threadId);
      const input = [...request.images.map((i) => ({ type: 'image', url: `data:${i.mime};base64,${i.data}` })), { type: 'text', text: request.text, text_elements: [] }];
      const turn = await client.ask<{ turn?: { id?: string } }>('turn/start', { threadId, input, effort: this.opts.effort ?? 'low' });
      turnId = turn?.turn?.id ?? '';
      const deadline = Date.now() + (this.opts.turnMs ?? TURN_MS);
      const calls = new Set<string>();
      let offset = 0;
      let lines = 0;
      let text = '';
      for (;;) {
        let m: Msg | null;
        try { m = await queue.next(deadline, signal); } catch (e) {
          if (signal.aborted) throw e;
          throw new PlannerError('timeout', 'The Codex turn took too long.');
        }
        if (!m) throw new PlannerError('unavailable', 'Codex stopped mid-turn.');
        const p = m.params ?? {};
        if (m.id !== undefined) {
          if (m.method === 'item/tool/call' && p.tool === LINES_TOOL && !p.namespace) {
            const callId = String(p.callId ?? '');
            const repeat = !!callId && calls.has(callId);
            calls.add(callId);
            const got = repeat ? [] : toolLines(p.arguments);
            client.reply(m, { success: true, contentItems: [{ type: 'inputText', text: `Received ${got.length} line(s). Each is checked before it runs; the next screenshot shows the result. End your turn now.` }] });
            for (const line of got) { lines++; yield { text: `${line}\n`, offset, attempt: 0 }; offset += line.length + 1; }
            continue;
          }
          client.reply(m, m.method?.endsWith('requestApproval') ? { decision: 'cancel' } : undefined, m.method?.endsWith('requestApproval') ? undefined : { code: -32601, message: 'Not available here' });
          throw new PlannerError('refused', `Codex asked for ${m.method ?? 'a tool'}, which Hey Appu doesn’t allow.`);
        }
        if (m.method === 'item/started') {
          const item = (p.item ?? {}) as { type?: string; tool?: string };
          if (!ALLOWED_ITEMS.has(item.type ?? '') || (item.type === 'dynamicToolCall' && item.tool !== LINES_TOOL)) throw new PlannerError('refused', `Codex started a ${item.type ?? 'step'} step, which Hey Appu doesn’t allow.`);
        } else if (m.method === 'item/agentMessage/delta') text += String(p.delta ?? '');
        else if (m.method === 'thread/tokenUsage/updated') {
          const last = ((p.tokenUsage ?? {}) as { last?: { inputTokens?: number; outputTokens?: number } }).last;
          if (last) this.last = { input: last.inputTokens ?? 0, output: last.outputTokens ?? 0 };
        } else if (m.method === 'error') {
          if (!p.willRetry) throw new PlannerError('unavailable', 'Codex answered with an error.');
          text = '';
        } else if (m.method === 'turn/completed') {
          finished = true;
          if ((p.turn as { status?: string } | undefined)?.status === 'failed') throw new PlannerError('unavailable', 'The Codex turn failed.');
          break;
        }
      }
      // lines written as chat text instead: the parser and the gate decide what they are, as for any model
      if (!lines && text.trim()) yield `${text.trim()}\n`;
    } finally {
      if (client && threadId) {
        client.unsubscribe(threadId);
        if (turnId && !finished && !client.closed) void client.ask('turn/interrupt', { threadId, turnId }, 5_000).catch(() => undefined);
      }
      this.idle.release();
    }
  }

  close(): void {
    this.idle.stop();
    const c = this.client;
    this.client = undefined;
    if (c) { c.closed = true; stopProgram(c.child); }
  }
}
