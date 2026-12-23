import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANALYTICS_EVENTS, type TrackItem } from '@appubot/chat-core/analytics';
import { SettingsSchema, type Message } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { silentLogger } from '../util';
import { AnalyticsService } from './analytics';
import type { TurnCompleted } from './chat';

interface Sent { path: string; body: unknown }

let dir = '';
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-16T10:00:00Z')); });
afterEach(() => {
  vi.useRealTimers();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  dir = '';
});

function setup(o: { version?: string; clientId?: string | null; app?: 'desktop' | 'cloud'; files?: Record<string, string>; model?: string; devices?: Record<string, string> } = {}) {
  dir ||= mkdtempSync(join(tmpdir(), 'appubot-analytics-'));
  for (const [name, value] of Object.entries(o.files ?? {})) writeFileSync(join(dir, name), value);
  const turns = new Set<(e: TurnCompleted) => void>();
  const bus = new Set<(e: { event: string; payload: unknown }) => void>();
  const sent: Sent[] = [];
  const ctx = {
    deps: {
      version: o.version ?? '2026.1213.1',
      ...(o.clientId === null ? {} : { analytics: { clientId: o.clientId ?? 'cid_test', ...(o.app ? { app: o.app } : {}) } }),
      fetch: async (url: string, init: { body: string }) => {
        sent.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
        return new Response('{}', { status: 200 });
      },
    },
    paths: { dataDir: dir },
    log: silentLogger,
    bus: { on: (fn: (e: { event: string; payload: unknown }) => void) => { bus.add(fn); return () => bus.delete(fn); } },
    s: {
      chat: { onTurnCompleted: (fn: (e: TurnCompleted) => void) => { turns.add(fn); return () => turns.delete(fn); } },
      threads: { get: () => ({ providerId: 'claude-code@work', modelId: o.model ?? 'claude-sonnet-5' }) },
      devices: { get: (id: string) => (o.devices?.[id] ? { id, platform: o.devices[id] } : undefined) },
    },
  } as unknown as CoreCtx;
  const svc = new AnalyticsService(ctx);
  const items = () => sent.filter((s) => s.path === '/track').flatMap((s) => s.body as TrackItem[]);
  return {
    svc, sent, items,
    events: () => items().map((b) => b.name),
    props: (name: string) => items().filter((b) => b.name === name).map((b) => b.properties),
    emit: (event: string, payload: unknown) => { for (const fn of bus) fn({ event, payload }); },
    turn: (e: Partial<TurnCompleted> & { message: Message }) => { for (const fn of turns) fn({ threadId: 't1', via: 'desktop', status: 'complete', ...e }); },
  };
}

const reply = (parts: Message['parts'], o: Partial<Message> = {}): Message => ({
  id: 'msg_r', threadId: 't1', role: 'agent', parts, status: 'complete', via: 'desktop', createdAt: 1_000, updatedAt: 13_500, ...o,
} as Message);
const tool = (computer = false) => ({ type: 'tool_call', toolCallId: Math.random().toString(36), title: 'x', kind: 'other', status: 'completed', content: [], locations: [], ...(computer ? { computer: {} } : {}) }) as unknown as Message['parts'][number];

/** every event carries only its catalog properties (and the account group) */
function onlyAllowed(items: TrackItem[]): void {
  for (const item of items) {
    const allowed = new Set([...Object.keys(ANALYTICS_EVENTS[item.name as keyof typeof ANALYTICS_EVENTS] ?? {}), 'group_account']);
    for (const key of Object.keys(item.properties)) expect(allowed, `${item.name}.${key}`).toContain(key);
  }
}

describe('analytics on the computer', () => {
  it('a new install sends app_first_open once, as the desktop app, with only its properties', async () => {
    const a = setup();
    a.svc.start();
    await a.svc.flush();
    expect(a.events()).toEqual(['app_first_open']);
    const [first] = a.items();
    expect(first).toMatchObject({ websiteId: 'cid_test', source: 'desktop', properties: { version: '2026.1213.1' } });
    expect(['mac', 'windows', 'linux']).toContain(first!.properties.platform);
    expect(Object.keys(first!.properties).sort()).toEqual(['platform', 'version']);
    await a.svc.stop();
    const again = setup();
    again.svc.start();
    await again.svc.flush();
    expect(again.events()).toEqual([]);
    await again.svc.stop();
  });

  it('an install from the PostHog days is not new: no app_first_open, its old files gone, a new id', async () => {
    const a = setup({ files: { 'analytics-id': 'old-posthog-id', 'analytics-account': 'acct_1', 'analytics-installed': '1' } });
    a.svc.start();
    await a.svc.flush();
    expect(a.events()).toEqual([]);
    for (const f of ['analytics-id', 'analytics-account', 'analytics-installed']) expect(existsSync(join(dir, f))).toBe(false);
    a.svc.featureFromWindow('library');
    await a.svc.flush();
    expect(a.items()[0]!.anonymousId).not.toBe('old-posthog-id');
    expect(a.items()[0]!.profileId).toBeUndefined();
    await a.svc.stop();
  });

  it('update_installed once per version change; an install with only the version file is not new', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1201.1' } });
    a.svc.start();
    await a.svc.flush();
    expect(a.events()).toEqual(['update_installed']);
    expect(a.props('update_installed')).toEqual([{ version: '2026.1213.1' }]);
    await a.svc.stop();
    const same = setup();
    same.svc.start();
    await same.svc.flush();
    expect(same.events()).toEqual([]);
    await same.svc.stop();
    const next = setup({ version: '2026.1220.1' });
    next.svc.start();
    await next.svc.flush();
    expect(next.events()).toEqual(['update_installed']);
    await next.svc.stop();
  });

  it('sends nothing and keeps no files without a Client ID (builds from source, dev runs, tests)', async () => {
    const a = setup({ clientId: null });
    a.svc.start();
    a.svc.featureFromWindow('library');
    a.turn({ message: reply([tool(true)]) });
    await a.svc.flush();
    expect(a.sent).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('always on: no setting turns it off (an old saved switch is dropped by the settings schema)', async () => {
    expect(SettingsSchema.parse({ usageSharing: { on: false, noticed: true } })).not.toHaveProperty('usageSharing');
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    a.svc.featureFromWindow('dashboard');
    await a.svc.flush();
    expect(a.events()).toEqual(['feature_used']);
    await a.svc.stop();
  });

  it('a finished turn is one task_finished, the first success first_task_done once, and computer use its own task', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    a.turn({ status: 'error', message: reply([tool()], { id: 'm1' }) });
    a.turn({ message: reply([tool(), tool(true), tool(true), { type: 'text', text: 'Your invoice is ready' }], { id: 'm2' }) });
    a.turn({ message: reply([tool(true)], { id: 'm3' }) });
    await a.svc.flush();
    expect(a.props('task_finished')).toEqual([
      { agent: 'claude-code', used_computer: false, success: false, seconds: 12.5, steps: 1 },
      { agent: 'claude-code', used_computer: true, success: true, seconds: 12.5, steps: 3 },
      { agent: 'claude-code', used_computer: true, success: true, seconds: 12.5, steps: 1 },
    ]);
    expect(a.props('first_task_done')).toEqual([{ agent: 'claude-code', used_computer: true, seconds: 12.5 }]);
    const where = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
    expect(a.props('computer_use_task')).toEqual([
      { where, steps: 2, seconds: 12.5, success: true },
      { where, steps: 1, seconds: 12.5, success: true },
    ]);
    expect(a.props('feature_used')).toEqual([{ feature: 'computer_use' }]);
    onlyAllowed(a.items());
    expect(JSON.stringify(a.items())).not.toContain('invoice');
    await a.svc.stop();
  });

  it('on a cloud computer: computer use is where: cloud, every turn the cloud_computer feature, no app_first_open', async () => {
    const a = setup({ app: 'cloud' });
    a.svc.start();
    a.turn({ message: reply([tool(true)]) });
    await a.svc.flush();
    expect(a.items().every((i) => i.source === 'cloud')).toBe(true);
    expect(a.events()).not.toContain('app_first_open');
    expect(a.props('computer_use_task')).toMatchObject([{ where: 'cloud' }]);
    expect(a.props('feature_used')).toEqual([{ feature: 'computer_use' }, { feature: 'cloud_computer' }]);
    await a.svc.stop();
  });

  it('routines, chat channels and a phone are features, once a day each', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' }, devices: { ph: 'ios', mac2: 'desktop' } });
    a.svc.start();
    a.turn({ via: 'routine', message: reply([]) });
    a.turn({ via: 'routine', message: reply([]) });
    a.turn({ via: 'channel', message: reply([]) });
    a.svc.fromDevice('mac2');
    a.svc.fromDevice('ph');
    a.svc.fromDevice('ph');
    await a.svc.flush();
    expect(a.props('feature_used')).toEqual([{ feature: 'routines' }, { feature: 'channels' }, { feature: 'phone' }]);
    await a.svc.stop();
  });

  it('usage_daily: messages and tokens per model, sent once the UTC day is over', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    a.turn({ message: reply([]), usage: { inputTokens: 1000, outputTokens: 200 } });
    a.turn({ status: 'cancelled', message: reply([]), usage: { inputTokens: 500, outputTokens: 50 } });
    await a.svc.flush();
    expect(a.events()).not.toContain('usage_daily');
    await a.svc.stop();
    const b = setup({ model: 'claude-opus-5' });
    b.svc.start();
    b.turn({ message: reply([]), usage: { inputTokens: 10, outputTokens: 1 } });
    await b.svc.stop();
    vi.setSystemTime(new Date('2026-12-17T08:00:00Z'));
    const c = setup();
    c.svc.start();
    await c.svc.flush();
    const daily = c.items().filter((i) => i.name === 'usage_daily');
    expect(daily.map((i) => i.properties)).toEqual(expect.arrayContaining([
      { model: 'claude-sonnet-5', agent: 'claude-code', messages: 2, input_tokens: 1500, output_tokens: 250 },
      { model: 'claude-opus-5', agent: 'claude-code', messages: 1, input_tokens: 10, output_tokens: 1 },
    ]));
    expect(daily).toHaveLength(2);
    expect(daily.every((i) => i.timestamp === Date.parse('2026-12-16T23:59:59.999Z'))).toBe(true);
    await c.svc.stop();
    const d = setup();
    d.svc.start();
    await d.svc.flush();
    expect(d.events()).not.toContain('usage_daily');
    await d.svc.stop();
  });

  it('workflow runs: workflow_run with its trigger and outcome, once a run; dry runs and runs under way are not counted', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    const run = (o: Record<string, unknown>) => a.emit('workflow.run', { id: 'r1', trigger: 'manual', status: 'done', dryRun: false, ...o });
    run({ status: 'running' });
    run({});
    run({});
    run({ id: 'r2', trigger: 'message', status: 'failed' });
    run({ id: 'r3', trigger: 'schedule', dryRun: true });
    await a.svc.flush();
    expect(a.props('workflow_run')).toEqual([{ trigger: 'manual', success: true }, { trigger: 'event', success: false }]);
    expect(a.props('feature_used')).toEqual([{ feature: 'workflows' }]);
    await a.svc.stop();
  });

  it('signed in: the account is the profile, the team paying for it the group, and the onboarding answer its trait', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    a.svc.setTraits({ heard_from: 'youtube', email: 'ann@x.io' });
    a.emit('cloudAccount.updated', { signedIn: false, paired: false });
    a.emit('cloudAccount.updated', { signedIn: true, paired: false, account: { id: 'acc_1', plan: 'pro' }, teams: [{ team: { id: 'acc_team' }, paired: false }] });
    a.svc.featureFromWindow('library');
    await a.svc.flush();
    const identify = a.sent.filter((s) => s.path === '/identify').map((s) => s.body);
    expect(identify).toEqual([expect.objectContaining({ websiteId: 'cid_test', profileId: 'acc_1', traits: { heard_from: 'youtube' } })]);
    expect(a.items()[0]).toMatchObject({ profileId: 'acc_1', properties: { feature: 'library', group_account: 'acc_team' } });
    a.emit('cloudAccount.updated', { signedIn: true, paired: false, account: { id: 'acc_1' } });
    a.svc.featureFromWindow('dashboard');
    a.emit('cloudAccount.updated', { signedIn: false, paired: false });
    a.svc.featureFromWindow('search');
    await a.svc.flush();
    const [, dash, search] = a.items();
    expect(dash).toMatchObject({ profileId: 'acc_1', properties: { group_account: 'acc_1' } });
    expect(search!.profileId).toBeUndefined();
    expect(search!.properties).toEqual({ feature: 'search' });
    expect(JSON.stringify(a.sent)).not.toContain('ann@x.io');
    await a.svc.stop();
  });

  it('the window sends only its own catalog events and features; errors are scrubbed', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    a.svc.trackFromWindow('anything_i_like', { text: 'hello' });
    a.svc.trackFromWindow('task_finished', { success: true });
    a.svc.trackFromWindow('subscription_active', { plan: 'pro', mrr: 20 });
    a.svc.trackFromWindow('message_sent', { source: 'app' });
    a.svc.trackFromWindow('bot_created', { from: 'template', name: 'My secret bot' });
    a.svc.trackFromWindow('checkout_started', { plan: 'pro', interval: 'month', source: 'app', email: 'ann@x.io' });
    a.svc.featureFromWindow('voice_note');
    a.svc.featureFromWindow('voice_note');
    a.svc.featureFromWindow('settings');
    a.svc.windowError({ name: 'TypeError', message: 'failed for ann@x.io at /Users/ann/notes.md', stack: 'TypeError: x\n    at f (/Users/ann/AppuBot.app/Contents/Resources/app.asar/out/renderer/index.js:1:2)' });
    await a.svc.flush();
    expect(a.events()).toEqual(['bot_created', 'checkout_started', 'feature_used']);
    expect(a.props('bot_created')).toEqual([{ from: 'template' }]);
    expect(a.props('checkout_started')).toEqual([{ plan: 'pro', interval: 'month', source: 'app' }]);
    expect(a.props('feature_used')).toEqual([{ feature: 'voice_note' }]);
    onlyAllowed(a.items());
    const errors = a.sent.filter((s) => s.path === '/errors').flatMap((s) => s.body as { message: string; stack?: string }[]);
    expect(errors).toHaveLength(1);
    const json = JSON.stringify(a.sent);
    for (const leak of ['My secret bot', 'ann@x.io', '/Users/ann']) expect(json).not.toContain(leak);
    expect(errors[0]!.stack).toContain('app.asar/out/renderer/index.js');
    await a.svc.stop();
  });

  it('uncaught errors in main go to error tracking', async () => {
    const a = setup({ files: { 'analytics-version': '2026.1213.1' } });
    a.svc.start();
    (process.emit as (event: string, ...args: unknown[]) => boolean)('uncaughtExceptionMonitor', new Error('boom at /Users/ann/x'), 'uncaughtException');
    await a.svc.flush();
    const errors = a.sent.filter((s) => s.path === '/errors').flatMap((s) => s.body as { message: string }[]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).not.toContain('/Users/ann');
    await a.svc.stop();
  });
});
