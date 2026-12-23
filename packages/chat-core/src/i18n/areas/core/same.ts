import type { LocaleCode } from '../../locales';

/** Hey Appu is a name */
const name = ['settings.page.heyAppu'];

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  es: name,
  fr: name,
  de: name,
  it: name,
  'pt-BR': name,
  nl: name,
  pl: name,
  tr: name,
  uk: name,
  ru: name,
  ar: name,
  hi: name,
  bn: name,
  id: name,
  vi: name,
  th: name,
  ja: name,
  'zh-CN': name,
  ko: name,
};
