/**
 * A bot's contact card on iMessage, against the stand-in Photon (`testing/photonFake.ts`): sent as `<name>.vcf`
 * (text/vcard) right after the bot's first reply to someone and never before it, once per person; not again after a
 * restart; once more after the bot's name or picture changes; none while the channel's setting is off; and a vCard 3.0
 * that parses to the bot's name, AppuBot, its number and its picture.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMESSAGE_SIGNED_IN_LINK, type Bot, type Messenger } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { StoredMessenger } from '../store';
import { FakeRuntime } from '../testing/fakeRuntime';
import { PhotonFake } from '../testing/photonFake';
import { silentLogger } from '../util';
import { CARD_PHOTO_PX, cardFileName, ContactCards, vcard } from './contactCard';

const OWNER = '+14155550123';
const LINE = '+14155550188';
/** what the stand-in drawing gives back: a JPEG's first bytes and a mark of its own */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

const photon = new PhotonFake();
let root: string;
let core: Core;
let runtime: FakeRuntime;
let bot: Bot;
let id = '';
const drawn: { svg: string; size: number }[] = [];

const until = async (ok: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const flush = () => new Promise((r) => setTimeout(r, 300));
const view = (): Messenger => core.services.messengers.list().find((m) => m.id === id)!;

function makeCore(): Core {
  return createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    photon: { oauth: photon.origin, api: photon.origin },
    svgToJpeg: async (svg, size) => { drawn.push({ svg, size }); return JPEG; },
  });
}

async function boot(): Promise<void> {
  core = makeCore();
  await core.start();
  // a fresh session after a restart gets the chat so far first: the reply is to the new message
  runtime.reply = (text) => `Got: ${text.split('The user’s new message:\n').pop()}`;
}

/** the cards sent so far: their uploads, in order */
const cards = () => photon.uploads.filter((u) => u.contentType === 'text/vcard');
/** what went out, in order: a reply's text, or a card */
const outbox = () => photon.sent.map((s) => {
  const c = s.body.content;
  if (c.type === 'text') return `text:${String(c.text)}`;
  if (c.type === 'attachment') return photon.uploads.find((u) => u.id === c.attachmentId)?.contentType === 'text/vcard' ? 'card' : 'file';
  return String(c.type);
}).filter((x) => x !== 'typing');

/** someone texts the bot and its reply comes back (and anything that follows it has time to go) */
async function say(text: string, from = OWNER): Promise<void> {
  photon.text(from, text, from === OWNER ? 'pho_spc_1' : `pho_spc_${from}`);
  await until(() => outbox().includes(`text:Got: ${text}`));
  await flush();
}

/** a vCard's properties by name (its folded lines joined again) */
function parse(card: string): Record<string, string> {
  expect(card.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n')).toBe(true);
  expect(card.endsWith('END:VCARD\r\n')).toBe(true);
  const out: Record<string, string> = {};
  for (const line of card.replace(/\r\n /g, '').split('\r\n').filter(Boolean)) {
    expect(line.length).toBeGreaterThan(0);
    const at = line.indexOf(':');
    out[line.slice(0, at)] = line.slice(at + 1);
  }
  return out;
}

beforeAll(async () => {
  await photon.listen();
  root = mkdtempSync(join(tmpdir(), 'appubot-imessage-card-'));
  await boot();
  bot = core.services.bots.list()[0]!;
  core.services.messengers.imessage.provisionWaits = [10];
  id = core.services.messengers.add({ kind: 'imessage', botId: bot.id }).id;
  const { url } = await core.services.messengers.signIn({ id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
  await core.services.messengers.finishSignIn(photon.approve(url!));
  await core.services.messengers.configure({ id, handle: OWNER });
  await until(() => view().status === 'connected');
});

afterAll(async () => {
  await core.stop();
  await photon.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the bot’s contact card', () => {
  it('is on for a new iMessage channel', () => {
    expect(view().contactCard).toBe(true);
  });

  it('goes right after the bot’s first reply to someone new, never before it', async () => {
    expect(cards()).toHaveLength(0);
    await say('hello');
    expect(outbox()).toEqual(['text:Got: hello', 'card']);
    const [card] = cards();
    expect(card!.filename).toBe(`${bot.name}.vcf`);
    expect(card!.contentType).toBe('text/vcard');
    expect(photon.sent.at(-1)!.body).toEqual({ spaceId: 'pho_spc_1', senderId: 'pho_usr_agent', content: { type: 'attachment', attachmentId: card!.id } });
  });

  it('is a vCard 3.0 with the bot’s name, AppuBot, its number and its picture', () => {
    const p = parse(cards()[0]!.data.toString('utf8'));
    expect(p.FN).toBe(bot.name);
    expect(p.N).toBe(`;${bot.name};;;`);
    expect(p.ORG).toBe('AppuBot');
    expect(p['TEL;TYPE=CELL']).toBe(LINE);
    expect(Buffer.from(p['PHOTO;ENCODING=b;TYPE=JPEG']!, 'base64')).toEqual(JPEG);
    // the bot's avatar, drawn small and square
    expect(drawn.at(-1)!.size).toBe(CARD_PHOTO_PX);
    expect(drawn.at(-1)!.svg).toContain(`width="${CARD_PHOTO_PX}"`);
    for (const line of cards()[0]!.data.toString('utf8').split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it('goes once per person', async () => {
    await say('and again');
    expect(cards()).toHaveLength(1);
    // someone else the owner let in gets one of their own, after the bot's reply to them
    await core.services.messengers.configure({ id, allowed: [{ id: '+14155550999' }] });
    await say('hi from a friend', '+14155550999');
    expect(cards()).toHaveLength(2);
    expect(outbox().slice(-2)).toEqual(['text:Got: hi from a friend', 'card']);
    expect(photon.sent.at(-1)!.body.spaceId).toBe('pho_spc_+14155550999');
  });

  it('is not sent again after a restart', async () => {
    const streams = photon.subscribes.length;
    await core.stop();
    await boot();
    // what launch does on a computer (a quiet core leaves it to the caller)
    await core.services.messengers.start();
    await until(() => photon.subscribes.length > streams && view().status === 'connected');
    await say('back again?');
    expect(cards()).toHaveLength(2);
    const stored = (JSON.parse(readFileSync(join(root, 'data', 'messengers.json'), 'utf8')) as StoredMessenger[]).find((m) => m.id === id)!;
    expect(Object.keys(stored.cards ?? {}).sort()).toEqual(['+14155550123', '+14155550999']);
    // what each person got stays on this computer: never on the wire
    expect(view()).not.toHaveProperty('cards');
  });

  it('goes once more with the new name after the bot is renamed', async () => {
    core.services.bots.update(bot.id, { name: 'Ledger' });
    await say('new name?');
    expect(cards()).toHaveLength(3);
    expect(outbox().slice(-2)).toEqual(['text:Got: new name?', 'card']);
    expect(cards()[2]!.filename).toBe('Ledger.vcf');
    expect(parse(cards()[2]!.data.toString('utf8')).FN).toBe('Ledger');
    await say('still Ledger?');
    expect(cards()).toHaveLength(3);
  });

  it('goes once more after the bot’s picture changes', async () => {
    const before = drawn.length;
    core.services.bots.update(bot.id, { color: '#2E8EFF' });
    await say('new look?');
    expect(cards()).toHaveLength(4);
    expect(drawn.length).toBe(before + 1);
    await say('same look?');
    expect(cards()).toHaveLength(4);
  });

  it('is not sent while the setting is off, and the change waits for it to be on again', async () => {
    const m = await core.services.messengers.configure({ id, contactCard: false });
    expect(m.contactCard).toBe(false);
    expect(m.status).toBe('connected');
    core.services.bots.update(bot.id, { name: 'Quill' });
    await say('off now?');
    expect(cards()).toHaveLength(4);
    await core.services.messengers.configure({ id, contactCard: true });
    await say('on again?');
    expect(cards()).toHaveLength(5);
    expect(cards()[4]!.filename).toBe('Quill.vcf');
  });
});

describe('a copied bot', () => {
  it('starts with no record of its own, so its people get its card', async () => {
    const copy = core.services.bots.duplicate(bot.id);
    const theirs = core.services.messengers.add({ kind: 'imessage', botId: copy.id });
    const stored = core.services.messengers.stored(theirs.id)!;
    expect(stored.cards).toBeUndefined();
    const sent: { name: string; card: string }[] = [];
    const cardsFor = new ContactCards((core.services.messengers as unknown as { ctx: ConstructorParameters<typeof ContactCards>[0] }).ctx);
    const ok = await cardsFor.afterReply({ ...stored, tokens: { line: LINE } }, OWNER, async (c) => { sent.push({ name: c.name, card: Buffer.from(c.data).toString('utf8') }); });
    expect(ok).toBe(true);
    expect(sent[0]!.name).toBe(`${copy.name}.vcf`);
    expect(parse(sent[0]!.card).FN).toBe(copy.name);
    await core.services.messengers.remove(theirs.id);
  });
});

describe('the card file', () => {
  it('escapes what a vCard reserves and names the file as a file can be called', () => {
    const p = parse(vcard({ name: 'Ops; Bot, the 2nd\\', email: 'bot@icloud.com' }));
    expect(p.FN).toBe('Ops\\; Bot\\, the 2nd\\\\');
    expect(p['EMAIL;TYPE=INTERNET']).toBe('bot@icloud.com');
    expect(p['TEL;TYPE=CELL']).toBeUndefined();
    expect(cardFileName('Ops/Bot: 2')).toBe('Ops_Bot_ 2.vcf');
    expect(cardFileName('   ')).toBe('AppuBot.vcf');
    // a long name with letters of more than one byte folds between characters
    const long = vcard({ name: 'Ünïcödé '.repeat(20), tel: LINE });
    for (const line of long.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(parse(long).FN).toBe('Ünïcödé '.repeat(20));
  });
});
