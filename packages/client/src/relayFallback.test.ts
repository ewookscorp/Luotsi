import { describe, expect, test, vi } from 'vitest';
import { createIdentity } from '@appubot/protocol';

const NEW = 'wss://connect.appu.bot';
const OLD = 'wss://connect.appubot.com';

// the move's switch on: the relay's appu.bot name first, the old one after
vi.mock('@appubot/protocol', async (load) => {
  const p = await load<typeof import('@appubot/protocol')>();
  return { ...p, RelayAddresses: class extends p.RelayAddresses { constructor(override?: string) { super(override, [NEW, OLD]); } } };
});

const { closeRelaySessions, relaySession } = await import('./index');

const ROOM = 'abcdefghijklmnopqrstuvwxyz';
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A relay that answers only at its old name: the appu.bot one never opens (no DNS answer, no certificate). */
function world() {
  const dialled: string[] = [];
  class Transport {
    binaryType = 'blob';
    readyState = 0;
    onopen: ((ev: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: ((ev: { code: number; reason: string }) => void) | null = null;
    constructor(readonly url: string) {
      dialled.push(url);
      setTimeout(() => {
        if (url.startsWith(NEW)) { this.readyState = 3; this.onerror?.({}); this.onclose?.({ code: 1006, reason: '' }); return; }
        this.readyState = 1;
        this.onopen?.({});
        this.onmessage?.({ data: JSON.stringify({ t: 'no_host' }) });
      }, 0);
    }
    send(): void {}
    close(): void { this.readyState = 3; }
  }
  return { dialled, WebSocketImpl: Transport };
}

describe('relay addresses', () => {
  test('dials appu.bot first, goes straight to the old name when it never answers, and stays there', async () => {
    const w = world();
    const opts = { connectId: ROOM, macKey: createIdentity().xPublic, WebSocketImpl: w.WebSocketImpl, idleMs: 0 };
    const a = relaySession(opts);
    expect(a.relayUrl).toBe(NEW);
    await a.ready.catch(() => undefined);
    expect(a.addressFailed).toBe(true);
    await tick(5);
    // no wait: the address failed, not the room
    const b = relaySession(opts);
    expect(b).not.toBe(a);
    expect(b.relayUrl).toBe(OLD);
    await b.ready.catch(() => undefined);
    expect(b.addressFailed).toBe(false);
    closeRelaySessions();
    const c = relaySession(opts);
    expect(c.relayUrl).toBe(OLD);
    expect(w.dialled).toEqual([`${NEW}/join/${ROOM}`, `${OLD}/join/${ROOM}`, `${OLD}/join/${ROOM}`]);
    closeRelaySessions();
  });

  test('a given relay is the only one dialled', async () => {
    const w = world();
    const s = relaySession({ connectId: ROOM, macKey: createIdentity().xPublic, WebSocketImpl: w.WebSocketImpl, relayUrl: `${NEW}/`, idleMs: 0 });
    expect(s.relayUrl).toBe(NEW);
    await s.ready.catch(() => undefined);
    expect(s.addressFailed).toBe(false);
    closeRelaySessions();
  });
});
