/**
 * Two cloud computers (the person's own and a team's, or one more of their own) beside this Mac: the window keeps
 * talking to the cloud computer it shows while it opens another one, whether that one goes on screen (a switch) or
 * not (a bot moved there), and when opening it fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Snapshot } from '@appubot/protocol';

// the window as the hold rules see it (no DOM here)
(globalThis as { document?: unknown }).document ??= { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const conn = vi.hoisted(() => ({ refuse: new Set<string>(), hold: null as Promise<void> | null, silent: new Set<string>() }));

vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));
vi.mock('../../lib/gateway', async (orig) => {
  const real = await orig<typeof import('../../lib/gateway')>();
  return { ...real, localGateway: () => ({ state: 'connected', call: async () => null, close() {}, connect() {} }) };
});
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  return {
    ...real,
    cloudConnection: async (team?: string) => {
      if (conn.hold) await conn.hold;
      return conn.refuse.has(team ?? '') ? null : { publicUrl: `https://${team ?? 'own'}.agent37.app`, token: 't', key: 'k', deviceId: 'd', hostName: 'Cloud' };
    },
    loadCloud: async () => real.useCloud.getState().view,
    pairCloud: async () => false,
  };
});
vi.mock('./cloudView', async (orig) => {
  const real = await orig<typeof import('./cloudView')>();
  return { ...real, canWork: () => true, cloudPhase: () => 'running' };
});

import { getState, setState } from '../../lib/store';
import { activeComputer, gateway, type GatewayLike } from '../../lib/gateway';
import { cloudClientReady, setCloudClientFactory, switchComputer, useCloudLink } from './cloudClient';
import { useCloud } from './cloudAccount';

/** a cloud computer's client: named by the address it was made for, connected at once */
function fakeClient(name: string) {
  const states: ((s: string) => void)[] = [];
  const any: ((e: string, p: unknown) => void)[] = [];
  const snapshot = { bots: [{ id: `${name}-bot`, name } as never], threads: [], providers: [], devices: [], settings: {} as never, skills: [], routines: [], channels: [], system: {} as never, pendingPermissions: [] } as unknown as Snapshot;
  return {
    name, state: 'idle' as string, snapshot,
    onAny: (fn: (e: string, p: unknown) => void) => { any.push(fn); return () => {}; },
    onState: (fn: (s: string) => void) => { states.push(fn); return () => {}; },
    // a real client answers in its own time
    connect() { this.state = 'connecting'; if (conn.silent.has(name)) return; queueMicrotask(() => { this.state = 'connected'; for (const f of states) f('connected'); for (const f of any) f('hello', snapshot); }); },
    close() { this.state = 'closed'; for (const f of states) f('closed'); },
    call: vi.fn(async () => ({})),
  };
}

const TEAM = 'team-1';

beforeEach(async () => {
  conn.refuse.clear();
  conn.silent.clear();
  conn.hold = null;
  setCloudClientFactory((info) => fakeClient(new URL((info as { publicUrl: string }).publicUrl).hostname.split('.')[0]!) as unknown as GatewayLike);
  useCloud.setState({ supported: true, view: { signedIn: true, paired: true, computer: { state: 'running' }, teams: [{ team: { id: TEAM, name: 'Team' }, paired: false, computer: { state: 'running' } }] } as never });
  setState({ hydrated: true, conn: 'connected', bots: [{ id: 'mac-bot', name: 'Mac' } as never], threads: [], convo: {}, convoLru: [], selectedBotId: null, selectedThreadId: null, threadPick: {}, modal: null });
  // the person's own cloud computer is on screen
  await switchComputer('cloud');
  await new Promise((res) => setTimeout(res, 0));
  setState({ modal: null });
});
afterEach(async () => { conn.hold = null; await switchComputer('local'); setCloudClientFactory(null); });

const onScreen = () => (gateway() as unknown as { name?: string }).name ?? 'mac';

describe('with this Mac and two cloud computers', () => {
  it('starts on the person\'s own cloud computer', () => {
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined });
    expect(activeComputer()).toBe('cloud');
    expect(onScreen()).toBe('own');
    expect(getState().bots.map((b) => b.id)).toEqual(['own-bot']);
  });

  it('keeps talking to the cloud computer on screen while another one is being opened', async () => {
    let open!: () => void;
    conn.hold = new Promise<void>((res) => { open = res; });
    const going = switchComputer('cloud', TEAM);
    try {
      await new Promise((res) => setTimeout(res, 0));
      // the store still shows the own cloud computer: what the window does goes there, never to this Mac
      expect(getState().bots.map((b) => b.id)).toEqual(['own-bot']);
      expect(activeComputer()).toBe('cloud');
      expect(onScreen()).toBe('own');
    } finally {
      open();
      await going;
    }
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: TEAM });
    expect(onScreen()).toBe(TEAM);
    expect(getState().bots.map((b) => b.id)).toEqual([`${TEAM}-bot`]);
  });

  it('stays on the cloud computer on screen when another one cannot be opened', async () => {
    conn.refuse.add(TEAM);
    await switchComputer('cloud', TEAM);
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined, switching: false });
    expect(getState().bots.map((b) => b.id)).toEqual(['own-bot']);
    expect(activeComputer()).toBe('cloud');
    expect(onScreen()).toBe('own');
  });

  it('keeps the cloud computer on screen while a bot is carried to another one', async () => {
    const dst = await cloudClientReady(TEAM);
    expect((dst as unknown as { name: string }).name).toBe(TEAM);
    // the window still shows, and talks to, the own cloud computer
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined });
    expect(getState().bots.map((b) => b.id)).toEqual(['own-bot']);
    expect(activeComputer()).toBe('cloud');
    expect(onScreen()).toBe('own');
  });

  it('never shows the last computer’s settings on another before its hello (a change made from them went there whole)', async () => {
    const OTHER = 'team-2';
    useCloud.setState({ view: { ...useCloud.getState().view!, teams: [...useCloud.getState().view!.teams!, { team: { id: OTHER, name: 'Other' }, paired: false, computer: { state: 'running' } }] } as never });
    setState({ settings: { theme: 'dark', notifications: { desktop: true, mobile: true } } as never });
    conn.silent.add(OTHER);
    await switchComputer('cloud', OTHER);
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: OTHER });
    expect(onScreen()).toBe(OTHER);
    // nothing of the computer before: Settings waits for this one's own
    expect(getState().settings).toBeNull();
  });

  it('leaves one computer’s model lists, accounts and person behind on another', async () => {
    setState({ catalogs: { 'claude-code': { providerId: 'claude-code', models: [{ id: 'own-only' }] } as never }, messengers: [{ id: 'slack' } as never], person: 'p1' });
    await switchComputer('local');
    expect(getState()).toMatchObject({ catalogs: {}, messengers: [], person: null });
    setState({ catalogs: { 'claude-code': { providerId: 'claude-code', models: [{ id: 'mac-only' }] } as never } });
    await switchComputer('cloud', TEAM);
    expect(getState().catalogs).toEqual({});
    // back on this Mac: its own, at once
    await switchComputer('local');
    expect(Object.keys(getState().catalogs)).toEqual(['claude-code']);
  });
});
