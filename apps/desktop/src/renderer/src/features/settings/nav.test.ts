// Modified for Luotsi: local desktop navigation, including retired destination handling.
import { describe, expect, it, vi } from 'vitest';
import { CALLS_TITLE, LIVE_CALL_TITLE, ON_DEVICE_TITLE, PERMISSIONS_TITLE, SETTINGS_PAGES, SETTINGS_PARTS, SETTINGS_PART_IDS, SETTINGS_SEARCH_ENTRIES, SHOW_COMPUTER_SETTINGS, VAULT_TITLE, settingAnchorId, settingsPage, settingsPart } from './nav';
import { searchSettings, settingRows } from './settingsSearch';
import { SETTINGS_PAGE_IDS, getState, setState, settingsPageOf, settingsPartAnchor, ui, type SettingsSection } from '../../lib/store';

/** Settings' search as the overlay and the palette run it: pages, sections and settings, the palette's ranking */
const rankSettingsSearch = (query: string, limit: number) => searchSettings(settingRows(), query).slice(0, limit).map((r) => ({ section: r.section, title: r.label }));
/** where an id lands: the page Settings shows, and the place on it */
const at = (id: SettingsSection | 'cloud', target?: string) => { ui.openSettings(id, target); return [getState().settingsSection, getState().settingsTarget]; };

describe('settings nav', () => {
  it('is one short list of pages, in order', () => {
    expect(SETTINGS_PAGES.map((p) => [p.id, p.label])).toEqual([
      ['general', 'General'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['bots', 'Bots'], ['voice', 'Voice'],
      ...(SHOW_COMPUTER_SETTINGS ? [['computer', 'Computer use']] : []),
      ['connections', 'Connections'], ['data', 'Data'], ['about', 'About'],
    ]);
    expect(SETTINGS_PAGE_IDS.length).toBeLessThanOrEqual(10);
  });

  it('gives every page an icon and a name of its own', () => {
    expect(new Set(SETTINGS_PAGES.map((p) => p.icon)).size).toBe(SETTINGS_PAGES.length);
    expect(new Set(SETTINGS_PAGES.map((p) => p.label)).size).toBe(SETTINGS_PAGES.length);
    for (const p of SETTINGS_PAGES) expect(p.description, p.id).not.toBe('');
  });

  it('opens supported sections and ignores retired destinations', () => {
    const on: Record<string, string[]> = {
      general: ['keyboard'],
      account: ['team'],
      bots: ['global', 'instructions', 'providers'],
      voice: ['heyAppu'],
      connections: ['apps', 'vault', 'channels', 'devices', 'api'],
      data: ['storage', 'backups', 'import', 'transfer'],
      about: ['whats-new'],
    };
    for (const [page, ids] of Object.entries(on)) {
      for (const id of ids) {
        if (['team','apps','devices','transfer','whats-new'].includes(id)) {
          ui.openSettings('general');
          expect(at(id as SettingsSection),id).toEqual(['general',null]);
          continue;
        }
        expect(at(id as SettingsSection), id).toEqual([page, `settings-part-${id}`]);
        expect(settingsPage(id as SettingsSection).id, id).toBe(page);
      }
    }
    // none is left out
    expect([...SETTINGS_PART_IDS].sort()).toEqual(Object.values(on).flat().sort());
    // a page opens at its top
    for (const id of SETTINGS_PAGE_IDS) {
      if (id === 'account') { ui.openSettings('general'); expect(at(id)).toEqual(['general',null]); }
      else expect(at(id), id).toEqual([id, null]);
    }
    // an id no page has (a link from a newer version) opens General
    expect(at('nowhere' as never)).toEqual(['general', null]);
    ui.closeSettings();
  });

  it('opens a row that is named, over its section', () => {
    expect(at('vault', settingAnchorId(VAULT_TITLE))).toEqual(['connections', 'setting-saved-items']);
    ui.closeSettings();
  });

  it('keeps legacy billing links inactive while Usage still opens its page', () => {
    ui.openSettings('about');
    for (const id of ['billing', 'cloud'] as const) {
      ui.openSettings(id);
      expect([getState().settingsSection, getState().billingOpen], id).toEqual(['about', false]);
      ui.closeBilling();
    }
    ui.openSettings('usage');
    expect([getState().settingsSection, getState().mainPage]).toEqual([null, 'usage']);
    setState({ mainPage: null });
    expect(['billing', 'usage'].map((id) => settingsPage(id as SettingsSection).id)).toEqual(['general', 'general']);
    expect(['billing', 'usage'].map((id) => settingsPartAnchor(id as SettingsSection))).toEqual([null, null]);
  });

  it('opens Permissions on the page its rows are on, at its group', () => {
    const page = settingsPageOf('permissions');
    expect(page).toBe(SHOW_COMPUTER_SETTINGS ? 'computer' : 'notifications');
    expect(at('permissions', settingAnchorId(PERMISSIONS_TITLE))).toEqual([page, 'setting-permissions']);
    expect(settingsPage('permissions').id).toBe(SHOW_COMPUTER_SETTINGS ? 'computer' : 'notifications');
    ui.closeSettings();
  });

  it('counts each visit, so the place Settings is already at can be asked for again', () => {
    const before = getState().settingsVisit;
    expect(at('backups')).toEqual(at('backups'));
    expect(getState().settingsVisit).toBe(before + 2);
    ui.closeSettings();
  });

  it('has every section and every setting on a page of the nav', () => {
    const pages = new Set<string>(SETTINGS_PAGES.map((p) => p.id));
    for (const p of SETTINGS_PARTS) {
      if (p.id === 'usage') expect(settingsPartAnchor(p.id)).toBeNull();
      else expect(pages.has(p.page), p.id).toBe(true);
    }
    for (const e of SETTINGS_SEARCH_ENTRIES) {
      if (e.section === 'usage') {
        ui.openSettings(e.section,settingAnchorId(e.title));
        expect(getState().mainPage).toBe('usage');
        setState({mainPage:null,settingsTarget:null});
      } else if (settingsPageOf(e.section) !== 'computer' || SHOW_COMPUTER_SETTINGS) {
        expect(pages.has(settingsPageOf(e.section)), e.title).toBe(true);
      }
    }
    // a section is named once
    expect(new Set(SETTINGS_PARTS.map((p) => p.id)).size).toBe(SETTINGS_PARTS.length);
  });

  it('slugs titles into stable anchors', () => {
    expect(settingAnchorId("Show the bot's cursor")).toBe('setting-show-the-bot-s-cursor');
    expect(settingAnchorId('macOS permissions')).toBe('setting-macos-permissions');
    expect(new Set(SETTINGS_SEARCH_ENTRIES.map((e) => settingAnchorId(e.title))).size).toBe(SETTINGS_SEARCH_ENTRIES.length);
  });
});

describe('settings search', () => {
  it('returns nothing for a blank query', () => {
    expect(rankSettingsSearch('  ', 10)).toEqual([]);
  });

  it('ranks title prefixes over word matches over keywords', () => {
    expect(rankSettingsSearch('color', 10).map((e) => e.title)[0]).toBe('Color scheme');
    // a keyword still finds it
    expect(rankSettingsSearch('theme', 10).map((e) => e.title)).toContain('Color scheme');
    expect(rankSettingsSearch('notif', 10).map((e) => [e.section, e.title]).slice(0, 3)).toEqual([['notifications', 'Notifications'], ['notifications', 'Desktop notifications'], ['notifications', 'Phone notifications']]);
    expect(rankSettingsSearch('botfather', 10).map((e) => e.title)).toEqual(['Bot token']);
    expect(rankSettingsSearch('tailnet', 10)).toEqual([{section:'providers',title:'Tailscale'}]);
  });

  it('falls back to the section name and honours the limit', () => {
    expect(rankSettingsSearch('telegram', 3).every((e) => e.section === 'channels')).toBe(true);
    expect(rankSettingsSearch('telegram', 3)).toHaveLength(3);
  });

  it('finds a section by its name, with the page it is on and its place there', () => {
    const first = (q: string) => searchSettings(settingRows(), q)[0];
    expect(first('vault')).toMatchObject({ section: 'vault', label: 'Vault', trail: 'Connections', anchor: 'settings-part-vault' });
    expect(first('shortcuts')).toMatchObject({ section: 'keyboard', label: 'Shortcuts', trail: 'General', anchor: 'settings-part-keyboard' });
    expect(first('backups')).toMatchObject({ section: 'backups', label: 'Backups', trail: 'Data', anchor: 'settings-part-backups' });
    expect(first('agents')).toMatchObject({ section: 'providers', label: 'Agents', trail: 'Bots', anchor: 'settings-part-providers' });
    expect(first('what’s new')?.section).not.toBe('whats-new');
    expect(first('billing')?.section).not.toBe('billing');
    expect(first('usage')).toMatchObject({ section: 'usage', label: 'Usage' });
  });

  it('says where a setting is: its page, then its section', () => {
    const first = (q: string) => searchSettings(settingRows(), q)[0];
    expect(first('bot token')).toMatchObject({ label: 'Bot token', trail: 'Connections › Channels', anchor: settingAnchorId('Bot token') });
    expect(first('keep logs')).toMatchObject({ label: 'Keep logs', trail: 'Data › Storage' });
    expect(first('color scheme')).toMatchObject({ label: 'Color scheme', trail: 'Appearance' });
    expect(first('about you')).toMatchObject({ label: 'About you', trail: 'Bots › Instructions' });
  });

  it('finds a page by its name and by the sections on it', () => {
    const pages = (q: string) => searchSettings(settingRows(), q).filter((r) => !r.trail).map((r) => r.section);
    expect(pages('connections')).toEqual(['connections']);
    expect(pages('data')[0]).toBe('data');
    expect(pages('bots')[0]).toBe('bots');
    expect(searchSettings(settingRows(), 'devices').map(r => r.section)).not.toContain('devices');
  });

  it('lists every section and every setting once', () => {
    const rows = settingRows();
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    for (const p of [...SETTINGS_PAGES, ...SETTINGS_PARTS]) expect(rows.some((r) => r.key === `tab:${p.id}`), p.id).toBe(true);
    // a setting that is a section's own name is that section's row, not a second one
    for (const e of SETTINGS_SEARCH_ENTRIES) expect(rows.filter((r) => r.label === e.title && r.section === e.section).length, e.title).toBe(1);
  });

  it('lands a choice of Calls on Calls: it has a row of its own only while it is in the way', () => {
    const rows = settingRows();
    for (const title of [LIVE_CALL_TITLE, ON_DEVICE_TITLE]) {
      expect(rows.find((r) => r.label === title), title).toMatchObject({ section: 'voice', anchor: settingAnchorId(CALLS_TITLE) });
    }
    // every other setting lands on its own row
    expect(rows.find((r) => r.label === CALLS_TITLE)?.anchor).toBe(settingAnchorId(CALLS_TITLE));
    expect(rows.filter((r) => r.anchor === settingAnchorId(CALLS_TITLE)).length).toBe(3);
  });
});

describe('Bots', () => {
  it('opens Autopilot from Finnish and English search terms', () => {
    for (const term of ['autopilot','päivänäkymä','folder monitoring']) {
      const row = searchSettings(settingRows(),term)[0]!;
      expect(row).toMatchObject({ section:'global', label:'Autopilot', anchor:'setting-autopilot' });
      expect(at(row.section,row.anchor)).toEqual(['bots','setting-autopilot']);
    }
    ui.closeSettings();
  });
  it('holds what every bot takes, what they know and are told, and the agents', () => {
    for (const [q, title] of [['model', 'Model'], ['full access', 'Every bot']] as const) {
      const r = searchSettings(settingRows(), q).find((x) => x.section === 'global');
      expect(r, q).toMatchObject({ section: 'global', label: title, trail: 'Bots', anchor: settingAnchorId(title) });
    }
    expect(rankSettingsSearch('about you', 1)[0]).toMatchObject({ section: 'instructions', title: 'About you' });
    expect(rankSettingsSearch('instructions', 1)[0]).toMatchObject({ section: 'instructions', title: 'Instructions' });
    expect(settingsPart('instructions')).toMatchObject({ page: 'bots', label: 'Instructions' });
  });
});

describe('voice settings', () => {
  it('keeps the voice page without the retired wake phrase', () => {
    expect(SETTINGS_PAGES.some((p) => p.id === 'voice')).toBe(true);
    expect(settingsPart('heyAppu')).toBeUndefined();
    expect(settingsPage('voice').description).not.toContain('Hey Appu');
  });

  it('finds its rows', () => {
    expect(rankSettingsSearch('whisper', 10).map((e) => e.title)).toEqual(['Speech model', 'Which language?', 'Storage']);
    expect(rankSettingsSearch('hindi', 1)[0]).toMatchObject({ section: 'voice', title: 'Speech model' });
    expect(rankSettingsSearch('kokoro', 1)[0]).toMatchObject({ section: 'voice', title: 'Voice model' });
    expect(rankSettingsSearch('remove', 10).map((e) => e.title)).toContain('Storage');
    expect(rankSettingsSearch('voice', 2).map((e) => [e.section, e.title])).toEqual([['voice', 'Voice'], ['voice', 'Voice model']]);
    expect(rankSettingsSearch('telegram voice', 10).map((e) => e.title)).toEqual(['Answer voice messages with voice']);
    expect(rankSettingsSearch('voice replies', 10).map((e) => e.title)).toEqual(['Answer voice messages with voice']);
  });
});

describe('account, billing and team', () => {
  it('keeps account and billing out of local desktop settings', () => {
    expect(SETTINGS_PAGES.filter((p) => /account|billing|usage|team|cloud/i.test(p.id))).toEqual([]);
    expect([...SETTINGS_PAGES, ...SETTINGS_PARTS].some((s) => (s.id as string) === 'cloud' || /cloud/i.test(s.label) || /AppuBot Cloud/.test(s.description))).toBe(false);
    expect(['billing','team'].map((id) => settingsPart(id as SettingsSection))).toEqual([undefined,undefined]);
  });

  it('does not route searches to retired services', () => {
    for (const query of ['invoice','sign out','invite','cloud','reset']) {
      expect(rankSettingsSearch(query, 12).filter(e => ['account','team','billing','devices'].includes(e.section))).toEqual([]);
    }
    // the "Only in the cloud" choice is gone
    expect(rankSettingsSearch('where your bots', 12).map((e) => e.title)).not.toContain('Where your bots work');
  });
});

describe('Hey Appu out of the product', () => {
  it('is no section of Voice and nothing the search finds, and its id still opens Voice', async () => {
    vi.resetModules();
    const { setHeyAppuAvailableForTests } = await import('@appubot/protocol');
    setHeyAppuAvailableForTests(false);
    const nav = await import('./nav');
    const { settingRows: rows } = await import('./settingsSearch');
    expect(nav.settingsPart('heyAppu')).toBeUndefined();
    expect(nav.settingsPage('voice').description).not.toContain('Hey Appu');
    expect(rows().some((r) => r.section === 'heyAppu' || /hey appu/i.test(r.label))).toBe(false);
    expect(nav.settingsPage('heyAppu').id).toBe('voice');
  });
});
