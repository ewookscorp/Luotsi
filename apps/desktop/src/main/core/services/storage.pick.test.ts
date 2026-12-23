import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsSchema, type Bot, type VoiceModelStatus } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import type { FileRecord } from '../store';
import { silentLogger } from '../util';
import { StorageService } from './storage';

const DAY = 24 * 60 * 60 * 1000;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

/** a core with files in two chats (one Ben's on a team computer), logs, three voice models and three agent folders */
function setup(voiceSettings: Record<string, unknown> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'appubot-storage-pick-'));
  dirs.push(dataDir);
  const filesDir = join(dataDir, 'files'), logsDir = join(dataDir, 'logs'), agentsDir = join(dataDir, 'agents');
  for (const d of [filesDir, logsDir, agentsDir]) mkdirSync(d);
  const settings = SettingsSchema.parse({ voice: voiceSettings });
  let records: FileRecord[] = [
    { id: 'file_old', name: 'old.pdf', mimeType: 'application/pdf', size: 300, url: '/files/file_old', storedPath: join(filesDir, 'file_old', 'old.pdf'), threadId: 'th_ada', createdAt: Date.now() - 3 * DAY },
    { id: 'file_new', name: 'new.png', mimeType: 'image/png', size: 100, url: '/files/file_new', storedPath: join(filesDir, 'file_new', 'new.png'), threadId: 'th_ada', createdAt: Date.now() - DAY },
    { id: 'file_ben', name: 'ben.txt', mimeType: 'text/plain', size: 50, url: '/files/file_ben', storedPath: join(filesDir, 'file_ben', 'ben.txt'), threadId: 'th_ben', createdAt: Date.now() },
  ];
  const bots = [
    { id: 'bot_ada', name: 'Ada', providerId: 'codex' },
    { id: 'bot_cy', name: 'Cy', providerId: 'codex@work' },
    { id: 'bot_ben', name: 'Ben', providerId: 'claude-code', memberId: 'mem_ben' },
  ] as Bot[];
  const threads: Record<string, { id: string; botId: string; title?: string }> = {
    th_ada: { id: 'th_ada', botId: 'bot_ada', title: 'Trip to Goa' },
    th_ben: { id: 'th_ben', botId: 'bot_ben', title: 'Ben stuff' },
  };
  let models: VoiceModelStatus[] = [
    { id: 'parakeet-unified-en', kind: 'stt', name: 'Parakeet', bytes: 600, phase: 'ready', progress: null, message: null },
    { id: 'supertonic-3', kind: 'tts', name: 'Supertonic', bytes: 200, phase: 'ready', progress: null, message: null },
    { id: 'whisper-turbo', kind: 'stt', name: 'Whisper', bytes: 100, phase: 'ready', progress: null, message: null },
  ] as VoiceModelStatus[];
  const providers = [{ id: 'kimi', name: 'Kimi CLI', command: join(agentsDir, 'kimi', '1.0', 'kimi'), registry: { id: 'kimi', version: '1.0' } }];
  for (const [name, bytes] of [['kimi', 40], ['codex', 70], ['leftover', 10]] as const) {
    mkdirSync(join(agentsDir, name, '1.0'), { recursive: true });
    writeFileSync(join(agentsDir, name, '1.0', 'bin'), Buffer.alloc(bytes));
  }
  for (const [day, age] of [['2026-12-01', 5], ['2026-12-05', 1]] as const) {
    const p = join(logsDir, `appubot-${day}.log`);
    writeFileSync(p, 'x'.repeat(100));
    utimesSync(p, (Date.now() - age * DAY) / 1000, (Date.now() - age * DAY) / 1000);
  }
  const emit = vi.fn();
  const s = {
    settings: { get: () => settings, onChange: () => () => undefined },
    files: { remove: vi.fn(async (ids: string[]) => { records = records.filter((r) => !ids.includes(r.id)); return { deleted: ids, failed: [] }; }) },
    voice: {
      status: () => ({ supported: true, models, busy: { stt: false, tts: false } }),
      remove: vi.fn(async (id: string) => { if (id === 'supertonic-3') throw new Error('Voice is in use. Try again in a moment.'); models = models.filter((m) => m.id !== id); }),
    },
    providers: {
      delete: vi.fn(async (id: string) => { rmSync(join(agentsDir, id), { recursive: true, force: true }); return { ok: true }; }),
      removeDownload: vi.fn(async (id: string) => { rmSync(join(agentsDir, id), { recursive: true, force: true }); }),
    },
    bots: { list: () => bots, get: (id: string) => bots.find((b) => b.id === id) },
    threads: { get: (id: string) => threads[id] },
    devices: { memberRemoved: () => false },
  };
  const ctx = {
    paths: { dataDir, filesDir, logsDir },
    log: silentLogger,
    bus: { emit },
    runtime: { getProviders: () => [{ id: 'codex', name: 'Codex' }, { id: 'claude-code', name: 'Claude Code' }] },
    store: { files: { get: () => records, update: () => undefined }, providers: { get: () => providers } },
    s,
  } as unknown as CoreCtx;
  return { ctx, s, emit, agentsDir, logsDir, svc: new StorageService(ctx) };
}

describe('StorageService list and remove', () => {
  it('lists files newest first with their chat, and only the ones a team member sees', async () => {
    const t = setup();
    const all = await t.svc.list('files');
    expect(all.map((e) => e.id)).toEqual(['file_ben', 'file_new', 'file_old']);
    expect(all[1]).toMatchObject({ name: 'new.png', bytes: 100, threadId: 'th_ada', botId: 'bot_ada', chat: 'Trip to Goa' });
    const ada = await t.svc.list('files', { role: 'full', member: 'mem_ada' });
    expect(ada.map((e) => e.id)).toEqual([]);
    const ben = await t.svc.list('files', { role: 'full', member: 'mem_ben' });
    expect(ben.map((e) => e.id)).toEqual(['file_ben']);
  });

  it('deletes files through the Library\'s delete, and never another person\'s on a team computer', async () => {
    const t = setup();
    const r = await t.svc.remove('files', ['file_old', 'file_ben'], { role: 'full', member: 'mem_ben' });
    expect(t.s.files.remove).toHaveBeenCalledWith(['file_ben']);
    expect(r.removed).toEqual(['file_ben']);
    expect(r.failed).toEqual(['file_old']);
    expect(r.summary.items.find((i) => i.id === 'files')).toMatchObject({ count: 2 });
  });

  it('marks the voice models voice uses now, biggest first', async () => {
    const t = setup();
    expect(await t.svc.list('voice')).toEqual([
      { id: 'parakeet-unified-en', name: 'Parakeet', bytes: 600, inUse: true },
      { id: 'supertonic-3', name: 'Supertonic', bytes: 200, inUse: true },
      { id: 'whisper-turbo', name: 'Whisper', bytes: 100 },
    ]);
    // a speech service hears instead: the speech model isn't in use
    const cloud = setup({ hearWith: 'deepgram' });
    expect((await cloud.svc.list('voice')).find((e) => e.id === 'parakeet-unified-en')?.inUse).toBeUndefined();
  });

  it('removes voice models through Voice\'s remove, says why one failed, and pushes the new status', async () => {
    const t = setup();
    const r = await t.svc.remove('voice', ['whisper-turbo', 'supertonic-3', 'nope']);
    expect(r.removed).toEqual(['whisper-turbo']);
    expect(r.failed).toEqual(['supertonic-3', 'nope']);
    expect(r.error).toBe('Voice is in use. Try again in a moment.');
    expect(t.emit).toHaveBeenCalledWith('voice.status', expect.objectContaining({ models: expect.any(Array) }));
  });

  it('lists agent folders with their names and the bots on them (profiles count)', async () => {
    const t = setup();
    const list = await t.svc.list('agents');
    expect(list.map((e) => [e.id, e.name, e.bytes, e.bots])).toEqual([
      ['codex', 'Codex', 70, ['Ada', 'Cy']],
      ['kimi', 'Kimi CLI', 40, undefined],
      ['leftover', 'leftover', 10, undefined],
    ]);
    expect(list[0]!.inUse).toBe(true);
  });

  it('removes an added agent with Agents\' remove, a built-in\'s download with its own, and a leftover folder as it is', async () => {
    const t = setup();
    const r = await t.svc.remove('agents', ['kimi', 'codex', 'leftover', '../files']);
    expect(t.s.providers.delete).toHaveBeenCalledWith('kimi');
    expect(t.s.providers.removeDownload).toHaveBeenCalledWith('codex');
    expect(existsSync(join(t.agentsDir, 'leftover'))).toBe(false);
    expect(r.removed).toEqual(['kimi', 'codex', 'leftover']);
    expect(r.failed).toEqual(['../files']);
    expect(r.summary.items.find((i) => i.id === 'agents')?.bytes).toBe(0);
  });

  it('lists logs newest first and deletes the picked ones, nothing outside the folder', async () => {
    const t = setup();
    const list = await t.svc.list('logs');
    expect(list.map((e) => e.id)).toEqual(['appubot-2026-12-05.log', 'appubot-2026-12-01.log']);
    const r = await t.svc.remove('logs', ['appubot-2026-12-01.log', '..', 'a/b']);
    expect(r.removed).toEqual(['appubot-2026-12-01.log']);
    expect(r.failed).toEqual(['..', 'a/b']);
    expect(existsSync(join(t.logsDir, 'appubot-2026-12-01.log'))).toBe(false);
    expect(existsSync(join(t.logsDir, 'appubot-2026-12-05.log'))).toBe(true);
  });

  it('lets only an admin delete voice models, agents and logs on a team computer', async () => {
    const t = setup();
    await expect(t.svc.remove('logs', ['appubot-2026-12-01.log'], { role: 'full', member: 'mem_ben' })).rejects.toThrow(/admin/);
    await expect(t.svc.remove('logs', ['appubot-2026-12-01.log'], { role: 'owner', member: 'mem_ada' })).resolves.toMatchObject({ removed: ['appubot-2026-12-01.log'] });
  });
});
