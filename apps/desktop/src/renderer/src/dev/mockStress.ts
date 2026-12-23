/**
 * Dev-only: `?stress=long` stretches the seed (very long names, many routines, skills, devices and channels) and
 * `?stress=empty` empties the lists, so the audit can see how Settings, the panels and the editors hold up.
 * `?stress=worst` is real people's data at its worst, mixed across rows: a 60-letter name (the New bot field's limit),
 * a one-letter name with no job or title, a 36-letter title, names in Devanagari, Arabic and Japanese, an emoji first,
 * an email with no place to break, long chat titles and previews, many routines and skills.
 */
import type { Snapshot } from '@appubot/protocol';

/**
 * `?heavy=1`: a long-used install for the page-switch bench (apps/desktop/bench/switch.mjs): 60 more workflows, the
 * Marketplace's bots and skills ten times over, and the Library twenty times over. Pair it with `roster=many` and
 * `long=600` for a crowded sidebar and a long chat.
 */
export const mockHeavy = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('heavy') === '1';

/** `n` copies of `list`, each copy's ids made its own by `copy` */
export const heavyCopies = <T>(list: readonly T[], n: number, copy: (x: T, i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => list.map((x) => copy(x, i))).flat();

const LONG = 'Extraordinarily Long Bot Name That Keeps Going Well Past Any Sensible Width';

export function stressSnapshot(s: Snapshot): Snapshot {
  const q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  const mode = q.get('stress');
  if (mode === 'empty') return { ...s, routines: [], skills: [], devices: [], channels: [] };
  if (mode === 'worst') return worstSnapshot(s);
  if (mode !== 'long') return s;
  const [first, ...rest] = s.bots;
  const bots = first ? [{ ...first, name: LONG, job: `${LONG}: the job line runs on and on so that it wraps or truncates somewhere sensible` }, ...rest] : s.bots;
  const botId = first?.id ?? '';
  const routines = Array.from({ length: 14 }, (_, i) => ({
    ...s.routines[0]!, id: `rt_long_${i}`, botId,
    name: i === 0 ? `${LONG} routine that summarises everything every single morning` : `Routine number ${i + 1}`,
    enabled: i % 3 !== 0,
  }));
  const skills = Array.from({ length: 16 }, (_, i) => ({
    ...s.skills[i % s.skills.length]!, botId,
    name: i === 0 ? 'a-very-long-skill-name-that-goes-on-and-on-without-any-spaces-to-break-it' : `skill-${i + 1}`,
    description: i === 0 ? `${LONG}. ${LONG}. ${LONG}.` : s.skills[i % s.skills.length]!.description,
  }));
  const devices = [
    { ...s.devices[0]!, name: `${LONG} iPhone 17 Pro Max` },
    ...Array.from({ length: 8 }, (_, i) => ({ ...s.devices[1]!, id: `dev_long_${i}`, name: `Test phone ${i + 1}` })),
  ];
  const providers = s.providers.map((p) => (p.id === 'cursor' ? { ...p, auth: { ...p.auth!, account: 'someone.with.a.really.long.email.address@an-equally-long-company-domain.example.com' } } : p));
  return { ...s, bots, routines, skills, devices, providers };
}

const EMAIL = 'bartholomew.fitzgerald@northwind-industries-holdings.example.com';
const WORST_NAMES: { name: string; job: string; title?: string; color: string; shape: Snapshot['bots'][number]['shape'] }[] = [
  { name: 'हिसाब-किताब सहायक', job: 'जीएसटी रिटर्न और मासिक खर्चों का हिसाब', color: '#14B8A6', shape: 'hex' },
  { name: '🧾 Receipts', job: 'Scans every receipt', color: '#F59E0B', shape: 'drop' },
  { name: 'مساعد البريد الوارد', job: 'يرتب البريد كل صباح', title: 'البريد', color: '#8B5CF6', shape: 'cloud' },
  { name: '経理アシスタント', job: '請求書と経費の整理', title: 'Head of Finance and Operations, APAC', color: '#EC4899', shape: 'circle' },
];

function worstSnapshot(s: Snapshot): Snapshot {
  const [first, second, ...rest] = s.bots;
  if (!first || !second) return s;
  const now = Date.now();
  const bots = [
    { ...first, name: 'Aleksandra Wiśniewska-Kowalczyk’s Quarterly Research Helper', job: 'Reads every investor update, board deck and customer call note, then drafts the quarterly letter' },
    { ...second, name: 'J', job: '', title: undefined },
    ...rest,
    ...WORST_NAMES.map((w, i) => ({ ...second, ...w, id: `bot_worst_${i}`, slug: `worst-${i}`, mainThreadId: undefined, pinned: false, chief: false, createdAt: now - (i + 2) * 86_400_000, updatedAt: now - (i + 2) * 3_600_000 })),
  ];
  const threads = s.threads.map((t, i) => (i === 0
    ? { ...t, title: `Re: Fwd: Invoice INV-2026-000184 from ${EMAIL} (third reminder)`, lastMessagePreview: `Sent the reconciled sheet to ${EMAIL}; https://docs.example.com/spreadsheets/d/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT/edit#gid=0` }
    : i === 1 ? { ...t, title: 'Q' }
    : t));
  const botId = first.id;
  const routines = Array.from({ length: 12 }, (_, i) => ({
    ...s.routines[0]!, id: `rt_worst_${i}`, botId,
    name: i === 0 ? `Summarise new mail from ${EMAIL} every weekday at 9:00` : i === 1 ? 'X' : i === 2 ? 'हर सोमवार बिक्री की रिपोर्ट' : `Weekly check ${i + 1}`,
    enabled: i % 4 !== 1,
  }));
  const skills = s.skills.length ? Array.from({ length: 14 }, (_, i) => ({
    ...s.skills[i % s.skills.length]!, botId,
    name: i === 0 ? 'northwind-holdings-quarterly-investor-update-pdf-extractor' : i === 1 ? 'x' : `skill-${i + 1}`,
    description: i === 0 ? `Pulls the tables out of the quarterly investor update PDFs that ${EMAIL} sends and turns them into one sheet.` : i === 1 ? '' : s.skills[i % s.skills.length]!.description,
  })) : s.skills;
  const devices = s.devices.map((d, i) => (i === 0 ? { ...d, name: 'Aleksandra’s iPhone 17 Pro Max (work)' } : d));
  const providers = s.providers.map((p) => (p.auth ? { ...p, auth: { ...p.auth, account: EMAIL } } : p));
  return { ...s, bots, threads, routines, skills, devices, providers };
}
