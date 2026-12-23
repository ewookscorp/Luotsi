// What the bots at the top of the screen know (GlanceApp.tsx): the asks waiting on the person (questions and
// approvals, answerable in place, and anything else to open in the app), the news they haven't seen (a failure, a long
// task done, a routine's result, any other reply) and every bot's state for the open panel.
//
// A reply counts as unseen only while the main window marks it unread (its marks, shared through this origin's
// storage): a chat the person had in front of them never wakes the island, and one they open anywhere stops counting.
// Every unread reply wakes it; a turn of two minutes or more shows as a long task done.
//
// It shows whether the main window is hidden, open or in front. Only the chat the person is reading (on screen in the
// focused window, also shared through storage) is left out, asks included: they have it in front of them.
//
// A group's room counts too: what a bot asks in a room (raised in its own thread for the room) waits here like any
// other ask, and a bot at work in a room is at work. A room has no unread replies of its own, so it brings no news.
//
// Every screen has its own window, and they keep one another current over a channel of this origin: an ask answered on
// one leaves them all at once, news looked at on one is seen on all, and a window that opens later takes what the
// others count as old news.
import { useEffect, useMemo, useRef, useState } from 'react';
import { botWorkKind, botWorkMood, liveStepLabel, wantsTo, type BotMood, type BotWork } from '@appubot/chat-core';
import { ownThread, type Bot, type Group, type Message, type PermissionRequest, type Thread } from '@appubot/protocol';
import { loadConversation, usePendingAnswers } from '../../lib/actions';
import { t } from '../../lib/i18n';
import { IN_FRONT_KEY, roomKey, useStore } from '../../lib/store';
import { besideChatInFront, chatsToLoad, glanceThread, newsReason, rankCells, rankWakes, waitingQuestion, workState, type BotState, type Cell, type Reason, type Wake } from './glanceModel';

/** the main window's unread marks (lib/store.ts) */
const UNREAD_KEY = 'appubot:unread:v1';
const MOCK = import.meta.env.VITE_APPUBOT_MOCK === '1';
/** the windows on the other screens */
const CHANNEL = 'appubot:glance';
/** an ask answered on another screen stays gone this long, by when the computer's own copy has caught up */
const HANDLED_MS = 30_000;

type Note =
  | { type: 'seen'; keys: string[] }
  | { type: 'handled'; keys: string[] }
  | { type: 'hello' }
  | { type: 'state'; baseline: string[]; dismissed: string[] };

/** The group's room a thread answers in: which of its threads, and its name. */
export interface Room { key: string; groupId: string; chatId: string; name: string }

/** Something the person can answer from the panel: a question's choices or own words, an approval, or (else) Open. */
export type Ask = Wake & { threadId: string; text: string; room?: Room } & (
  | { kind: 'question'; questionId: string; options: string[] }
  | { kind: 'approval'; req: PermissionRequest }
  | { kind: 'open' }
);

export interface BotCell extends Cell {
  bot: Bot;
  /** its asks waiting on the person */
  asks: number;
  /** a turn of it is running now */
  busy: boolean;
  /** a reply of it the person hasn't seen */
  fresh: boolean;
  /** its newest activity, for the time when it is idle */
  lastAt: number;
  /** a message of it waits on a usage limit (`Thread.held`): when the limit resets, 0 when not known */
  heldUntil?: number;
}

/** A bot at work, as the chat's working row shows it: what it is doing in plain words and since when. */
export interface Live {
  botId: string;
  botName: string;
  threadId: string;
  /** its turn started then */
  since: number;
  /** what it is doing now, in plain words (chat-core liveStepLabel); none before its first step or for a step without words */
  step?: string;
  mood: BotMood;
  work?: BotWork;
  room?: Room;
}

export interface Glance {
  cells: BotCell[];
  /** every ask and every unseen piece of news, most urgent first */
  wakes: (Wake & { threadId: string })[];
  asks: Ask[];
  /** the bots at work, the latest started first */
  working: Live[];
  /** the person looked at this news (the open panel, or the bot opened) */
  seen: (keys: readonly string[]) => void;
  /** the person answered these asks here */
  handled: (keys: readonly string[]) => void;
}

/** Fixed inputs the browser preview gives instead of the main window's marks and real turn lengths. */
export interface GlanceSeed { runs?: Record<string, number> }

function readUnread(): Record<string, unknown> {
  try { return JSON.parse(localStorage.getItem(UNREAD_KEY) ?? '{}') as Record<string, unknown>; } catch { return {}; }
}

/** The main window's unread marks, kept current as it changes them. */
function useMainUnread(): Record<string, unknown> {
  const [marks, setMarks] = useState(readUnread);
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === UNREAD_KEY) setMarks(readUnread()); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);
  return marks;
}

function readInFront(): string | null {
  try { return localStorage.getItem(IN_FRONT_KEY); } catch { return null; }
}

/** The chat the person is reading in the main window, kept current as it changes. */
function useChatInFront(): string | null {
  const [id, setId] = useState(readInFront);
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === IN_FRONT_KEY || e.key === null) setId(readInFront()); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);
  return id;
}

/** Why a form card waits: a sign-in or connection is a sign-in, a proposal some other ask, the bot's own fields a question. */
function formReason(kind: string | undefined): Reason {
  if (kind === 'vault' || kind === 'app' || kind === 'telegram') return 'signin';
  if (kind === 'routine' || kind === 'bot' || kind === 'goal') return 'ask';
  return 'question';
}

const lastMessage = (messages: readonly Message[]): Message | undefined => messages[messages.length - 1];

/** The room a group thread answers in, if it is one (and its group is here). */
export function roomOf(th: Pick<Thread, 'source' | 'groupId' | 'groupChatId'>, groups: readonly Group[]): Room | undefined {
  if (th.source !== 'group' || !th.groupId) return undefined;
  const g = groups.find((x) => x.id === th.groupId);
  if (!g) return undefined;
  const chatId = th.groupChatId ?? g.id;
  return { key: roomKey(g.id, chatId), groupId: g.id, chatId, name: g.name };
}

/** What the panel's asks and working rows are made of. */
export interface GlanceInput {
  bots: readonly Pick<Bot, 'id' | 'name'>[];
  threads: readonly Thread[];
  groups: readonly Group[];
  pending: readonly PermissionRequest[];
  messagesOf: (threadId: string) => readonly Message[];
  /** answers sent from here the computer hasn't confirmed yet (usePendingAnswers) */
  answered: Readonly<Record<string, string>>;
  /** asks answered on another screen */
  gone: ReadonlySet<string>;
}

/**
 * Everything waiting on the person, from a bot's own chats and from its threads in group rooms: approvals, then the
 * questions their running replies wait on. An ask goes once it is answered (here, in the app or on another device),
 * resolved, or its message is deleted.
 */
export function collectAsks(i: GlanceInput): Ask[] {
  const botName = new Map(i.bots.map((b) => [b.id, b.name]));
  const asks: Ask[] = [];
  for (const req of i.pending) {
    const on = i.threads.find((th) => th.id === req.threadId);
    if (req.resolvedAt || !botName.has(req.botId) || i.gone.has(`p:${req.id}`) || (on && !glanceThread(on))) continue;
    const room = on ? roomOf(on, i.groups) : undefined;
    if (on?.source === 'group' && !room) continue;
    asks.push({ kind: 'approval', key: `p:${req.id}`, botId: req.botId, botName: botName.get(req.botId)!, threadId: req.threadId, reason: 'approval', at: req.createdAt, req, text: t('floating.glance.wantsTo', { action: wantsTo(req) }), ...(room ? { room } : {}) });
  }
  for (const th of i.threads) {
    if (!glanceThread(th) || !botName.has(th.botId)) continue;
    const room = roomOf(th, i.groups);
    if (th.source === 'group' && !room) continue;
    const q = waitingQuestion(i.messagesOf(th.id), i.answered);
    if (!q || i.gone.has(`q:${q.part.questionId}`)) continue;
    const base = { key: `q:${q.part.questionId}`, botId: th.botId, botName: botName.get(th.botId)!, threadId: th.id, at: q.at, text: q.part.question, ...(room ? { room } : {}) };
    if (!q.part.form) asks.push({ ...base, kind: 'question', reason: 'question', questionId: q.part.questionId, options: q.part.options });
    else asks.push({ ...base, kind: 'open', reason: formReason(q.part.form.kind) });
  }
  return asks;
}

/**
 * The bots at work, in their own chats or in a group's room, one row each (its latest running turn), the latest
 * started first: what each is doing in the chat's own plain words ("Reading report.md", "Running a command",
 * "Typing…"; never a tool's name or a command) and since when.
 */
export function collectWork(i: Pick<GlanceInput, 'bots' | 'threads' | 'groups' | 'messagesOf'>): Live[] {
  const out = new Map<string, Live>();
  for (const th of i.threads) {
    const bot = i.bots.find((b) => b.id === th.botId);
    if (th.status !== 'running' || !bot || !glanceThread(th)) continue;
    const room = roomOf(th, i.groups);
    if (th.source === 'group' && !room) continue;
    const last = lastMessage(i.messagesOf(th.id));
    const live = last?.role === 'agent' && last.status === 'streaming' ? last : undefined;
    const since = live?.createdAt ?? th.lastActiveAt ?? th.updatedAt;
    const was = out.get(bot.id);
    if (was && was.since >= since) continue;
    const step = live ? liveStepLabel(live.parts) : undefined;
    const work = live ? botWorkKind(live.parts) : undefined;
    out.set(bot.id, { botId: bot.id, botName: bot.name, threadId: th.id, since, mood: live ? botWorkMood(live.parts) : 'working', ...(step ? { step } : {}), ...(work ? { work } : {}), ...(room ? { room } : {}) });
  }
  return [...out.values()].sort((a, b) => b.since - a.since || a.botName.localeCompare(b.botName));
}

export function useGlance(seed?: GlanceSeed): Glance {
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const groups = useStore((s) => s.groups);
  const pending = useStore((s) => s.pendingPermissions);
  const convo = useStore((s) => s.convo);
  const ownUnread = useStore((s) => s.unread);
  const mainUnread = useMainUnread();
  // the browser preview has no main window: its own marks stand in
  const unread = MOCK ? ownUnread : mainUnread;
  const mainInFront = useChatInFront();
  const inFront = MOCK ? null : mainInFront;
  const answered = usePendingAnswers();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  // marks from before this window opened are old news
  const baseline = useRef<ReadonlySet<string> | null>(null);
  if (!baseline.current) baseline.current = new Set(MOCK ? [] : Object.entries(mainUnread).map(([id, v]) => `${id}:${String(v)}`));
  // when each thread's turn started and ended, as seen from here
  const runs = useRef(new Map<string, { start: number; end?: number }>());
  // asks answered on another screen
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const channel = useRef<BroadcastChannel | null>(null);
  const dismissedRef = useRef(dismissed);
  dismissedRef.current = dismissed;

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(CHANNEL);
    channel.current = ch;
    let adopted = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    ch.onmessage = (e: MessageEvent<Note>) => {
      const n = e.data;
      if (n.type === 'seen') setDismissed((d) => new Set([...d, ...n.keys]));
      else if (n.type === 'handled') {
        setGone((g) => new Set([...g, ...n.keys]));
        timers.push(setTimeout(() => setGone((g) => new Set([...g].filter((k) => !n.keys.includes(k)))), HANDLED_MS));
      } else if (n.type === 'hello') ch.postMessage({ type: 'state', baseline: [...baseline.current!], dismissed: [...dismissedRef.current] } satisfies Note);
      else if (n.type === 'state' && !adopted) {
        adopted = true;
        baseline.current = new Set(n.baseline);
        setDismissed((d) => new Set([...d, ...n.dismissed]));
      }
    };
    ch.postMessage({ type: 'hello' } satisfies Note);
    return () => { timers.forEach(clearTimeout); ch.close(); channel.current = null; };
  }, []);

  // a thread waiting on a question needs its messages to show the question
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const id of chatsToLoad(threads, convo, asked.current)) void loadConversation(id);
  }, [threads, convo]);

  const glance = useMemo(() => {
    const now = Date.now();
    for (const th of threads) {
      const run = runs.current.get(th.id);
      if (th.status === 'running') {
        if (!run || run.end !== undefined) {
          const sent = th.lastActiveAt ?? 0;
          runs.current.set(th.id, { start: sent && (!run?.end || sent > run.end) ? Math.min(sent, now) : now });
        }
      } else if (run && run.end === undefined) run.end = now;
    }
    const runLength = (id: string): number => seed?.runs?.[id] ?? (() => { const r = runs.current.get(id); return r?.end !== undefined ? r.end - r.start : 0; })();
    const botName = new Map(bots.map((b) => [b.id, b.name]));
    const messagesOf = (id: string): Message[] => { const c = convo[id]; return c ? c.ids.map((m) => c.byId[m]!).filter(Boolean) : []; };
    const input: GlanceInput = { bots, threads, groups, pending, messagesOf, answered, gone };
    const asks = collectAsks(input);
    // a turn waiting on the person shows as its ask, not as work
    const working = collectWork(input).filter((w) => !asks.some((a) => a.threadId === w.threadId));

    const news: (Wake & { threadId: string })[] = [];
    const freshBots = new Set<string>();
    const failedBots = new Set<string>();
    for (const th of threads) {
      const mark = unread[th.id];
      if (mark === undefined || !ownThread(th) || th.source === 'channel' || !botName.has(th.botId)) continue;
      const key = `n:${th.id}:${String(mark)}`;
      if (dismissed.has(key) || baseline.current!.has(`${th.id}:${String(mark)}`)) continue;
      freshBots.add(th.botId);
      const failed = th.status === 'error' || lastMessage(messagesOf(th.id))?.status === 'error';
      if (failed) failedBots.add(th.botId);
      news.push({ key, botId: th.botId, botName: botName.get(th.botId)!, threadId: th.id, reason: newsReason({ failed, routine: th.source === 'routine', runMs: runLength(th.id) }), at: th.updatedAt });
    }

    const cells: BotCell[] = bots.map((bot) => {
      const own = threads.filter((th) => th.botId === bot.id && ownThread(th));
      const mine = asks.filter((a) => a.botId === bot.id);
      // at work in its own chat or in a group's room
      const live = working.find((w) => w.botId === bot.id);
      const running = live ? threads.find((th) => th.id === live.threadId) : undefined;
      const lastAt = Math.max(0, ...own.map((th) => th.lastActiveAt ?? th.updatedAt));
      const top = rankWakes(mine)[0];
      let state: BotState = 'idle';
      if (top) state = top.reason === 'question' ? 'question' : top.reason === 'approval' ? 'approval' : 'ask';
      else if (failedBots.has(bot.id)) state = 'failed';
      else if (running) {
        const last = lastMessage(messagesOf(running.id));
        state = workState(last?.role === 'agent' && last.status === 'streaming' ? botWorkMood(last.parts) : undefined);
      } else if (freshBots.has(bot.id)) state = 'replied';
      const held = own.find((th) => th.held)?.held;
      return { bot, botId: bot.id, name: bot.name, state, at: top?.at ?? lastAt, asks: mine.length, busy: !!running, fresh: freshBots.has(bot.id), lastAt, ...(held ? { heldUntil: held.until ?? 0 } : {}) };
    });

    return { cells: rankCells(cells), wakes: besideChatInFront(rankWakes([...asks, ...news]), inFront), asks: besideChatInFront(rankWakes(asks), inFront), working };
  }, [bots, threads, groups, pending, convo, unread, answered, dismissed, gone, seed, inFront]);

  const seen = useMemo(() => (keys: readonly string[]) => {
    const news = keys.filter((k) => k.startsWith('n:'));
    if (!news.length) return;
    setDismissed((d) => new Set([...d, ...news]));
    channel.current?.postMessage({ type: 'seen', keys: news } satisfies Note);
  }, []);

  const handled = useMemo(() => (keys: readonly string[]) => {
    if (keys.length) channel.current?.postMessage({ type: 'handled', keys: [...keys] } satisfies Note);
  }, []);

  return { ...glance, seen, handled };
}

