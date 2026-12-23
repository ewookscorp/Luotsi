/**
 * The one list of usage analytics every AppuBot app sends to Databuddy (the site, the web app, desktop, the phone,
 * cloud computers and the backend), so the same name means the same thing everywhere and no app can send anything
 * else. Each event names the properties it may carry and what kind of value each is; `cleanEvent` drops anything
 * outside that, so a message, a name, an email, a file name or a URL a bot visits can never ride along. The one
 * exception is the backend's `email` trait on a signed-up account's profile (`SERVER_PROFILE_TRAITS`); no app sends it.
 *
 * Kinds: a fixed list of words, `bool`, `count` (a whole number from 0), `seconds`, `usd`, `version` (1.2.3 or a
 * date version), `slug` (a short lower-case id from our own catalogues: an app, a plan), `model` (an AI model's id),
 * `domain` (a referrer's site, host only), `path` (a public page path on the site), `tag` (a short UTM value) and
 * `email` (an email address: the backend's profile `email` trait only, never an event's property).
 *
 * Who sends what, so nothing is counted twice: the site its own visitors' clicks; the apps what the person does and
 * what their bots do on that device (with the daily rollups `usage_daily` and `feature_used`); the backend alone
 * everything about money (`provider` on each), from the payment providers' signed webhooks.
 */

export type PropKind = 'bool' | 'count' | 'seconds' | 'usd' | 'version' | 'slug' | 'model' | 'domain' | 'path' | 'tag' | 'email' | readonly string[];

/** where an event comes from (Databuddy's `source` on every event) */
export const ANALYTICS_APPS = ['desktop', 'phone', 'site', 'web', 'backend', 'cloud'] as const;
export type AnalyticsApp = (typeof ANALYTICS_APPS)[number];

export const ANALYTICS_PLATFORMS = ['mac', 'windows', 'linux', 'ios', 'android', 'web', 'server'] as const;
export type AnalyticsPlatform = (typeof ANALYTICS_PLATFORMS)[number];

/** the AIs a bot can run on, as analytics names them (anything else is `other`) */
export const ANALYTICS_AGENTS = [
  'claude-code', 'codex', 'gemini', 'cursor', 'grok', 'copilot', 'opencode', 'qwen', 'kimi', 'goose', 'amp', 'antigravity',
  'included-claude', 'other',
] as const;
export type AnalyticsAgent = (typeof ANALYTICS_AGENTS)[number];

/** what `feature_used` counts: once a feature, an account and a UTC day */
export const ANALYTICS_FEATURES = [
  'voice_note', 'live_voice', 'read_aloud', 'computer_use', 'workflows', 'routines', 'channels', 'import',
  'cloud_computer', 'phone', 'marketplace', 'apps', 'groups', 'teach', 'memory', 'library', 'planning', 'dashboard',
  'search', 'browser',
] as const;
export type AnalyticsFeature = (typeof ANALYTICS_FEATURES)[number];

export const CHANNELS = ['telegram', 'slack', 'discord', 'whatsapp', 'imessage', 'other'] as const;
export const DOWNLOAD_PLATFORMS = ['mac', 'windows', 'linux', 'ios', 'android', 'other'] as const;
export const CHECKOUT_SOURCES = ['site', 'app', 'code_link'] as const;
export const PLAN_INTERVALS = ['month', 'year'] as const;
export const SIGN_UP_METHODS = ['email', 'google', 'apple', 'github', 'other'] as const;
export const BOT_FROM = ['template', 'blank', 'import'] as const;
export const COMPUTER_WHERE = ['mac', 'windows', 'linux', 'cloud'] as const;
export const WORKFLOW_TRIGGERS = ['schedule', 'manual', 'event'] as const;
/** the payment provider a money event came from: Kelviq takes new subscriptions, Dodo keeps the existing ones */
export const PAYMENT_PROVIDERS = ['kelviq', 'dodo'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export const CANCEL_REASONS = [
  'too_expensive', 'missing_features', 'switched_service', 'unused', 'customer_service', 'too_complex', 'low_quality', 'other', 'none',
] as const;
export const HEARD_FROM = ['x', 'youtube', 'github', 'friend', 'search', 'reddit', 'product_hunt', 'ai_chat', 'other'] as const;

/**
 * Every event, its properties and their kinds, in the plan's order: acquisition (site), activation and engagement
 * (apps), revenue (backend only) and health. A property is always optional: an app sends what it knows.
 */
export const ANALYTICS_EVENTS = {
  // acquisition (site)
  download_clicked: { platform: DOWNLOAD_PLATFORMS },
  checkout_started: { plan: 'slug', interval: PLAN_INTERVALS, source: CHECKOUT_SOURCES },
  code_link_opened: { valid: 'bool' },

  // activation (apps)
  app_first_open: { platform: ANALYTICS_PLATFORMS, version: 'version' },
  signed_up: { method: SIGN_UP_METHODS },
  onboarding_completed: { agent: ANALYTICS_AGENTS, skipped_steps: 'count' },
  bot_created: { from: BOT_FROM },
  first_task_done: { agent: ANALYTICS_AGENTS, used_computer: 'bool', seconds: 'seconds' },

  // engagement and value (apps)
  task_finished: { agent: ANALYTICS_AGENTS, used_computer: 'bool', success: 'bool', seconds: 'seconds', steps: 'count' },
  usage_daily: { model: 'model', agent: ANALYTICS_AGENTS, messages: 'count', input_tokens: 'count', output_tokens: 'count' },
  feature_used: { feature: ANALYTICS_FEATURES },
  computer_use_task: { where: COMPUTER_WHERE, steps: 'count', model_turns: 'count', seconds: 'seconds', success: 'bool' },
  workflow_run: { trigger: WORKFLOW_TRIGGERS, success: 'bool' },
  channel_connected: { channel: CHANNELS },
  app_connected: { app: 'slug' },

  // revenue (the backend only, from the payment provider's signed webhook)
  trial_started: { plan: 'slug', interval: PLAN_INTERVALS, provider: PAYMENT_PROVIDERS },
  subscription_active: { plan: 'slug', interval: PLAN_INTERVALS, mrr: 'usd', provider: PAYMENT_PROVIDERS },
  plan_changed: { from: 'slug', to: 'slug', provider: PAYMENT_PROVIDERS },
  cancel_requested: { plan: 'slug', reason: CANCEL_REASONS, has_comment: 'bool', provider: PAYMENT_PROVIDERS },
  subscription_ended: { plan: 'slug', months_paid: 'count', provider: PAYMENT_PROVIDERS },
  payment_failed: { plan: 'slug', provider: PAYMENT_PROVIDERS },

  // health
  update_installed: { version: 'version' },
} as const satisfies Record<string, Record<string, PropKind>>;

export type AnalyticsEvent = keyof typeof ANALYTICS_EVENTS;

/** the money events: only the backend sends them (`MONEY_EVENTS` from an app is a bug) */
export const MONEY_EVENTS = ['trial_started', 'subscription_active', 'plan_changed', 'cancel_requested', 'subscription_ended', 'payment_failed'] as const satisfies readonly AnalyticsEvent[];
export type MoneyEvent = (typeof MONEY_EVENTS)[number];
export const isMoneyEvent = (event: string): event is MoneyEvent => (MONEY_EVENTS as readonly string[]).includes(event);

type ValueOf<K> = K extends 'bool' ? boolean
  : K extends 'count' | 'seconds' | 'usd' ? number
  : K extends readonly (infer W)[] ? W
  : string;

/** the properties `event` may carry, every one optional */
export type EventProps<E extends AnalyticsEvent> = { -readonly [P in keyof (typeof ANALYTICS_EVENTS)[E]]?: ValueOf<(typeof ANALYTICS_EVENTS)[E][P]> };

/**
 * What a profile (one person: their account id) keeps from the apps, never a name or an email: where they first came
 * from, set once by the backend from the checkout's or sign-in's first touch, and the onboarding's "Where did you hear
 * about AppuBot?". The apps clean their traits with `cleanProfileTraits`, so an `email` from an app is dropped.
 */
export const PROFILE_TRAITS = {
  heard_from: HEARD_FROM,
  first_ref_domain: 'domain',
  first_utm_source: 'tag',
  first_utm_medium: 'tag',
  first_utm_campaign: 'tag',
  first_landing_path: 'path',
} as const satisfies Record<string, PropKind>;
export type ProfileTraits = { -readonly [P in keyof typeof PROFILE_TRAITS]?: ValueOf<(typeof PROFILE_TRAITS)[P]> };

/**
 * The profile's traits as the backend sends them, with its API key: the app traits plus the signed-up account's
 * `email` (Databuddy shows it under the profile's name), which only the backend knows and sets.
 */
export const SERVER_PROFILE_TRAITS = { ...PROFILE_TRAITS, email: 'email' } as const satisfies Record<string, PropKind>;
export type ServerProfileTraits = { -readonly [P in keyof typeof SERVER_PROFILE_TRAITS]?: ValueOf<(typeof SERVER_PROFILE_TRAITS)[P]> };

/**
 * What the account group (type `account`, key: the paying account's id) carries. Only the backend sets these, with
 * the API key: Databuddy refuses `billing_*` from a Client ID.
 */
export const ACCOUNT_GROUP = 'account';
export const ACCOUNT_TRAITS = {
  billing_plan: 'slug',
  billing_status: ['trialing', 'active', 'past_due', 'canceling', 'canceled'],
  billing_mrr: 'usd',
  billing_currency: ['USD'],
  billing_interval: PLAN_INTERVALS,
  billing_provider: PAYMENT_PROVIDERS,
} as const satisfies Record<string, PropKind>;
export type AccountTraits = { -readonly [P in keyof typeof ACCOUNT_TRAITS]?: ValueOf<(typeof ACCOUNT_TRAITS)[P]> | null };

export const isAnalyticsEvent = (name: string): name is AnalyticsEvent => Object.prototype.hasOwnProperty.call(ANALYTICS_EVENTS, name);

const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODEL = /^[a-z0-9][a-z0-9._:/@[\]-]{0,79}$/;
const VERSION = /^\d{1,4}(\.\d{1,4}){1,3}([-+][0-9a-z.]{1,20})?$/i;
const DOMAIN = /^(?=.{1,100}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const PATH = /^\/[a-z0-9/_.-]{0,100}$/;
const TAG = /^[\w .:+-]{1,60}$/;
const EMAIL = /@/;
const EMAIL_ADDRESS = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

/** `value` as `kind` allows it, else undefined */
export function cleanValue(kind: PropKind, value: unknown): string | number | boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(kind)) return typeof value === 'string' && kind.includes(value) ? value : undefined;
  switch (kind) {
    case 'bool': return typeof value === 'boolean' ? value : undefined;
    case 'count': return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
    case 'seconds':
    case 'usd': return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : undefined;
    case 'version': return typeof value === 'string' && VERSION.test(value) ? value : undefined;
    case 'slug': return typeof value === 'string' && SLUG.test(value) ? value : undefined;
    case 'model': {
      if (typeof value !== 'string') return undefined;
      const model = value.trim().toLowerCase();
      return MODEL.test(model) && !EMAIL.test(model) ? model : undefined;
    }
    case 'domain': {
      if (typeof value !== 'string') return undefined;
      const host = value.toLowerCase().replace(/^www\./, '');
      return DOMAIN.test(host) ? host : undefined;
    }
    case 'path': {
      if (typeof value !== 'string') return undefined;
      const path = value.split(/[?#]/)[0]!.toLowerCase();
      return PATH.test(path) ? path : undefined;
    }
    case 'tag': return typeof value === 'string' && TAG.test(value) && !EMAIL.test(value) ? value : undefined;
    case 'email': {
      if (typeof value !== 'string') return undefined;
      const email = value.trim().toLowerCase();
      return email.length <= 254 && EMAIL_ADDRESS.test(email) ? email : undefined;
    }
  }
  return undefined;
}

function cleanWith(shape: Record<string, PropKind>, props: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!props) return out;
  for (const [key, value] of Object.entries(props)) {
    const kind = shape[key];
    if (!kind) continue;
    const clean = cleanValue(kind, value);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

/** `props` with only what `event` allows, each value checked; null for an event outside the catalog */
export function cleanEvent(event: string, props?: Record<string, unknown>): Record<string, string | number | boolean> | null {
  if (!isAnalyticsEvent(event)) return null;
  return cleanWith(ANALYTICS_EVENTS[event], props);
}

export const cleanProfileTraits = (traits?: Record<string, unknown>) => cleanWith(PROFILE_TRAITS, traits);

/** the profile's traits as the backend sends them (`SERVER_PROFILE_TRAITS`): never call it from an app */
export const cleanServerProfileTraits = (traits?: Record<string, unknown>) => cleanWith(SERVER_PROFILE_TRAITS, traits);

/** account traits as the backend sends them; `null` clears one */
export function cleanAccountTraits(traits?: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = cleanWith(ACCOUNT_TRAITS, traits);
  for (const [key, value] of Object.entries(traits ?? {})) if (value === null && key in ACCOUNT_TRAITS) out[key] = null;
  return out;
}

/** an agent's provider id (a profile like `claude-code@work` counts as its built-in) as analytics names it */
export function analyticsAgent(providerId: string | undefined): AnalyticsAgent {
  if (!providerId) return 'other';
  const base = providerId.split('@')[0]!.replace(/-acp$/, '');
  if (base === 'gemini-cli') return 'gemini';
  return (ANALYTICS_AGENTS as readonly string[]).includes(base) ? (base as AnalyticsAgent) : 'other';
}

/** the platform of a Node `process.platform` */
export function nodePlatform(platform: string): AnalyticsPlatform {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux';
}

/** the UTC day of `ms`, as `YYYY-MM-DD` (the rollups' day) */
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
