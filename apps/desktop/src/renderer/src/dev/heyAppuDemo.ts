// The browser preview's Hey Appu scenes on the island (`?view=glance&ha=<scene>`): a whole session state each, so every
// state of the island can be looked at (and rendered) without a run. `&glance=open` with `ha=idle` opens the panel
// with the ask box.
import { heyAppuIdle, type HeyAppuState, type HeyAppuStep } from '@appubot/protocol';

export type HeyAppuScene = 'idle' | 'listening' | 'heard' | 'thinking' | 'working' | 'fallback' | 'asking' | 'consent' | 'answer' | 'paused' | 'held' | 'handed' | 'done' | 'stuck' | 'stopped';

const SCENES: readonly HeyAppuScene[] = ['idle', 'listening', 'heard', 'thinking', 'working', 'fallback', 'asking', 'consent', 'answer', 'paused', 'held', 'handed', 'done', 'stuck', 'stopped'];

const step = (n: number, label: string, verb: string, state: HeyAppuStep['state']): HeyAppuStep => ({ cmdId: `demo_${n}`, label, verb, state, at: 0 });

export function heyAppuScene(): HeyAppuScene | null {
  if (import.meta.env.VITE_APPUBOT_MOCK !== '1' || typeof location === 'undefined') return null;
  const s = new URLSearchParams(location.search).get('ha');
  return SCENES.find((x) => x === s) ?? null;
}

export function heyAppuDemo(scene: HeyAppuScene | null): HeyAppuState | null {
  if (!scene) return null;
  const now = Date.now();
  const base: HeyAppuState = { ...heyAppuIdle(true), runId: 'demo_run', screenTo: 'Anthropic' };
  const request = (text: string) => ({ text, origin: 'voice' as const, at: now - 4_000 });
  const search = [step(0, 'Click “Search”', 'click', 'done'), step(1, 'Type “flights to Goa”', 'type', 'done'), step(2, 'Press Return', 'press', 'running')];
  switch (scene) {
    case 'idle': return heyAppuIdle(true);
    case 'listening': return { ...base, status: 'listening', heard: 'Find flights to Goa for next Friday', screenTo: undefined };
    case 'heard': return { ...base, status: 'heard', request: request('Scroll down a bit'), instant: 'Scroll down' };
    case 'thinking': return { ...base, status: 'thinking', request: request('Find flights to Goa for next Friday') };
    case 'working': return { ...base, status: 'working', request: request('Find flights to Goa for next Friday'), steps: [step(9, 'Open Safari', 'open', 'done'), ...search] };
    case 'fallback': return { ...base, status: 'working', fallback: 'Sonnet', request: request('Find flights to Goa for next Friday'), steps: search };
    case 'asking': return {
      ...base, status: 'asking', request: request('Tell Priya I’m running ten minutes late'),
      steps: [step(0, 'Click “Message”', 'click', 'done'), step(1, 'Type “Running ten minutes late”', 'type', 'done'), step(2, 'Click “Send”', 'click', 'asking')],
      confirm: { confirmId: 'demo_confirm', cmdId: 'demo_2', summary: 'Click “Send”', reason: 'risky-name', countdownS: 10, startedAt: now },
    };
    case 'consent': return { ...base, status: 'asking', screenTo: undefined, request: request('Find flights to Goa for next Friday'), consent: { company: 'Anthropic' } };
    case 'answer': return {
      ...base, status: 'answer', request: request('What’s the total on this invoice?'),
      answer: { text: 'The total is **₹4,250**, with ₹250 off for the coupon.\n\n- Subtotal ₹4,500\n- Due on 2 January' },
    };
    case 'paused': return { ...base, status: 'paused', mode: 'drive', request: request('Fill in the shipping form'), steps: [step(0, 'Click “Name”', 'click', 'done'), step(1, 'Type “Sarthak Gupta”', 'type', 'skipped')], paused: { reason: 'took-over' } };
    case 'held': return { ...base, status: 'paused', request: request('Sign in to the bank'), steps: [step(0, 'Click “Sign in”', 'click', 'done')], paused: { reason: 'frames-held' } };
    case 'handed': return { ...base, status: 'handed-off', request: request('Plan a three day trip to Goa and book the hotel'), handoff: { botId: 'demo_juno', threadId: 't_demo_juno' }, result: { status: 'handed-off' } };
    case 'done': return { ...base, status: 'done', request: request('Find flights to Goa for next Friday'), steps: [step(9, 'Open Safari', 'open', 'done'), ...search.map((s) => ({ ...s, state: 'done' as const }))], result: { status: 'done' } };
    case 'stuck': return {
      ...base, status: 'error', request: request('Archive every email from last week'),
      steps: [step(0, 'Click “Select all”', 'click', 'done'), step(1, 'Click “Archive”', 'click', 'failed')],
      result: { status: 'stuck', message: 'The Archive button didn’t change anything.' },
    };
    case 'stopped': return { ...base, status: 'done', request: request('Find flights to Goa for next Friday'), steps: [step(0, 'Click “Search”', 'click', 'done'), step(1, 'Type “flights to Goa”', 'type', 'skipped')], result: { status: 'stopped' } };
  }
}
