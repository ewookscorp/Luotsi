import { describe, expect, it } from 'vitest';
import { MessageSchema } from '@appubot/protocol';
import type { Decider } from './contracts';
import { HeyAppuRouter, type RouteParts } from './route';

const BOTS = [{ id: 'b1', name: 'Ledger' }, { id: 'b2', name: 'Ledger Pro' }, { id: 'b3', name: 'Scout' }, { id: 'b4', name: 'Appu' }];

/** a fast check that picks `lane` for `route` (undefined: answers nothing; 'throw': unreachable) */
const pick = (lane: string | undefined | 'throw'): Decider & { asked: string[] } => {
  const asked: string[] = [];
  return {
    name: 'fake', asked,
    async decide(questions, input) {
      asked.push(input.text);
      if (lane === 'throw') throw new Error('offline');
      return lane ? questions.map((q) => ({ name: q.name, choice: lane })) : [];
    },
  };
};

function setup(o: { bots?: typeof BOTS; defaultBot?: string; recent?: string; decider?: Decider } = {}) {
  const sent: Array<{ botId: string; text: string; preface: string; origin: string }> = [];
  const warmed: string[] = [];
  const behind: string[] = [];
  const parts: RouteParts = {
    bots: () => o.bots ?? BOTS,
    defaultBot: () => o.defaultBot,
    recentBot: () => o.recent,
    ...(o.decider ? { decider: async () => o.decider } : {}),
    send: (botId, text, x) => { sent.push({ botId, text, ...x }); return { threadId: `t-${botId}`, agentMessageId: `a${sent.length}` }; },
    warm: (botId) => warmed.push(botId),
    stayBehind: (id) => behind.push(id),
  };
  return { router: new HeyAppuRouter(parts), sent, warmed, behind };
}

const signal = new AbortController().signal;

describe('routing a request', () => {
  it.each([
    ['ask Ledger to file my receipts from this month', 'b1'],
    ['Tell ledger about the invoice on screen', 'b1'],
    ['have Scout research flights to Goa', 'b3'],
    ['Scout, find me three hotels in Goa', 'b3'],
    ['hey Scout: compare these laptops', 'b3'],
    ['ask Ledger Pro to reconcile the bank sheet', 'b2'],
    ['send this to Scout', 'b3'],
    ['hand it over to @Ledger', 'b1'],
    ['Scout se kaho flights dhoondhe', 'b3'],
    ['Ledger को बोलो बिल भर दे', 'b1'],
  ])('%s goes to the bot it names', async (text, botId) => {
    const { router } = setup({ decider: pick('quick') });
    expect(await router.route(text, undefined, signal)).toEqual({ lane: 'bot', botId });
  });

  it('opening an app or naming a bot in passing is not a hand-off', async () => {
    const { router } = setup({ decider: pick('quick') });
    for (const text of ['open Ledger', 'scroll down in Scout', 'search for Scout reviews', 'ask me later', 'Ledgers are boring']) {
      expect(await router.route(text, undefined, signal), text).toEqual({ lane: 'quick' });
    }
  });

  it('never hands to a bot called Appu: that is Hey Appu’s own name', async () => {
    const { router } = setup({ decider: pick('quick') });
    expect(await router.route('Appu, scroll down', undefined, signal)).toEqual({ lane: 'quick' });
    expect(await router.route('ask Appu to scroll down', undefined, signal)).toEqual({ lane: 'quick' });
  });

  it('"ask my bot" and a long job go to the default bot, else the one used last, else the first', async () => {
    expect(await setup({ defaultBot: 'Scout' }).router.route('ask my bot to sort my downloads', undefined, signal)).toEqual({ lane: 'bot', botId: 'b3' });
    expect(await setup({ defaultBot: 'b2', decider: pick('bot') }).router.route('plan a week in Goa with flights and hotels', undefined, signal)).toEqual({ lane: 'bot', botId: 'b2' });
    expect(await setup({ recent: 'b3', decider: pick('bot') }).router.route('build me a budget spreadsheet', undefined, signal)).toEqual({ lane: 'bot', botId: 'b3' });
    expect(await setup({ defaultBot: 'gone', decider: pick('bot') }).router.route('write a report', undefined, signal)).toEqual({ lane: 'bot', botId: 'b1' });
  });

  it('asks the fast check the route question with the app in front, and takes its lane', async () => {
    const d = pick('answer');
    const { router } = setup({ decider: d });
    expect(await router.route('which of these flights is cheapest', { name: 'Safari', pid: 1 } as never, signal)).toEqual({ lane: 'answer' });
    expect(d.asked).toEqual(['Request: which of these flights is cheapest']);
    expect(await setup({ decider: pick('quick') }).router.route('click the blue button', undefined, signal)).toEqual({ lane: 'quick' });
  });

  it('with no answer, an odd answer or no check: questions are answered, everything else is the fast lane', async () => {
    for (const decider of [pick(undefined), pick('throw'), pick('somewhere'), undefined]) {
      const { router } = setup(decider ? { decider } : {});
      expect(await router.route('what does this error mean?', undefined, signal)).toEqual({ lane: 'answer' });
      expect(await router.route('kya likha hai yahan', undefined, signal)).toEqual({ lane: 'answer' });
      expect(await router.route('archive this email', undefined, signal)).toEqual({ lane: 'quick' });
    }
  });

  it('with no bots, nothing is handed over', async () => {
    const { router } = setup({ bots: [], decider: pick('bot') });
    expect(await router.route('ask Ledger to do my taxes', undefined, signal)).toEqual({ lane: 'quick' });
  });
});

describe('the hand-off', () => {
  it('sends to the bot by id or name, marks where it came from, and keeps AppuBot where it is', () => {
    const h = setup({ defaultBot: 'b3' });
    expect(h.router.handoff('file my receipts', 'b1', 'voice')).toEqual({ botId: 'b1', threadId: 't-b1' });
    expect(h.router.handoff('find hotels', 'scout', 'typed')).toEqual({ botId: 'b3', threadId: 't-b3' });
    expect(h.router.handoff('anything', undefined, 'typed')).toMatchObject({ botId: 'b3' });
    expect(h.sent.map((s) => [s.botId, s.text, s.origin])).toEqual([['b1', 'file my receipts', 'voice'], ['b3', 'find hotels', 'typed'], ['b3', 'anything', 'typed']]);
    expect(h.sent[0]!.preface).toMatch(/said this to Hey Appu/);
    expect(h.behind).toEqual(['a1', 'a2', 'a3']);
  });

  it('fails plainly with no bot', () => {
    expect(() => setup({ bots: [] }).router.handoff('x', undefined, 'voice')).toThrow(/no bot/);
  });

  it('warms the default bot when the island opens', () => {
    const h = setup({ recent: 'b2' });
    h.router.warm();
    expect(h.warmed).toEqual(['b2']);
  });

  it('a message marked as from Hey Appu still reads on an app from before the mark', () => {
    const msg = { id: 'm', threadId: 't', role: 'user', parts: [{ type: 'text', text: 'hi' }], via: 'desktop', heyAppu: { origin: 'voice' }, rev: 1, createdAt: 1, updatedAt: 1 };
    expect(MessageSchema.parse(msg)).toMatchObject({ via: 'desktop', heyAppu: { origin: 'voice' } });
    const older = MessageSchema.omit({ heyAppu: true });
    expect(older.parse(msg)).not.toHaveProperty('heyAppu');
    expect(older.parse(msg)).toMatchObject({ via: 'desktop' });
    expect(MessageSchema.parse({ ...msg, heyAppu: { origin: 'telepathy' } }).heyAppu).toEqual({ origin: 'typed' });
    expect(MessageSchema.parse({ ...msg, heyAppu: 'odd' }).heyAppu).toBeUndefined();
  });
});
