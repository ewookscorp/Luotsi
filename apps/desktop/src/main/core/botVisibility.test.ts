/**
 * Personal and Shared bots on a cloud computer someone else joined (memberAccess.ts): a bot is its maker's alone unless
 * shared. The computer's own account (its devices paired with no member) is one more person there, so a member's
 * Personal bot is kept from the account's devices too, and the account's own bots from the members. Making a bot Shared
 * shows it to everyone; making it Personal again takes it out of their open windows at once.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from './app';
import type { CoreDeps } from './context';
import { FakeRuntime } from './testing/fakeRuntime';
import { TestPhone } from './testing/channelPhone';
import { silentLogger } from './util';

const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 6 };
const until = async (test: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

interface Res { ok: boolean; result?: unknown; error?: { code: string; message: string } }
interface Person { hello: { snapshot: { bots: Bot[]; threads: Thread[]; person?: string } }; events: { event: string; payload: unknown }[]; call(method: string, params?: unknown): Promise<Res>; get(path: string): Promise<number> }

async function startCore(root: string): Promise<{ core: Core; runtime: () => FakeRuntime }> {
  let runtime: FakeRuntime | undefined;
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'headless' }),
    version: '2026.12.13', hostName: 'Ada', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    cloud: CLOUD,
  });
  await core.start();
  runtime!.reply = () => 'ok';
  return { core, runtime: () => runtime! };
}

/** a phone paired through the control server's path as the backend does: for a team member, or (none) the account itself */
async function pair(core: Core, phones: TestPhone[], member: string | null, role: 'owner' | 'full', device: string): Promise<Person> {
  const info = await core.services.devices.startPairing(120, { role, ...(member ? { member: { id: member, email: `${member}@acme.test` } } : {}) });
  const phone = await TestPhone.direct(`ws://127.0.0.1:${core.gateway.port}/secure`, info.connectKey!);
  phones.push(phone);
  const paired = await phone.request('POST', '/api/pair', { code: info.code, device: { id: device, name: device, platform: 'ios' } });
  const { token, deviceId } = paired.json as { token: string; deviceId: string };
  const hello = JSON.parse(await phone.openGateway(1, token, deviceId)) as Person['hello'];
  const events: Person['events'] = [];
  let n = 0;
  const call = async (method: string, params: unknown = {}): Promise<Res> => {
    const rid = `${device}-${++n}`;
    phone.sendText(1, JSON.stringify({ type: 'req', id: rid, method, params }));
    for (;;) {
      const f = JSON.parse(await phone.nextText(1, 10_000)) as { type: string; id?: string; event?: string; payload?: unknown; items?: { event?: string; payload?: unknown; type: string }[] };
      if (f.type === 'event') events.push({ event: f.event!, payload: f.payload });
      if (f.type === 'batch') for (const x of f.items ?? []) if (x.type === 'event') events.push({ event: x.event!, payload: x.payload });
      if (f.type === 'res' && f.id === rid) return f as unknown as Res;
    }
  };
  const get = async (path: string) => (await phone.requestRaw('GET', path, undefined, { authorization: `Bearer ${token}` })).status;
  return { hello, events, call, get };
}

const ids = (r: Res) => (r.result as Bot[]).map((b) => b.id);
const said = (p: Person, event: string, id: string) => p.events.some((e) => e.event === event && (e.payload as { id?: string }).id === id);

describe('a personal cloud computer someone else joined', () => {
  let core: Core;
  let root: string;
  const phones: TestPhone[] = [];
  let ada: Person, bo: Person;
  let adaBot: Bot, boBot: Bot, boThread: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'appubot-visibility-'));
    ({ core } = await startCore(root));
    core.services.system.setCloudState({ state: 'ok' });
  });
  afterAll(async () => {
    for (const p of phones) p.close();
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('with no one else, the account’s device is unchecked and its bots have no person', async () => {
    ada = await pair(core, phones, null, 'owner', 'ada-mac');
    expect(ada.hello.snapshot.person).toBeUndefined();
    adaBot = (await ada.call('bots.create', { name: 'Ada bot', providerId: 'claude-code' })).result as Bot;
    expect(adaBot.memberId).toBeUndefined();
    expect(adaBot.shared).toBeUndefined();
  });

  it('a member’s new bot is Personal: the account’s devices can’t see, open or change it', async () => {
    bo = await pair(core, phones, 'acc_bo', 'full', 'bo-phone');
    expect(bo.hello.snapshot.person).toBe('acc_bo');
    // the member doesn't see the account's own bots either
    expect(bo.hello.snapshot.bots.some((b) => b.id === adaBot.id)).toBe(false);
    boBot = (await bo.call('bots.create', { name: 'Bo bot', providerId: 'claude-code' })).result as Bot;
    expect(boBot.memberId).toBe('acc_bo');
    expect(boBot.shared).toBeUndefined();
    const sent = await bo.call('chat.send', { botId: boBot.id, text: 'my payslip', attachments: [], images: [] });
    boThread = (sent.result as { userMessage: { threadId: string } }).userMessage.threadId;
    await until(() => core.services.threads.messages(boThread).some((m) => m.role === 'agent' && m.status === 'complete'));
    const file = core.services.files.storePage('Bo’s page', '<p>secret</p>', boThread);

    expect(ids(await ada.call('bots.list'))).not.toContain(boBot.id);
    expect(ids(await ada.call('bots.list'))).toContain(adaBot.id);
    expect(((await ada.call('threads.list', {})).result as Thread[]).some((t) => t.botId === boBot.id)).toBe(false);
    expect(((await ada.call('search.messages', { query: 'payslip' })).result as { hits: unknown[] }).hits).toEqual([]);
    for (const [method, params] of [
      ['threads.messages', { id: boThread }], ['chat.send', { botId: boBot.id, text: 'hi', attachments: [], images: [] }],
      ['bots.history', { id: boBot.id }], ['bots.update', { id: boBot.id, patch: { shared: true } }], ['bots.delete', { id: boBot.id }],
    ] as const) expect((await ada.call(method, params)).error?.code, method).toBe('forbidden');
    expect(((await ada.call('bots.exportable')).result as { bots: { bot: Bot }[] }).bots.map((x) => x.bot.id)).not.toContain(boBot.id);
    expect((await ada.call('bots.export', { id: boBot.id })).error?.code).toBe('forbidden');
    expect(await ada.get(`/files/${file.id}`)).toBe(404);
    expect(await bo.get(`/files/${file.id}`)).toBe(200);
    // a later device of the account: its hello leaves it out too, and names who it is
    const ipad = await pair(core, phones, null, 'full', 'ada-ipad');
    expect(ipad.hello.snapshot.person).toBe('');
    expect(ipad.hello.snapshot.bots.map((b) => b.id)).toContain(adaBot.id);
    expect(ipad.hello.snapshot.bots.map((b) => b.id)).not.toContain(boBot.id);
    expect(ipad.hello.snapshot.threads.some((t) => t.botId === boBot.id)).toBe(false);
    // the member can't open the account's bot either
    expect((await bo.call('threads.list', { botId: adaBot.id })).error?.code).toBe('forbidden');
  });

  it('Shared on create shows to everyone at once, and runs on its maker’s side', async () => {
    const shared = (await ada.call('bots.create', { name: 'Team desk', providerId: 'claude-code', shared: true })).result as Bot;
    expect(shared.shared).toBe(true);
    await bo.call('system.ping');
    expect(said(bo, 'bot.updated', shared.id)).toBe(true);
    expect(ids(await bo.call('bots.list'))).toContain(shared.id);
    expect((await bo.call('chat.send', { botId: shared.id, text: 'hello', attachments: [], images: [] })).ok).toBe(true);
    // only its maker changes it
    expect((await bo.call('bots.update', { id: shared.id, patch: { shared: false } })).error?.code).toBe('forbidden');
    // a copy is its copier's own and Personal: the account's copy of a member's shared bot too
    const boCopy = (await bo.call('bots.duplicate', { id: shared.id })).result as Bot;
    expect(boCopy.memberId).toBe('acc_bo');
    expect(boCopy.shared).toBeUndefined();
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: true } })).ok).toBe(true);
    const adaCopy = (await ada.call('bots.duplicate', { id: boBot.id })).result as Bot;
    expect(adaCopy.memberId).toBeUndefined();
    expect(ids(await bo.call('bots.list'))).not.toContain(adaCopy.id);
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: false } })).ok).toBe(true);
    await ada.call('system.ping');
    ada.events.length = 0;
  });

  it('Personal again takes it out of the others’ open windows', async () => {
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: true } })).ok).toBe(true);
    await ada.call('system.ping');
    expect(said(ada, 'bot.updated', boBot.id)).toBe(true);
    expect((await ada.call('threads.messages', { id: boThread })).ok).toBe(true);
    ada.events.length = 0;
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: false } })).ok).toBe(true);
    await ada.call('system.ping');
    expect(said(ada, 'bot.deleted', boBot.id)).toBe(true);
    expect(said(ada, 'bot.updated', boBot.id)).toBe(false);
    expect((await ada.call('threads.messages', { id: boThread })).error?.code).toBe('forbidden');
    // its owner's window keeps it
    expect(ids(await bo.call('bots.list'))).toContain(boBot.id);
    expect(said(bo, 'bot.deleted', boBot.id)).toBe(false);
  });
});

describe('a team’s computer from before Personal and Shared', () => {
  it('keeps its unowned bots shared, once, and members’ bots their own', async () => {
    const root = mkdtempSync(join(tmpdir(), 'appubot-settle-'));
    const phones: TestPhone[] = [];
    // a team's computer as an older version left it: its bots, the team's logins, nothing settled
    let { core } = await startCore(root);
    const old = core.services.bots.create({ name: 'Front desk', providerId: 'claude-code' });
    const mine = core.services.bots.create({ name: 'Cy bot', providerId: 'claude-code' }, { memberId: 'acc_cy' });
    core.services.system.setCloudState({ state: 'ok', logins: 'shared' });
    // a new computer has nothing from before: its first bots stay Personal
    expect(core.services.bots.get(old.id)?.shared).toBeUndefined();
    await core.stop();
    const devices = join(root, 'data', 'devices.json');
    const unsettled = () => { const f = JSON.parse(readFileSync(devices, 'utf8')) as { sharingSettled?: boolean }; delete f.sharingSettled; writeFileSync(devices, JSON.stringify(f)); };
    unsettled();
    try {
      ({ core } = await startCore(root));
      expect(core.services.bots.get(old.id)?.shared).toBe(true);
      expect(core.services.bots.get(mine.id)?.shared).toBeUndefined();
      const dee = await pair(core, phones, 'acc_dee', 'full', 'dee-phone');
      expect(dee.hello.snapshot.bots.map((b) => b.id)).toContain(old.id);
      expect(dee.hello.snapshot.bots.map((b) => b.id)).not.toContain(mine.id);
      // once: made Personal later, it stays so at the next start
      core.services.bots.update(old.id, { shared: false });
      await core.stop();
      ({ core } = await startCore(root));
      expect(core.services.bots.get(old.id)?.shared).toBe(false);
    } finally {
      for (const p of phones) p.close();
      await core.stop();
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
