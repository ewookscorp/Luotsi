import { describe, expect, it } from 'vitest';
import type { Group, Message, PermissionRequest, Thread } from '@appubot/protocol';
import { unreadAfterDelete } from '../../lib/store';
import { collectAsks, collectWork, type GlanceInput } from './glanceNews';

// The panel shows what the app shows: an ask leaves once it is answered or its message is deleted, a bot at work says
// what it is doing in plain words, and a group's room counts like a chat.

const bots = [{ id: 'b_juno', name: 'Juno' }, { id: 'b_scout', name: 'Scout' }];
const thread = (id: string, botId: string, more: Partial<Thread> = {}): Thread => ({ id, botId, title: 'Chat', status: 'idle', source: 'desktop', createdAt: 1, updatedAt: 1, ...more }) as Thread;
const group: Group = { id: 'grp', name: 'Trip planning', botIds: ['b_juno', 'b_scout'], working: [], workingIn: {}, chats: [], lastMessagePreview: '', createdAt: 1, updatedAt: 1 };
const question = (threadId: string, more: Record<string, unknown> = {}): Message => ({
  id: `m_${threadId}`, threadId, role: 'agent', status: 'streaming', via: 'desktop', createdAt: 10, updatedAt: 10,
  parts: [{ type: 'question', questionId: `q_${threadId}`, question: 'Old town or the beach?', options: ['Old town', 'Beach'], ...more }],
}) as Message;
const turn = (threadId: string, parts: unknown[], createdAt = 100): Message => ({ id: `w_${threadId}`, threadId, role: 'agent', status: 'streaming', via: 'desktop', createdAt, updatedAt: createdAt, parts }) as Message;
const approval = (threadId: string, botId: string): PermissionRequest => ({
  id: `p_${threadId}`, threadId, botId, title: 'Run `npm run deploy`', kind: 'execute', content: [], rawInput: { command: 'npm run deploy' },
  options: [{ optionId: 'a', name: 'Allow once', kind: 'allow_once' }, { optionId: 'r', name: 'Reject', kind: 'reject_once' }], createdAt: 20,
}) as PermissionRequest;

function input(threads: Thread[], messages: Record<string, Message[]>, more: Partial<GlanceInput> = {}): GlanceInput {
  return { bots, threads, groups: [group], pending: [], messagesOf: (id) => messages[id] ?? [], answered: {}, gone: new Set(), ...more };
}

describe('asks in the panel', () => {
  const chat = thread('t_juno', 'b_juno', { status: 'waiting' });

  it('shows a question the bot waits on', () => {
    expect(collectAsks(input([chat], { t_juno: [question('t_juno')] })).map((a) => a.key)).toEqual(['q:q_t_juno']);
  });
  it('lets an answered question leave, whether answered here, in the app or on another device', () => {
    expect(collectAsks(input([chat], { t_juno: [question('t_juno', { answer: 'Beach' })] }))).toEqual([]);
    expect(collectAsks(input([chat], { t_juno: [question('t_juno')] }, { answered: { q_t_juno: 'Beach' } }))).toEqual([]);
    expect(collectAsks(input([chat], { t_juno: [question('t_juno')] }, { gone: new Set(['q:q_t_juno']) }))).toEqual([]);
  });
  it('lets a question leave once its message is deleted', () => {
    expect(collectAsks(input([chat], { t_juno: [] }))).toEqual([]);
  });
  it('shows what a bot asks in a group\'s room, with the room\'s name, and opens the room', () => {
    const member = thread('t_room', 'b_juno', { source: 'group', groupId: 'grp', status: 'waiting' });
    const [ask] = collectAsks(input([member], { t_room: [question('t_room')] }));
    expect(ask?.key).toBe('q:q_t_room');
    expect(ask?.room).toEqual({ key: 'room:grp:grp', groupId: 'grp', chatId: 'grp', name: 'Trip planning' });
  });
  it('shows an approval asked in a group\'s room, and none from a workflow\'s step or a room that is gone', () => {
    const member = thread('t_room', 'b_scout', { source: 'group', groupId: 'grp' });
    const orphan = thread('t_old', 'b_scout', { source: 'group', groupId: 'grp_gone' });
    const step = thread('t_step', 'b_scout', { workflow: { id: 'wf', runId: 'run' } } as Partial<Thread>);
    const asks = collectAsks(input([member, orphan, step], {}, { pending: [approval('t_room', 'b_scout'), approval('t_old', 'b_scout'), approval('t_step', 'b_scout')] }));
    expect(asks.map((a) => [a.key, a.room?.name])).toEqual([['p:p_t_room', 'Trip planning']]);
  });
});

describe('bots at work in the panel', () => {
  const read = { type: 'tool_call', toolCallId: 'c1', title: 'Read /bots/juno/q4-report.md', kind: 'read', status: 'in_progress', content: [], locations: [{ path: '/bots/juno/q4-report.md' }], rawInput: { file_path: '/bots/juno/q4-report.md' } };
  const run = { type: 'tool_call', toolCallId: 'c2', title: 'python3 make_invoice.py --client "Acme"', kind: 'execute', status: 'in_progress', content: [], locations: [], rawInput: { command: 'python3 make_invoice.py --client "Acme"' } };

  it('says what each bot is doing in plain words, never a tool\'s name or a command', () => {
    const work = collectWork(input(
      [thread('t_juno', 'b_juno', { status: 'running' }), thread('t_scout', 'b_scout', { status: 'running' })],
      { t_juno: [turn('t_juno', [read], 200)], t_scout: [turn('t_scout', [run], 100)] },
    ));
    expect(work.map((w) => [w.botName, w.step])).toEqual([['Juno', 'Reading q4-report.md'], ['Scout', 'Running a command']]);
    expect(JSON.stringify(work)).not.toMatch(/python3/);
  });
  it('names one of AppuBot\'s own tools by what it does, not by its raw id', () => {
    const tool = { type: 'tool_call', toolCallId: 'c3', title: 'mcp.appubot.get_workflow', kind: 'other', status: 'in_progress', content: [], locations: [], rawInput: { id: 'wfl_1' } };
    const [w] = collectWork(input([thread('t_juno', 'b_juno', { status: 'running' })], { t_juno: [turn('t_juno', [tool])] }));
    expect(w?.step).toBe('Reading a workflow');
  });
  it('says Working before the first step, and times the turn from its start', () => {
    const [w] = collectWork(input([thread('t_juno', 'b_juno', { status: 'running', lastActiveAt: 50 })], {}));
    expect(w?.step).toBeUndefined();
    expect(w?.since).toBe(50);
  });
  it('counts a bot at work in a group\'s room, with the room\'s name', () => {
    const member = thread('t_room', 'b_scout', { source: 'group', groupId: 'grp', status: 'running' });
    expect(collectWork(input([member], { t_room: [turn('t_room', [read])] })).map((w) => [w.botName, w.room?.name])).toEqual([['Scout', 'Trip planning']]);
  });
  it('leaves out a bot that has stopped and a workflow\'s step', () => {
    const step = thread('t_step', 'b_juno', { status: 'running', workflow: { id: 'wf', runId: 'run' } } as Partial<Thread>);
    expect(collectWork(input([thread('t_juno', 'b_juno'), step], {}))).toEqual([]);
  });
});

describe('a deleted reply leaves the island', () => {
  const convo = { ids: ['u1', 'r1', 'u2', 'r2'], byId: { u1: { role: 'user' }, r1: { role: 'agent' }, u2: { role: 'user' }, r2: { role: 'agent' } } } as never;

  it('moves the unread mark on to the next reply when the marked one is deleted', () => {
    expect(unreadAfterDelete('r1', 'r1', convo)).toBe('r2');
  });
  it('clears the mark when no reply after it is left, or the chat is not here to tell', () => {
    expect(unreadAfterDelete('r2', 'r2', convo)).toBeUndefined();
    expect(unreadAfterDelete('r1', 'r1', undefined)).toBeUndefined();
  });
  it('keeps a mark on another reply', () => {
    expect(unreadAfterDelete('r2', 'u1', convo)).toBe('r2');
    expect(unreadAfterDelete(true, 'r1', convo)).toBe(true);
  });
});
