import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  de: ['shared.effort.minimal', 'shared.effort.ultra'],
  fr: ['shared.effort.minimal', 'shared.effort.ultra'],
  es: ['shared.effort.ultra'],
  it: ['shared.effort.ultra'],
  'pt-BR': ['shared.effort.ultra'],
  nl: ['shared.effort.ultra'],
  pl: ['shared.effort.ultra'],
  tr: ['shared.effort.ultra'],
  id: ['shared.effort.ultra'],
};
