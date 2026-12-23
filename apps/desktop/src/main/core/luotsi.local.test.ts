import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, startAgentUpkeep, type Core } from './app';
import { buildHandlers } from './handlers';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';

let root: string;
let core: Core;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'luotsi-local-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'files'), logsDir: join(root, 'logs'), bridgePath: '/unused/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.1.0', hostName: 'Local test PC', log: silentLogger,
    quiet: true, localOnly: true, port: 0, computerBackends: () => [], helperTransport: () => null,
  });
});
afterAll(async () => { await core.stop(); rmSync(root, { recursive: true, force: true }); });
describe('local desktop RPC surface', () => {
  it('does not expose cloud purchases, account registration, relays or promotions', () => {
    const handlers = buildHandlers(core.ctx);
    expect(Object.keys(handlers).filter((name) => /^(cloudAccount|promo|connect|push|apps)\./.test(name))).toEqual([]);
  });
  it('does not silently install or adopt an agent on local launch', () => {
    const services = { agentSetup: { start: vi.fn() }, freeAgent: { start: vi.fn() }, providerUpdates: { start: vi.fn() }, providers: { warmChoices: vi.fn() } };
    startAgentUpkeep(services as unknown as Parameters<typeof startAgentUpkeep>[0], { localOnly: true });
    expect(services.agentSetup.start).not.toHaveBeenCalled();
    expect(services.freeAgent.start).not.toHaveBeenCalled();
    expect(services.providerUpdates.start).toHaveBeenCalledOnce();
  });
  it('returns a structured unsupported-method error for a retired RPC instead of calling an absent function', async () => {
    await core.start();
    const client = new GatewayClient({ baseUrl: `http://127.0.0.1:${core.gateway.port}`, token: core.ownerToken,
      device: { id: 'local-regression', name: 'Local regression', platform: 'cli' }, WebSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket, callTimeoutMs: 10000 });
    try {
      await new Promise<void>((resolve, reject) => {
        const off = client.onState((state, error) => {
          if (state === 'connected') { off(); resolve(); }
          if (state === 'unauthorized') { off(); reject(new Error(String(error))); }
        });
        client.connect();
      });
      await expect(client.call('apps.status', {})).rejects.toMatchObject({ code: 'unknown_method', message: expect.stringContaining('not available in this build') });
      expect((await client.call('system.info', {})).platform).toBe(process.platform);
    } finally { client.close(); }
  }, 30000);
  it('retains user model endpoints, provider keys, local work and permissions', () => {
    const handlers = buildHandlers(core.ctx);
    for (const name of ['endpoints.list', 'providers.list', 'providers.setKeys', 'bots.list', 'settings.update']) {
      expect(typeof handlers[name as keyof typeof handlers], name).toBe('function');
    }
  });
});
