/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import {
  ANALYTICS_FEATURES, AnalyticsClient, type AnalyticsFeature, type AnalyticsKey, type EventProps, type ProfileTraits, analyticsAgent,
  cleanEvent, cleanProfileTraits, nodePlatform,
} from '@appubot/chat-core/analytics';
import type { CloudAccountView, Message, WorkflowRun } from '@appubot/protocol';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CoreCtx } from '../context';
import { errMsg } from '../util';
import type { TurnCompleted } from './chat';

/** Where usage analytics go: Databuddy's public Client ID; `app`: `cloud` on a cloud computer. */
export interface AnalyticsConfig { clientId: string; app?: 'desktop' | 'cloud' }

/** the client's files, in the data folder's `analytics` folder */
const DIR = 'analytics';
/** the version that last ran here, for `update_installed` */
const VERSION_FILE = 'analytics-version';
/** an onboarding answer kept until the person signs in (traits go on the account's profile) */
const TRAITS_FILE = 'traits';
/** files an install from before Databuddy left: it already ran, and their ids aren't used again */
const OLD_FILES = ['analytics-id', 'analytics-account', 'analytics-installed'];

/** the events the window sends (what the person does there); everything else is the computer's own */
const WINDOW_EVENTS = new Set<string>(['bot_created', 'onboarding_completed', 'channel_connected', 'app_connected', 'checkout_started']);

const WORKFLOW_TRIGGER: Record<WorkflowRun['trigger'], NonNullable<EventProps<'workflow_run'>['trigger']>> = { manual: 'manual', schedule: 'schedule', message: 'event' };
const VIA_FEATURE: Partial<Record<Message['via'], AnalyticsFeature>> = { routine: 'routines', channel: 'channels' };
const FINISHED_RUN = new Set<string>(['done', 'failed', 'stopped', 'declined']);

/** what a bot's reply did: its tool steps, and the ones that used the computer */
function stepsOf(msg: Message): { tools: number; computer: number } {
  let tools = 0;
  let computer = 0;
  for (const p of msg.parts) if (p.type === 'tool_call') { tools++; if (p.computer) computer++; }
  return { tools, computer };
}

/**
 * Usage analytics from this computer (chat-core `analytics`, sent to Databuddy: only catalog events, never messages,
 * files, names, paths or this computer's name). Always on and cookieless; only builds given a Client ID have a config
 * (`deps.analytics`: the packaged real app and cloud computers), so a dev build or a clone sends nothing.
 *
 * The computer counts what runs here on its own (tasks, computer use, models and tokens, workflow and routine runs,
 * chat channels, the bot's browser, a phone's messages); the window counts what the person does in it (`trackFromWindow`
 * and `featureFromWindow`, through main's bridge). Signed in to Luotsi, the account is the profile and the paying
 * account (their team's, else their own) the account group, so phone, web and computer are one person.
 */
export class AnalyticsService {
  private client: AnalyticsClient | null = null;
  private offs: (() => void)[] = [];
  private readonly runsSeen = new Set<string>();

  constructor(private ctx: CoreCtx) {}

  private get cfg(): AnalyticsConfig | undefined { return this.ctx.deps.analytics; }
  private get app(): 'desktop' | 'cloud' { return this.cfg?.app ?? (this.ctx.deps.cloud ? 'cloud' : 'desktop'); }

  private file(name: string): string { return join(this.ctx.paths.dataDir, DIR, name); }
  private read(path: string): string | undefined {
    try { return existsSync(path) ? readFileSync(path, 'utf8').trim() || undefined : undefined; } catch { return undefined; }
  }
  private write(path: string, value: string): void {
    try {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, value);
    } catch (e) { this.ctx.log.warn('saving analytics failed', errMsg(e)); }
  }
  private remove(path: string): void {
    try { rmSync(path, { force: true }); } catch (e) { this.ctx.log.warn('removing analytics failed', errMsg(e)); }
  }

  private readonly storage = {
    get: (key: AnalyticsKey) => this.read(this.file(key)),
    set: (key: AnalyticsKey, value: string) => this.write(this.file(key), value),
    remove: (key: AnalyticsKey) => this.remove(this.file(key)),
  };

  start(): void {
    const cfg = this.cfg;
    if (!cfg?.clientId) return;
    const dataDir = this.ctx.paths.dataDir;
    const versionFile = join(dataDir, VERSION_FILE);
    const last = this.read(versionFile);
    const old = OLD_FILES.filter((f) => existsSync(join(dataDir, f)));
    // an install that ran before isn't a new one
    if ((last || old.length) && !this.storage.get('opened')) this.storage.set('opened', '1');
    for (const f of old) this.remove(join(dataDir, f));
    const version = this.ctx.deps.version;
    this.client = new AnalyticsClient({
      clientId: cfg.clientId,
      app: this.app,
      storage: this.storage,
      fetch: (url, init) => (this.ctx.deps.fetch ?? fetch)(url, init),
      log: (m, e) => this.ctx.log.debug(m, errMsg(e)),
    });
    // a cloud computer isn't an install of the app
    this.client.start(this.app === 'cloud' ? undefined : { platform: nodePlatform(process.platform), version });
    // a person's own server is theirs from the claim
    const owner = this.ctx.deps.cloud?.server?.ownerId;
    if (owner) this.client.identify(owner);
    if (last && last !== version) this.client.track('update_installed', { version });
    if (last !== version) this.write(versionFile, version);

    this.offs.push(this.ctx.s.chat.onTurnCompleted((e) => this.turnEnded(e)));
    this.offs.push(this.ctx.bus.on((e) => {
      if (e.event === 'cloudAccount.updated') this.account(e.payload as CloudAccountView);
      else if (e.event === 'workflow.run') this.workflowRun(e.payload as WorkflowRun);
    }));
    const onError = (e: unknown) => this.client?.captureException(e);
    const onRejection = (e: unknown) => { this.ctx.log.warn('unhandled rejection', errMsg(e)); this.client?.captureException(e); };
    process.on('uncaughtExceptionMonitor', onError);
    process.on('unhandledRejection', onRejection);
    this.offs.push(() => { process.off('uncaughtExceptionMonitor', onError); process.off('unhandledRejection', onRejection); });
  }

  /** a feature used here: `feature_used` once a feature, account and day */
  featureUsed(feature: AnalyticsFeature): void { this.client?.featureUsed(feature); }

  /** an event the window sends (the renderer's `track`): the person's own events only, checked against the catalog */
  trackFromWindow(event: string, props: Record<string, unknown> | undefined): void {
    if (!WINDOW_EVENTS.has(event) || !cleanEvent(event, props)) return;
    this.client?.track(event as 'bot_created', props as never);
  }

  /** a feature the window used */
  featureFromWindow(feature: string): void {
    if ((ANALYTICS_FEATURES as readonly string[]).includes(feature)) this.featureUsed(feature as AnalyticsFeature);
  }

  /** profile traits (the onboarding's "Where did you hear about Luotsi?"), kept until the person signs in */
  setTraits(traits: ProfileTraits | Record<string, unknown>): void {
    const clean = cleanProfileTraits(traits as Record<string, unknown>);
    if (!this.client || !Object.keys(clean).length) return;
    if (this.client.profileId) this.client.setTraits(clean);
    else this.write(this.file(TRAITS_FILE), JSON.stringify(clean));
  }

  /** an error the window caught (name, message, stack), scrubbed like main's own */
  windowError(e: { name?: string; message?: string; stack?: string }): void {
    const err = new Error(String(e.message ?? ''));
    if (e.name) err.name = String(e.name);
    err.stack = typeof e.stack === 'string' ? e.stack : '';
    this.client?.captureException(err);
  }

  captureException(e: unknown): void { this.client?.captureException(e); }

  /** a call from a device: a phone's message is the `phone` feature */
  fromDevice(deviceId: string): void {
    const platform = this.ctx.s.devices.get(deviceId)?.platform;
    if (platform === 'ios' || platform === 'android') this.featureUsed('phone');
  }

  /** a bot's turn ended: one finished task, its model's messages and tokens, and the features it used */
  private turnEnded(e: TurnCompleted): void {
    const c = this.client;
    if (!c) return;
    const thread = this.ctx.s.threads.get(e.threadId);
    const agent = analyticsAgent(thread?.providerId);
    const msg = e.message;
    const steps = stepsOf(msg);
    const seconds = Math.max(0, ((msg.updatedAt ?? 0) - (msg.createdAt ?? 0)) / 1000);
    const success = e.status === 'complete';
    c.taskFinished({ agent, usedComputer: steps.computer > 0, success, seconds, steps: steps.tools });
    if (steps.computer) {
      const where = this.app === 'cloud' ? 'cloud' : (nodePlatform(process.platform) as 'mac' | 'windows' | 'linux');
      c.track('computer_use_task', { where, steps: steps.computer, seconds, success });
      c.featureUsed('computer_use');
    }
    c.countUsage({ model: thread?.modelId || 'default', agent, messages: 1, inputTokens: e.usage?.inputTokens, outputTokens: e.usage?.outputTokens });
    const feature = VIA_FEATURE[e.via];
    if (feature) c.featureUsed(feature);
    if (this.app === 'cloud') c.featureUsed('cloud_computer');
  }

  private workflowRun(r: WorkflowRun): void {
    if (!this.client || r.dryRun || !FINISHED_RUN.has(r.status) || this.runsSeen.has(r.id)) return;
    this.runsSeen.add(r.id);
    if (this.runsSeen.size > 500) this.runsSeen.delete(this.runsSeen.values().next().value!);
    this.client.track('workflow_run', { trigger: WORKFLOW_TRIGGER[r.trigger], success: r.status === 'done' });
    this.client.featureUsed('workflows');
  }

  /** the signed-in Luotsi account: the profile from here on, and the account paying for it the group */
  private account(view: CloudAccountView): void {
    const c = this.client;
    if (!c) return;
    const acct = view.signedIn ? view.account : undefined;
    if (acct?.id) {
      let traits: ProfileTraits | undefined;
      const kept = this.read(this.file(TRAITS_FILE));
      if (kept) {
        try { traits = JSON.parse(kept) as ProfileTraits; } catch { /* unreadable: dropped */ }
        this.remove(this.file(TRAITS_FILE));
      }
      c.identify(acct.id, { group: view.teams?.[0]?.team.id ?? acct.id, ...(traits ? { traits } : {}) });
    } else if (!view.signedIn && c.profileId) {
      c.signOut();
    }
  }

  flush(): Promise<void> { return this.client?.flush() ?? Promise.resolve(); }

  /** On quit: the last events, but never holding the quit up for more than 2s. */
  async stop(): Promise<void> {
    for (const off of this.offs.splice(0)) off();
    await this.client?.stop(2000);
  }
}
