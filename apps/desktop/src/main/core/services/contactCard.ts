/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * A bot's contact card on iMessage. After its first reply to someone, the bot sends itself as a vCard (`<name>.vcf`):
 * its name, its picture and the number it texts from, so one tap on "Add Contact" saves it and the chat shows its name
 * and picture. Each person gets the card once, and once more after the bot's name, picture or number changes. What each
 * person last got is kept with the channel (`cards` in messengers.json, beside its tokens), so a restart never sends it
 * again, and each channel (one bot's, on one computer) keeps its own. A channel set to `contactCard: false` sends none.
 */
import { createHash } from 'node:crypto';
import { botAvatarSvg, botFigure, botPhotoSvg } from '@appubot/chat-core';
import type { Bot } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import type { StoredMessenger } from '../store';
import { safeName } from './files';
import { photoKey } from './telegramShared';

/** the picture's size: small enough for any card, sharp on a phone's contact screen */
export const CARD_PHOTO_PX = 256;
/** a picture used as it is (no drawing here) only up to this size */
const RAW_PHOTO_MAX = 200 * 1024;

export interface ContactCard { name: string; photo?: Uint8Array; tel?: string; email?: string }
/** a card ready to go: its file name and its bytes */
export interface CardFile { name: string; data: Uint8Array }

/** text as a vCard value: backslashes, commas, semicolons and line breaks escaped */
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** a line folded at 75 octets, never inside a character; each next line starts with a space (RFC 2425) */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** a vCard 3.0, as Contacts on iPhone and Mac reads it */
export function vcard(c: ContactCard): string {
  const name = esc(c.name);
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${name};;;`, `FN:${name}`, 'ORG:Luotsi'];
  if (c.tel) lines.push(`TEL;TYPE=CELL:${c.tel}`);
  if (c.email) lines.push(`EMAIL;TYPE=INTERNET:${c.email}`);
  if (c.photo?.byteLength) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${Buffer.from(c.photo).toString('base64')}`);
  lines.push('END:VCARD');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** the card's file name: the bot's name, as a file can be called */
export function cardFileName(name: string): string {
  const base = safeName(name.replace(/[/\\]/g, '_').trim() || 'Luotsi').slice(0, 120);
  return `${base === 'file' ? 'Luotsi' : base}.vcf`;
}

/** where the bot is reached: a number (+ and digits) or an Apple ID email */
function address(line: string): Pick<ContactCard, 'tel' | 'email'> {
  return line.includes('@') ? { email: line } : { tel: line };
}

export class ContactCards {
  /** the picture last drawn, by its key: drawn once per change however many people get it */
  private drawn: { key: string; jpeg?: Uint8Array } | null = null;
  /** `<channel>|<person>` while a card is on its way */
  private sending = new Set<string>();

  constructor(private ctx: CoreCtx) {}

  /** what makes one card differ from another: its name, picture and number */
  key(bot: Bot, line: string): string {
    const figure = botFigure(bot, this.ctx.s.characters.list());
    const photo = photoKey(bot, typeof figure === 'object' ? figure : null);
    return createHash('sha256').update(JSON.stringify(['v1', bot.name, photo, line])).digest('base64url').slice(0, 16);
  }

  /**
   * The bot just answered `who` on channel `m`: its card goes to them unless they have this one already. A card that
   * fails to go is tried again after the next reply.
   */
  async afterReply(m: StoredMessenger, who: string, send: (card: CardFile) => Promise<void>): Promise<boolean> {
    const line = m.tokens?.line;
    const bot = m.botId ? this.ctx.s.bots.get(m.botId) : undefined;
    if (m.contactCard === false || !line || !bot || !who) return false;
    const key = this.key(bot, line);
    const flight = `${m.id}|${who}`;
    if (m.cards?.[who] === key || this.sending.has(flight)) return false;
    this.sending.add(flight);
    try {
      const photo = await this.photo(bot);
      await send({ name: cardFileName(bot.name), data: Buffer.from(vcard({ name: bot.name, ...address(line), ...(photo ? { photo } : {}) })) });
      this.ctx.store.messengers.update((l) => l.map((x) => (x.id === m.id ? { ...x, cards: { ...x.cards, [who]: key } } : x)));
      return true;
    } finally {
      this.sending.delete(flight);
    }
  }

  /** the bot's picture as a small square JPEG: a picture it wears, else its avatar drawn (none where nothing can draw) */
  private async photo(bot: Bot): Promise<Uint8Array | undefined> {
    const figure = botFigure(bot, this.ctx.s.characters.list());
    const key = photoKey(bot, typeof figure === 'object' ? figure : null);
    if (this.drawn?.key === key) return this.drawn.jpeg;
    const draw = this.ctx.deps.svgToJpeg;
    const picture = typeof figure === 'object' && bot.characterId ? this.ctx.s.characters.photoBytes(bot.characterId) : undefined;
    const url = picture ? `data:image/jpeg;base64,${picture.toString('base64')}` : '';
    const jpeg = draw
      ? await draw(picture ? (bot.chief ? botPhotoSvg(url, CARD_PHOTO_PX) : photoSvg(url)) : botAvatarSvg(figure, bot.color, CARD_PHOTO_PX, { chief: bot.chief, accessory: bot.accessory || null }), CARD_PHOTO_PX)
      : picture && picture.byteLength <= RAW_PHOTO_MAX ? picture : undefined;
    this.drawn = { key, jpeg };
    return jpeg;
  }
}

/** a picture filling the square */
function photoSvg(url: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_PHOTO_PX}" height="${CARD_PHOTO_PX}" viewBox="0 0 100 100">`
    + `<image href="${url.replace(/[&"<>]/g, '')}" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice"/></svg>`;
}
