import { describe, expect, it } from 'vitest';
import type { HeyAppuRunRecord } from '@appubot/protocol';
import { savedAppName } from '../settings/sections/HeyAppuKept';
import { dayGroup, ms, runLog } from './History';

const NOON = new Date(2026, 11, 16, 12).getTime();
const HOUR = 3_600_000;

describe("Hey Appu's history", () => {
  it('groups runs by today, yesterday and earlier, from local midnight', () => {
    expect(dayGroup(new Date(2026, 11, 16, 0, 1).getTime(), NOON)).toBe(0);
    expect(dayGroup(new Date(2026, 11, 15, 23, 59).getTime(), NOON)).toBe(1);
    expect(dayGroup(new Date(2026, 11, 15, 0, 0).getTime(), NOON)).toBe(1);
    expect(dayGroup(NOON - 49 * HOUR, NOON)).toBe(2);
  });

  it('writes times in ms under a second and seconds above', () => {
    expect(ms(38)).toBe('38 ms');
    expect(ms(1_800)).toBe('1.8 s');
  });

  it('copies a run as a plain log, each step with its clocks', () => {
    const run: HeyAppuRunRecord = {
      runId: 'r1', request: { text: 'Archive it', origin: 'voice', at: Date.UTC(2026, 11, 16, 6) }, mode: 'background', endedAt: 0, status: 'done', app: 'Mail',
      steps: [{ cmdId: 'c1', label: 'Press "Archive"', verb: 'elPress', state: 'done', at: 0, origin: 'planner', clocks: { think: 450, person: 1_800 }, reason: 'risky-name' }],
    };
    expect(runLog(run, (k) => k.split('.').pop()!)).toBe([
      'Archive it',
      '2026-12-16T06:00:00.000Z · background · Mail · done',
      '1. Press "Archive" [done, risky-name] think 450 ms · you 1.8 s',
    ].join('\n'));
  });
});

describe('a saved app in Settings', () => {
  it('shows its own name, else a name from its path or bundle id', () => {
    expect(savedAppName('com.apple.mail', 'Mail')).toBe('Mail');
    expect(savedAppName('C:/Program Files/Slack/slack.exe')).toBe('slack.exe');
    expect(savedAppName('/Applications/Notes.app/')).toBe('Notes');
    expect(savedAppName('com.tinyspeck.slackmacgap')).toBe('slackmacgap');
  });
});
