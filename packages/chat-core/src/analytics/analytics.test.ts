import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TRAITS, ANALYTICS_EVENTS, AnalyticsClient, MONEY_EVENTS, PROFILE_TRAITS, SERVER_PROFILE_TRAITS, type AnalyticsKey,
  type AnalyticsStorage, type TrackItem, analyticsAgent, cleanAccountTraits, cleanEvent, cleanProfileTraits, cleanServerProfileTraits,
  cleanValue, errorReport, firstTouch, firstTouchFromMetadata, firstTouchMetadata, scrubFilename, scrubMessage, visitIdsFromMetadata,
  visitIdsMetadata, webAnalyticsKey,
} from './index';

const memory = (): AnalyticsStorage & { data: Map<AnalyticsKey, string> } => {
  const data = new Map<AnalyticsKey, string>();
  return { data, get: (k) => data.get(k), set: (k, v) => { data.set(k, v); }, remove: (k) => { data.delete(k); } };
};

interface Sent { url: string; body: unknown }

function rig(opts: { clientId?: string | undefined; storage?: ReturnType<typeof memory>; now?: number } = {}) {
  const storage = opts.storage ?? memory();
  const sent: Sent[] = [];
  let now = opts.now ?? Date.parse('2026-12-16T10:00:00Z');
  let n = 0;
  const client = new AnalyticsClient({
    clientId: 'clientId' in opts ? opts.clientId : 'cid_test',
    apiUrl: 'https://basket.test',
    app: 'desktop',
    storage,
    fetch: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; },
    newId: () => `id-${++n}`,
    now: () => now,
    flushAt: 1000,
  });
  const events = () => sent.filter((s) => s.url.includes('/track?')).flatMap((s) => s.body as TrackItem[]);
  return { client, storage, sent, events, tick: (ms: number) => { now += ms; }, at: (iso: string) => { now = Date.parse(iso); } };
}

/** the only properties an event may carry: its own, and the account group Databuddy links it to */
function assertOnlyCatalog(batch: TrackItem[]) {
  for (const item of batch) {
    const allowed = new Set([...Object.keys(ANALYTICS_EVENTS[item.name as keyof typeof ANALYTICS_EVENTS] ?? {}), 'group_account']);
    for (const key of Object.keys(item.properties)) expect(allowed, `${item.name}.${key}`).toContain(key);
  }
}

describe('the event catalog', () => {
  it('is the plan\'s 22 events, in snake_case, with no free-text property', () => {
    expect(Object.keys(ANALYTICS_EVENTS)).toEqual([
      'download_clicked', 'checkout_started', 'code_link_opened',
      'app_first_open', 'signed_up', 'onboarding_completed', 'bot_created', 'first_task_done',
      'task_finished', 'usage_daily', 'feature_used', 'computer_use_task', 'workflow_run', 'channel_connected', 'app_connected',
      'trial_started', 'subscription_active', 'plan_changed', 'cancel_requested', 'subscription_ended', 'payment_failed',
      'update_installed',
    ]);
    for (const [event, props] of Object.entries(ANALYTICS_EVENTS)) {
      expect(event).toMatch(/^[a-z][a-z_]*$/);
      for (const [key, kind] of Object.entries(props)) {
        expect(key).toMatch(/^[a-z][a-z_]*$/);
        expect(['bool', 'count', 'seconds', 'usd', 'version', 'slug', 'model', 'domain', 'path', 'tag'].includes(kind as string) || Array.isArray(kind), `${event}.${key}`).toBe(true);
      }
    }
  });

  it('has each event\'s properties exactly as planned', () => {
    const keys = (e: keyof typeof ANALYTICS_EVENTS) => Object.keys(ANALYTICS_EVENTS[e]).sort();
    expect(keys('usage_daily')).toEqual(['agent', 'input_tokens', 'messages', 'model', 'output_tokens']);
    expect(keys('feature_used')).toEqual(['feature']);
    expect(keys('task_finished')).toEqual(['agent', 'seconds', 'steps', 'success', 'used_computer']);
    expect(keys('checkout_started')).toEqual(['interval', 'plan', 'source']);
    for (const e of MONEY_EVENTS) expect(Object.keys(ANALYTICS_EVENTS[e]), e).toContain('provider');
    expect(keys('subscription_active')).toEqual(['interval', 'mrr', 'plan', 'provider']);
    expect(keys('cancel_requested')).toEqual(['has_comment', 'plan', 'provider', 'reason']);
  });

  it('has none of the retired PostHog events', () => {
    for (const e of ['app_active', 'message_sent', 'turn_finished', 'feature_opened', 'voice_used', 'agent_connected', 'app_installed', '$pageview']) {
      expect(ANALYTICS_EVENTS).not.toHaveProperty(e);
    }
  });

  it('drops events outside the catalog and properties an event does not name', () => {
    expect(cleanEvent('message_sent', { a: 1 })).toBeNull();
    expect(cleanEvent('feature_used', { feature: 'workflows', text: 'hello there' })).toEqual({ feature: 'workflows' });
  });

  it('checks every value against its kind', () => {
    expect(cleanEvent('feature_used', { feature: 'carrier_pigeon' })).toEqual({});
    expect(cleanEvent('app_connected', { app: 'Gmail Inbox for sarthak@x.com' })).toEqual({});
    expect(cleanEvent('app_connected', { app: 'gmail' })).toEqual({ app: 'gmail' });
    expect(cleanEvent('update_installed', { version: '/Users/me/AppuBot' })).toEqual({});
    expect(cleanEvent('task_finished', { seconds: 12.3456, steps: -1, success: 'yes' })).toEqual({ seconds: 12.35 });
    expect(cleanEvent('usage_daily', { model: 'Claude-Opus-4-5[1m]', messages: 3 })).toEqual({ model: 'claude-opus-4-5[1m]', messages: 3 });
    expect(cleanEvent('usage_daily', { model: 'my model has spaces' })).toEqual({});
    expect(cleanEvent('subscription_active', { plan: 'pro', interval: 'year', mrr: 16.666, provider: 'dodo' })).toEqual({ plan: 'pro', interval: 'year', mrr: 16.67, provider: 'dodo' });
    expect(cleanEvent('trial_started', { provider: 'stripe' })).toEqual({});
  });

  it('keeps only the account traits the backend may set', () => {
    expect(cleanAccountTraits({ billing_plan: 'pro', billing_status: 'active', billing_mrr: 17, billing_currency: 'USD', email: 'a@b.co', billing_customer: null }))
      .toEqual({ billing_plan: 'pro', billing_status: 'active', billing_mrr: 17, billing_currency: 'USD' });
    expect(cleanAccountTraits({ billing_mrr: null })).toEqual({ billing_mrr: null });
    expect(Object.keys(ACCOUNT_TRAITS).every((k) => k.startsWith('billing_'))).toBe(true);
  });

  it('lets only the backend\'s profile traits carry an email, and only as an email', () => {
    const kinds = (shape: Record<string, unknown>) => Object.entries(shape).filter(([, kind]) => kind === 'email').map(([key]) => key);
    for (const [event, props] of Object.entries(ANALYTICS_EVENTS)) expect(kinds(props), event).toEqual([]);
    expect(kinds(PROFILE_TRAITS)).toEqual([]);
    expect(kinds(ACCOUNT_TRAITS)).toEqual([]);
    expect(kinds(SERVER_PROFILE_TRAITS)).toEqual(['email']);
    expect(cleanProfileTraits({ heard_from: 'friend', email: 'ann@example.com' })).toEqual({ heard_from: 'friend' });
    expect(cleanServerProfileTraits({ heard_from: 'friend', email: '  Ann.Lee+bots@Example.co.UK ', name: 'Ann' }))
      .toEqual({ heard_from: 'friend', email: 'ann.lee+bots@example.co.uk' });
    const tooLong = ['a'.repeat(65) + '@example.com', 'ann@' + 'd'.repeat(250) + '.com'];
    for (const bad of ['ann', 'ann@', '@example.com', 'ann@localhost', 'ann lee@example.com', 'a@b@example.com', 'ann@example..com', ...tooLong, 42, null]) {
      expect(cleanServerProfileTraits({ email: bad }), String(bad)).toEqual({});
    }
    expect(cleanServerProfileTraits({ first_utm_source: 'ann@example.com', first_ref_domain: 'ann@example.com' })).toEqual({});
    expect(cleanValue('tag', 'ann@example.com')).toBeUndefined();
  });

  it('names agents by their built-in, profiles included, else other', () => {
    expect(analyticsAgent('claude-code@work')).toBe('claude-code');
    expect(analyticsAgent('gemini-cli')).toBe('gemini');
    expect(analyticsAgent('my-own-agent')).toBe('other');
    expect(analyticsAgent(undefined)).toBe('other');
  });
});

describe('the client', () => {
  it('sends catalog events to Databuddy with the Client ID, the install id and the app as source', async () => {
    const { client, sent, events, storage } = rig();
    client.start({ platform: 'mac', version: '2026.1216.1' });
    client.track('bot_created', { from: 'template' });
    await client.flush();
    expect(sent[0]!.url).toBe('https://basket.test/track?website_id=cid_test');
    const [opened, created] = events();
    expect(opened).toMatchObject({ name: 'app_first_open', anonymousId: 'id-1', websiteId: 'cid_test', source: 'desktop', properties: { platform: 'mac', version: '2026.1216.1' } });
    expect(opened!.profileId).toBeUndefined();
    expect(created).toMatchObject({ name: 'bot_created', properties: { from: 'template' } });
    expect(storage.data.get('id')).toBe('id-1');
    await client.stop(0);
  });

  it('sends app_first_open once per install', async () => {
    const storage = memory();
    const first = rig({ storage });
    first.client.start({ platform: 'linux', version: '1.0.0' });
    await first.client.stop(0);
    const again = rig({ storage });
    again.client.start({ platform: 'linux', version: '1.0.1' });
    await again.client.flush();
    expect(first.events().map((e) => e.name)).toEqual(['app_first_open']);
    expect(again.events()).toEqual([]);
    await again.client.stop(0);
  });

  it('sends nothing and keeps nothing without a Client ID', async () => {
    const { client, sent, storage } = rig({ clientId: undefined });
    client.start({ platform: 'mac', version: '1.0.0' });
    client.track('feature_used', { feature: 'workflows' });
    client.featureUsed('workflows');
    client.countUsage({ model: 'gpt-5', agent: 'codex', messages: 1 });
    client.captureException(new Error('boom'));
    await client.flush();
    expect(sent).toEqual([]);
    expect(storage.data.size).toBe(0);
  });

  it('never sends a money event from an app', async () => {
    const { client, events } = rig();
    client.track('subscription_active', { plan: 'pro', mrr: 17, provider: 'dodo' });
    client.track('trial_started', { plan: 'pro' });
    await client.flush();
    expect(events()).toEqual([]);
  });

  it('makes the account the profile on sign-in, with its paying account as the group', async () => {
    const { client, sent, events } = rig();
    const anon = client.anonymousId;
    client.track('bot_created', { from: 'blank' });
    client.identify('acc_1', { traits: { heard_from: 'youtube' } });
    client.identify('acc_1');
    client.track('channel_connected', { channel: 'telegram' });
    client.identify('acc_2', { group: 'acc_team' });
    client.track('app_connected', { app: 'gmail' });
    client.signOut();
    client.track('bot_created', { from: 'import' });
    await client.flush();
    const identifies = sent.filter((s) => s.url.includes('/identify?'));
    expect(identifies.map((s) => s.url)).toEqual(['https://basket.test/identify?client_id=cid_test', 'https://basket.test/identify?client_id=cid_test']);
    expect(identifies[0]!.body).toMatchObject({ profileId: 'acc_1', anonymousId: anon, traits: { heard_from: 'youtube' } });
    const second = (identifies[1]!.body as { anonymousId: string }).anonymousId;
    expect(identifies[1]!.body).toMatchObject({ profileId: 'acc_2' });
    const all = events();
    const third = all[3]!.anonymousId;
    expect(new Set([anon, second, third]).size).toBe(3);
    expect(all.map((e) => [e.name, e.profileId ?? null, e.properties.group_account ?? null, e.anonymousId])).toEqual([
      ['bot_created', null, null, anon],
      ['channel_connected', 'acc_1', 'acc_1', anon],
      ['app_connected', 'acc_2', 'acc_team', second],
      ['bot_created', null, null, third],
    ]);
  });

  it('keeps the anonymous id through sign-ins of one account and sign-outs with no one signed in', () => {
    const { client } = rig();
    const anon = client.anonymousId;
    client.signOut();
    client.identify('acc_1');
    client.identify('acc_1', { group: 'acc_team' });
    expect(client.anonymousId).toBe(anon);
    client.signOut();
    const next = client.anonymousId;
    expect(next).not.toBe(anon);
    client.signOut();
    expect(client.anonymousId).toBe(next);
    expect(client.profileId).toBeNull();
  });

  it('names the web app\'s localStorage keys, which the site reads for the signed-in account', () => {
    expect(webAnalyticsKey('account')).toBe('appubot:analytics:account');
    expect(webAnalyticsKey('id')).toBe('appubot:analytics:id');
  });

  it('keeps events through a failed send', async () => {
    const storage = memory();
    let fail = true;
    const sent: unknown[] = [];
    const client = new AnalyticsClient({
      clientId: 'c', apiUrl: 'https://b', app: 'phone', storage, flushAt: 1000,
      fetch: async (_u, init) => { if (fail) return { ok: false, status: 503 }; sent.push(JSON.parse(init.body)); return { ok: true, status: 200 }; },
    });
    client.track('feature_used', { feature: 'live_voice' });
    await client.flush();
    expect(client.pending()).toHaveLength(1);
    fail = false;
    await client.flush();
    expect(sent).toHaveLength(1);
    expect(client.pending()).toHaveLength(0);
  });

  it('sends the first open at once, not on the next timer', async () => {
    const { client, events } = rig();
    client.start({ platform: 'android', version: '2026.1220.2' });
    await Promise.resolve();
    await client.flush();
    expect(events().map((e) => e.name)).toEqual(['app_first_open']);
    await client.stop(0);
  });

  describe('with keepQueue', () => {
    type Reply = { ok: boolean; status: number };
    function kept(storage = memory(), reply: () => Promise<Reply> = async () => ({ ok: true, status: 200 })) {
      const sent: TrackItem[][] = [];
      let n = 0;
      const client = new AnalyticsClient({
        clientId: 'cid_test', apiUrl: 'https://basket.test', app: 'phone', storage, keepQueue: true, flushAt: 1000,
        newId: () => `id-${++n}`,
        fetch: async (url, init) => { const r = await reply(); if (r.ok && url.includes('/track?')) sent.push(JSON.parse(init.body) as TrackItem[]); return r; },
      });
      return { client, storage, sent, names: () => sent.flat().map((e) => e.name) };
    }
    const never = () => new Promise<Reply>(() => {});

    it('keeps the first open until Databuddy has it, so a restart before the send still sends it once', async () => {
      const storage = memory();
      const first = kept(storage, never);
      first.client.start({ platform: 'ios', version: '2026.1218.2' });
      expect(storage.data.get('opened')).toBe('1');
      expect(JSON.parse(storage.data.get('queue')!)).toMatchObject([{ name: 'app_first_open', eventId: 'app_first_open:id-1' }]);

      const next = kept(storage);
      next.client.start({ platform: 'ios', version: '2026.1220.1' });
      await next.client.flush();
      expect(next.sent.flat()).toMatchObject([{ name: 'app_first_open', eventId: 'app_first_open:id-1', properties: { version: '2026.1218.2' } }]);
      expect(storage.data.has('queue')).toBe(false);
      await first.client.stop(0);
      await next.client.stop(0);
    });

    it('keeps a failed batch for the next try and the next run, and forgets it once sent', async () => {
      let ok = false;
      const storage = memory();
      const a = kept(storage, async () => (ok ? { ok: true, status: 200 } : { ok: false, status: 503 }));
      a.client.track('bot_created', { from: 'blank' });
      await a.client.flush();
      a.client.track('feature_used', { feature: 'phone' });
      expect(a.sent).toEqual([]);
      expect((JSON.parse(storage.data.get('queue')!) as TrackItem[]).map((e) => e.name)).toEqual(['bot_created', 'feature_used']);

      ok = true;
      const b = kept(storage);
      b.client.track('onboarding_completed', { skipped_steps: 0 });
      b.client.start();
      await b.client.flush();
      expect(b.names()).toEqual(['bot_created', 'feature_used', 'onboarding_completed']);
      expect(storage.data.has('queue')).toBe(false);
      await b.client.stop(0);
    });

    it('keeps the batch on its way while it is sent', async () => {
      let answer: (r: Reply) => void = () => {};
      const storage = memory();
      const { client, sent } = kept(storage, () => new Promise<Reply>((r) => { answer = r; }));
      client.track('bot_created', { from: 'blank' });
      const sending = client.flush();
      client.track('feature_used', { feature: 'phone' });
      expect((JSON.parse(storage.data.get('queue')!) as TrackItem[]).map((e) => e.name)).toEqual(['bot_created', 'feature_used']);
      answer({ ok: true, status: 200 });
      await sending;
      expect(sent.flat().map((e) => e.name)).toEqual(['bot_created']);
      expect((JSON.parse(storage.data.get('queue')!) as TrackItem[]).map((e) => e.name)).toEqual(['feature_used']);
    });

    it('drops what it kept for another Client ID, and anything unreadable', async () => {
      const storage = memory();
      storage.set('queue', JSON.stringify([{ eventId: 'x', name: 'bot_created', websiteId: 'other' }, null, 'junk']));
      const { client, sent } = kept(storage);
      client.start();
      await client.flush();
      expect(sent).toEqual([]);
      expect(storage.data.has('queue')).toBe(false);
      storage.set('queue', '{not json');
      const again = kept(storage);
      again.client.start();
      await again.client.flush();
      expect(again.sent).toEqual([]);
      await client.stop(0);
      await again.client.stop(0);
    });
  });

  it('keeps nothing in storage without keepQueue', async () => {
    const { client, storage } = rig();
    client.track('bot_created', { from: 'blank' });
    await client.flush();
    expect(storage.data.has('queue')).toBe(false);
  });

  it('sends errors to Databuddy\'s error tracking, scrubbed', async () => {
    const { client, sent } = rig();
    const anon = client.anonymousId;
    const err = new TypeError('failed to read /Users/ann/taxes.pdf for ann@x.io');
    err.stack = 'TypeError: failed\n    at send (/Users/ann/app.asar/out/main/index.js:10:5)';
    client.captureException(err);
    await client.flush();
    const errors = sent.filter((s) => s.url === 'https://basket.test/errors?client_id=cid_test');
    expect(errors).toHaveLength(1);
    const [item] = errors[0]!.body as Record<string, unknown>[];
    expect(item).toMatchObject({ errorType: 'TypeError', message: 'failed to read <path> for <email>', websiteId: 'cid_test', anonymousId: anon, filename: 'app.asar/out/main/index.js', lineno: 10 });
    expect(String(item!.stack)).toContain('at send (app.asar/out/main/index.js:10:5)');
    expect(JSON.stringify(item)).not.toMatch(/ann|taxes/);
  });
});

describe('the first finished task', () => {
  it('is sent once per profile, only for a success, beside every task_finished', async () => {
    const { client, events } = rig();
    client.identify('acc_1');
    const t = { agent: 'claude-code' as const, usedComputer: true, success: false, seconds: 40, steps: 6 };
    client.taskFinished(t);
    client.taskFinished({ ...t, success: true });
    client.taskFinished({ ...t, success: true, seconds: 3 });
    await client.flush();
    const all = events();
    expect(all.map((e) => e.name)).toEqual(['task_finished', 'task_finished', 'first_task_done', 'task_finished']);
    expect(all[0]!.properties).toEqual({ agent: 'claude-code', used_computer: true, success: false, seconds: 40, steps: 6, group_account: 'acc_1' });
    expect(all[2]).toMatchObject({ eventId: 'first_task_done:acc_1', properties: { agent: 'claude-code', used_computer: true, seconds: 40 } });
  });
});

describe('the daily rollups', () => {
  it('feature_used goes at most once per feature, account and UTC day', async () => {
    const { client, events, at } = rig();
    client.identify('acc_1');
    client.featureUsed('voice_note');
    client.featureUsed('voice_note');
    client.featureUsed('read_aloud');
    at('2026-12-16T23:59:00Z');
    client.featureUsed('voice_note');
    client.identify('acc_2');
    client.featureUsed('voice_note');
    at('2026-12-17T00:01:00Z');
    client.identify('acc_1');
    client.featureUsed('voice_note');
    client.featureUsed('voice_note');
    await client.flush();
    const sent = events().map((e) => [e.properties.feature, e.profileId, e.eventId]);
    expect(sent).toEqual([
      ['voice_note', 'acc_1', 'feature_used:2026-12-16:acc_1:voice_note'],
      ['read_aloud', 'acc_1', 'feature_used:2026-12-16:acc_1:read_aloud'],
      ['voice_note', 'acc_2', 'feature_used:2026-12-16:acc_2:voice_note'],
      ['voice_note', 'acc_1', 'feature_used:2026-12-17:acc_1:voice_note'],
    ]);
  });

  it('feature_used survives a restart the same day without sending again', async () => {
    const storage = memory();
    const a = rig({ storage });
    a.client.featureUsed('workflows');
    await a.client.stop(0);
    const b = rig({ storage, now: Date.parse('2026-12-16T18:00:00Z') });
    b.client.featureUsed('workflows');
    await b.client.flush();
    expect(a.events()).toHaveLength(1);
    expect(b.events()).toEqual([]);
  });

  it('feature_used ignores a feature outside the catalog', async () => {
    const { client, events } = rig();
    client.featureUsed('not_a_feature' as never);
    await client.flush();
    expect(events()).toEqual([]);
  });

  it('usage_daily adds a day up per model and account, and sends it once after the day ends', async () => {
    const { client, events, at } = rig();
    client.identify('acc_1');
    client.countUsage({ model: 'claude-opus-4-5', agent: 'claude-code', messages: 1, inputTokens: 1000, outputTokens: 200 });
    client.countUsage({ model: 'claude-opus-4-5', agent: 'claude-code', messages: 2, inputTokens: 500, outputTokens: 50 });
    client.countUsage({ model: 'gpt-5', agent: 'codex', messages: 1, inputTokens: 10, outputTokens: 5 });
    client.rollover();
    await client.flush();
    expect(events()).toEqual([]);
    at('2026-12-17T00:00:30Z');
    client.countUsage({ model: 'gpt-5', agent: 'codex', messages: 4 });
    client.rollover();
    client.rollover();
    await client.flush();
    const sent = events();
    expect(sent.map((e) => [e.name, e.profileId, e.properties])).toEqual([
      ['usage_daily', 'acc_1', { model: 'claude-opus-4-5', agent: 'claude-code', messages: 3, input_tokens: 1500, output_tokens: 250, group_account: 'acc_1' }],
      ['usage_daily', 'acc_1', { model: 'gpt-5', agent: 'codex', messages: 1, input_tokens: 10, output_tokens: 5, group_account: 'acc_1' }],
    ]);
    expect(sent[0]!.timestamp).toBe(Date.parse('2026-12-16T23:59:59.999Z'));
    expect(sent[0]!.eventId).toBe('usage_daily:2026-12-16:acc_1:claude-opus-4-5:claude-code:id-1');
    at('2026-12-18T09:00:00Z');
    client.rollover();
    await client.flush();
    expect(events().slice(2).map((e) => [e.properties.model, e.properties.messages, e.timestamp])).toEqual([['gpt-5', 4, Date.parse('2026-12-17T23:59:59.999Z')]]);
  });

  it('usage_daily keeps a day\'s counts across a restart and sends them at the next start', async () => {
    const storage = memory();
    const a = rig({ storage });
    a.client.countUsage({ model: 'gpt-5', agent: 'codex', messages: 2, inputTokens: 7, outputTokens: 3 });
    await a.client.stop(0);
    const b = rig({ storage, now: Date.parse('2026-12-17T08:00:00Z') });
    b.client.start();
    b.client.start();
    await b.client.flush();
    expect(b.events().map((e) => [e.name, e.properties.messages])).toEqual([['usage_daily', 2]]);
    await b.client.stop(0);
  });
});

describe('no personal data', () => {
  it('nothing outside the catalog leaves, whatever the caller passes', async () => {
    const { client, events, sent } = rig();
    const sneaky = { text: 'my secret message', email: 'a@b.co', path: '/Users/sarthak/x', url: 'https://bank.example', name: 'Sarthak', model: 'a@b.co' };
    for (const event of Object.keys(ANALYTICS_EVENTS)) client.track(event as never, sneaky as never);
    client.identify('acc_1', { traits: sneaky as never });
    client.setTraits({ heard_from: 'friend', ...sneaky } as never);
    client.identify('acc_1', { traits: { email: 'sarthak@appubot.com' } as never });
    client.countUsage({ model: 'sarthak@appubot.com', agent: 'codex', messages: 1 });
    client.captureException(new Error('failed to read /Users/sarthak/Documents/taxes.pdf for sarthak@appubot.com: "please send the invoice to my boss"'));
    await client.flush();
    assertOnlyCatalog(events());
    const json = JSON.stringify(sent);
    for (const leak of ['secret message', 'a@b.co', 'sarthak@', '/Users/sarthak', 'bank.example', 'Sarthak', 'taxes.pdf', 'invoice']) expect(json).not.toContain(leak);
  });

  it('scrubs error messages and stacks', () => {
    expect(scrubMessage('ENOENT: open \'/home/ann/notes/plan.md\' failed')).toBe("ENOENT: open '<path>' failed");
    expect(scrubMessage('fetch https://x.com/a?b=c failed for ann@x.io')).toBe('fetch <url> failed for <email>');
    expect(scrubMessage('Cannot read properties of undefined (reading \'id\')')).toBe("Cannot read properties of undefined (reading 'id')");
    expect(scrubFilename('/Users/ann/Applications/AppuBot.app/Contents/Resources/app.asar/out/main/index.js')).toBe('app.asar/out/main/index.js');
    expect(scrubFilename('C:\\Users\\Ann\\AppData\\Local\\Programs\\AppuBot\\resources\\app.asar\\out\\renderer\\x.js')).toBe('app.asar/out/renderer/x.js');
    expect(scrubFilename('https://appu.bot/_next/static/chunks/12.js?v=1')).toBe('_next/static/chunks/12.js');
    expect(scrubFilename('/home/ann/secret/thing.js')).toBe('thing.js');
    const err = new TypeError('x is not a function', { cause: new Error('at /home/ann/x/y.txt') });
    err.stack = 'TypeError: x is not a function\n    at send (/Users/ann/app.asar/out/main/index.js:10:5)\n    at async run (node:internal/process:1:1)';
    expect(errorReport(err)).toEqual({
      errorType: 'TypeError',
      message: 'x is not a function (cause: Error: at <path>)',
      stack: 'TypeError: x is not a function (cause: Error: at <path>)\n    at send (app.asar/out/main/index.js:10:5)\n    at run (node:internal/process:1:1)',
      filename: 'app.asar/out/main/index.js', lineno: 10, colno: 5,
    });
    expect(errorReport(null)).toBeNull();
  });
});

describe('first touch and the visit', () => {
  it('reads the referrer site, UTM tags and landing page, never our own site', () => {
    expect(firstTouch('https://appu.bot/compare?utm_source=x&utm_medium=social&utm_campaign=launch&email=a@b.c', 'https://www.google.com/search?q=private'))
      .toEqual({ landing_path: '/compare', utm_source: 'x', utm_medium: 'social', utm_campaign: 'launch', ref_domain: 'google.com' });
    expect(firstTouch('https://appu.bot/', 'https://appu.bot/pricing')).toEqual({ landing_path: '/' });
  });

  it('goes through checkout metadata and back', () => {
    const touch = { ref_domain: 'youtube.com', utm_campaign: 'dec', landing_path: '/download' };
    const meta = firstTouchMetadata(touch);
    expect(meta).toEqual({ ref_domain: 'youtube.com', ref_utm_campaign: 'dec', ref_landing_path: '/download' });
    expect(firstTouchFromMetadata({ ...meta, account_id: 'acct' })).toEqual(touch);
  });

  it('carries the visit\'s Databuddy ids, checked', () => {
    const meta = visitIdsMetadata({ anonymousId: 'anon_123', sessionId: 'sess_9' });
    expect(meta).toEqual({ db_anonymous_id: 'anon_123', db_session_id: 'sess_9' });
    expect(visitIdsFromMetadata({ ...meta, account_id: 'acc' })).toEqual({ anonymousId: 'anon_123', sessionId: 'sess_9' });
    expect(visitIdsMetadata({ anonymousId: 'a b <script>' })).toEqual({});
  });
});
