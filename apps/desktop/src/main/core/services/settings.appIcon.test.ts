import { describe, expect, it } from 'vitest';
import { SettingsSchema, type Settings } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { silentLogger } from '../util';
import { SettingsService } from './settings';

/** a settings service on a store that writes JSON, as settings.json is, and reads it back */
function setup(saved: Record<string, unknown> = SettingsSchema.parse({})) {
  let file = JSON.stringify(saved);
  const events: string[] = [];
  const ctx = {
    log: silentLogger,
    store: { settings: { get: () => SettingsSchema.parse(JSON.parse(file)), set: (s: Settings) => { file = JSON.stringify(s); } } },
    bus: { emit: (event: string) => { events.push(event); } },
  } as unknown as CoreCtx;
  return { service: new SettingsService(ctx), events, file: () => JSON.parse(file) as Record<string, unknown> };
}

describe('an app icon pick saved by an older version', () => {
  it('loads without it, and the next save drops it', () => {
    const h = setup({ appIcon: 'christmas', theme: 'dark' });
    expect(h.service.get()).not.toHaveProperty('appIcon');
    expect(h.service.get().theme).toBe('dark');
    h.service.update({ theme: 'light' });
    expect(h.file()).not.toHaveProperty('appIcon');
    expect(h.service.get().theme).toBe('light');
    expect(h.events).toEqual(['settings.updated']);
  });

  it('is ignored when an older app sends it', () => {
    const h = setup();
    h.service.update({ appIcon: 'dark' } as Partial<Settings>);
    expect(h.file()).not.toHaveProperty('appIcon');
  });
});
