import { afterEach, describe, expect, it, vi } from 'vitest';
import { HeyAppuLiveCall } from './heyAppuLive';

const g = vi.hoisted(() => ({
  calls: [] as Array<[string, unknown]>,
  next: [] as Array<{ events: Record<string, unknown>[] }>,
}));
vi.mock('../../lib/gateway', async (actual) => ({
  ...(await actual<typeof import('../../lib/gateway')>()),
  rpc: vi.fn(async (method: string, params: unknown) => {
    g.calls.push([method, params]);
    if (method === 'heyAppu.live.start') return { callId: 'call1', sdp: 'answer' };
    if (method === 'heyAppu.live.next') {
      const r = g.next.shift();
      if (r) return r;
      await new Promise((done) => setTimeout(done, 5));
      return { events: [] };
    }
    return { ok: true };
  }),
}));
vi.mock('./audio', () => ({
  openMic: vi.fn(async () => ({ getAudioTracks: () => [{ enabled: true }] })),
  closeStream: vi.fn(),
}));

class FakeChannel {
  readyState = 'connecting';
  sent: string[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  send(text: string) { this.sent.push(text); }
  close() { this.readyState = 'closed'; }
  open() { this.readyState = 'open'; this.onopen?.(); }
}
let channel: FakeChannel;
class FakePeer {
  sctp = { maxMessageSize: 1_000 };
  connectionState = 'new';
  remote?: unknown;
  ontrack: unknown = null;
  onconnectionstatechange: unknown = null;
  addTrack() {}
  createDataChannel() { channel = new FakeChannel(); return channel; }
  async createOffer() { return { type: 'offer', sdp: 'offer-sdp' }; }
  async setLocalDescription() {}
  async setRemoteDescription(d: unknown) { this.remote = d; }
  close() {}
}

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!ready()) throw new Error('timed out waiting');
}

afterEach(() => { g.calls.length = 0; g.next.length = 0; vi.unstubAllGlobals(); });

describe('Hey Appu Live in this window', () => {
  it('offers its microphone and channel, then passes events both ways', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('MediaStream', class {});
    const live = new HeyAppuLiveCall();
    await live.start();
    expect(g.calls[0]).toEqual(['heyAppu.live.start', { sdp: 'offer-sdp' }]);
    channel.onmessage?.({ data: JSON.stringify({ type: 'response.done', response: { id: 'r1' } }) });
    channel.onmessage?.({ data: 'not json' });
    expect(g.calls.filter(([m]) => m === 'heyAppu.live.event')).toEqual([['heyAppu.live.event', { callId: 'call1', event: { type: 'response.done', response: { id: 'r1' } } }]]);
    g.next.push({ events: [{ type: 'session.update' }, { type: 'conversation.item.create', blob: 'x'.repeat(2_000) }, { type: 'response.create' }] });
    channel.open();
    await until(() => channel.sent.length === 2);
    // the event past the channel's limit isn't sent
    expect(channel.sent.map((t) => JSON.parse(t).type)).toEqual(['session.update', 'response.create']);
    live.end();
    expect(g.calls.some(([m, p]) => m === 'heyAppu.live.stop' && (p as { callId: string }).callId === 'call1')).toBe(true);
  });
});
