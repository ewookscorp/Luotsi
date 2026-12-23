import { describe, expect, it } from 'vitest';
import { BRAIN_PROTOCOL, BRAIN_ROUTES, BrainImportSchema, BrainChannelInboundResultSchema, BrainChannelInboundSchema, BrainChannelOutboundSchema, BrainClientFrameSchema, BrainPushRegisterSchema, BrainPushSchema, BrainRelayPushDataSchema, BrainRoutinesSchema, BrainServerFrameSchema, BrainStatusSchema, BrainTaskSchema } from './brain';

describe('brain frames', () => {
  it('takes the frames an app sends and refuses malformed ones', () => {
    expect(BrainClientFrameSchema.safeParse({ t: 'hello', v: BRAIN_PROTOCOL, lastSeq: 12 }).success).toBe(true);
    expect(BrainClientFrameSchema.safeParse({ t: 'send', clientId: 'c1', botId: 'b1', text: 'hi' }).success).toBe(true);
    expect(BrainClientFrameSchema.safeParse({ t: 'send', clientId: 'c1', chatId: 'c', text: 'hi' }).success).toBe(true);
    // a new chat names its bot
    expect(BrainClientFrameSchema.safeParse({ t: 'send', clientId: 'c1', text: 'hi' }).success).toBe(false);
    expect(BrainClientFrameSchema.safeParse({ t: 'send', clientId: 'c1', text: '' }).success).toBe(false);
    expect(BrainClientFrameSchema.safeParse({ t: 'send', clientId: 'x'.repeat(65), text: 'hi' }).success).toBe(false);
    expect(BrainClientFrameSchema.safeParse({ t: 'hello', v: 1, lastSeq: -1 }).success).toBe(false);
    expect(BrainClientFrameSchema.safeParse({ t: 'run', command: 'rm -rf /' }).success).toBe(false);
  });

  it('reads every frame the brain sends', () => {
    const bot = { id: 'b1', slug: 'appu', name: 'Appu', providerId: 'appubot-ai', workspace: '/home/user/AppuBot/appu', createdAt: 1, updatedAt: 1 };
    const entry = { seq: 3, id: 'e3', chatId: 'c', turnId: 't', at: 1, kind: 'tool', tool: { callId: 'call_1', name: 'shell', status: 'running', taskId: 'k' } };
    const frames = [
      { t: 'ready', v: 1, seq: 3, bots: [bot], chats: [{ id: 'c', title: 'Hi', createdAt: 1, updatedAt: 2, lastSeq: 3, botId: 'b1' }], tasks: [] },
      { t: 'bot', bot },
      { t: 'bot', bot, removed: true },
      { t: 'entry', entry },
      { t: 'live', chatId: 'c', turnId: 't', text: 'he' },
      { t: 'turn', chatId: 'c', turnId: 't', state: 'running' },
      { t: 'accepted', clientId: 'x', chatId: 'c', turnId: 't' },
      { t: 'notice', notice: { code: 'free_ending', at: 1, daysLeft: 2 } },
      { t: 'resync', seq: 9 },
      { t: 'error', code: 'limit', message: 'No more today.' },
    ];
    for (const f of frames) expect(BrainServerFrameSchema.safeParse(f).success, JSON.stringify(f)).toBe(true);
  });

  it('a status for an account the brain is off for has no caps', () => {
    expect(BrainStatusSchema.parse({ enabled: false, plan: null, caps: null, usage: null, home: null }).enabled).toBe(false);
  });

  it('a task names the call that started it and what it waits for', () => {
    const task = { id: 'task_1', chatId: 'c', title: 'Build it', state: 'waiting', agent: 'opencode', createdAt: 1, startedAt: 2, endedAt: null, steps: 4, error: null, callId: 'call_1', waitingFor: 'A GitHub sign-in' };
    expect(BrainTaskSchema.parse(task).state).toBe('waiting');
    expect(BrainServerFrameSchema.safeParse({ t: 'task', task }).success).toBe(true);
    expect(BrainClientFrameSchema.safeParse({ t: 'task.message', taskId: 'task_1', text: 'done, signed in' }).success).toBe(true);
    expect(BrainTaskSchema.safeParse({ ...task, callId: undefined }).success).toBe(false);
  });

  it('a channel message, a push and the scheduled prompts read', () => {
    const entry = { seq: 4, id: 'e4', chatId: 'c', at: 1, kind: 'user', text: 'hi', source: { channel: 'telegram', from: 'Sam' } };
    expect(BrainServerFrameSchema.safeParse({ t: 'entry', entry }).success).toBe(true);
    expect(BrainServerFrameSchema.safeParse({ t: 'entry', entry: { ...entry, source: { channel: 'fax' } } }).success).toBe(false);
    expect(BrainPushSchema.safeParse({ type: 'brain', at: 1, notice: { code: 'reply', at: 1, chatId: 'c' }, text: 'Your summary is ready' }).success).toBe(true);
    expect(BrainRoutinesSchema.parse({ routines: [{ id: 'r', chatId: 'c', title: 'News', prompt: 'Top news', cron: '0 8 * * *', timeZone: 'Asia/Kolkata', everyMs: null, once: false, enabled: true, nextAt: 2, lastRunAt: null, runs: 0 }] }).routines).toHaveLength(1);
  });

  it('needs_you names its chat, and a phone registers for pushes', () => {
    expect(BrainServerFrameSchema.safeParse({ t: 'notice', notice: { code: 'needs_you', at: 1, taskId: 'k' } }).success).toBe(false);
    expect(BrainServerFrameSchema.safeParse({ t: 'notice', notice: { code: 'needs_you', at: 1, taskId: 'k', chatId: 'c' } }).success).toBe(true);
    expect(BrainServerFrameSchema.safeParse({ t: 'notice', notice: { code: 'plan_reconnect', at: 1 } }).success).toBe(false);
    expect(BrainServerFrameSchema.safeParse({ t: 'notice', notice: { code: 'plan_reconnect', at: 1, plan: 'chatgpt' } }).success).toBe(true);
    expect(BrainPushRegisterSchema.parse({ token: 'fcm', platform: 'ios' }).kinds).toEqual({ done: true, needsYou: true });
    expect(BrainPushRegisterSchema.safeParse({ token: 'fcm', platform: 'web' }).success).toBe(false);
    expect(BrainRelayPushDataSchema.safeParse({ nid: 'n1', kind: 'needs-you', deviceId: 'brain', threadId: 'c', taskId: 'k' }).success).toBe(true);
  });

  it('a channel message in and a reply out', () => {
    const inb = { clientId: 'tg_1:4411', channel: { kind: 'telegram', id: 'tg_1', conversation: '-1001', name: 'Family' }, from: 'Sam', text: 'hi', replyTo: '4410' };
    expect(BrainChannelInboundSchema.parse(inb).channel.conversation).toBe('-1001');
    expect(BrainChannelInboundSchema.safeParse({ ...inb, text: '' }).success).toBe(false);
    expect(BrainChannelInboundResultSchema.parse({ chatId: 'c', turnId: 't', duplicate: false }).duplicate).toBe(false);
    const out = { channel: { kind: 'telegram', id: 'tg_1', conversation: '-1001' }, chatId: 'c', turnId: 't', kind: 'reply', text: 'hello', replyTo: '4411' };
    expect(BrainChannelOutboundSchema.parse(out).kind).toBe('reply');
    expect(BrainChannelOutboundSchema.safeParse({ ...out, kind: 'typing' }).success).toBe(false);
  });

  it('an import of a computer\'s routines, channels and home', () => {
    const imp = {
      importId: 'imp_1',
      routines: [{ sourceId: 'r1', botName: 'Appu', title: 'News', prompt: 'Top news', cron: '0 0 8 * * *', timeZone: 'Asia/Kolkata', enabled: true, deliverTo: null }],
      channels: [{ kind: 'telegram', sourceId: 'tg', botName: 'Appu', secretIds: ['s1'], allowedUsers: ['123'], handle: '@appu_bot' }],
      home: { version: 1, savedAt: 5, bytes: 1024 },
    };
    expect(BrainImportSchema.parse(imp).routines[0]!.cron).toBe('0 0 8 * * *');
    expect(BrainImportSchema.safeParse({ ...imp, channels: [{ ...imp.channels[0], kind: 'email' }] }).success).toBe(false);
    expect(BrainImportSchema.safeParse({ ...imp, home: null }).success).toBe(true);
  });

  it('every route is under the prefix and has a method', () => {
    for (const [name, r] of Object.entries(BRAIN_ROUTES)) {
      expect(['GET', 'POST', 'PATCH', 'DELETE'], name).toContain(r.method);
      expect(r.path === '' || r.path.startsWith('/'), name).toBe(true);
    }
  });
});
