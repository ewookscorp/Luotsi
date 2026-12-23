/**
 * Each agent's reasoning-effort levels per model, and the level a model runs at when none is picked (its default).
 *
 * Once an agent has reported a model's levels (the ACP option of category `thought_level`), those are the stops, put in
 * order from least to most and given the same names on every agent. Before that (a new chat, Settings, the bot editor,
 * a model picked while the agent isn't running) the levels below stand in for the agents whose levels are known, so the
 * slider is right before the agent starts. A model with no levels gets none (the picker says "No effort levels").
 *
 * Claude Code and OpenCode also offer a `default` level: no level of AppuBot's, the agent's own per-model setting (Claude
 * Code runs it at Medium unless its own settings say otherwise). Where the model's default is known it isn't a stop of
 * its own (its default level stands for it, and the reset goes back to `default`); where it isn't, it stays as the first
 * stop, "Default".
 */
import { providerBase } from './util';

export interface EffortLevel { id: string; name: string; description?: string }

/** The agent's own default level (Claude Code, OpenCode). */
export const AGENT_DEFAULT_EFFORT = 'default';

/** the levels every agent shares, least to most */
const ORDER = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const NAMES: Record<string, string> = {
  none: 'None', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra', default: 'Default',
};

/** A level's name: the shared one for the shared levels (Codex's "Xhigh" and Grok's "High Effort" alike), else the agent's own. */
export function effortName(id: string, given?: string): string {
  const own = given?.trim();
  return NAMES[id] ?? (own || id.charAt(0).toUpperCase() + id.slice(1));
}

interface Ladder { ids: readonly string[]; defaultId: string }
const ladder = (ids: string, defaultId: string): Ladder => ({ ids: ids.split(' '), defaultId });
const NONE: Ladder = { ids: [], defaultId: '' };

/**
 * The levels and default of an agent's model as the agent itself has them (claude-agent-acp 0.113, codex-acp 2.12,
 * Grok 1.0.92), for before it reports. `modelId` '' is the agent's own default model. Undefined: not known here.
 */
function knownLadder(providerId: string, modelId: string | undefined): Ladder | undefined {
  const m = (modelId ?? '').toLowerCase();
  switch (providerBase(providerId)) {
    case 'claude-code':
      // its own default (its `default` level, with no effort set in its settings) runs at Medium
      if (/haiku-4-5/.test(m)) return NONE;
      if (/opus-4-5/.test(m)) return ladder('low medium high', 'medium');
      if (/(opus|sonnet)-4-6/.test(m)) return ladder('low medium high max', 'medium');
      return ladder('low medium high xhigh max', 'medium');
    case 'codex': {
      if (m && !/^gpt-(6|5\.6)/.test(m)) return ladder('low medium high xhigh', 'medium');
      // its newest models (and its own default, GPT-6.2 Sol) go up to Ultra; Luna stops at Max
      const top = /luna/.test(m) ? 'max' : 'max ultra';
      const low = !m || /^gpt-(6\.2-(sol|astra)|6\.1-(terra|sol)|6-astra|5\.6-sol)\b/.test(m);
      return ladder(`low medium high xhigh ${top}`, low ? 'low' : 'medium');
    }
    case 'grok':
      return /grok-4\.5\b/.test(m) ? ladder('low medium high', 'high') : ladder('low medium high xhigh', 'high');
    default:
      return undefined;
  }
}

/** Least to most when every level is a shared one (Grok sends its own highest first); otherwise as the agent sent them. */
function ordered(levels: EffortLevel[]): EffortLevel[] {
  if (!levels.every((l) => ORDER.includes(l.id))) return levels;
  return [...levels].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

export interface EffortSteps {
  /** the slider's stops, least to most (fewer than 2: the model has no choice) */
  levels: EffortLevel[];
  /** the model's default: where the slider sits when nothing (or a level the model lacks) is picked */
  defaultId: string;
  /** what a running chat's reset sends: the agent's own `default` where it has one, else `defaultId` */
  resetId: string;
}

/**
 * The stops and default of an agent's model. `reported`: the levels the agent reported for this model (empty when it
 * hasn't, or when the model has none). `fromModel` false: `reported` may be another model's (an agent's latest
 * chat), so the known levels of this one win. `reportedDefault`: the model's default as the agent said.
 */
export function effortSteps(providerId: string, modelId: string | undefined, reported: readonly EffortLevel[], fromModel = true, reportedDefault?: string): EffortSteps {
  const known = knownLadder(providerId, modelId);
  const useReported = reported.length > 0 && (fromModel || !known);
  const agentDefault = useReported && reported.some((l) => l.id === AGENT_DEFAULT_EFFORT);
  let levels: EffortLevel[] = useReported
    ? ordered(reported.filter((l) => l.id !== AGENT_DEFAULT_EFFORT).map((l) => ({ ...l, name: effortName(l.id, l.name) })))
    : (known?.ids ?? []).map((id) => ({ id, name: effortName(id) }));
  // the model's default as its agent said, else as known here
  const knownDefault = reportedDefault && reportedDefault !== AGENT_DEFAULT_EFFORT && levels.some((l) => l.id === reportedDefault) ? reportedDefault
    : known && levels.some((l) => l.id === known.defaultId) ? known.defaultId : undefined;
  if (!knownDefault && agentDefault && levels.length >= 2) {
    const own = reported.find((l) => l.id === AGENT_DEFAULT_EFFORT)!;
    levels = [{ ...own, name: effortName(own.id, own.name) }, ...levels];
    return { levels, defaultId: AGENT_DEFAULT_EFFORT, resetId: AGENT_DEFAULT_EFFORT };
  }
  const defaultId = knownDefault ?? (levels.find((l) => l.id === 'medium') ?? levels[Math.floor((levels.length - 1) / 2)])?.id ?? '';
  return { levels, defaultId, resetId: agentDefault ? AGENT_DEFAULT_EFFORT : defaultId };
}

/** The stop a picked effort shows on: itself when the model offers it, else the model's default (the agent runs that). */
export function shownEffort(effortId: string | undefined, steps: EffortSteps): string {
  return effortId && steps.levels.some((l) => l.id === effortId) ? effortId : steps.defaultId;
}
