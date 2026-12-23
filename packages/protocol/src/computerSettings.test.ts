import { describe, expect, it } from 'vitest';
import { ComputerStatusSchema, SettingsSchema } from './entities';

describe('work in the background', () => {
  it('is on for new settings, with or without a computer block', () => {
    expect(SettingsSchema.parse({}).computer.background).toBe(true);
    expect(SettingsSchema.parse({ computer: {} }).computer.background).toBe(true);
  });

  it('is on for saved settings from before the switch existed', () => {
    expect(SettingsSchema.parse({ computer: { enabled: true, liveView: false, agentCursor: true } }).computer).toMatchObject({ liveView: false, background: true });
  });

  it('keeps a saved choice either way', () => {
    expect(SettingsSchema.parse({ computer: { background: false } }).computer.background).toBe(false);
    expect(SettingsSchema.parse({ computer: { background: true } }).computer.background).toBe(true);
  });

  it('reads as off from a computer whose status leaves it out (one from before background mode)', () => {
    const status = ComputerStatusSchema.parse({ backend: 'native', available: true, permissions: { accessibility: true, screenRecording: true } });
    expect(status.background).toBe(false);
  });
});

describe('quick turns', () => {
  it('is off for new settings and for saved ones from before it existed', () => {
    expect(SettingsSchema.parse({}).computer.quick).toBe(false);
    expect(SettingsSchema.parse({ computer: { enabled: true, background: false } }).computer.quick).toBe(false);
  });

  it('keeps a saved choice, and drops the old Fast computer use switch', () => {
    const c = SettingsSchema.parse({ computer: { fast: true, quick: true } }).computer;
    expect(c.quick).toBe(true);
    expect('fast' in c).toBe(false);
  });
});
