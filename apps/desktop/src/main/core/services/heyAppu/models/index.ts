/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Which models Hey Appu plans and checks with (`ModelResolver`, contracts.ts), picked in Settings › Hey Appu with
 * chat's model picker (`settings.heyAppu.planner` / `fastCheck`, absent: Automatic) and checked when a run starts the
 * way chat checks a pick: the agent installed, on and signed in, and the model in its catalog. A pick that fails the
 * check falls back for that run and the setting stays.
 *
 * - Fast paths: Luotsi AI (our cloud, the plan's credit), an Anthropic key (Messages API), an OpenAI key, an xAI key,
 *   OpenRouter, Groq and Google keys and the custom model servers (OpenAI's chat API), and the ChatGPT plan (a warm
 *   Codex app-server, Slow). A Claude subscription (`claude -p`, Slow) is built but not offered until the owner's
 *   terms call (`CLAUDE_CLI_PLANNER`). Cursor, Copilot and OpenCode's free models have no fast path.
 * - Automatic: Luotsi AI's Haiku when the plan can pay, else the first fast option the person has: an Anthropic key,
 *   an OpenAI key, the ChatGPT plan, an OpenRouter key.
 * - Fallback, per run: planner = the pick → Luotsi AI's Haiku → an Anthropic key's Haiku; fast checks = the pick →
 *   Luotsi AI's Haiku → the offline rules (which only ever ask more).
 * - Never widen: a model whose company hasn't been agreed to (`settings.heyAppu.consent`) is left out, and named in
 *   `needsConsent` so the island can ask; a failed model never changes what the gate allows.
 */
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID, heyAppuCompany, heyAppuPickSupport, providerBase, type HeyAppuModelPick, type HeyAppuPickSupport, type HeyAppuPlanRequest, type HeyAppuSettings, type HeyAppuUsage } from '@appubot/protocol';
import { join } from 'node:path';
import type { CloudLane } from '../cloudLane';
import { createDecider } from '../decider';
import { cloudDecider } from '../decider/cloud';
import { anthropicKeyDecider } from '../decider/anthropicKey';
import { offlineDecider, type OfflineRiskScorer } from '../decider/offline';
import { DecisionUnavailable, PlannerError, type Decider, type ModelChoice, type ModelResolver, type PlanDelta, type PlannerModel } from '../contracts';
import { AnthropicKeyPlanner } from './anthropicKey';
import { AppubotAiPlanner } from './appubotAi';
import { claudeApiModel, openCodeModel } from './catalog';
import { CLAUDE_CLI_PLANNER, ClaudeCliPlanner } from './claudeCli';
import { CodexAppServerPlanner } from './codexAppServer';
import { DemoPlanner } from './demo';
import { OpenAiCompatiblePlanner, isLocalUrl } from './openaiCompatible';
import { openaiDecisionsDecider } from './openaiDecisions';
import { xaiPlanner } from './xai';
import type { ProgramCli } from './process';

export const OPENAI_API = 'https://api.openai.com/v1';
export const OPENROUTER_API = 'https://openrouter.ai/api/v1';
export const GROQ_API = 'https://api.groq.com/openai/v1';
export const GOOGLE_OPENAI_API = 'https://generativelanguage.googleapis.com/v1beta/openai';
/** OpenRouter's model when Automatic falls to an OpenRouter key */
export const OPENROUTER_DEFAULT_MODEL = 'google/gemini-3.1-flash-lite';

/** An agent as Settings lists it (the parts the check reads). */
export interface AgentState { id: string; installed: boolean; enabled: boolean; auth?: { state?: string }; authStatus?: string }

export interface ModelDeps {
  settings(): HeyAppuSettings;
  agents(): readonly AgentState[];
  /** the keys saved for an agent's login (never on the wire) */
  secretEnv(agentId: string): Record<string, string> | undefined;
  /** whether the agent's catalog has the model; undefined when its catalog isn't read yet */
  inCatalog(agentId: string, modelId: string): boolean | undefined;
  /** the agent's own default model, when its catalog says */
  defaultModel?(agentId: string): string | undefined;
  /** Luotsi AI's lane; null signed out */
  lane: CloudLane | null;
  /** a custom model server by the provider key OpenCode knows it as, with its key */
  endpoint?(providerKey: string): { baseUrl: string; apiKey?: string; name?: string; api?: 'chat' | 'responses' | 'anthropic' } | undefined;
  /** the agent's CLI as its sessions run it (its env, keys and login home) */
  codexCli?(providerId: string): Promise<ProgramCli | undefined>;
  claudeCli?(providerId: string): Promise<ProgramCli | undefined>;
  /** where the warm programs run (an empty folder) */
  workDir: string;
  /** the gate's offline risk score, under every fast check */
  offlineRisk?: OfflineRiskScorer;
  fetch?: typeof fetch;
  version?: string;
}

/** What the picker shows for an agent's model before any key is looked at (protocol's table, shared with Settings). */
export const pickSupport = heyAppuPickSupport;
export type PickSupport = HeyAppuPickSupport;

/** a local server's company: the screen stays here, so no consent is asked */
export const THIS_COMPUTER = 'This computer';

const usable = (a: AgentState | undefined): boolean => !!a && a.installed && a.enabled && a.auth?.state !== 'logged_out' && a.authStatus !== 'needs_auth';

/** OpenCode's own key for a provider it reaches (`openrouter`, `groq`, `google`) */
const OPENCODE_KEYS: Record<string, { env: string[]; baseUrl: string }> = {
  openrouter: { env: ['OPENROUTER_API_KEY'], baseUrl: OPENROUTER_API },
  groq: { env: ['GROQ_API_KEY'], baseUrl: GROQ_API },
  google: { env: ['GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY'], baseUrl: GOOGLE_OPENAI_API },
  openai: { env: ['OPENAI_API_KEY'], baseUrl: OPENAI_API },
  xai: { env: ['XAI_API_KEY'], baseUrl: 'https://api.x.ai/v1' },
};

/** A picked agent and model as a planner, or why it can't be one now. */
export async function plannerFor(pick: HeyAppuModelPick, deps: ModelDeps): Promise<{ model: PlannerModel } | { reason: string }> {
  const { providerId, modelId } = pick;
  const base = providerBase(providerId);
  const f = deps.fetch ? { fetch: deps.fetch } : {};
  if (providerId === APPUBOT_AI_PROVIDER_ID) {
    if (!deps.lane) return { reason: 'signed-out' };
    if (modelId && claudeApiModel(modelId) !== APPUBOT_AI_DEFAULT_MODEL && !/^claude-(haiku|sonnet)-/.test(claudeApiModel(modelId))) return { reason: 'not-allowed' };
    return { model: new AppubotAiPlanner(deps.lane, modelId) };
  }
  const agent = deps.agents().find((a) => a.id === providerId);
  if (!agent || !agent.installed || !agent.enabled) return { reason: 'not-installed' };
  if (modelId && deps.inCatalog(providerId, modelId) === false) return { reason: 'not-in-catalog' };
  const env = deps.secretEnv(providerId) ?? {};
  if (base === 'claude-code') {
    if (env.ANTHROPIC_API_KEY) return { model: new AnthropicKeyPlanner({ apiKey: env.ANTHROPIC_API_KEY, model: modelId, ...f }) };
    if (CLAUDE_CLI_PLANNER && usable(agent) && deps.claudeCli) return { model: new ClaudeCliPlanner({ cli: () => deps.claudeCli!(providerId), cwd: join(deps.workDir, 'claude'), model: modelId ? claudeApiModel(modelId) : 'haiku' }) };
    return { reason: 'no-fast-path' };
  }
  if (base === 'codex') {
    const model = modelId ?? deps.defaultModel?.(providerId);
    if (env.OPENAI_API_KEY && model) return { model: new OpenAiCompatiblePlanner({ provider: 'openai', company: 'OpenAI', baseUrl: OPENAI_API, model, apiKey: env.OPENAI_API_KEY, completionTokens: true, ...f }) };
    if (!usable(agent) || !deps.codexCli) return { reason: 'signed-out' };
    return { model: new CodexAppServerPlanner({ cli: () => deps.codexCli!(providerId), cwd: join(deps.workDir, 'codex'), ...(modelId ? { model: modelId } : {}), ...(deps.version ? { version: deps.version } : {}) }) };
  }
  if (base === 'grok') {
    const model = modelId ?? deps.defaultModel?.(providerId);
    if (!env.XAI_API_KEY || !model) return { reason: 'no-fast-path' };
    return { model: xaiPlanner({ apiKey: env.XAI_API_KEY, model, ...f }) };
  }
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode') return { reason: 'no-fast-path' };
    const known = OPENCODE_KEYS[m.provider];
    if (known) {
      const key = known.env.map((k) => env[k]).find(Boolean);
      if (!key) return { reason: 'no-fast-path' };
      return { model: new OpenAiCompatiblePlanner({ provider: m.provider, company: heyAppuCompany(providerId, modelId)!, baseUrl: known.baseUrl, model: m.model, apiKey: key, ...(m.provider === 'openai' ? { completionTokens: true } : {}), ...f }) };
    }
    const server = deps.endpoint?.(m.provider);
    // the planner speaks Chat Completions; a Responses or Messages server runs through OpenCode only
    if (!server || (server.api && server.api !== 'chat')) return { reason: 'no-fast-path' };
    return { model: new OpenAiCompatiblePlanner({ provider: m.provider, company: isLocalUrl(server.baseUrl) ? THIS_COMPUTER : m.provider, baseUrl: server.baseUrl, model: m.model, ...(server.apiKey ? { apiKey: server.apiKey } : {}), ...f }) };
  }
  return { reason: 'no-fast-path' };
}

/** A picked agent and model as a fast check (Luotsi AI, an Anthropic key, OpenAI's Decisions), or why not. */
export function fastCheckFor(pick: HeyAppuModelPick, deps: ModelDeps): { decider: Decider; company: string } | { reason: string } {
  const base = providerBase(pick.providerId);
  if (pick.providerId === APPUBOT_AI_PROVIDER_ID) return deps.lane ? { decider: cloudDecider(deps.lane, claudeApiModel(pick.modelId)), company: 'Anthropic' } : { reason: 'signed-out' };
  const agent = deps.agents().find((a) => a.id === pick.providerId);
  if (!agent || !agent.installed || !agent.enabled) return { reason: 'not-installed' };
  const env = deps.secretEnv(pick.providerId) ?? {};
  if (base === 'claude-code' && env.ANTHROPIC_API_KEY) return { decider: anthropicKeyDecider({ apiKey: env.ANTHROPIC_API_KEY, model: claudeApiModel(pick.modelId), ...(deps.fetch ? { fetch: deps.fetch } : {}) }), company: 'Anthropic' };
  if (base === 'codex' && env.OPENAI_API_KEY) return { decider: openaiDecisionsDecider({ apiKey: env.OPENAI_API_KEY, ...(deps.fetch ? { fetch: deps.fetch } : {}) }), company: 'OpenAI' };
  return { reason: 'no-fast-path' };
}

/** Fast checks asked of each backend in turn while one can't be reached; a malformed answer stops there (it fails closed). */
export function chainDecider(backends: readonly Decider[]): Decider {
  return {
    name: backends.map((b) => b.name).join('>') || 'none',
    async decide(questions, input, signal) {
      let last: unknown = new DecisionUnavailable('No fast check is set up.');
      for (const b of backends) {
        try { return await b.decide(questions, input, signal); } catch (e) {
          if (signal.aborted || !(e instanceof DecisionUnavailable)) throw e;
          last = e;
        }
      }
      throw last;
    },
  };
}

/** errors a fallback may follow: the next model may work where this one couldn't */
const FALLBACK_CODES = new Set(['unavailable', 'auth', 'limit', 'timeout']);

/**
 * Planners tried in order for each turn: the first that answers; one that fails before it wrote anything gives way to
 * the next (`onFallback` hears which). Once a model has written, its turn is its own.
 */
export class FallbackPlanner implements PlannerModel {
  private current: PlannerModel;
  constructor(private readonly chain: readonly PlannerModel[], private onFallback?: (to: PlannerModel, from: PlannerModel, error: PlannerError) => void) {
    if (!chain.length) throw new PlannerError('unavailable', 'No model can plan right now.');
    this.current = chain[0]!;
  }
  get id(): string { return this.current.id; }
  get label(): string { return this.current.label; }
  get company(): string { return this.current.company; }
  get space() { return this.current.space; }
  get slow(): boolean | undefined { return this.current.slow; }
  /** the model the last turn ran on */
  get active(): PlannerModel { return this.current; }
  warm(): Promise<void> { return this.chain[0]!.warm(); }
  usage(): HeyAppuUsage | undefined { return this.current.usage?.(); }
  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string | PlanDelta> {
    let error: PlannerError | undefined;
    for (let i = 0; i < this.chain.length; i++) {
      const model = this.chain[i]!;
      if (error) this.onFallback?.(model, this.chain[i - 1]!, error);
      this.current = model;
      let wrote = false;
      try {
        for await (const piece of model.plan(request, signal)) { wrote = true; yield piece; }
        return;
      } catch (e) {
        if (signal.aborted || wrote || !(e instanceof PlannerError) || !FALLBACK_CODES.has(e.code)) throw e;
        error = e;
      }
    }
    throw error ?? new PlannerError('unavailable', 'No model can plan right now.');
  }
  close(): void { for (const m of this.chain) m.close(); }
}

export interface ResolvedModels extends ModelChoice {
  /** companies a model was left out for, the person not having agreed yet that they may see the screen */
  needsConsent: string[];
  /** why the person's own pick isn't used this run (it stays saved) */
  pickProblem?: string;
}

/** the person's keys, read for the fallbacks */
function anthropicKey(deps: ModelDeps): string | undefined {
  return deps.agents().filter((a) => providerBase(a.id) === 'claude-code' && a.installed && a.enabled).map((a) => deps.secretEnv(a.id)?.ANTHROPIC_API_KEY).find(Boolean);
}

export class HeyAppuModels implements ModelResolver {
  constructor(private deps: ModelDeps) {}

  /** Automatic's planner: Luotsi AI when the plan can pay, else the first fast option the person has */
  private async automatic(laneReady: boolean): Promise<PlannerModel | undefined> {
    const d = this.deps;
    if (d.lane && laneReady) return new AppubotAiPlanner(d.lane);
    const key = anthropicKey(d);
    if (key) return new AnthropicKeyPlanner({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) });
    for (const agent of d.agents().filter((a) => a.installed && a.enabled)) {
      const base = providerBase(agent.id);
      if (base === 'codex' && d.secretEnv(agent.id)?.OPENAI_API_KEY) { const got = await plannerFor({ providerId: agent.id }, d); if ('model' in got) return got.model; }
    }
    const codex = d.agents().find((a) => providerBase(a.id) === 'codex' && usable(a));
    if (codex) { const got = await plannerFor({ providerId: codex.id }, d); if ('model' in got) return got.model; }
    const openCode = d.agents().find((a) => providerBase(a.id) === 'opencode' && a.installed && a.enabled && d.secretEnv(a.id)?.OPENROUTER_API_KEY);
    if (openCode) { const got = await plannerFor({ providerId: openCode.id, modelId: `openrouter/${OPENROUTER_DEFAULT_MODEL}` }, d); if ('model' in got) return got.model; }
    return undefined;
  }

  private async laneReady(): Promise<boolean> {
    if (!this.deps.lane) return false;
    try { return (await this.deps.lane.token()).ready !== false; } catch { return false; }
  }

  async resolve(): Promise<ResolvedModels> {
    const d = this.deps;
    const s = d.settings();
    const consented = new Set(s.consent.map((c) => c.company.toLowerCase()));
    const ok = (company: string) => company === THIS_COMPUTER || consented.has(company.toLowerCase());
    const needsConsent = new Set<string>();
    const ready = await this.laneReady();
    let pickProblem: string | undefined;

    // the planner: the pick (or Automatic), then Luotsi AI's Haiku, then an Anthropic key's Haiku
    const chain: PlannerModel[] = [];
    if (s.planner) {
      const got = await plannerFor(s.planner, d);
      if ('model' in got) chain.push(got.model); else pickProblem = got.reason;
    } else {
      const auto = await this.automatic(ready);
      if (auto) chain.push(auto);
    }
    if (d.lane && ready) chain.push(new AppubotAiPlanner(d.lane));
    const key = anthropicKey(d);
    if (key) chain.push(new AnthropicKeyPlanner({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) }));
    const planners: PlannerModel[] = [];
    for (const m of chain) {
      if (planners.some((p) => p.id === m.id)) { m.close(); continue; }
      if (!ok(m.company)) { needsConsent.add(m.company); m.close(); continue; }
      planners.push(m);
    }

    // the fast checks: the pick, then Luotsi AI's Haiku, then the offline rules
    const checks: Decider[] = [];
    if (s.fastCheck) {
      const got = fastCheckFor(s.fastCheck, d);
      if ('decider' in got) { if (ok(got.company)) checks.push(got.decider); else needsConsent.add(got.company); }
    } else if (!(d.lane && ready) && key) {
      if (ok('Anthropic')) checks.push(anthropicKeyDecider({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) })); else needsConsent.add('Anthropic');
    }
    if (d.lane && ready) { if (ok('Anthropic')) checks.push(cloudDecider(d.lane)); else needsConsent.add('Anthropic'); }
    const offline = offlineDecider(d.offlineRisk ? { risk: d.offlineRisk } : {});
    const decider = createDecider({ ...(checks.length ? { primary: chainDecider(checks) } : {}), offline });

    // nothing can plan and nothing waits on the person's yes: the Demo model, which only ever dry-runs
    if (!planners.length && !needsConsent.size) planners.push(new DemoPlanner());

    const first = planners[0];
    const own = s.planner && first && !pickProblem;
    const fallback = !first ? undefined : first.demo || (s.planner && !own) ? first.label : undefined;
    return { planners, decider, ...(fallback ? { fallback } : {}), needsConsent: [...needsConsent], ...(pickProblem ? { pickProblem } : {}) };
  }
}
