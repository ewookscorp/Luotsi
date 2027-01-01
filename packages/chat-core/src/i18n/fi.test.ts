import { afterEach, describe, expect, it } from 'vitest';
import fi from './languages/fi';
import { en } from './en';
import { addTranslations, checkTranslation, getLocale, matchLocale, setLocale, t, tn } from './index';
import { loadLocale } from './locale';
afterEach(() => setLocale('en'));
describe('Luotsi Finnish interface', () => {
  it('loads Finnish independently and follows Finnish system locales', async () => {
    expect(await loadLocale('fi')).toEqual(fi);
    expect(matchLocale(['fi-FI', 'en'])).toBe('fi');
    addTranslations({ fi }); setLocale('fi');
    expect(getLocale()).toBe('fi');
    expect(t('shared.screen.youControl')).toBe('Sinä ohjaat');
    expect(t('shared.screen.giveBack')).toBe('Palauta ohjaus');
    expect(t('shared.screen.hasControl', {name:'Otto'})).toBe('Otto ohjaa');
    expect(t('general.language.title')).toBe('Käyttöliittymän kieli');
    expect(t('settings.page.connections')).toBe('Yhteydet');
    expect(t('composer.message', { name: 'Testi' })).toBe('Viesti botille Testi');
    expect(tn('apps.cd.addedN', 2)).toBe('Lisätty 2 liitintä');
  });
  it('preserves parameters and translates every supplied phrase, with an explicit incomplete-coverage boundary', () => {
    const issues = checkTranslation(en, fi, 'fi');
    expect(issues.extra).toEqual([]);
    expect(issues.missing.filter(key => /^(shared|cloud)\.screen\./.test(key))).toEqual([]);
    expect(issues.placeholders).toEqual([]);
    expect(issues.untranslated).toEqual([]);
    // Missing keys remain visible in the translation report and use English; never count fallback as translation.
    expect(issues.missing.length).toBeGreaterThan(0);
    const required = ['common.cancel', 'settings.page.general', 'settings.page.appearance', 'general.openAtLogin',
      'general.onScreen', 'onboarding.agents.title', 'onboarding.perms.title', 'agents.custom.key', 'agents.add.title',
      'apps.cd.addTitle', 'apps.cd.signIn', 'prefs.connectors.none', 'library.title'];
    for (const key of required) expect(fi[key], key).toBeTruthy();
  });
});
