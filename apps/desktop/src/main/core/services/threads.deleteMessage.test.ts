/**
 * Deleting one message (`threads.deleteMessage`, `groups.deleteMessage`): it leaves the chat on every device, the
 * preview and the search index follow, the bot's next turn starts a fresh session without it, and a message a turn
 * still holds stays.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Message } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { ThreadStore } from '../store';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const root = mkdtempSync(join(tmpdir(), 'appubot-delete-message-'));
let core: Core;
let runtime: FakeRuntime;
let bot: Bot;
const told: { event: string; payload: unknown }[] = [];
const until = async (test: () => boolean, ms = 10_000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

beforeAll(async () => {
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
  });
  await core.start();
  await core.services.providers.refresh();
  runtime.reply = (text) => `Noted: ${text.slice(-20)}`;
  bot = core.services.bots.create({ name: 'Ledger', providerId: 'claude-code' });
  core.ctx.bus.on((e) => { told.push({ event: e.event, payload: e.payload }); });
});
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const chat = () => core.services.threads.mainOf(bot.id)!;
const messages = () => core.services.threads.messages(chat().id);
const replies = () => messages().filter((m) => m.role === 'agent' && m.status === 'complete').length;
async function say(text: string): Promise<void> {
  const before = replies();
  core.services.chat.send({ botId: bot.id, text, attachments: [], images: [] });
  await until(() => replies() > before);
}

describe('deleting a message from a bot’s chat', () => {
  it('takes it out on every device, keeps its reply, and the preview follows', async () => {
    await say('My card PIN is 4321');
    await say('Thanks');
    const pin = messages().find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.includes('4321')))!;
    expect(core.services.threads.deleteMessage(chat().id, pin.id)).toEqual({ ok: true });
    expect(messages().some((m) => m.id === pin.id)).toBe(false);
    expect(messages().filter((m) => m.role === 'agent')).toHaveLength(2);
    expect(told).toContainEqual({ event: 'message.deleted', payload: { threadId: chat().id, messageId: pin.id } });
    // the last message going: the preview is the one now last
    const last = messages().at(-1)!;
    core.services.threads.deleteMessage(chat().id, last.id);
    expect(chat().lastMessagePreview).toBe('Thanks');
    // kept so on disk
    core.services.threads.flush(chat().id);
    expect(new ThreadStore(join(root, 'data')).getMessages(chat().id).some((m) => m.id === pin.id)).toBe(false);
    expect(() => core.services.threads.deleteMessage(chat().id, pin.id)).toThrow();
  });

  it('starts the bot’s next turn on a fresh session, primed with what is left', async () => {
    await say('Remember the code word is heron');
    const sessions = runtime.created.length;
    // the message and the reply that repeats it
    for (const m of messages().filter((x) => x.parts.some((p) => p.type === 'text' && p.text.includes('heron')))) core.services.threads.deleteMessage(chat().id, m.id);
    expect(chat().acpSessionId).toBeUndefined();
    await say('What is the code word?');
    expect(runtime.created.length).toBe(sessions + 1);
    expect(runtime.created.at(-1)!.resumeSessionId).toBeUndefined();
    const prompt = JSON.stringify(runtime.prompts.at(-1)!.blocks);
    expect(prompt).not.toContain('heron');
  });

  it('leaves a message a turn still holds: its prompt, and the reply coming in', async () => {
    let release!: (s: string) => void;
    runtime.reply = () => new Promise<string>((r) => { release = r; });
    core.services.chat.send({ botId: bot.id, text: 'Long job', attachments: [], images: [] });
    await until(() => messages().some((m) => m.role === 'agent' && m.status === 'streaming') && !!release);
    const prompt = messages().filter((m) => m.role === 'user').at(-1)!;
    const live = messages().find((m) => m.role === 'agent' && m.status === 'streaming') as Message;
    expect(() => core.services.threads.deleteMessage(chat().id, prompt.id)).toThrow(/still on this message/);
    expect(() => core.services.threads.deleteMessage(chat().id, live.id)).toThrow(/still on this message/);
    release('Done');
    await until(() => messages().find((m) => m.id === live.id)?.status === 'complete');
    expect(core.services.threads.deleteMessage(chat().id, prompt.id)).toEqual({ ok: true });
    runtime.reply = (text) => `Noted: ${text.slice(-20)}`;
  });
});

describe('deleting a message kept in an archived part of a long chat', () => {
  it('writes that part again without it, and drops a part left empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'appubot-delete-archive-'));
    try {
      const store = new ThreadStore(dir, silentLogger, { debounceMs: 0, hotMax: 4, hotKeep: 2 });
      const t = { id: 'th_long', botId: 'bot_x', title: 'Long', providerId: 'claude-code', cwd: dir, status: 'idle', modes: [], models: [], efforts: [], fastAvailable: false, fast: false, commands: [], source: 'desktop', createdAt: 1, updatedAt: 1, lastActiveAt: 1 } as unknown as Parameters<ThreadStore['put']>[0];
      store.put(t);
      const msg = (i: number): Message => ({ id: `m${i}`, threadId: t.id, role: 'user', status: 'complete', via: 'desktop', createdAt: 1000 + i, updatedAt: 1000 + i, parts: [{ type: 'text', text: `message ${i}` }] } as Message);
      store.setMessages(t.id, [1, 2, 3, 4, 5, 6].map(msg));
      store.flushThread(t.id);
      expect(store.archiveRefs(t.id).length).toBe(1);
      expect(store.removeMessage(t.id, 'm2')?.id).toBe('m2');
      store.flushThread(t.id);
      const again = new ThreadStore(dir, silentLogger);
      expect(again.allMessages(t.id).map((m) => m.id)).toEqual(['m1', 'm3', 'm4', 'm5', 'm6']);
      expect(again.archiveRefs(t.id)[0]).toMatchObject({ count: 3, first: 1001, last: 1004 });
      for (const id of ['m1', 'm3', 'm4']) again.removeMessage(t.id, id);
      again.flushThread(t.id);
      expect(new ThreadStore(dir, silentLogger).allMessages(t.id).map((m) => m.id)).toEqual(['m5', 'm6']);
      expect(again.archiveRefs(t.id)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('deleting a message from a group’s room', () => {
  it('takes it out of the room on every device, and the preview follows', () => {
    runtime.reply = () => 'NO_REPLY';
    const g = core.services.groups.create({ name: 'Desk', botIds: [bot.id] });
    const first = core.services.groups.send({ id: g.id, text: 'Plan the launch' });
    const second = core.services.groups.send({ id: g.id, text: 'And the budget' });
    expect(core.services.groups.deleteMessage({ id: g.id, messageId: second.id })).toEqual({ ok: true });
    const left = core.services.groups.history(g.id).messages.map((m) => m.id);
    expect(left).toContain(first.id);
    expect(left).not.toContain(second.id);
    expect(told).toContainEqual({ event: 'group.messageDeleted', payload: { groupId: g.id, messageId: second.id } });
    expect(core.services.groups.require(g.id).lastMessagePreview).not.toContain('budget');
    expect(() => core.services.groups.deleteMessage({ id: g.id, messageId: second.id })).toThrow();
  });
});
