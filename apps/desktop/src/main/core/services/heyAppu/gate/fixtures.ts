import type { HeyAppuAnswer, HeyAppuCommand, HeyAppuElement, HeyAppuElementTable, HeyAppuLine } from '@appubot/protocol';
import { DecisionUnavailable, MalformedDecision, type Decider, type DecisionInput, type FocusReport, type GateContext } from '../contracts';
import { formatLine } from '../grammar';

export const APP = { pid: 42, name: 'Mail' };

export function el(n: number, role: string, title: string | undefined, over: Partial<HeyAppuElement> = {}): HeyAppuElement {
  return { n, role, ...(title !== undefined ? { title } : {}), enabled: true, layer: 'window', x: 10 * n, y: 10, w: 8, h: 8, ...over };
}

export const table = (...rows: HeyAppuElement[]): HeyAppuElementTable => ({ id: 't1', frameSeq: 1, app: APP, rows });

let seq = 0;
export function cmd(line: HeyAppuLine, element?: HeyAppuElement): HeyAppuCommand {
  seq++;
  return { id: `c${seq}`, runId: 'r', turn: 0, index: seq, line, raw: formatLine(line), origin: 'planner', frameSeq: 1, ...(element ? { element } : {}) };
}

export const focus = (role: string, name: string, over: Partial<FocusReport> = {}): FocusReport => ({ cmdId: 'c0', at: 1, app: APP, role, name, secure: false, ...over });

/** A fast check that answers every risk question with one score on 5 levels, and counts its calls. */
export class FakeDecider implements Decider {
  readonly name = 'fake';
  calls: DecisionInput[] = [];
  constructor(private answer: number | 'fail' | 'malformed' | 'hang' | (() => HeyAppuAnswer[]) = 0) {}
  async decide(_q: unknown, input: DecisionInput, signal: AbortSignal): Promise<HeyAppuAnswer[]> {
    this.calls.push(input);
    const a = this.answer;
    if (a === 'fail') throw new DecisionUnavailable('down');
    if (a === 'malformed') throw new MalformedDecision('nonsense');
    if (a === 'hang') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DecisionUnavailable('aborted'))));
    if (typeof a === 'function') return a();
    return [{ name: 'risk', score: a, levels: 5 }];
  }
}

export function context(over: Partial<GateContext> = {}): GateContext {
  return {
    mode: 'background', platform: 'mac', confirmations: true, level: 'auto', held: [], typedLine: '', decider: new FakeDecider(0), signal: new AbortController().signal,
    ...over,
  };
}
