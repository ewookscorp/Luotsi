/**
 * Whether one language's strings are a whole translation of an English source: every key there (and every plural
 * form the language has, by `Intl.PluralRules`), no key the source lacks, the same {parameters}, and no sentence
 * left in English. Both apps' tests run it over every area and every language.
 */
import type { Dictionary } from './types';

export interface TranslationIssues {
  /** keys (or plural forms) the source has and the translation lacks */
  missing: string[];
  /** keys the translation has and the source doesn't */
  extra: string[];
  /** keys whose {parameters} differ from the source's */
  placeholders: string[];
  /** keys whose text is the English, word for word */
  untranslated: string[];
}

const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;
const params = (s: string): Set<string> => new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!));

/** English left as it is: a sentence of two or more lower-case words (a product name like "Claude Code" is fine) */
function looksEnglish(value: string, source: string): boolean {
  if (value !== source) return false;
  const words = source.replace(/\{\w+\}/g, ' ').match(/\b[a-z]{2,}\b/g) ?? [];
  return words.length >= 2;
}

/**
 * The plural forms a language needs for counts people see (0 to 1,000): Russian's one/few/many/other, Arabic's six,
 * Japanese's other alone. Spanish, French, Italian and Portuguese have a "many" only for millions, which `tn()`
 * reads as "other", so it isn't asked for.
 */
export function pluralForms(code: string): string[] {
  const rules = new Intl.PluralRules(code);
  const forms = new Set<string>();
  for (let n = 0; n <= 1000; n++) forms.add(rules.select(n));
  return rules.resolvedOptions().pluralCategories.filter((f) => forms.has(f));
}

export function checkTranslation(source: Dictionary, dict: Dictionary, code: string, sameAllowed: readonly string[] = []): TranslationIssues {
  const forms = pluralForms(code);
  const bases = new Map<string, Set<string>>();
  for (const [k, v] of Object.entries(source)) {
    const m = PLURAL.exec(k);
    if (!m) continue;
    const set = bases.get(m[1]!) ?? new Set<string>();
    for (const p of params(v)) set.add(p);
    bases.set(m[1]!, set);
  }
  const issues: TranslationIssues = { missing: [], extra: [], placeholders: [], untranslated: [] };
  const allowed = new Set(sameAllowed);
  for (const [k, v] of Object.entries(source)) {
    if (PLURAL.test(k)) continue;
    const got = dict[k];
    if (got === undefined) { issues.missing.push(k); continue; }
    const want = params(v);
    const have = params(got);
    if (want.size !== have.size || [...want].some((p) => !have.has(p))) issues.placeholders.push(k);
    if (!allowed.has(k) && looksEnglish(got, v)) issues.untranslated.push(k);
  }
  for (const [base, want] of bases) {
    for (const form of forms) {
      const k = `${base}_${form}`;
      const got = dict[k];
      if (got === undefined) { issues.missing.push(k); continue; }
      // a form may leave the number out ("one phone", Arabic's "no phones"); every other parameter stays
      const have = params(got);
      if ([...have].some((p) => !want.has(p)) || [...want].some((p) => p !== 'count' && !have.has(p))) issues.placeholders.push(k);
      const en = source[k] ?? source[`${base}_other`]!;
      if (!allowed.has(k) && looksEnglish(got, en)) issues.untranslated.push(k);
    }
  }
  for (const k of Object.keys(dict)) {
    const m = PLURAL.exec(k);
    if (m && bases.has(m[1]!)) { if (!new Intl.PluralRules(code).resolvedOptions().pluralCategories.includes(m[2] as Intl.LDMLPluralRule)) issues.extra.push(k); continue; }
    if (!(k in source)) issues.extra.push(k);
  }
  return issues;
}

/**
 * The keys a source file reads by name (`t` or `tn` of a quoted dotted key), for the check that every one is a real
 * key: a misspelt key would show as itself. Keys built at run time from a template aren't seen.
 */
export function keysUsed(source: string): { key: string; plural: boolean }[] {
  const out: { key: string; plural: boolean }[] = [];
  for (const m of source.matchAll(/(?<![\w.$])(tn?)\(\s*(['"`])([\w\-]+(?:\.[\w\-]+)+)\2/g)) out.push({ key: m[3]!, plural: m[1] === 'tn' });
  return out;
}

/** The keys `keysUsed` found that `known` lacks (a plural by its `_other` form), as "file: key". */
export function unknownKeys(files: Record<string, string>, known: Dictionary): string[] {
  const bad: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    for (const { key, plural } of keysUsed(text)) if (!((plural ? `${key}_other` : key) in known)) bad.push(`${file}: ${key}`);
  }
  return bad;
}
