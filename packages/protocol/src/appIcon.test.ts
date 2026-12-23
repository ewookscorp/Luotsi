import { describe, expect, it } from 'vitest';
import { SettingsSchema } from './entities';
import { Methods } from './wire';

// Settings › Appearance had an app icon pick (`appIcon`: default, dark, christmas, newYear); the icon now follows the
// system. A settings file or a client from before still loads, without it.
describe('an app icon pick from an older version', () => {
  it('is dropped, and the rest of the settings kept', () => {
    for (const appIcon of ['default', 'dark', 'christmas', 'newYear', 'halloween']) {
      const s = SettingsSchema.parse({ appIcon, theme: 'dark' });
      expect(s).not.toHaveProperty('appIcon');
      expect(s.theme).toBe('dark');
    }
  });

  it('is gone after a save and a load', () => {
    const saved = JSON.parse(JSON.stringify(SettingsSchema.parse({ appIcon: 'newYear' })));
    expect(saved).not.toHaveProperty('appIcon');
  });

  it('is ignored when an older app sends it to settings.update', () => {
    expect(Methods['settings.update'].params.parse({ appIcon: 'christmas', theme: 'light' })).toEqual({ theme: 'light' });
  });
});
