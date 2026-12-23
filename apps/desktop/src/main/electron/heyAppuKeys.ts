/**
 * Hey Appu's shortcuts (Settings › Hey Appu, resolved by floatingGeometry.ts `heyAppuKeys`). While Hey Appu is on, the
 * open shortcut opens the island on the pointer's screen with the keyboard in its ask box (glance.ts
 * `openHeyAppuBox`), and the talk key makes that island listen (glance.ts `heyAppuTalk`). Electron only sees a key
 * go down, so the island's page hears it come up (held: the request goes when it does; tapped: it listens until the
 * speech ends or the key comes again). Settings asks which shortcuts apply and whether the system gave us the open one.
 */
import { globalShortcut } from 'electron';
import { heyAppuOn, type Settings } from '@appubot/protocol';
import type { Logger } from '../core/util';
import { heyAppuKeys, type HeyAppuKeys } from './floatingGeometry';
import { heyAppuTalk, openHeyAppuBox } from './glance';

let keys: HeyAppuKeys | null = null;
let open: string | null = null;
let registered = false;
let talk: string | null = null;
let talkRegistered = false;

/** Lets both shortcuts go (before push to talk takes another, which may be one of these). */
export function releaseHeyAppuKeys(): void {
  if (open && registered) globalShortcut.unregister(open);
  if (talk && talkRegistered) globalShortcut.unregister(talk);
  open = null;
  registered = false;
  talk = null;
  talkRegistered = false;
}

/** One shortcut: registered, or why not in the log (another app holds it: Settings can pick another). */
function register(what: string, accelerator: string, run: () => void, log: Logger): boolean {
  let ok = false;
  try { ok = globalShortcut.register(accelerator, run); } catch (e) { log.warn(`hey appu: the ${what} shortcut was refused`, { shortcut: accelerator, error: String(e) }); }
  if (!ok) log.warn(`hey appu: the ${what} shortcut is taken by another app`, { shortcut: accelerator });
  return ok;
}

/** Registers the open and talk shortcuts as Settings say, while Hey Appu is on. */
export function applyHeyAppuKeys(f: Settings['floating'], h: Settings['heyAppu'] | undefined, log: Logger): void {
  keys = h ? heyAppuKeys(f, h, process.platform) : null;
  const wantOpen = heyAppuOn(h) ? keys?.open ?? null : null;
  const wantTalk = heyAppuOn(h) ? keys?.talk ?? null : null;
  if (wantOpen === open && wantTalk === talk && (!wantOpen || registered) && (!wantTalk || talkRegistered)) return;
  releaseHeyAppuKeys();
  open = wantOpen;
  talk = wantTalk;
  if (open) registered = register('open', open, () => { openHeyAppuBox(); }, log);
  if (talk) talkRegistered = register('talk', talk, () => { heyAppuTalk(); }, log);
}

/** What Settings shows: the shortcuts as they apply, the choices, push to talk's, and whether the system gave us each one. */
export function heyAppuKeysStatus(): (HeyAppuKeys & { openRegistered: boolean; talkRegistered: boolean }) | null {
  return keys ? { ...keys, openRegistered: !!open && registered, talkRegistered: !!talk && talkRegistered } : null;
}
