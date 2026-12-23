/**
 * A person's own AI plans on AppuBot's cloud computers: their ChatGPT, Claude, GitHub Copilot or Grok plan, signed in
 * once from any app, then used by that maker's own agent (Codex, Claude Code, Copilot CLI, Grok) on the computer a
 * task runs on. The login is kept encrypted on the backend and handed to one task at a time.
 *
 * - `device` plans show a link and a one-time code: the person opens the link on any device, signs in with the maker
 *   and enters the code. The app polls `signInGet` until it ends.
 * - `paste` plans take a token the maker's own CLI printed on the person's computer (`claude setup-token`).
 *
 * A connection the maker stops accepting (signed out, revoked, the plan ended) turns `reconnect`: the person signs in
 * again from the same row. Off until launch: every route answers 404 while the backend's switch is off.
 */
import { z } from 'zod';

export const PLANS_API_PREFIX = '/v1/plans';

export const PlanId = z.enum(['chatgpt', 'claude', 'copilot', 'grok']);
export type PlanId = z.infer<typeof PlanId>;

/** how a plan signs in: a link and a code (`device`), or a token pasted from the maker's CLI (`paste`) */
export const PlanSignInKind = z.enum(['device', 'paste']);
export type PlanSignInKind = z.infer<typeof PlanSignInKind>;

/** `reconnect`: the maker stopped taking the login; tasks can't use it until the person signs in again */
export const PlanConnectionState = z.enum(['connected', 'reconnect']);
export type PlanConnectionState = z.infer<typeof PlanConnectionState>;

export const PlanConnectionSchema = z.object({
  plan: PlanId,
  state: PlanConnectionState,
  /** the maker's account, masked (`s***@example.com`, `@octocat`), when the login says */
  account: z.string().max(200).nullable(),
  /** the plan's tier when the login says (`ChatGPT Plus`) */
  tier: z.string().max(80).nullable(),
  connectedAt: z.number().int(),
  lastUsedAt: z.number().int().nullable(),
});
export type PlanConnection = z.infer<typeof PlanConnectionSchema>;

/** `starting` → `waiting` (the person acts on `url` and `code`) → `done`, `failed`, `expired` or `cancelled` */
export const PlanSignInState = z.enum(['starting', 'waiting', 'done', 'failed', 'expired', 'cancelled']);
export type PlanSignInState = z.infer<typeof PlanSignInState>;
export const PLAN_SIGN_IN_ENDED: readonly PlanSignInState[] = ['done', 'failed', 'expired', 'cancelled'];

export const PlanSignInSchema = z.object({
  id: z.string().min(1).max(64),
  plan: PlanId,
  state: PlanSignInState,
  /** the maker's page to open, on any device */
  url: z.string().max(2000).nullable(),
  /** the one-time code to enter there */
  code: z.string().max(64).nullable(),
  /** when the code stops working */
  expiresAt: z.number().int().nullable(),
  /** why it failed, in one short line */
  message: z.string().max(300).nullable(),
  startedAt: z.number().int(),
});
export type PlanSignIn = z.infer<typeof PlanSignInSchema>;

export const PlanOptionSchema = z.object({
  plan: PlanId,
  signIn: PlanSignInKind,
  /** false while the backend has this plan switched off for new sign-ins and tasks */
  available: z.boolean(),
  connection: PlanConnectionSchema.nullable(),
});
export type PlanOption = z.infer<typeof PlanOptionSchema>;

/** `GET /v1/plans` */
export const PlansViewSchema = z.object({
  plans: z.array(PlanOptionSchema),
  /** the account's sign-in in progress, if any (one at a time) */
  signIn: PlanSignInSchema.nullable(),
});
export type PlansView = z.infer<typeof PlansViewSchema>;

/** `POST /v1/plans/:plan/sign-in`: `token` for a `paste` plan, nothing for a `device` one */
export const PlanSignInStartSchema = z.object({ token: z.string().trim().min(1).max(4000).optional() });
export type PlanSignInStart = z.infer<typeof PlanSignInStartSchema>;

/** what `POST /v1/plans/:plan/sign-in` answers: the sign-in (`device`), or the stored connection (`paste`) */
export const PlanSignInStartedSchema = z.object({ signIn: PlanSignInSchema.nullable(), connection: PlanConnectionSchema.nullable() });
export type PlanSignInStarted = z.infer<typeof PlanSignInStartedSchema>;

/** routes under `PLANS_API_PREFIX`, all signed in */
export const PLANS_ROUTES = {
  /** `PlansViewSchema` */
  list: { method: 'GET', path: '' },
  /** `PlanSignInStartSchema` in, `PlanSignInStartedSchema` out */
  signInStart: { method: 'POST', path: '/:plan/sign-in' },
  /** `PlanSignInSchema` (asking also moves a waiting sign-in on) */
  signInGet: { method: 'GET', path: '/sign-in/:id' },
  /** `PlanSignInSchema` */
  signInCancel: { method: 'POST', path: '/sign-in/:id/cancel' },
  /** the login is deleted; `{ ok: true }` */
  disconnect: { method: 'POST', path: '/:plan/disconnect' },
} as const;
