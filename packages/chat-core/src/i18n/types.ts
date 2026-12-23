import type { LocaleCode } from './locales';

/** a plural form English lacks but a language has (`tn()` picks it with `Intl.PluralRules`) */
export type PluralExtra = `${string}_zero` | `${string}_two` | `${string}_few` | `${string}_many`;

/**
 * One language's strings for one area: the keys of that area's English (`en.ts` beside it), plus the plural forms the
 * language has that English lacks. Typed partial so a half-done file still compiles; `i18n.test.ts` checks it is whole.
 */
export type Translation<E> = { [K in keyof E]?: string } & { [plural: PluralExtra]: string };

/** a dictionary as `t()` reads it: any key to its string */
export type Dictionary = Record<string, string>;

/** an area's strings in every language but English */
export type AreaTranslations = Partial<Record<LocaleCode, Dictionary>>;
