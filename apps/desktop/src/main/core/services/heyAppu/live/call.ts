/**
 * Live mode's call on this computer: the session's Live run (`beginLive`), the realtime call (liveCall.ts, through the
 * person's Codex) and the Live agent, joined. The call's data channel lives in the window that made the offer; its
 * events come in through `event`, and what goes back waits in an outbox the window empties with `next`. Nothing of it
 * goes through the event stream, so the screen never reaches a phone or a reconnect's replay.
 */
import type { HeyAppuImage, HeyAppuPlatform, LiveCallEvent } from '@appubot/protocol';
import { RpcError, errMsg, type Logger } from '../../../util';
import type { Frame } from '../contracts';
import type { FrameImages } from '../frames';
import { createLineParser } from '../grammar';
import type { HeyAppuSession } from '../session';
import { LIVE_IMAGE_CHARS, LiveAgent, livePrompt } from './agent';
import { LiveResolver, plannerGrounder } from './resolve';

/** The company the realtime call sends the voice and the screen to: OpenAI, through the person's Codex sign-in. */
export const LIVE_CALL_COMPANY = 'OpenAI';

/** The realtime call as Live uses it (`LiveCallService`). */
export interface LiveCalls {
  startHeyAppu(p: { sdp: string; prompt: string; on: (e: LiveCallEvent) => void }, scope?: string): Promise<{ callId: string; sdp: string }>;
  stop(callId: string): Promise<{ ok: true }>;
}

export interface HeyAppuLiveDeps {
  session: Pick<HeyAppuSession, 'beginLive'>;
  calls: LiveCalls;
  platform: HeyAppuPlatform;
  /** to make a frame small enough for the channel (Electron's nativeImage in the app) */
  images?: FrameImages;
  log?: Pick<Logger, 'info' | 'warn'>;
  /** how long `next` waits for something to send (ms) */
  waitMs?: number;
}

/** events waiting to go out, at most; the oldest go first when the window stops taking them */
const OUTBOX = 200;
/** events one `next` hands over */
const BATCH = 64;
const WAIT_MS = 10_000;
/** long edges a frame is shrunk to, in turn, until it fits the channel */
const EDGES = [1024, 768, 512];

interface Current {
  callId: string;
  agent: LiveAgent;
  outbox: Record<string, unknown>[];
  waiter?: (events: Record<string, unknown>[]) => void;
  end(result?: { status: 'done' | 'failed' | 'stopped'; message?: string }): void;
}

export class HeyAppuLive {
  private cur: Current | undefined;

  constructor(private readonly deps: HeyAppuLiveDeps) {}

  /** the call going on */
  callId(): string | undefined { return this.cur?.callId; }

  /** Starts Live mode: the run (consent first), then the call; the answer to the window's offer. */
  async start(sdp: string, scope = ''): Promise<{ callId: string; sdp: string }> {
    if (this.cur) this.close(this.cur, { status: 'stopped' });
    const live = await this.deps.session.beginLive(LIVE_CALL_COMPANY);
    if (!live.ok) throw new RpcError(live.status === 'busy' ? 'busy' : live.status === 'denied' ? 'forbidden' : 'unavailable', live.message);
    const { host } = live;
    let cur: Current | undefined;
    const early: LiveCallEvent[] = [];
    const on = (e: LiveCallEvent): void => {
      if (!cur) { early.push(e); return; }
      if (e.callId !== cur.callId) return;
      if (e.kind === 'closed') this.close(cur, { status: 'done' });
      else if (e.kind === 'error') this.close(cur, { status: 'failed', ...(e.text ? { message: e.text.slice(0, 300) } : {}) });
    };
    let answer: { callId: string; sdp: string };
    try {
      answer = await this.deps.calls.startHeyAppu({ sdp, prompt: livePrompt(this.deps.platform), on }, scope);
    } catch (e) {
      live.end({ status: 'failed', message: errMsg(e).slice(0, 300) });
      throw e;
    }
    if (host.signal.aborted) {
      void this.deps.calls.stop(answer.callId).catch(() => undefined);
      throw new RpcError('unavailable', 'Live mode was stopped.');
    }
    const grounder = live.grounder ? plannerGrounder(live.grounder, createLineParser, this.deps.platform) : undefined;
    const resolver = new LiveResolver({ frames: host.frames, elements: host.elements, decider: host.decider, ...(grounder ? { grounder: () => grounder } : {}) });
    const outbox: Record<string, unknown>[] = [];
    const agent = new LiveAgent({ ...host, image: (f) => this.image(f) }, { send: (e) => this.push(cur, e) }, resolver);
    cur = { callId: answer.callId, agent, outbox, end: live.end };
    this.cur = cur;
    live.call(answer.callId);
    const mine = cur;
    host.signal.addEventListener('abort', () => this.close(mine, { status: 'stopped' }), { once: true });
    agent.start();
    for (const e of early) on(e);
    this.deps.log?.info('hey appu: live call started');
    return answer;
  }

  /** an event from the call's data channel */
  event(callId: string, event: Record<string, unknown>): void {
    this.current(callId).agent.receive(event);
  }

  /** What to send on the data channel: what's waiting now, else whatever comes within a while (maybe nothing). */
  next(callId: string): Promise<{ events: Record<string, unknown>[] }> {
    const cur = this.current(callId);
    if (cur.outbox.length) return Promise.resolve({ events: cur.outbox.splice(0, BATCH) });
    cur.waiter?.([]);
    return new Promise((resolve) => {
      const timer = setTimeout(() => give([]), this.deps.waitMs ?? WAIT_MS);
      const give = (events: Record<string, unknown>[]): void => {
        clearTimeout(timer);
        if (cur.waiter === give) cur.waiter = undefined;
        resolve({ events });
      };
      cur.waiter = give;
    });
  }

  async stop(callId: string): Promise<void> {
    this.close(this.current(callId), { status: 'done' });
  }

  dispose(): void {
    if (this.cur) this.close(this.cur, { status: 'stopped' });
  }

  private current(callId: string): Current {
    const cur = this.cur;
    if (!cur || cur.callId !== callId) throw new RpcError('not_found', 'That Live call has ended.');
    return cur;
  }

  private push(cur: Current | undefined, e: Record<string, unknown>): void {
    if (!cur || this.cur !== cur) return;
    if (cur.waiter) { cur.waiter([e]); return; }
    cur.outbox.push(e);
    if (cur.outbox.length > OUTBOX) cur.outbox.splice(0, cur.outbox.length - OUTBOX);
  }

  /** the call, its agent and its run end once */
  private close(cur: Current, result: { status: 'done' | 'failed' | 'stopped'; message?: string }): void {
    if (this.cur !== cur) return;
    this.cur = undefined;
    cur.agent.close();
    cur.waiter?.([]);
    cur.outbox.length = 0;
    void this.deps.calls.stop(cur.callId).catch(() => undefined);
    cur.end(result);
    this.deps.log?.info(`hey appu: live call ended (${result.status})`);
  }

  /** A frame as the channel takes it: as it is when it fits, else shrunk. */
  private async image(f: Frame): Promise<HeyAppuImage | undefined> {
    const raw = Buffer.from(f.jpeg).toString('base64');
    if (raw.length <= LIVE_IMAGE_CHARS) return { mime: 'image/jpeg', data: raw };
    const images = this.deps.images;
    if (!images) return undefined;
    const { width, height } = f.meta;
    for (const edge of EDGES) {
      const k = Math.min(1, edge / Math.max(width, height));
      const out = await images.crop(f.jpeg, { x: 0, y: 0, w: width, h: height }, { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }).catch(() => null);
      if (!out) return undefined;
      const data = Buffer.from(out).toString('base64');
      if (data.length <= LIVE_IMAGE_CHARS) return { mime: 'image/jpeg', data };
    }
    return undefined;
  }
}
