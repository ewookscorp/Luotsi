import { LOCALES, type LocaleCode } from './locales';
import type { AreaTranslations, Dictionary } from './types';

/** Areas' strings joined, by language (what `addTranslations` takes). */
export function joinAreas(areas: readonly AreaTranslations[]): Partial<Record<LocaleCode, Dictionary>> {
  const out: Partial<Record<LocaleCode, Dictionary>> = {};
  for (const { code } of LOCALES) {
    if (code === 'en') continue;
    out[code] = Object.assign({}, ...areas.map((a) => a[code] ?? {}));
  }
  return out;
}
