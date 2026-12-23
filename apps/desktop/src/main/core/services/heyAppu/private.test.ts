import { describe, expect, it } from 'vitest';
import { matchPrivateApp, privateAppName, resolvePrivateApp, type RunningApp } from './private';

const apps: RunningApp[] = [
  { pid: 501, name: 'Notes', bundleId: 'com.apple.Notes', path: '/System/Applications/Notes.app', windows: 1 },
  { pid: 502, name: 'Figma', bundleId: 'com.figma.Desktop', path: '/Applications/Figma.app', windows: 2 },
  { pid: 503, name: 'Music', bundleId: 'com.apple.Music', path: '/System/Applications/Music.app', windows: 0 },
];

describe('Private mode app', () => {
  it('finds the app by bundle id, in any case', () => {
    expect(matchPrivateApp('COM.figma.desktop', apps)).toEqual({ ok: true, app: { pid: 502, name: 'Figma', bundleId: 'com.figma.Desktop' } });
  });

  it('finds the app by its path, with or without a trailing slash', () => {
    expect(matchPrivateApp(' /System/Applications/Notes.app/ ', apps)).toEqual({ ok: true, app: { pid: 501, name: 'Notes', bundleId: 'com.apple.Notes' } });
  });

  it('never takes a name for a bundle id, or a bundle id for a path', () => {
    expect(matchPrivateApp('Notes', apps)).toEqual({ ok: false, reason: 'not-running' });
    expect(matchPrivateApp('/Applications/com.figma.Desktop', apps)).toEqual({ ok: false, reason: 'not-running' });
  });

  it('says when the app is not running', () => {
    expect(matchPrivateApp('/Applications/Linear.app', apps)).toEqual({ ok: false, reason: 'not-running' });
    expect(matchPrivateApp('com.linear', [])).toEqual({ ok: false, reason: 'not-running' });
  });

  it('refuses to guess when more than one copy is running', () => {
    const two = [...apps, { pid: 777, name: 'Figma', bundleId: 'com.figma.Desktop', path: '/Applications/Figma.app', windows: 1 }];
    expect(matchPrivateApp('com.figma.Desktop', two)).toEqual({ ok: false, reason: 'ambiguous' });
  });

  it('says when the app shows no window', () => {
    expect(matchPrivateApp('com.apple.Music', apps)).toEqual({ ok: false, reason: 'no-window' });
  });

  it('names an app by its path or bundle id', () => {
    expect(privateAppName('/Applications/Visual Studio Code.app/')).toBe('Visual Studio Code');
    expect(privateAppName('com.apple.Notes')).toBe('com.apple.Notes');
  });

  it('asks for the running apps afresh on every run', async () => {
    let now: RunningApp[] = apps;
    let asked = 0;
    const source = { runningApps: async () => { asked++; return now; } };
    expect((await resolvePrivateApp(source, 'com.apple.Notes')).ok).toBe(true);
    now = [];
    expect(await resolvePrivateApp(source, 'com.apple.Notes')).toEqual({ ok: false, reason: 'not-running' });
    expect(asked).toBe(2);
  });
});
