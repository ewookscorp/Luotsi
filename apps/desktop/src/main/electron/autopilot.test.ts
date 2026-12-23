import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Autopilot } from './autopilot';

let root: string, dir: string, file: string, pilot: Autopilot;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'luotsi-pilot-'));
  dir = join(root, 'project');
  file = join(root, 'state.json');
  mkdirSync(dir);
  pilot = new Autopilot(file);
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

it('keeps feedback separate for older events and restores a dismissed event across restarts', async () => {
  await pilot.grant('a',dir);
  for (const name of ['one','two','three']) {
    writeFileSync(join(dir,name),name);
    await pilot.check('a');
  }
  const events = pilot.view('a').history;
  pilot.feedback('a', events[1]!.at, true);
  pilot.feedback('a', events[0]!.at, false);
  pilot = new Autopilot(file);
  const restored = pilot.view('a').history;
  expect(restored.map(x => x.done)).toEqual([true,false,false]);
  expect(restored[1]!.until).toBeGreaterThan(Date.now());
  expect(restored[2]!.until).toBe(0);
  pilot.feedback('a',events[0]!.at,false,true);
  expect(new Autopilot(file).view('a').history[0]?.done).toBe(false);
});

it('reviews existing files once in work mode without inventing file changes', async () => {
  writeFileSync(join(dir,'empty.txt'),'');
  pilot.mode('a','work');
  await pilot.grant('a',dir);
  await pilot.grant('b',dir);
  pilot.mode('b','work');
  await pilot.tick(['a','b']);
  await pilot.tick(['a','b']);
  for (const id of ['a','b']) {
    expect(pilot.view(id).history).toHaveLength(1);
    expect(pilot.view(id).history[0]).toMatchObject({changes:[],report:{total:1,empty:['empty.txt']}});
  }
});

it('prepares bounded local reports without opening file contents and forgets them on revocation', async () => {
  writeFileSync(join(dir,'invoice.pdf'),'private');
  await pilot.grant('a',dir);
  pilot.mode('a','work');
  writeFileSync(join(dir,'invoice (1).pdf'),'another');
  writeFileSync(join(dir,'invoice (2).pdf'),'different size');
  writeFileSync(join(dir,'blank.txt'),'');
  await pilot.tick(['a']);
  const first = pilot.view('a').history[0]!;
  expect(first.report?.copies).toHaveLength(1);
  expect(first.report?.copies[0]?.sort()).toEqual(['invoice (1).pdf','invoice.pdf']);
  expect(first.report?.empty).toEqual(['blank.txt']);
  expect(pilot.report('a',first.at,true)).not.toMatch(/private|another|different size/);
  for (const data of ['a','aa']) {
    writeFileSync(join(dir,'blank.txt'),data);
    await pilot.tick(['a']);
  }
  pilot = new Autopilot(file);
  expect(pilot.view('a').history[0]?.report?.repeated).toEqual(['blank.txt']);
  expect(pilot.report('a',first.at,false)).toContain('Possible copies');
  pilot.forget('a');
  expect(pilot.report('a',first.at,false)).toBeUndefined();
  expect(readFileSync(file,'utf8')).not.toContain('invoice');
});

it('coalesces notices, respects quiet hours, pause and opt-in, and throttles across restart', async () => {
  vi.useFakeTimers({toFake:['Date']});
  try {
    vi.setSystemTime(new Date(2026,1,1,23));
    await pilot.grant('a',dir);
    const change = async (name:string) => {
      writeFileSync(join(dir,name),name);
      await pilot.tick(['a']);
    };
    await change('one');
    expect(pilot.takeNotice(['a'])).toBe(false);
    pilot.alerts('a',true);
    pilot.nights(true);
    await change('two');
    expect(pilot.takeNotice(['a'])).toBe(false);
    vi.setSystemTime(new Date(2026,1,2,8));
    pilot.pause(true);
    expect(pilot.takeNotice(['a'])).toBe(false);
    pilot.pause(false);
    expect(pilot.takeNotice(['a'])).toBe(true);
    await change('three');
    pilot = new Autopilot(file);
    expect(pilot.takeNotice(['a'])).toBe(false);
    vi.setSystemTime(new Date(2026,1,2,9));
    expect(pilot.takeNotice(['a'])).toBe(true);
    expect(pilot.takeNotice(['a'])).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('remembers only a chosen task for its owner and can erase it', () => {
  pilot.initialize('a');
  pilot.welcomeDone('a','Prepare agenda');
  pilot = new Autopilot(file);
  expect(pilot.view('a').task).toBe('Prepare agenda');
  expect(pilot.view('b').task).toBeUndefined();
  pilot.welcomeDone('a');
  expect(pilot.view('a').task).toBe('Prepare agenda');
  pilot.forgetTask('a');
  expect(readFileSync(file,'utf8')).not.toContain('Prepare agenda');
});

it('offers daily planning once per local day per bot even after restart', () => {
  vi.useFakeTimers({toFake:['Date']});
  try {
    vi.setSystemTime(new Date(2026,1,1,7,59));
    pilot.initialize('a');
    pilot.daily('a',true);
    expect(pilot.view('a').due).toBe(false);
    vi.setSystemTime(new Date(2026,1,1,8));
    expect(pilot.view('a').due).toBe(true);
    pilot.welcomeDone('a');
    pilot = new Autopilot(file);
    expect(pilot.view('a').due).toBe(false);
    vi.setSystemTime(new Date(2026,1,2,9));
    expect(pilot.view('a').due).toBe(true);
    expect(pilot.view('b').due).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('mutes chat across midnight and resumes at eight local time', () => {
  vi.useFakeTimers({toFake:['Date']});
  try {
    pilot.nights(true);
    pilot = new Autopilot(file);
    for (const hour of [21,22,23,0,7,8]) {
      vi.setSystemTime(new Date(2026,1,1,hour,0));
      expect(pilot.view('a').quiet).toBe(hour >= 22 || hour < 8);
    }
    expect(pilot.view('a').paused).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('offers help to the first bot without granting access or transferring defaults', async () => {
  pilot.initialize('a');
  expect(pilot.view('a')).toMatchObject({mode:'suggest',folder:''});
  expect(pilot.view('b').mode).toBe('off');
  pilot.mode('a','off');
  pilot = new Autopilot(file);
  pilot.initialize('a');
  expect(pilot.view('a').mode).toBe('off');
  await pilot.tick(['b']);
  pilot.initialize('b');
  expect(pilot.view('b').mode).toBe('off');
});

it('fails closed on damaged state and refuses its own storage directory', async () => {
  await expect(pilot.grant('a',root)).rejects.toThrow();
  writeFileSync(file, '{"entries":{}}');
  pilot = new Autopilot(file);
  pilot.initialize('a');
  expect(pilot.view('a')).toMatchObject({paused:true,mode:'off'});
});

it('tracks only direct files, never contents or linked directories, and suppresses repeats after restart', async () => {
  mkdirSync(join(dir,'nested'));
  symlinkSync(root,join(dir,'link'),'junction');
  writeFileSync(join(dir,'report.txt'),'first');
  await pilot.grant('a',dir);
  writeFileSync(join(dir,'nested','hidden.txt'),'secret');
  writeFileSync(join(dir,'report.txt'),'confidential text');
  writeFileSync(join(dir,'new.txt'),'other');
  await pilot.tick(['a','b']);
  const event = pilot.view('a').history[0]!;
  expect(event.changes).toHaveLength(2);
  expect(event.changes).toContainEqual({ name:'report.txt',kind:'edited' });
  expect(pilot.view('b').history).toHaveLength(0);
  expect(readFileSync(file,'utf8')).not.toMatch(/hidden.txt|confidential text|secret/);
  pilot.feedback('a',event.at,true);
  expect(pilot.view('a').snooze).toBeGreaterThan(Date.now());
  pilot.feedback('a',event.at,false);
  pilot = new Autopilot(file);
  await pilot.tick(['a']);
  expect(pilot.view('a').seen).toBe(event.at);
  expect(pilot.view('a').history).toHaveLength(1);
});

it('respects global and individual stops and forgets history when changing folders', async () => {
  await pilot.grant('a',dir);
  await pilot.grant('b',dir);
  pilot.mode('b','off');
  pilot.pause(true);
  writeFileSync(join(dir,'new'),'ok');
  await pilot.tick(['a','b']);
  expect(pilot.view('a').history).toEqual([]);
  pilot.pause(false);
  await pilot.tick(['a','b']);
  expect(pilot.view('a').history).toHaveLength(1);
  expect(pilot.view('b').history).toEqual([]);
  mkdirSync(join(root,'other'));
  await pilot.grant('a',join(root,'other'));
  expect(pilot.view('a').history).toEqual([]);
  await pilot.tick([]);
  expect(pilot.view('a').folder).toBe('');
});

it('refuses a replacement folder and ignores a scan interrupted by pause', async () => {
  await pilot.grant('a',dir);
  writeFileSync(join(dir,'file'),'ok');
  const pending = pilot.check('a');
  pilot.pause(true);
  await pending;
  expect(pilot.view('a').history).toEqual([]);
  pilot.pause(false);
  renameSync(dir,join(root,'old'));
  mkdirSync(dir);
  await pilot.check('a');
  expect(pilot.view('a').error).toBe(true);
  expect(pilot.view('a').history).toEqual([]);
});
