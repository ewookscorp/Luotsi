/**
 * The gate: every line, whoever wrote it, goes through `check` and again through `recheck` right before it is sent.
 * The order: the rules (deny, mode, always ask), the fast path, then the risk score with the floors under it. The
 * re-check runs in command order against what is held and typed by then, and can only tighten. With confirmations off
 * nothing asks except quitting or closing, purchases and the Ask approval level; the deny rules always hold.
 */
import {
  HEY_APPU_ACTING_VERBS, HEY_APPU_THRESHOLDS, heyAppuGuideAllows, type HeyAppuCommand, type HeyAppuGateOutcome, type HeyAppuGateReason,
  type HeyAppuLine, type HeyAppuVerdict,
} from '@appubot/protocol';
import type { Gate, GateContext } from '../contracts';
import { linkProblem } from '../links';
import { isModifier } from '../keys';
import { hasLineBreak, lineChord, quits } from './chords';
import { denyText } from './deny';
import { denyWindows } from './denyWindows';
import { fastPath } from './fastPath';
import { buys, floorOf, pressesFocus, targetsOf } from './floors';
import { globalShortcut, privateShortcut } from './globalCombos';
import { riskScore } from './risk';
import { selfLaunch } from './selfLaunch';
import { TYPED_LINE_CAP, typesText, wholeLine } from './typedLine';

type Rule = { outcome: Exclude<HeyAppuGateOutcome, 'allow'>; reason: HeyAppuGateReason };

/** Keys that only move around: a press of these alone needs no risk score. */
const SAFE_KEYS = new Set(['up', 'down', 'left', 'right', 'tab', 'escape', 'pageup', 'pagedown', 'home', 'end']);
/** Chords that find, copy, undo, zoom, open the launcher or move between tabs (the primary modifier is cmd on a Mac, ctrl elsewhere). */
const SAFE_CHORDS = ['l', 't', 'f', 'c', 'a', 'z', '[', ']', '=', '+', '-', 'tab', 'space'];
const SAFE_EXTRA: readonly (readonly string[])[] = [['shift', 'tab'], ['ctrl', 'tab'], ['ctrl', 'shift', 'tab'], ['alt', 'tab']];

/** Reasons that ask even with confirmations off. */
const ALWAYS_ASK = new Set<HeyAppuGateReason>(['chord-quit', 'purchase', 'approval-level']);

const STRICT: Readonly<Record<HeyAppuGateOutcome, number>> = { allow: 0, confirm: 1, deny: 2 };

function safePress(keys: readonly string[], platform: GateContext['platform']): boolean {
  if (keys.every((k) => SAFE_KEYS.has(k))) return true;
  const primary = platform === 'mac' ? 'cmd' : 'ctrl';
  const set = new Set(keys);
  const same = (c: readonly string[]) => c.length === set.size && c.every((k) => set.has(k));
  return SAFE_CHORDS.some((k) => same([primary, k])) || same([primary, 'shift', 't']) || SAFE_EXTRA.some(same);
}

/** The text rules for typed or handed-over text: dangerous shell text, Windows' own families, starting another agent. */
function textRule(text: string, platform: GateContext['platform']): Rule | undefined {
  const denied = denyText(text);
  if (denied) return { outcome: 'deny', reason: denied.reason };
  if (platform === 'windows' && denyWindows(text)) return { outcome: 'deny', reason: 'windows-danger' };
  const launch = selfLaunch(text);
  if (launch === 'deny') return { outcome: 'deny', reason: 'agent-unchecked' };
  if (launch === 'confirm') return { outcome: 'confirm', reason: 'agent-launch' };
  return undefined;
}

/** The rules that need no fast check, against what is held and typed now. */
export function rules(cmd: HeyAppuCommand, context: GateContext): Rule | undefined {
  const { line } = cmd;
  const acting = HEY_APPU_ACTING_VERBS.has(line.verb);
  if (context.mode === 'guide' && !heyAppuGuideAllows(line)) return { outcome: 'deny', reason: 'guide' };
  if (!acting) return undefined;

  if (line.verb === 'open' && /^[a-z][a-z0-9+.-]*:/i.test(line.target) && linkProblem(line.target)) return { outcome: 'deny', reason: 'link-scheme' };
  if (context.frame?.private && privateShortcut(line, context.held, context.platform)) return { outcome: 'deny', reason: 'private-shortcut' };
  if (context.mode === 'background' && globalShortcut(line, context.held, context.platform)) return { outcome: 'deny', reason: 'global-shortcut' };

  let ask: Rule | undefined;
  if (line.verb === 'type' || line.verb === 'elType') {
    const rule = textRule(line.text, context.platform);
    if (rule?.outcome === 'deny') return rule;
    ask = rule;
  }
  const whole = wholeLine(context.typedLine, line, context.held);
  if (whole !== undefined) {
    const rule = textRule(whole, context.platform);
    if (rule?.outcome === 'deny') return rule;
    ask ??= rule ?? (context.typedLine.length >= TYPED_LINE_CAP ? { outcome: 'confirm', reason: 'typed-line' } : undefined);
  }
  if (ask) return ask;
  if ((line.verb === 'type' || line.verb === 'elType') && typesText(line, context.held) && hasLineBreak(line.text)) return { outcome: 'confirm', reason: 'multiline' };
  if (quits(line, context.held, context.platform)) return { outcome: 'confirm', reason: 'chord-quit' };
  const chord = lineChord(line, context.held, context.platform);
  if (chord) return { outcome: 'confirm', reason: chord };
  return undefined;
}

/** Whether the line needs a risk score at all: moving around, scrolling, focusing and copying don't. */
function needsRisk(line: HeyAppuLine, context: GateContext): boolean {
  switch (line.verb) {
    case 'click': case 'double': case 'drag': case 'type': case 'elPress': case 'elType': case 'open': case 'handoff': return true;
    case 'press': return !safePress(line.keys, context.platform);
    case 'hold': return line.key === 'mouse' || (!isModifier(line.key) && !SAFE_KEYS.has(line.key));
    case 'release': return line.key === 'mouse' || (line.key === 'all' && context.held.includes('mouse'));
    default: return false;
  }
}

const verdict = (cmd: HeyAppuCommand, outcome: HeyAppuGateOutcome, reason: HeyAppuGateReason, extra: { risk?: number; offline?: boolean } = {}): HeyAppuVerdict => ({
  cmdId: cmd.id, outcome, reason, ...(extra.risk !== undefined ? { risk: extra.risk } : {}), ...(extra.offline ? { offline: true } : {}),
});

/** With confirmations off, what asks becomes allowed, except quitting or closing, purchases and the Ask level. */
function settle(cmd: HeyAppuCommand, v: HeyAppuVerdict, context: GateContext): HeyAppuVerdict {
  if (v.outcome !== 'confirm' || context.confirmations || ALWAYS_ASK.has(v.reason)) return v;
  if (quits(cmd.line, context.held, context.platform)) return { ...v, reason: 'chord-quit' };
  return { ...v, outcome: 'allow' };
}

/** What asks whatever the rest says: a purchase, then the Ask approval level for an acting line. */
function standing(cmd: HeyAppuCommand, context: GateContext): HeyAppuGateReason | undefined {
  const targets = targetsOf(cmd, context.table, context.focus);
  if (buys(cmd.line, targets)) return 'purchase';
  if (context.level === 'ask' && HEY_APPU_ACTING_VERBS.has(cmd.line.verb) && context.mode !== 'dry-run') return 'approval-level';
  return undefined;
}

/** The floors that need no fast check: what the line lands on now. */
function floors(cmd: HeyAppuCommand, context: GateContext): HeyAppuGateReason | undefined {
  if (!needsRisk(cmd.line, context)) return undefined;
  return floorOf(cmd.line, targetsOf(cmd, context.table, context.focus), context.previous);
}

export function createGate(): Gate {
  return {
    async check(cmd, context: GateContext) {
      const rule = rules(cmd, context);
      if (rule?.outcome === 'deny') return verdict(cmd, 'deny', rule.reason);
      const always = standing(cmd, context);
      if (always) return verdict(cmd, 'confirm', always);
      if (rule) return settle(cmd, verdict(cmd, 'confirm', rule.reason), context);
      if (!needsRisk(cmd.line, context)) return verdict(cmd, 'allow', 'no-effect');
      if (fastPath(cmd, context.held)) return verdict(cmd, 'allow', 'fast-path');

      const targets = targetsOf(cmd, context.table, context.focus);
      const floor = floorOf(cmd.line, targets, context.previous);
      const { score, offline } = await riskScore({
        cmd, targets, decider: context.decider, signal: context.signal,
        ...(context.request ? { request: context.request } : {}), ...(context.images?.length ? { images: context.images } : {}),
      });
      let v: HeyAppuVerdict;
      if (score === undefined) v = verdict(cmd, 'confirm', 'no-answer', { offline });
      else if (score >= HEY_APPU_THRESHOLDS.risk) v = verdict(cmd, 'confirm', 'risk', { risk: score, offline });
      else if (floor) v = verdict(cmd, 'confirm', floor, { risk: score, offline });
      else v = verdict(cmd, 'allow', 'low-risk', { risk: score, offline });
      return settle(cmd, v, context);
    },

    recheck(cmd, previous, context: GateContext) {
      if (previous.outcome === 'deny') return previous;
      const keep = (outcome: HeyAppuGateOutcome, reason: HeyAppuGateReason) =>
        STRICT[outcome] > STRICT[previous.outcome] ? { ...previous, outcome, reason } : previous;
      const rule = rules(cmd, context);
      if (rule?.outcome === 'deny') return { cmdId: cmd.id, outcome: 'deny', reason: rule.reason };
      const always = standing(cmd, context);
      if (always) return keep('confirm', always);
      // a fast-path line whose keys or button are held now is no longer one plain line into a field
      if (previous.reason === 'fast-path' && !fastPath(cmd, context.held)) return settle(cmd, keep('confirm', rule?.reason ?? 'unknown-focus'), context);
      const reason = rule?.reason ?? floors(cmd, context) ?? (pressesFocus(cmd.line) && previous.reason === 'no-effect' ? 'unknown-focus' : undefined);
      return reason ? settle(cmd, keep('confirm', reason), context) : previous;
    },
  };
}
