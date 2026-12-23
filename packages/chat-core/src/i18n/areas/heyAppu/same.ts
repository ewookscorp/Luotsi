import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  es: ['heyAppu.clock.app'],
  fr: ['heyAppu.clock.app', 'heyAppu.settings.routines'],
  de: ['heyAppu.clock.app'],
  it: ['heyAppu.clock.app'],
  'pt-BR': ['heyAppu.clock.app'],
  nl: ['heyAppu.clock.app', 'heyAppu.settings.routines'],
  id: ['heyAppu.clock.app'],
};
