// The browser preview's states of the bots at the top of the screen (`?view=glance&notch=<state>`): a crew of bots and
// what waits on the person, set into the mock store once it is up. `&glance=open` opens the panel, `&answer=typing`
// opens the first question's answer field, `&answer=sent` shows it answered here, `&answer=done` once the answer is in
// (the bot back at work). Nova is always at work (reading a file);
// `working` puts Rivet to work on a command too, `group` has Juno ask in the Trip planning room while Scout works there.
import { useEffect, useMemo, useState } from 'react';
import type { Bot, Group, Message, PermissionRequest, Thread } from '@appubot/protocol';
import { getState, setState, useStore, type Conversation } from '../lib/store';
import { newThreadFor } from './mockData';

export type GlanceDemoState = 'none' | 'rest' | 'question' | 'approval' | 'signin' | 'failed' | 'finished' | 'routine' | 'replied' | 'many' | 'clear' | 'working' | 'group';

export interface GlanceDemo {
  state: GlanceDemoState;
  open: boolean;
  answer: 'typing' | 'sent' | 'done' | null;
  /** the bot the all-clear smile shows */
  clearBot: string | null;
  /** the ask \`answer\` acts on, and the words typed into it */
  askKey: string;
  draft: string;
  seed: { runs: Record<string, number> };
}

const CREW: [string, string, Bot['shape']][] = [
  ['Juno', '#EC4899', 'cloud'], ['Rivet', '#F97316', 'hex'], ['Quill', '#8B5CF6', 'drop'], ['Tally', '#10B981', 'squircle'],
  ['Nova', '#3B82F6', 'circle'], ['Scout', '#14B8A6', 'egg'], ['Pixel', '#EAB308', 'flower'],
];
const MIN = 60_000;

function convoOf(messages: Message[]): Conversation {
  return { ids: messages.map((m) => m.id), byId: Object.fromEntries(messages.map((m) => [m.id, m])), loaded: true, loading: false, hasMore: false };
}

function apply(state: GlanceDemoState, answer: GlanceDemo['answer']): void {
  const s = getState();
  const template = s.bots[0];
  if (!template) return;
  const now = Date.now();
  const bots: Bot[] = state === 'none' ? [] : [
    ...s.bots.slice(0, 1),
    ...CREW.map(([name, color, shape], i) => ({ ...template, id: `demo_${name.toLowerCase()}`, slug: name.toLowerCase(), name, color, shape, characterId: undefined, chief: false, pinned: false, createdAt: now - (i + 2) * 86_400_000 })),
  ];
  const id = (name: string) => `demo_${name.toLowerCase()}`;
  const threads: Thread[] = bots.map((b, i) => newThreadFor(b, `t_${b.id}`, 'Chat', { status: 'idle', lastActiveAt: now - (i * 47 + 4) * MIN, updatedAt: now - (i * 47 + 4) * MIN }));
  const patch = (name: string, extra: Partial<Thread>) => { const t = threads.find((x) => x.botId === id(name))!; Object.assign(t, extra); return t; };
  const convo: Record<string, Conversation> = {};
  const unread: Record<string, true> = {};
  const pending: PermissionRequest[] = [];
  if (state === 'none') { setState({ bots, threads, convo: {}, unread: {}, pendingPermissions: [], groups: [] }); return; }
  const groups: Group[] = [];
  // a turn under way: its tool calls so far, the newest last
  const working = (t: Thread, startedAgo: number, calls: Extract<Message['parts'][number], { type: 'tool_call' }>[]) => {
    Object.assign(t, { status: 'running', lastActiveAt: now - startedAgo });
    convo[t.id] = convoOf([{ id: `m_w_${t.id}`, threadId: t.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - startedAgo, updatedAt: now, parts: calls } as Message]);
  };
  const call = (id: string, kind: 'read' | 'execute' | 'fetch', title: string, rawInput: Record<string, string>, path?: string) => ({
    type: 'tool_call' as const, toolCallId: id, title, kind, status: 'in_progress' as const, content: [], locations: path ? [{ path }] : [], rawInput, startedAt: now - 5_000,
  });
  working(patch('Nova', {}), 3 * MIN + 12_000, [call('tc_nova', 'read', 'Read /bots/nova/q4-report.md', { file_path: '/bots/nova/q4-report.md' }, '/bots/nova/q4-report.md')]);
  const question = () => {
    const done = answer === 'done';
    const t = patch('Juno', { status: done ? 'running' : 'waiting', lastActiveAt: now - 40_000 });
    convo[t.id] = convoOf([{ id: 'm_q', threadId: t.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - 40_000, updatedAt: now - 40_000,
      parts: [
        { type: 'question', questionId: 'q_seat', question: 'Aisle or window for the flight home?', options: ['Aisle', 'Window'], ...(done ? { answer: 'Window' } : {}) },
        ...(done ? [call('tc_juno', 'fetch', 'Fetch', { url: 'https://www.united.com/seatmap' })] : []),
      ] } as Message]);
  };
  const approval = () => {
    const t = patch('Rivet', { status: 'running' });
    pending.push({ id: 'p_demo', threadId: t.id, botId: id('Rivet'), title: 'Run `npm run deploy`', kind: 'execute', content: [], rawInput: { command: 'npm run deploy' },
      options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }], createdAt: now - 20_000 });
  };
  const failed = () => { const t = patch('Tally', { status: 'error', updatedAt: now - 60_000 }); unread[t.id] = true; };
  if (state === 'question') question();
  if (state === 'working') working(patch('Rivet', {}), 48_000, [call('tc_rivet', 'execute', 'npm test -- --run', { command: 'npm test -- --run' })]);
  if (state === 'group') {
    const room: Group = { id: 'grp_trip', name: 'Trip planning', botIds: [id('Juno'), id('Scout'), id('Quill')], working: [id('Scout')], workingIn: {}, chats: [], lastMessagePreview: '', createdAt: now - 86_400_000, updatedAt: now };
    groups.push(room);
    const juno = bots.find((b) => b.id === id('Juno'))!;
    const scout = bots.find((b) => b.id === id('Scout'))!;
    const asking = newThreadFor(juno, 't_room_juno', 'Trip planning', { source: 'group', groupId: room.id, status: 'waiting', updatedAt: now - 30_000 });
    const busy = newThreadFor(scout, 't_room_scout', 'Trip planning', { source: 'group', groupId: room.id, status: 'idle' });
    threads.push(asking, busy);
    convo[asking.id] = convoOf([{ id: 'm_room_q', threadId: asking.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - 30_000, updatedAt: now - 30_000,
      parts: [{ type: 'question', questionId: 'q_room', question: 'Should the hotel be near the old town or the beach?', options: ['Old town', 'Beach'] }] } as Message]);
    working(busy, 75_000, [call('tc_scout', 'fetch', 'Fetch', { url: 'https://www.booking.com/searchresults' })]);
  }
  if (state === 'approval') approval();
  const signin = () => {
    const t = patch('Quill', { status: 'waiting' });
    convo[t.id] = convoOf([{ id: 'm_v', threadId: t.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - 30_000, updatedAt: now - 30_000,
      parts: [{ type: 'question', questionId: 'q_vault', question: 'Sign in to the airline', options: [], form: { kind: 'vault', fields: [], vault: { kind: 'login', saved: [] } } }] } as Message]);
  };
  if (state === 'signin') signin();
  if (state === 'failed') failed();
  if (state === 'finished') { const t = patch('Scout', { updatedAt: now - 30_000 }); unread[t.id] = true; }
  if (state === 'routine') { const t = patch('Pixel', { source: 'routine', updatedAt: now - 30_000 }); unread[t.id] = true; }
  if (state === 'many') { question(); approval(); signin(); failed(); }
  // a quick reply not read yet
  if (state === 'replied') { const t = patch('Quill', { updatedAt: now - 20_000 }); unread[t.id] = true; }
  setState({ bots, threads, convo, unread, pendingPermissions: pending, groups });
}

/** The preview's state from the address, set into the store once it is up; null outside the preview. */
export function useGlanceDemo(): GlanceDemo | null {
  const demo = useMemo<GlanceDemo | null>(() => {
    if (import.meta.env.VITE_APPUBOT_MOCK !== '1') return null;
    const q = new URLSearchParams(location.search);
    const state = q.get('notch') as GlanceDemoState | null;
    if (!state) return null;
    const answer = q.get('answer');
    return {
      state,
      open: q.get('glance') === 'open',
      answer: answer === 'typing' || answer === 'sent' || answer === 'done' ? answer : null,
      clearBot: state === 'clear' ? 'demo_juno' : null,
      askKey: 'q:q_seat',
      draft: 'Window, please',
      seed: { runs: { t_demo_scout: 6 * MIN } },
    };
  }, []);
  const hydrated = useStore((s) => s.hydrated);
  const [, setDone] = useState(false);
  useEffect(() => {
    if (!demo || !hydrated) return;
    // after the mock's own first events have landed
    const t = setTimeout(() => { apply(demo.state, demo.answer); setDone(true); }, 300);
    return () => clearTimeout(t);
  }, [demo, hydrated]);
  return demo;
}
