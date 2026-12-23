import { describe, expect, it } from 'vitest';
import { PLANS_ROUTES, PlanSignInSchema, PlansViewSchema } from './planSignIn';

describe('plan sign-ins', () => {
  it('reads a list with a sign-in waiting on its code', () => {
    const view = PlansViewSchema.parse({
      plans: [
        { plan: 'chatgpt', signIn: 'device', available: true, connection: { plan: 'chatgpt', state: 'connected', account: 's***@example.com', tier: 'ChatGPT Plus', connectedAt: 1, lastUsedAt: null } },
        { plan: 'claude', signIn: 'paste', available: false, connection: null },
      ],
      signIn: { id: 'psi_1', plan: 'grok', state: 'waiting', url: 'https://accounts.x.ai/device', code: 'ABCD-1234', expiresAt: 2, message: null, startedAt: 1 },
    });
    expect(view.plans[0]!.connection?.state).toBe('connected');
    expect(view.signIn?.code).toBe('ABCD-1234');
  });

  it('refuses a plan it does not know', () => {
    expect(PlanSignInSchema.safeParse({ id: 'x', plan: 'gemini', state: 'waiting', url: null, code: null, expiresAt: null, message: null, startedAt: 1 }).success).toBe(false);
  });

  it('lists every route under the prefix once', () => {
    const keys = Object.values(PLANS_ROUTES).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
