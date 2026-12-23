/**
 * iMessage on an AppuBot Cloud computer, which sleeps when idle and wakes only on a request to its public address:
 * its event stream is a connection the computer makes, so a message to a sleeping computer's line used to wait until
 * something else woke it. The account sets a doorbell (a Photon webhook to the public port, signed per destination);
 * a delivery wakes the computer and a stream that isn't up opens again from its cursor, bringing the message.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { IMESSAGE_SIGNED_IN_LINK, type Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRuntime } from '../testing/fakeRuntime';
import { PhotonFake } from '../testing/photonFake';
import { silentLogger } from '../util';
import { verifyWebhook } from './photon';

let core: Core;
let root: string;
let bot: Bot;
let runtime: FakeRuntime;
let id = '';
const photon = new PhotonFake();
const cloud: NonNullable<CoreDeps['cloud']> = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 };

const until = async (ok: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const tokens = () => core.services.messengers.stored(id)?.tokens ?? {};
const live = () => photon.destinations.filter((d) => !d.deleted);
const status = () => core.services.messengers.list().find((m) => m.id === id)?.status;
const replies = () => photon.sent.filter((s) => s.body.content.type === 'text').length;
const ring = (headers: Record<string, string>, body: string, to = id) => fetch(`http://127.0.0.1:${core.gateway.port}/photon/${to}`, { method: 'POST', headers, body });

beforeAll(async () => {
  await photon.listen();
  root = mkdtempSync(join(tmpdir(), 'appubot-imessage-cloud-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'AppuBot Cloud', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    photon: { oauth: photon.origin, api: photon.origin },
    cloud,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  runtime.reply = (text) => (text.includes('2+2') ? 'The answer is 4.' : text.includes('asleep') ? 'Awake now.' : undefined);
  core.services.messengers.imessage.provisionWaits = [10, 10, 10];
});

afterAll(async () => {
  await core.stop();
  await photon.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('Photon webhook signatures (Standard Webhooks)', () => {
  const secret = `whsec_${Buffer.from('a key of thirty-two bytes, give or take').toString('base64')}`;
  const sign = (msgId: string, ts: number, body: string, key = secret) => createHmac('sha256', Buffer.from(key.slice(6), 'base64')).update(`${msgId}.${ts}.${body}`).digest('base64');
  const now = 1_800_000_000_000;
  const ts = now / 1000;
  it('takes a delivery signed with the secret, among several signatures, within five minutes', () => {
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts), signature: `v1,${sign('evt_1', ts, '{}')}` }, '{}', now)).toBe(true);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts), signature: `v1,bm9wZQ== v1,${sign('evt_1', ts, '{}')}` }, '{}', now)).toBe(true);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts - 299), signature: `v1,${sign('evt_1', ts - 299, '{}')}` }, '{}', now)).toBe(true);
  });
  it('refuses another secret, a changed body or id, an old timestamp and missing headers', () => {
    const other = `whsec_${Buffer.from('another key altogether, quite long').toString('base64')}`;
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts), signature: `v1,${sign('evt_1', ts, '{}', other)}` }, '{}', now)).toBe(false);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts), signature: `v1,${sign('evt_1', ts, '{}')}` }, '{ }', now)).toBe(false);
    expect(verifyWebhook(secret, { id: 'evt_2', timestamp: String(ts), signature: `v1,${sign('evt_1', ts, '{}')}` }, '{}', now)).toBe(false);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts - 301), signature: `v1,${sign('evt_1', ts - 301, '{}')}` }, '{}', now)).toBe(false);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts), signature: `v2,${sign('evt_1', ts, '{}')}` }, '{}', now)).toBe(false);
    expect(verifyWebhook(secret, { id: 'evt_1', timestamp: String(ts) }, '{}', now)).toBe(false);
  });
});

describe('iMessage on a cloud computer', () => {
  it('connects and sets its doorbell on the public port, for messages only', async () => {
    id = core.services.messengers.add({ kind: 'imessage', botId: bot.id }).id;
    const { url } = await core.services.messengers.signIn({ id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
    expect((await core.services.messengers.finishSignIn(photon.approve(url!))).ok).toBe(true);
    await core.services.messengers.configure({ id, handle: '+1 415 555 0123' });
    await until(() => status() === 'connected' && live().length === 1);
    expect(live()[0]).toMatchObject({ url: `${cloud.publicUrl}/photon/${id}`, enabledEvents: ['message.received'], apiVersion: '2026-07-01', status: 'enabled' });
    await until(() => !!tokens().hookSecret);
    expect(tokens()).toMatchObject({ hook: live()[0]!.destinationId, hookUrl: live()[0]!.url, hookSecret: live()[0]!.secret });
    expect(JSON.stringify(core.services.messengers.list())).not.toContain('whsec_');
  });

  it('answers only Photon’s own deliveries at the gateway', async () => {
    photon.text('+14155550123', 'What is 2+2?');
    await until(() => replies() === 1);
    const good = photon.signed(live()[0]!.secret);
    expect((await ring(good.headers, good.body)).status).toBe(204);
    const forged = photon.signed(`whsec_${Buffer.from('not the destination secret at all').toString('base64')}`);
    expect((await ring(forged.headers, forged.body)).status).toBe(400);
    const stale = photon.signed(live()[0]!.secret, Math.floor(Date.now() / 1000) - 600);
    expect((await ring(stale.headers, stale.body)).status).toBe(400);
    expect((await ring(good.headers, good.body, 'im_nope')).status).toBe(404);
    // a ring while the stream is up changes nothing: the message came once
    await new Promise((r) => setTimeout(r, 300));
    expect(replies()).toBe(1);
  });

  it('a message to a sleeping computer: the ring wakes it, the stream opens again from its cursor and brings the message', async () => {
    // asleep: nothing of the computer's own runs, so nothing hears the line (a stopped stream stands in for it)
    await core.services.messengers.stop(false);
    photon.dropSockets();
    const cursor = Number(tokens().cursor);
    photon.text('+14155550123', 'Are you asleep?');
    await new Promise((r) => setTimeout(r, 300));
    expect(replies()).toBe(1);
    // Photon's delivery to the public address is what wakes it
    const rang = photon.signed(live()[0]!.secret);
    expect((await ring(rang.headers, rang.body)).status).toBe(204);
    await until(() => replies() === 2);
    expect(photon.subscribes.at(-1)!.startSeq).toBe(cursor);
    expect(photon.sent.filter((s) => s.body.content.type === 'text').at(-1)!.body.content).toMatchObject({ text: 'Awake now.' });
  });

  it('on the next connect, turns on a doorbell Photon turned off, and replaces one at an old address', async () => {
    live()[0]!.status = 'disabled';
    await core.services.messengers.afterWake();
    await until(() => live()[0]?.status === 'enabled');
    expect(live()).toHaveLength(1);
    const first = live()[0]!.destinationId;
    cloud.publicUrl = 'https://zz98yy76xx.agent37.app';
    try {
      await core.services.messengers.afterWake();
      await until(() => live().length === 1 && live()[0]!.url.startsWith(cloud.publicUrl) && tokens().hook === live()[0]!.destinationId);
      expect(live()[0]!.destinationId).not.toBe(first);
      expect(tokens().hookSecret).toBe(live()[0]!.secret);
    } finally { cloud.publicUrl = 'https://ab12cd34ef.agent37.app'; }
  });

  it('switched off, a ring answers 410 (Photon stops waking the computer for it); removed, the doorbell goes', async () => {
    await core.services.messengers.configure({ id, enabled: false });
    const rang = photon.signed(live()[0]!.secret);
    expect((await ring(rang.headers, rang.body)).status).toBe(410);
    await core.services.messengers.remove(id);
    expect(live()).toEqual([]);
  });
});
