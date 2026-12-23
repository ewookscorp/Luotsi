import { describe, expect, it } from 'vitest';
import type { AgentCursorHost } from '../agentCursor';
import { CURSOR_RESET_MS, HeyAppuCursor } from './cursor';

function setup(o: { reduced?: boolean } = {}) {
  const calls: string[] = [];
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let now = 0;
  let next = 1;
  const host: AgentCursorHost = {
    show: ({ figure }) => { calls.push(`show ${String(figure)}`); },
    moveTo: async (x, y, ms) => { calls.push(`move ${x},${y} ${ms}ms`); },
    react: (k) => { calls.push(`react ${k}`); },
    activity: () => undefined,
    mood: (m) => { calls.push(`mood ${m}`); },
    heyAppu: (s) => { calls.push(`state ${s}`); },
    level: (v) => { calls.push(`level ${v}`); },
    preview: (x, y) => { calls.push(`preview ${x},${y}`); },
    unpreview: () => { calls.push('unpreview'); },
    hide: () => { calls.push('hide'); },
    dispose: () => undefined,
  };
  const cursor = new HeyAppuCursor({
    host,
    look: () => ({ figure: 'circle', color: '#F58056', seed: 0.5 }),
    reduced: () => !!o.reduced,
    setTimeout: (fn, ms) => { const id = next++; timers.push({ fn, at: now + ms, id }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
  };
  return { cursor, calls, advance };
}

describe("Hey Appu's cursor", () => {
  it('comes out for a run in its look and goes when Hey Appu is idle', () => {
    const { cursor, calls } = setup();
    cursor.state('idle');
    expect(calls).toEqual([]);
    cursor.state('thinking');
    cursor.state('working');
    cursor.state('idle');
    expect(calls).toEqual(['show circle', 'mood thinking', 'state thinking', 'mood working', 'state working', 'state idle', 'hide']);
  });

  it('passes the voice level while listening only, kept within 0..1', () => {
    const { cursor, calls } = setup();
    cursor.state('listening', 0.4);
    cursor.state('listening', 3);
    cursor.state('thinking', 0.9);
    expect(calls.filter((c) => c.startsWith('level'))).toEqual(['level 0.4', 'level 1']);
    expect(calls.filter((c) => c.startsWith('state'))).toEqual(['state listening', 'state thinking']);
  });

  it('rests again a few seconds after an error or done, unless a new state came first', () => {
    const { cursor, calls, advance } = setup();
    cursor.state('error');
    advance(CURSOR_RESET_MS - 1);
    expect(calls.at(-1)).toBe('state error');
    advance(1);
    expect(calls.slice(-2)).toEqual(['state idle', 'hide']);
    calls.length = 0;
    cursor.state('done');
    advance(1_000);
    cursor.state('listening');
    advance(CURSOR_RESET_MS);
    expect(calls).not.toContain('hide');
  });

  it('flies to a step while the gate decides, and stays there once it is allowed', () => {
    const { cursor, calls } = setup();
    cursor.state('working');
    cursor.safety({ cmdId: 'c1', phase: 'started', target: { x: 400, y: 300 } });
    cursor.safety({ cmdId: 'c1', phase: 'finished', verdict: { cmdId: 'c1', outcome: 'allow', reason: 'low-risk' } });
    expect(calls.slice(-3)).toEqual(['preview 400,300', 'move 400,300 240ms', 'unpreview']);
  });

  it('flies back to where it was when the step is refused or stopped', () => {
    const { cursor, calls } = setup();
    cursor.state('working');
    cursor.safety({ cmdId: 'c1', phase: 'started', target: { x: 100, y: 100 } });
    cursor.safety({ cmdId: 'c1', phase: 'finished', verdict: { cmdId: 'c1', outcome: 'allow', reason: 'fast-path' } });
    cursor.safety({ cmdId: 'c2', phase: 'started', target: { x: 400, y: 500 } });
    cursor.safety({ cmdId: 'c2', phase: 'finished', verdict: { cmdId: 'c2', outcome: 'deny', reason: 'shell-danger' } });
    expect(calls.slice(-4)).toEqual(['preview 400,500', `move 400,500 ${calls.at(-3)!.split(' ')[2]}`, 'unpreview', `move 100,100 ${calls.at(-1)!.split(' ')[2]}`]);
    cursor.safety({ cmdId: 'c3', phase: 'started', target: { x: 700, y: 50 } });
    cursor.safety({ cmdId: 'c3', phase: 'finished', withdrawn: true });
    expect(calls.at(-1)).toMatch(/^move 100,100 /);
  });

  it('ignores a decision for another line, and takes the mark away when it rests', () => {
    const { cursor, calls } = setup();
    cursor.state('working');
    cursor.safety({ cmdId: 'c1', phase: 'started', target: { x: 10, y: 10 } });
    cursor.safety({ cmdId: 'other', phase: 'finished', withdrawn: true });
    expect(calls).not.toContain('unpreview');
    cursor.state('idle');
    expect(calls.slice(-3)).toEqual(['unpreview', 'state idle', 'hide']);
  });

  it('jumps instead of flying with Reduce Motion', () => {
    const { cursor, calls } = setup({ reduced: true });
    cursor.safety({ cmdId: 'c1', phase: 'started', target: { x: 10, y: 10 } });
    cursor.safety({ cmdId: 'c2', phase: 'started', target: { x: 900, y: 600 } });
    expect(calls.filter((c) => c.startsWith('move'))).toEqual(['move 10,10 0ms', 'move 900,600 0ms']);
  });
});
