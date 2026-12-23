/** Duplicate (`bots.duplicate`): a copy set up like the original, right after it, with its skills and its routines switched off; not its chats or memory. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placeOf } from '@appubot/chat-core';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const root = mkdtempSync(join(tmpdir(), 'appubot-bot-duplicate-'));
let core: Core;
let runtime: FakeRuntime;

beforeAll(async () => {
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
  });
  await core.start();
  await core.services.providers.refresh();
  runtime.reply = () => 'Noted';
});
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const until = async (test: () => boolean, ms = 10_000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

describe('duplicating a bot', () => {
  it('copies its setup, instructions, skills and routines, and leaves its chats, memory and files behind', async () => {
    const s = core.services;
    const src = s.bots.create({ name: 'Ledger', title: 'Books', job: 'Invoices', instructions: 'Always reply in a table.', providerId: 'claude-code', effort: 'high', computerUse: false, autoApprove: 'never', appsOff: ['gmail'] });
    s.bots.update(src.id, { backupAsk: true, folder: 'Work' });
    s.skills.save(src.id, 'gst-invoice', 'File a GST invoice', '1. Open the sheet.');
    mkdirSync(join(src.workspace, '.claude', 'skills', 'gst-invoice', 'templates'), { recursive: true });
    writeFileSync(join(src.workspace, '.claude', 'skills', 'gst-invoice', 'templates', 'invoice.csv'), 'client,amount\n');
    s.bots.setMemory(src.id, '# Memory\n\n- The client is Priya.\n');
    writeFileSync(join(src.workspace, 'inbox', 'march.pdf'), 'pdf');
    s.routines.create({ botId: src.id, name: 'Morning check', prompt: 'Check overdue invoices', schedule: '0 9 * * 1-5', timeZone: 'Asia/Kolkata', newThread: true });
    s.chat.send({ botId: src.id, text: 'Remember the March totals', attachments: [], images: [] });
    await until(() => s.threads.messages(s.threads.mainOf(src.id)!.id).some((m) => m.role === 'agent' && m.status === 'complete'));
    const next = s.bots.create({ name: 'Scout', providerId: 'claude-code' });

    const told: string[] = [];
    core.ctx.bus.on((e) => { told.push(e.event); });
    const copy = s.bots.duplicate(src.id);

    expect(copy.id).not.toBe(src.id);
    expect(copy.name).toBe('Ledger copy');
    expect(copy.workspace).not.toBe(src.workspace);
    expect(copy).toMatchObject({ title: 'Books', job: 'Invoices', instructions: 'Always reply in a table.', providerId: src.providerId, effort: 'high', computerUse: false, autoApprove: 'never', appsOff: ['gmail'], backupAsk: true, folder: 'Work', color: src.color, shape: src.shape });
    expect(copy.modeId).toBe(s.bots.require(src.id).modeId);
    expect(copy.pinned).toBe(false);
    expect(copy.chief).toBe(false);
    // right after the original in the roster
    expect(placeOf(copy)).toBeGreaterThan(placeOf(src));
    expect(placeOf(copy)).toBeLessThan(placeOf(next));
    // its skills, whole
    expect(s.skills.list(copy.id).map((k) => k.name)).toEqual(['gst-invoice']);
    expect(readFileSync(join(copy.workspace, '.claude', 'skills', 'gst-invoice', 'templates', 'invoice.csv'), 'utf8')).toBe('client,amount\n');
    expect(told).toContain('skill.updated');
    // its routines, switched off so the two don't both run
    const routines = s.routines.list().filter((r) => r.botId === copy.id);
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({ name: 'Morning check', prompt: 'Check overdue invoices', schedule: '0 9 * * 1-5', timeZone: 'Asia/Kolkata', newThread: true, enabled: false });
    expect(s.routines.list().find((r) => r.botId === src.id)?.enabled).toBe(true);
    // not its chats, memory or files
    const chats = s.threads.list({ limit: 1000 }).filter((t) => t.botId === copy.id);
    expect(chats).toHaveLength(1);
    expect(s.threads.messages(chats[0]!.id)).toEqual([]);
    expect(s.bots.getMemory(copy.id).memory).not.toContain('Priya');
    expect(existsSync(join(copy.workspace, 'inbox', 'march.pdf'))).toBe(false);
    // the original is as it was
    expect(s.bots.require(src.id).name).toBe('Ledger');
    expect(s.skills.list(src.id).map((k) => k.name)).toEqual(['gst-invoice']);
  });

  it('names a second copy apart, and keeps a long name whole enough to fit', () => {
    const s = core.services;
    const src = s.bots.list().find((b) => b.name === 'Ledger')!;
    expect(s.bots.duplicate(src.id).name).toBe('Ledger copy 2');
    const long = s.bots.create({ name: 'A'.repeat(60), providerId: 'claude-code' });
    const copy = s.bots.duplicate(long.id);
    expect(copy.name.length).toBeLessThanOrEqual(60);
    expect(copy.name.endsWith(' copy')).toBe(true);
  });
});
