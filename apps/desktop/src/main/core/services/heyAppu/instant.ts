/**
 * Instant commands: whole requests that run with no model, in English and Hindi (Devanagari or Roman letters).
 *
 *     scroll down | scroll up 5 | scroll down a bit | a page down | half a page up | page down | another page
 *     neeche scroll karo | thoda upar karo | नीचे स्क्रॉल करो | एक पेज नीचे
 *     again | a little more (within 15 s of a scroll) | phir se | thoda aur | फिर से | थोड़ा और
 *     next tab | previous tab | zoom in | zoom out | undo | press cmd+shift+t | enter dabao
 *     find | go back | go forward | reload | new tab (in a browser only) | peeche jao | naya tab kholo
 *     click | double click | right click (at the pointer) | yahan click karo | डबल क्लिक करो
 *     type "text" | "text" likho | open Safari | Notes kholo | open example.com
 *     stop | cancel | ruko | bas | रुको (stopWords.ts, about ten languages)
 *
 * A match becomes ordinary lines, the same a planner writes, so the session runs them through the same gate and mode.
 * Anything else, including a request that only starts like one of these ("open Notes and type hello", "type a reply to
 * Anna", "scroll down and click Buy"), is null and goes to the planner. A link with a refused scheme is refused here,
 * with no planner to try it another way.
 */
import { HEY_APPU_LIMITS as L, type HeyAppuLine, type HeyAppuPlatform } from '@appubot/protocol';
import type { InstantContext, InstantMatch, MatchInstant } from './contracts';
import { chordLabel, parseChord, shortcutKeys, type Shortcut } from './keys';
import { instantLink, linkError } from './links';
import { DEFAULT_STEPS, pxToNotches, stepsToNotches } from './notches';
import { isStopUtterance } from './stopWords';

/** Steps for "scroll down", the most one request may ask, and "a lot" (notches.ts turns steps into wheel clicks). */
export const DEFAULT_NOTCHES = DEFAULT_STEPS;
export const MAX_NOTCHES = 30;
const LOT_NOTCHES = 8;
/** A page is this share of the frame's height. */
export const PAGE_SHARE = 0.85;
export const MAX_PAGES = 10;
/** Names to open: at most this long and this many words. */
const OPEN_NAME_CHARS = 60;
const OPEN_NAME_WORDS = 4;
const CHIP_CHARS = 120;

/* ---------- text ---------- */

/**
 * Hindi spellings fold together: nukta dropped (ड़ → ड, ज़ → ज), chandrabindu read as anusvara (यहाँ → यहां). Patterns
 * and requests are folded alike.
 */
export function foldHindi(s: string): string {
  return s.normalize('NFD').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902').normalize('NFC');
}
const rx = (source: string) => new RegExp(foldHindi(source), 'iu');

/** Polite openings taken off the front ("please", "hey Appu", "zara", "कृपया"). */
const POLITE_HEAD = rx('^(?:(?:please|pls|plz|kindly|hey appu|ok appu|okay appu|appu|can you|could you|would you|will you|zara|jara|ज़रा|जरा|कृपया|प्लीज़|प्लीज|अप्पू)(?:[ ,]+|$))+');
/** Polite endings taken off the back. */
const POLITE_TAIL = ['please', 'pls', 'plz', 'thanks', 'thank you', 'na', 'zara', 'कृपया', 'प्लीज़', 'प्लीज', 'ना', 'ज़रा'].map(foldHindi);
const QUOTES = /["“”„«»]|(?:^|\s)'|'(?:\s|$)/;

/** `s` without trailing characters `drop` accepts; a loop, so a long run of spaces mid-text costs nothing. */
function trimEnd(s: string, drop: (c: string) => boolean): string {
  let end = s.length;
  while (end > 0 && drop(s[end - 1]!)) end--;
  return s.slice(0, end);
}
const CLOSING = (c: string) => /[\s.!।]/u.test(c);
const SEPARATOR = (c: string) => /[\s,]/u.test(c);

function stripTail(s: string): string {
  let out = s;
  for (;;) {
    const bare = trimEnd(out, CLOSING);
    const low = bare.toLowerCase();
    const word = POLITE_TAIL.find((w) => low.endsWith(w) && (low.length === w.length || /[\s,]/.test(low[low.length - w.length - 1]!)));
    if (!word) return out;
    out = trimEnd(bare.slice(0, bare.length - word.length), SEPARATOR);
  }
}

/** The request with polite words and closing punctuation off; whitespace kept as it was. */
function strip(text: string): string {
  let s = foldHindi(text.trim()).replace(/[’‘]/g, "'");
  s = s.replace(/^\s+/, '');
  const head = POLITE_HEAD.exec(s.replace(/\s+/g, ' '));
  if (head) {
    // take the same number of characters off, counting whitespace runs as one
    let i = 0;
    let taken = 0;
    while (i < s.length && taken < head[0].length) {
      if (/\s/.test(s[i]!)) { while (i < s.length && /\s/.test(s[i]!)) i++; taken++; } else { i++; taken++; }
    }
    s = s.slice(i).trimStart();
  }
  return stripTail(s);
}

/** Words that make a request a task for the planner rather than one instant command. */
const TASKY = new Set(['and', 'then', 'in', 'into', 'on', 'onto', 'to', 'with', 'for', 'from', 'at', 'about', 'after', 'before', 'until', 'so', 'that', 'which', 'if', 'when', 'while', 'but', 'or',
  'aur', 'phir', 'fir', 'uske', 'baad', 'mein', 'me', 'pe', 'par', 'se', 'ko', 'ke', 'ki', 'ka', 'liye', 'jab', 'tak', 'agar', 'toh', 'ya', 'lekin',
  ...['और', 'फिर', 'उसके', 'बाद', 'में', 'पर', 'पे', 'से', 'को', 'के', 'की', 'का', 'लिए', 'जब', 'तक', 'अगर', 'तो', 'या', 'लेकिन'].map(foldHindi)]);
const ARTICLE = new Set(['a', 'an', 'the', 'my', 'some', 'this', 'that', 'new', 'ek', 'koi', 'mera', 'meri', 'एक', 'कोई', 'मेरा', 'मेरी']);
const isTasky = (s: string) => /[,;:!?]/.test(s) || s.toLowerCase().split(/\s+/).some((w) => TASKY.has(w));

const isQuotedText = (s: string) => s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")) || (s[0] === '“' && s.endsWith('”')) || (s[0] === '«' && s.endsWith('»')));
const inner = (s: string) => s.slice(1, -1);
/** Typed text: one line, nothing unprintable, within the limit. */
const typeable = (s: string) => s.length > 0 && s.length <= L.typeChars && /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u.test(s);

const clipChip = (s: string) => (s.length > CHIP_CHARS ? `${s.slice(0, CHIP_CHARS - 1)}…` : s);
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/* ---------- phrases ---------- */

const KARO = '(?:karo|kar do|kardo|kariye|kijiye|करो|कर दो|करिए|कीजिए)';
const JAO = '(?:jao|chalo|जाओ|चलो)';
const DOWN = '(?:neeche|niche|nichay|नीचे)';
const UP = '(?:upar|oopar|ऊपर|उपर)';
const SCROLL_HI = '(?:scroll|skrol|स्क्रॉल|स्क्रोल)';
const LITTLE_HI = '(?:thoda|thora|थोड़ा|थोडा)';
const LOT_HI = '(?:bahut|bohot|bahot|zyada|jyada|बहुत|ज़्यादा|ज्यादा)';
const AMOUNT_HI = `(?:(?<little>${LITTLE_HI})|(?<lot>${LOT_HI})|(?<times>\\d{1,2}) (?:baar|bar|बार))`;
const PAGE_HI = '(?:page|पेज|पन्ना)';
const NUM_HI: Readonly<Record<string, number>> = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, [foldHindi('पांच')]: 5, [foldHindi('पाँच')]: 5 };
const NUM_EN: Readonly<Record<string, number>> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

const SCROLL_EN = /^scroll (up|down|left|right)(?: (?:by )?(\d{1,3})(?: (?:times|notches|steps|lines|clicks))?| (a (?:little )?bit|a little|a lot|lots|more))?$/;
const PAGE_EN = /^(?:scroll|go|move) (up|down) (?:by )?(?:(half) (?:a |of a )?|(a|one|two|three|four|five|\d{1,2}) (?:full |whole |entire )?)(?:page|screen)s?$/;
const PAGE_KEY_EN = /^(?:(a|one) )?page (up|down)$/;
const ANOTHER_PAGE_EN = /^(?:another|one more|next) (?:full )?(?:page|screen)$|^another(?: one)?$/;
const SCROLL_HI_RX = [
  rx(`^(?:${AMOUNT_HI} )?(?<dir>${DOWN}|${UP}) (?:${SCROLL_HI} )?(?:${KARO}|${JAO})$`),
  rx(`^(?:${AMOUNT_HI} )?(?<dir>${DOWN}|${UP}) ${SCROLL_HI}$`),
  rx(`^${SCROLL_HI} (?<dir>${DOWN}|${UP})(?: ${AMOUNT_HI})?(?: ${KARO})?$`),
];
const PAGE_HI_RX = [
  rx(`^(?:(ek|do|teen|char|chaar|paanch|panch|aadha|adha|एक|दो|तीन|चार|पांच|आधा|\\d{1,2}) )?${PAGE_HI} (${DOWN}|${UP})(?: (?:${KARO}|${JAO}))?$`),
  rx(`^(${DOWN}|${UP}) (?:(ek|do|teen|char|chaar|paanch|panch|aadha|adha|एक|दो|तीन|चार|पांच|आधा|\\d{1,2}) )?${PAGE_HI}(?: (?:${KARO}|${JAO}))?$`),
];
const ANOTHER_PAGE_HI = rx(`^(?:agla|agle|अगला|अगले|ek aur|एक और) ${PAGE_HI}(?: (?:${KARO}|${JAO}|pe jao|पर जाओ|पे जाओ))?$`);
const TAB_EN = /^(?:(?:go|switch) to )?(?:the )?(next|previous|prev) tab$/;
const TAB_HI = rx(`^(agla|agle|next|अगला|अगले|pichla|pichhla|pichle|pichhle|previous|पिछला|पिछले) (?:tab|टैब)(?: (?:pe|par|पे|पर) ${JAO})?$`);
const ZOOM = rx(`^(?:zoom|ज़ूम|जूम) (in|out|इन|आउट)(?: ${KARO})?$`);
const CLICK_EN = /^(?:(double|right)[ -])?click(?: (?:here|there|it|that|this))?$/;
const CLICK_HI = rx(`^(?:(?:yahan|yaha|idhar|yahin|यहां|यहाँ|इधर|यहीं) )?(?:(double|right|डबल|राइट) )?(?:click|क्लिक) ${KARO}$`);
const REPEAT_EN = /^(?:(again|once more|one more time|keep going|keep scrolling|scroll more|more)|((?:a )?(?:little|tiny|bit|wee)(?: bit)? more))$/;
const REPEAT_HI = rx(`^(?:(phir se|fir se|phirse|firse|dobara|dubara|ek baar aur|aur|फिर से|दोबारा|एक बार और|और)|(${LITTLE_HI} aur|aur ${LITTLE_HI}|${LITTLE_HI} और|और ${LITTLE_HI}))(?: ${KARO}| ${SCROLL_HI}(?: ${KARO})?)?$`);
const PRESS_HI = rx('^(.{1,60}?) (?:dabao|daba do|dabaiye|press karo|press kar do|दबाओ|दबा दो|दबाइए|प्रेस करो)$');
const TYPE_HI_AFTER = rx('^(.+?) (?:type karo|type kar do|type kariye|likho|likh do|likhiye|टाइप करो|टाइप कर दो|लिखो|लिख दो|लिखिए)$');
const TYPE_HI_BEFORE = rx('^(?:type karo|likho|likh do|टाइप करो|लिखो|लिख दो) (.+)$');
const OPEN_HI = rx('^(.+?)(?: ko| को)? (?:kholo|khol do|kholiye|open karo|open kar do|chalu karo|खोलो|खोल दो|खोलिए|ओपन करो|चालू करो)$');

const SHORTCUTS: readonly [Shortcut, RegExp][] = [
  ['find', rx('^(?:find|find (?:on|in) (?:this |the )?page|(?:open|show) (?:the )?find(?: bar)?|search (?:on )?(?:this|the) page|find bar (?:kholo|khol do)|फाइंड बार खोलो|(?:is )?page (?:pe|par|me|mein) (?:dhundo|dhoondo)|(?:इस )?पेज (?:पे|पर|में) ढूंढो)$')],
  ['back', rx(`^(?:(?:go )?back|go back a page|(?:peeche|pichhe|piche|wapas|vapas|back) ${JAO}|(?:पीछे|वापस) ${JAO}|(?:pichle|pichhle|पिछले) (?:page|पेज) (?:pe|par|पर|पे) ${JAO})$`)],
  // a bare "forward" could mean forwarding an email
  ['forward', rx(`^(?:go forward|(?:aage|age|forward) ${JAO}|आगे ${JAO})$`)],
  ['reload', rx(`^(?:(?:reload|refresh)(?: (?:the|this) page)?|(?:(?:page|पेज) )?(?:reload|refresh|रीलोड|रिफ्रेश) ${KARO})$`)],
  ['newTab', rx(`^(?:(?:open )?(?:a )?new tab|(?:naya|new|नया) (?:tab|टैब) (?:kholo|khol do|खोलो|खोल दो))$`)],
  ['undo', rx(`^(?:undo(?: (?:that|it|this))?|(?:undo|अनडू) ${KARO})$`)],
];
/** These keys mean something else outside a browser (Run in an editor, Reply in Mail): only in a known browser. */
const BROWSER_ONLY: ReadonlySet<Shortcut> = new Set(['find', 'back', 'forward', 'reload', 'newTab']);
const SHORTCUT_CHIP: Readonly<Record<Shortcut, string>> = { find: 'Find', back: 'Back', forward: 'Forward', reload: 'Reload', newTab: 'New tab', undo: 'Undo', zoomIn: 'Zoom in', zoomOut: 'Zoom out', nextTab: 'Next tab', previousTab: 'Previous tab' };

const BROWSER_NAMES = new Set(['chrome', 'msedge', 'edge', 'arc', 'orion', 'zen', 'zen browser', 'duckduckgo', 'librewolf', 'waterfox', 'floorp', 'vivaldi', 'sigmaos', 'dia', 'comet', 'thorium', 'yandex', 'whale', 'naver whale', 'epiphany', 'gnome web', 'konqueror', 'helium', 'ungoogled chromium']);
const BROWSER_FAMILY = /^(?:google chrome|chromium|microsoft edge|mozilla firefox|firefox|safari|brave(?: browser)?|opera)(?: .*)?$/;
const BROWSER_BUNDLES = /^(?:com\.google\.chrome|org\.chromium\.chromium|com\.microsoft\.edgemac|org\.mozilla\.firefox|com\.apple\.safari|com\.apple\.safaritechnologypreview|com\.brave\.browser|com\.operasoftware\.opera|company\.thebrowser\.(?:browser|dia)|com\.vivaldi\.vivaldi|app\.zen-browser\.zen|com\.kagi\.kagimacos)(?:\..*)?$/;

/** Whether an app (its name as reported, or its bundle id) is a known web browser. */
export function isBrowser(name: string | undefined, bundleId?: string): boolean {
  if (bundleId && BROWSER_BUNDLES.test(bundleId.toLowerCase())) return true;
  if (!name) return false;
  const n = name.trim().toLowerCase().replace(/\.exe$/, '').trim();
  return BROWSER_NAMES.has(n) || BROWSER_FAMILY.test(n);
}

/* ---------- what a request asks for ---------- */

type Intent =
  | { kind: 'scroll'; dx: number; dy: number; pages?: undefined; chip: string }
  | { kind: 'pages'; pages: number; chip: string }
  | { kind: 'repeat'; scale: 1 | 0.5; chip: string }
  | { kind: 'press'; keys: string[]; chip: string }
  | { kind: 'click'; button: 'left' | 'right'; count: 1 | 2; chip: string }
  | { kind: 'type'; text: string }
  | { kind: 'open'; target: string; link: boolean };

const DIRECTION: Readonly<Record<string, [number, number]>> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const hiDirection = (word: string): 'up' | 'down' => (rx(`^${DOWN}$`).test(word) ? 'down' : 'up');
const pagesChip = (dir: 'up' | 'down', pages: number) => `Scroll ${dir} ` + (pages === 0.5 ? 'half a page' : pages === 1 ? 'a page' : `${pages} pages`);

function scrollIntent(dir: string, notches: number, chipAmount = ''): Intent {
  const [sx, sy] = DIRECTION[dir]!;
  return { kind: 'scroll', dx: sx * notches, dy: sy * notches, chip: `Scroll ${dir}${chipAmount}` };
}

function hindiAmount(little: string | undefined, lot: string | undefined, times: string | undefined): [number, string] | undefined {
  if (times) {
    const n = Number(times);
    return n >= 1 && n <= MAX_NOTCHES ? [n, ` ${n}`] : undefined;
  }
  if (little) return [1, ' a bit'];
  if (lot) return [LOT_NOTCHES, ' a lot'];
  return [DEFAULT_NOTCHES, ''];
}

function hindiPages(word: string | undefined): number | undefined {
  if (!word) return 1;
  const w = word.toLowerCase();
  if (['aadha', 'adha', foldHindi('आधा')].includes(w)) return 0.5;
  const n = NUM_HI[w] ?? (/^\d+$/.test(w) ? Number(w) : undefined);
  return n !== undefined && n >= 1 && n <= MAX_PAGES ? n : undefined;
}

function openName(raw: string): string | undefined {
  let name = raw.trim();
  name = name.replace(/^(?:the|my|mera|meri|मेरा|मेरी)\s+/iu, '');
  name = name.replace(/\s+(?:app|application|ऐप|एप)$/iu, '').replace(/\s+(?:folder|फ़ोल्डर|फोल्डर)$/iu, '').trim();
  if (!name || name.length > OPEN_NAME_CHARS || name.split(/\s+/).length > OPEN_NAME_WORDS) return undefined;
  if (!/^[\p{L}\p{M}\p{N}_ .'&+~/-]+$/u.test(name)) return undefined;
  const words = name.toLowerCase().split(/\s+/);
  if (ARTICLE.has(words[0]!) || words.some((w) => TASKY.has(w))) return undefined;
  if (['tab', 'window', 'it', 'this', 'that', 'up', 'a new tab', 'new tab', 'naya tab', 'ise', 'use', 'yeh', 'ye', 'woh', 'isko', 'usko', 'इसे', 'उसे', 'यह', 'वह'].includes(name.toLowerCase())) return undefined;
  return name;
}

function chord(words: string, platform: HeyAppuPlatform): string[] | undefined {
  const ws = words.replace(/^(?:the)\s+/i, '').replace(/\s+(?:key|keys|button|बटन|की)$/iu, '').trim().split(/[\s+]+/).filter(Boolean);
  if (!ws.length || ws.length > 5) return undefined;
  return parseChord(ws.join('+'), platform);
}

function linkIntent(rest: string): Intent | 'none' | undefined {
  const r = rest.trim();
  const target = isQuotedText(r) ? inner(r) : r;
  if (!isQuotedText(r) && /\s/.test(r)) return 'none';
  const link = instantLink(target);
  return link ? { kind: 'open', target: link, link: true } : 'none';
}

function intentOf(request: string, context: InstantContext): Intent | null {
  const platform = context.platform;
  // a link first, before closing punctuation is taken off: a final "!" may be the address's
  const openEn = /^open\s+(.+)$/isu.exec(request);
  const openHi = OPEN_HI.exec(request);
  for (const rest of [openEn?.[1], openHi?.[1]]) {
    if (rest === undefined) continue;
    const link = linkIntent(rest);
    if (link && link !== 'none') return link;
  }

  const s = trimEnd(request, CLOSING).trim();
  if (!s) return null;
  const low = s.replace(/\s+/g, ' ').toLowerCase();
  const verbMatch = /^(\S+)\s+([\s\S]*)$/u.exec(s);
  const verb = (verbMatch?.[1] ?? s).toLowerCase();
  const rest = (verbMatch?.[2] ?? '').trim();
  const quoted = QUOTES.test(s);

  // quoted words are text to act on, never a shortcut ("search 'undo'")
  if (!quoted) {
    for (const [name, pattern] of SHORTCUTS) {
      if (!pattern.test(low)) continue;
      if (BROWSER_ONLY.has(name) && !context.app?.browser) return null;
      return { kind: 'press', keys: shortcutKeys(name, platform), chip: SHORTCUT_CHIP[name] };
    }
  }

  if (verb === 'type' && rest) {
    const body = isQuotedText(rest) ? inner(rest) : rest;
    if (!isQuotedText(rest) && (ARTICLE.has(body.split(/\s+/)[0]!.toLowerCase()) || isTasky(body))) return null;
    return typeable(body) ? { kind: 'type', text: body } : null;
  }
  const typeHi = TYPE_HI_AFTER.exec(s) ?? TYPE_HI_BEFORE.exec(s);
  if (typeHi) {
    const raw = typeHi[1]!.trim();
    const body = isQuotedText(raw) ? inner(raw) : raw;
    if (!isQuotedText(raw) && isTasky(body)) return null;
    return typeable(body) ? { kind: 'type', text: body } : null;
  }

  if (verb === 'open' && rest) {
    const name = openName(rest);
    return name ? { kind: 'open', target: name, link: false } : null;
  }
  if (openHi) {
    const name = openName(openHi[1]!);
    return name ? { kind: 'open', target: name, link: false } : null;
  }

  if (low.length > 80) return null;

  let m = SCROLL_EN.exec(low);
  if (m) {
    const dir = m[1]!;
    if (m[2]) {
      const n = Number(m[2]);
      return n >= 1 && n <= MAX_NOTCHES ? scrollIntent(dir, n, ` ${n}`) : null;
    }
    const word = m[3];
    if (!word) return scrollIntent(dir, DEFAULT_NOTCHES);
    if (word === 'a lot' || word === 'lots') return scrollIntent(dir, LOT_NOTCHES, ' a lot');
    if (word === 'more') return scrollIntent(dir, DEFAULT_NOTCHES);
    return scrollIntent(dir, 1, ' a bit');
  }
  for (const pattern of SCROLL_HI_RX) {
    const h = pattern.exec(low);
    if (!h) continue;
    const g = h.groups ?? {};
    const amount = hindiAmount(g.little, g.lot, g.times);
    if (!amount) return null;
    return scrollIntent(hiDirection(g.dir!), amount[0], amount[1]);
  }

  m = PAGE_EN.exec(low);
  if (m) {
    const dir = m[1] as 'up' | 'down';
    if (m[2]) return { kind: 'pages', pages: dir === 'down' ? 0.5 : -0.5, chip: pagesChip(dir, 0.5) };
    const n = NUM_EN[m[3]!] ?? Number(m[3]);
    if (!(n >= 1 && n <= MAX_PAGES)) return null;
    return { kind: 'pages', pages: dir === 'down' ? n : -n, chip: pagesChip(dir, n) };
  }
  m = PAGE_KEY_EN.exec(low);
  if (m) {
    const dir = m[2] as 'up' | 'down';
    return { kind: 'pages', pages: dir === 'down' ? 1 : -1, chip: pagesChip(dir, 1) };
  }
  for (const pattern of PAGE_HI_RX) {
    const h = pattern.exec(low);
    if (!h) continue;
    const [countWord, dirWord] = pattern === PAGE_HI_RX[0] ? [h[1], h[2]!] : [h[2], h[1]!];
    const pages = hindiPages(countWord);
    if (pages === undefined) return null;
    const dir = hiDirection(dirWord);
    return { kind: 'pages', pages: dir === 'down' ? pages : -pages, chip: pagesChip(dir, pages) };
  }

  const another = ANOTHER_PAGE_EN.test(low) || ANOTHER_PAGE_HI.test(low);
  if (another) {
    if (recentScroll(context)) return { kind: 'repeat', scale: 1, chip: 'Again' };
    // a bare "another" means nothing without a scroll just before
    if (/^another(?: one)?$/.test(low)) return null;
    return { kind: 'pages', pages: 1, chip: pagesChip('down', 1) };
  }

  m = TAB_EN.exec(low) ?? TAB_HI.exec(low);
  if (m) {
    const next = ['next', 'agla', 'agle', foldHindi('अगला'), foldHindi('अगले')].includes(m[1]!.toLowerCase());
    const name: Shortcut = next ? 'nextTab' : 'previousTab';
    return { kind: 'press', keys: shortcutKeys(name, platform), chip: SHORTCUT_CHIP[name] };
  }
  m = ZOOM.exec(low);
  if (m) {
    const name: Shortcut = ['in', foldHindi('इन')].includes(m[1]!.toLowerCase()) ? 'zoomIn' : 'zoomOut';
    return { kind: 'press', keys: shortcutKeys(name, platform), chip: SHORTCUT_CHIP[name] };
  }

  if (verb === 'press' && rest) {
    const keys = chord(rest, platform);
    return keys ? { kind: 'press', keys, chip: `Press ${chordLabel(keys, platform)}` } : null;
  }
  m = PRESS_HI.exec(low);
  if (m) {
    const keys = chord(m[1]!, platform);
    return keys ? { kind: 'press', keys, chip: `Press ${chordLabel(keys, platform)}` } : null;
  }

  m = CLICK_EN.exec(low) ?? CLICK_HI.exec(low);
  if (m) {
    const how = m[1]?.toLowerCase();
    if (how === 'double' || how === foldHindi('डबल')) return { kind: 'click', button: 'left', count: 2, chip: 'Double click' };
    if (how === 'right' || how === foldHindi('राइट')) return { kind: 'click', button: 'right', count: 1, chip: 'Right click' };
    return { kind: 'click', button: 'left', count: 1, chip: 'Click' };
  }

  m = REPEAT_EN.exec(low) ?? REPEAT_HI.exec(low);
  if (m && recentScroll(context)) return { kind: 'repeat', scale: m[2] ? 0.5 : 1, chip: m[2] ? 'A little more' : 'Again' };
  return null;
}

function recentScroll(context: InstantContext): { dx: number; dy: number } | undefined {
  const last = context.lastScroll;
  if (!last || last.line.verb !== 'scroll') return undefined;
  const age = context.now - last.at;
  if (!(age >= 0 && age <= L.scrollRepeatMs)) return undefined;
  const { dx, dy } = last.line;
  return dx || dy ? { dx, dy } : undefined;
}

/** Half of `v`, at least one notch the same way. */
const half = (v: number) => (v ? Math.sign(v) * Math.max(1, Math.round(Math.abs(v) / 2)) : 0);

/** Where a scroll or click lands: the pointer when it is on the frame, else (scroll only) the frame's centre. */
function pointerOnFrame(context: InstantContext): { x: number; y: number } | undefined {
  const p = context.pointer;
  if (!p) return undefined;
  if (context.frame && !(p.x >= 0 && p.y >= 0 && p.x < context.frame.width && p.y < context.frame.height)) return undefined;
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

const NO_SCREEN = 'Hey Appu can\'t see the screen yet';

function plan(intent: Intent, context: InstantContext): InstantMatch {
  const lines = (line: HeyAppuLine, chip: string): InstantMatch => ({ kind: 'lines', lines: [line], chip: clipChip(chip) });
  const at = pointerOnFrame(context) ?? (context.frame ? { x: Math.floor(context.frame.width / 2), y: Math.floor(context.frame.height / 2) } : undefined);
  switch (intent.kind) {
    case 'scroll':
      if (!at) return { kind: 'refused', reason: NO_SCREEN };
      return lines({ verb: 'scroll', x: at.x, y: at.y, dx: stepsToNotches(intent.dx, context.platform), dy: stepsToNotches(intent.dy, context.platform) }, intent.chip);
    case 'pages': {
      if (!at || !context.frame) return { kind: 'refused', reason: NO_SCREEN };
      return lines({ verb: 'scroll', x: at.x, y: at.y, dx: 0, dy: pxToNotches(intent.pages * context.frame.height * PAGE_SHARE, context.platform) }, intent.chip);
    }
    case 'repeat': {
      const last = recentScroll(context)!;
      if (!at) return { kind: 'refused', reason: NO_SCREEN };
      const dx = intent.scale === 1 ? last.dx : half(last.dx);
      const dy = intent.scale === 1 ? last.dy : half(last.dy);
      const dir = dy > 0 ? 'down' : dy < 0 ? 'up' : dx > 0 ? 'right' : 'left';
      return lines({ verb: 'scroll', x: at.x, y: at.y, dx, dy }, intent.scale === 1 ? `Scroll ${dir} again` : `Scroll ${dir} a little more`);
    }
    case 'press':
      return lines({ verb: 'press', keys: intent.keys }, intent.chip);
    case 'click': {
      const p = pointerOnFrame(context);
      if (!p) return { kind: 'refused', reason: 'Point at what to click, then say "click"' };
      const line: HeyAppuLine = intent.count === 2 ? { verb: 'double', x: p.x, y: p.y } : { verb: 'click', x: p.x, y: p.y, button: intent.button, count: 1 };
      return lines(line, intent.chip);
    }
    case 'type':
      return lines({ verb: 'type', text: intent.text }, `Type “${short(intent.text, 40)}”`);
    case 'open': {
      const error = linkError(intent.target);
      if (error) return { kind: 'refused', reason: error };
      if (intent.target.length > L.openChars) return { kind: 'refused', reason: 'That address is too long to open' };
      return lines({ verb: 'open', target: intent.target }, `Open ${short(intent.target, 80)}`);
    }
  }
}

/**
 * The instant command `utterance` asks for: its lines and the island's chip, a stop, a refusal (no planner fallback),
 * or null to send it to the planner.
 */
export const matchInstant: MatchInstant = (utterance, context) => {
  if (typeof utterance !== 'string' || utterance.length > L.typeChars + 32) return null;
  const trimmed = utterance.trim();
  if (!trimmed || /[\n\r\u2028\u2029]/.test(trimmed)) return null;
  const request = strip(trimmed);
  if (!request) return null;
  if (isStopUtterance(trimmed)) return { kind: 'stop' };
  const intent = intentOf(request, context);
  return intent ? plan(intent, context) : null;
};
