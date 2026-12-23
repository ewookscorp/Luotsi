import { describe, expect, it } from 'vitest';
import {
  MEMORY_LOAD_MAX, appendMemory, capMemory, entryKey, forgetInMemory, memoryIsEmpty, memoryPreface, memoryTemplate,
  keywordRecall, memoryFacts, parseMemoryChanges, pickMemory, replaceInMemory, searchWords,
  applyMemoryChanges, relatedFacts, aboutIsEmpty, aboutPreface, aboutTemplate, ABOUT_MAX, applyTidy, groupLabel, isMemoryNotice, parseCleanup,
} from './memory';

const DAY = '2026-10-15';

describe('memory', () => {
  it('starts empty from its template', () => {
    expect(memoryIsEmpty(memoryTemplate('Appu'))).toBe(true);
    expect(memoryIsEmpty('')).toBe(true);
    expect(memoryIsEmpty(`${memoryTemplate('Appu')}- [2026-10-01] Likes tea\n`)).toBe(false);
    expect(memoryPreface(memoryTemplate('Appu'), { botName: 'Appu' })).toBeNull();
  });

  it('appends dated one-line entries, newest last, and skips what it already says', () => {
    let m = memoryTemplate('Appu');
    const a = appendMemory(m, '  Invoices are in INR\n with 18% GST ', DAY);
    expect(a.added).toBe(true);
    expect(a.entry).toBe('- [2026-10-15] Invoices are in INR with 18% GST');
    m = a.memory;
    m = appendMemory(m, 'Accountant: Priya', '2026-10-16').memory;
    expect(m.trimEnd().split('\n').slice(-2)).toEqual(['- [2026-10-15] Invoices are in INR with 18% GST', '- [2026-10-16] Accountant: Priya']);
    // the same fact again (another day, other case, a full stop) is not added twice
    const again = appendMemory(m, '- invoices are in INR with 18% GST.', '2026-10-20');
    expect(again.added).toBe(false);
    expect(again.memory).toBe(m);
    // a file the user edited without a trailing newline still gets its own line
    expect(appendMemory('# Memory\n- one', 'two', DAY).memory).toBe('# Memory\n- one\n- [2026-10-15] two\n');
    expect(entryKey('- [2026-01-02] Likes Tea!')).toBe('likes tea');
  });

  it('replaces the one matching line, or explains why it could not', () => {
    const m = '# Memory\n\n- [2026-10-01] Accountant: Priya\n  - [2026-10-01] CC her on invoices\n- [2026-10-02] Prefers short answers\n';
    const r = replaceInMemory(m, 'accountant:  PRIYA', 'Accountant: Ravi (ravi@ledger.in)', DAY);
    expect(r).toMatchObject({ ok: true, removed: ['- [2026-10-01] Accountant: Priya'], added: '- [2026-10-15] Accountant: Ravi (ravi@ledger.in)' });
    expect(r.ok && r.memory).toBe('# Memory\n\n- [2026-10-15] Accountant: Ravi (ravi@ledger.in)\n  - [2026-10-01] CC her on invoices\n- [2026-10-02] Prefers short answers\n');
    // a nested entry keeps its indent
    const nested = replaceInMemory(m, 'CC her', 'CC Ravi on invoices', DAY);
    expect(nested.ok && nested.memory).toContain('\n  - [2026-10-15] CC Ravi on invoices\n');
    // an empty text removes the line
    const removed = replaceInMemory(m, 'short answers', '', DAY);
    expect(removed.ok && removed.memory).toBe('# Memory\n\n- [2026-10-01] Accountant: Priya\n  - [2026-10-01] CC her on invoices\n');
    expect(replaceInMemory(m, 'nothing like this', 'x', DAY)).toEqual({ ok: false, reason: 'none', matches: [] });
    expect(replaceInMemory(m, '2026-10-01', 'x', DAY)).toMatchObject({ ok: false, reason: 'many', matches: ['- [2026-10-01] Accountant: Priya', '- [2026-10-01] CC her on invoices'] });
    // headings are never matched
    expect(replaceInMemory(m, 'Memory', 'x', DAY)).toMatchObject({ ok: false, reason: 'none' });
  });

  it('forgets every matching line', () => {
    const m = '# Memory\n- [2026-10-01] Goa trip in December\n- [2026-10-02] Goa: book the villa\n- [2026-10-03] Likes tea\n';
    const f = forgetInMemory(m, 'goa');
    expect(f.removed).toEqual(['- [2026-10-01] Goa trip in December', '- [2026-10-02] Goa: book the villa']);
    expect(f.memory).toBe('# Memory\n- [2026-10-03] Likes tea\n');
    expect(forgetInMemory(m, 'coffee')).toEqual({ memory: m, removed: [] });
  });

  it('caps what a new session gets: the title, a marker, then the newest lines', () => {
    const short = '# Memory\n- one\n';
    expect(capMemory(short)).toEqual({ text: '# Memory\n- one', omitted: 0 });
    const lines = Array.from({ length: 400 }, (_, i) => `- [2026-01-01] fact number ${i} ${'x'.repeat(40)}`);
    const big = `# Memory - Appu\n\nPinned: the user is Sarthak.\n\n${lines.join('\n')}\n`;
    const { text, omitted } = capMemory(big, 4000);
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.startsWith('# Memory - Appu\n\nPinned: the user is Sarthak.\n')).toBe(true);
    expect(text.endsWith('fact number 399 ' + 'x'.repeat(40))).toBe(true);
    expect(text).not.toContain('fact number 0 ');
    expect(text).toContain(`[… ${omitted} older lines left out: read_memory shows all of it …]`);
    expect(omitted).toBeGreaterThan(300);
    // the default cap
    expect(capMemory(big).text.length).toBeLessThanOrEqual(MEMORY_LOAD_MAX);
    // a single huge line is cut, not dropped
    const huge = capMemory(`- ${'y'.repeat(9000)}`, 1000);
    expect(huge.text.length).toBeLessThanOrEqual(1000);
    expect(huge.text).toContain('yyy');
  });

  it('wraps the memory for a new session, saying when it was cut', () => {
    const m = `${memoryTemplate('Appu')}- [2026-10-01] Likes tea\n`;
    const p = memoryPreface(m, { botName: 'Appu' })!;
    expect(p.startsWith('<memory>\n')).toBe(true);
    expect(p.endsWith('\n</memory>')).toBe(true);
    expect(p).toContain("This is Appu's memory (MEMORY.md in your folder)");
    expect(p).toContain('- [2026-10-01] Likes tea');
    expect(p).not.toContain('left out');
    const long = memoryPreface(`# M\n${Array.from({ length: 50 }, (_, i) => `- fact ${i}`).join('\n')}`, { botName: 'Appu', max: 200 })!;
    expect(long).toContain('older lines are left out here (recall searches them, read_memory shows all of it)');
    expect(long).toContain('look things up with recall');
  });

  it('reads the facts, with the ones under a Pinned heading marked', () => {
    const m = '# Memory - Appu\n\nIntro.\n\n## Pinned\n\n- Name is Sarthak\n\n## Facts\n\n- [2026-10-01] Likes tea\n  * nested\n';
    expect(memoryFacts(m)).toEqual([
      { index: 6, line: '- Name is Sarthak', text: 'Name is Sarthak', day: null, pinned: true },
      { index: 10, line: '- [2026-10-01] Likes tea', text: 'Likes tea', day: '2026-10-01', pinned: false },
      { index: 11, line: '  * nested', text: 'nested', day: null, pinned: false },
    ]);
    expect(memoryFacts('### pinned\n- a\n# Other\n- b').map((x) => x.pinned)).toEqual([true, false]);
  });

  it('finds facts by shared words while there is no search model', () => {
    const m = '# M\n- [2026-01-01] Accountant is Suresh Iyer\n- [2026-02-01] GST is filed quarterly by Suresh\n- [2026-03-01] Likes tea\n';
    expect(keywordRecall(m, 'who files our GST? Suresh?').map((x) => x.text)).toEqual(['GST is filed quarterly by Suresh', 'Accountant is Suresh Iyer']);
    expect(keywordRecall(m, 'the and of')).toEqual([]);
    expect(keywordRecall(m, 'coffee')).toEqual([]);
    expect(searchWords('Rohan\'s e-mail: rohan@kira.in, #ops!')).toEqual(new Set(["rohan's", 'e-mail', 'rohan@kira.in', 'ops']));
  });

  it('cuts a long memory by relevance: top, pinned, the relevant, the newest, in file order', () => {
    const facts = Array.from({ length: 300 }, (_, i) => `- [2026-01-01] fact number ${i} ${'x'.repeat(40)}`);
    const m = `# Memory - Appu\n\nIntro line.\n\n## Pinned\n\n- The user is Sarthak\n\n## Facts\n\n${facts.join('\n')}\n`;
    const lineOf = (n: number) => m.split('\n').findIndex((l) => l.includes(`fact number ${n} `));
    const { text, omitted } = pickMemory(m, [lineOf(17), lineOf(3)], 3000);
    expect(text.length).toBeLessThanOrEqual(3000);
    expect(text.startsWith('# Memory - Appu\n\nIntro line.')).toBe(true);
    expect(text).toContain('## Pinned\n- The user is Sarthak');
    expect(text).toContain('## Facts');
    // in the file's order, not the search's
    expect(text.indexOf('fact number 3 ')).toBeLessThan(text.indexOf('fact number 17 '));
    expect(text).toContain('fact number 299 ');
    expect(text).toContain('fact number 292 ');
    expect(text).not.toContain('fact number 100 ');
    expect(text).toContain(`[… ${omitted} other entries left out here: recall finds them, read_memory shows all of it …]`);
    expect(omitted).toBeGreaterThan(250);
    // a memory that fits comes back whole, whatever the search said
    expect(pickMemory('# M\n- a\n- b\n', [2])).toEqual({ text: '# M\n- a\n- b', omitted: 0 });
    const p = memoryPreface(m, { botName: 'Appu', max: 3000, relevant: [lineOf(17)] })!;
    expect(p).toContain("only its pinned entries, the ones closest to this thread's first message and the newest are here");
    expect(p).toContain('fact number 17 ');
  });

  it('reads the changes out of a reply to the capture turn', () => {
    expect(parseMemoryChanges('NONE')).toEqual([]);
    expect(parseMemoryChanges(' none. ')).toEqual([]);
    expect(parseMemoryChanges([
      'Here you go:', 'ADD Works from Bengaluru', '- PIN: Allergic to peanuts', 'REPLACE 3 Eats eggs now; still no meat',
      '**DROP #5**', 'drop 5', 'replace 2: Prefers INR', 'not a change', '* Ships on Fridays', 'ABOUT Has a daughter, Meera (7)',
    ].join('\n'))).toEqual([
      { kind: 'add', text: 'Works from Bengaluru' },
      { kind: 'pin', text: 'Allergic to peanuts' },
      { kind: 'replace', n: 3, text: 'Eats eggs now; still no meat' },
      { kind: 'drop', n: 5 },
      { kind: 'replace', n: 2, text: 'Prefers INR' },
      { kind: 'add', text: 'Ships on Fridays' },
      { kind: 'about', text: 'Has a daughter, Meera (7)' },
    ]);
    expect(parseMemoryChanges(Array.from({ length: 12 }, (_, i) => `ADD f${i}`).join('\n'))).toHaveLength(8);
    expect(parseMemoryChanges(`ADD ${'z'.repeat(600)}\nADD ok`)).toEqual([{ kind: 'add', text: 'ok' }]);
  });

  it('shows a capture the facts closest to the conversation and the newest, in file order', () => {
    const m = ['# Memory - Appu', '', ...Array.from({ length: 20 }, (_, i) => `- fact ${i}`), ''].join('\n');
    expect(relatedFacts(m, [])).toHaveLength(12);
    const picked = relatedFacts(m, [2 + 4, 2 + 1]).map((f) => f.text);
    expect(picked.slice(0, 2)).toEqual(['fact 1', 'fact 4']);
    expect(picked.at(-1)).toBe('fact 19');
    expect(relatedFacts('# M\n\n- a\n- b\n', [3]).map((f) => f.text)).toEqual(['a', 'b']);
  });

  it('applies a capture: adds, pins, replaces and drops', () => {
    const before = [memoryTemplate('Appu').trimEnd(), '- [2026-01-02] Is vegetarian; no eggs.', '- [2026-01-03] Lives in Pune.', '- [2026-01-04] Uses Zoho Books.', ''].join('\n');
    const related = memoryFacts(before);
    const { memory: after, ops } = applyMemoryChanges(before, [
      { kind: 'replace', n: 1, text: 'Eats eggs now; still no meat' },
      { kind: 'drop', n: 3 },
      { kind: 'add', text: 'Moved to Bengaluru in November' },
      { kind: 'add', text: 'lives in pune' },
      { kind: 'pin', text: 'Allergic to peanuts' },
      { kind: 'drop', n: 9 },
    ], related, DAY);
    expect(after).toBe([
      '# Memory - Appu', '', 'Durable facts and preferences learned while working with the user.', '',
      '## Pinned', '', `- [${DAY}] Allergic to peanuts`, '', '## Facts', '',
      `- [${DAY}] Eats eggs now; still no meat`, '- [2026-01-03] Lives in Pune.', `- [${DAY}] Moved to Bengaluru in November`, '',
    ].join('\n'));
    expect(memoryFacts(after).filter((f) => f.pinned).map((f) => f.text)).toEqual(['Allergic to peanuts']);
    expect(ops.map((o) => o.kind)).toEqual(['replace', 'drop', 'add', 'add']);
    // a second pin goes under the same heading
    const again = applyMemoryChanges(after, [{ kind: 'pin', text: 'Never call before 10am' }], [], DAY).memory;
    expect(memoryFacts(again).filter((f) => f.pinned).map((f) => f.text)).toEqual(['Allergic to peanuts', 'Never call before 10am']);
  });

  it('leaves About you changes to About you', () => {
    const m = '# M\n\n- [2026-01-02] Lives in Pune.\n';
    expect(applyMemoryChanges(m, [{ kind: 'about', text: 'Has a daughter' }], [], DAY)).toEqual({ memory: m, ops: [] });
  });

  it('carries About you first in a new thread, short, and nothing while it is only the template', () => {
    expect(aboutIsEmpty(aboutTemplate())).toBe(true);
    expect(aboutPreface(aboutTemplate())).toBeNull();
    const about = `${aboutTemplate()}- [2026-11-01] Name is Rohan; lives in Pune\n`;
    expect(aboutPreface(about)).toMatch(/^<about-you>\n[^\n]+\n\n# About you\n[\s\S]*- \[2026-11-01\] Name is Rohan; lives in Pune\n<\/about-you>$/);
    const long = aboutTemplate() + Array.from({ length: 200 }, (_, i) => `- fact ${i} about the user and what they like`).join('\n');
    expect(aboutPreface(long)!.length).toBeLessThan(ABOUT_MAX + 300);
    expect(aboutPreface(long)).toContain('fact 199 ');
  });

  it('reads a clean-up reply into changes and makes them while their lines are still there', () => {
    const m = ['# M', '', '- [2026-04-01] Monthly burn is about 38 lakh rupees.', '- [2026-09-01] Monthly burn is now about 52 lakh rupees.', '- [2026-03-01] Team calls happen on Google Meet.', '- [2026-10-01] Team calls moved from Google Meet to Zoom.', '- [2026-01-01] Runway is 14 months.', '- [2026-02-01] Runway is 14 months as of April.', ''].join('\n');
    const f = memoryFacts(m);
    const groups = [[f[0]!, f[1]!], [f[2]!, f[3]!], [f[4]!, f[5]!]];
    expect(groupLabel(0)).toBe('A');
    expect(groupLabel(27)).toBe('AB');
    const found = parseCleanup('Here:\nMERGE A: Monthly burn is about 52 lakh rupees\n- DROP B1\nDROP B2\nKEEP C\nDROP Z1\nMERGE A: again', groups);
    expect(found).toEqual([
      { kind: 'merge', lines: [f[0]!.line, f[1]!.line], text: 'Monthly burn is about 52 lakh rupees' },
      { kind: 'drop', lines: [f[2]!.line] },
    ]);
    const merged = applyTidy(m, found[0]!, DAY)!;
    expect(memoryFacts(merged).map((x) => x.text)).toEqual(['Monthly burn is about 52 lakh rupees', 'Team calls happen on Google Meet.', 'Team calls moved from Google Meet to Zoom.', 'Runway is 14 months.', 'Runway is 14 months as of April.']);
    expect(memoryFacts(applyTidy(merged, found[1]!, DAY)!).map((x) => x.text)).not.toContain('Team calls happen on Google Meet.');
    // edited since: not applied
    expect(applyTidy(m.replace('38 lakh', '40 lakh'), found[0]!, DAY)).toBeNull();
  });

  it('drops a fact only when a newer one in its group stays, and never touches pinned facts', () => {
    const m = ['# M', '', '## Pinned', '', '- [2026-01-01] Allergic to peanuts.', '', '## Facts', '', '- [2026-02-01] Allergic to peanuts and cashews.', '- [2026-05-01] Works at Acme.', '- [2026-03-01] Works at Initech.', ''].join('\n');
    const f = memoryFacts(m);
    expect(f[0]!.pinned).toBe(true);
    // the pinned fact leaves its group, which is then too small to ask about
    expect(parseCleanup('DROP A1\nMERGE A: Allergic to cashews', [[f[0]!, f[1]!]])).toEqual([]);
    // the older job goes; the newer one never does, since nothing newer stays
    expect(parseCleanup('DROP A2', [[f[2]!, f[3]!]])).toEqual([{ kind: 'drop', lines: [f[3]!.line] }]);
    expect(parseCleanup('DROP A1', [[f[2]!, f[3]!]])).toEqual([]);
    // a line that is pinned by the time the change is made is left alone
    const pinnedNow = ['# M', '', '## Pinned', '', f[0]!.line, f[3]!.line, '', '## Facts', '', f[1]!.line, f[2]!.line, ''].join('\n');
    expect(applyTidy(pinnedNow, { kind: 'drop', lines: [f[3]!.line] }, DAY)).toBeNull();
  });

  it('knows the memory lines older versions left in chats', () => {
    expect(isMemoryNotice({ parts: [{ type: 'system', text: 'Saved 2 facts to memory', memory: { changeId: 'mch_1' } }] })).toBe(true);
    expect(isMemoryNotice({ parts: [{ type: 'system', text: "Appu has 1 suggestion to tidy its memory: they're in its Memory tab" }] })).toBe(true);
    expect(isMemoryNotice({ parts: [{ type: 'system', text: 'Mon Bot a 3 suggestions pour ranger sa mémoire : elles sont dans son onglet Mémoire' }] })).toBe(true);
    expect(isMemoryNotice({ parts: [{ type: 'system', text: 'Appu 有 2 条整理记忆的建议：在“记忆”标签页中' }] })).toBe(true);
    expect(isMemoryNotice({ parts: [{ type: 'system', text: 'AppuBot updated to 2026.1201.1' }] })).toBe(false);
    expect(isMemoryNotice({ parts: [{ type: 'text', text: "Appu has 1 suggestion to tidy its memory: they're in its Memory tab" }] })).toBe(false);
    expect(isMemoryNotice({ parts: [] })).toBe(false);
  });

  it('leaves a line alone when it changed since the capture saw it', () => {
    const m = '# M\n\n- [2026-01-02] Lives in Pune.\n';
    const related = memoryFacts(m);
    const now = m.replace('Pune.', 'Pune (Baner).');
    expect(applyMemoryChanges(now, [{ kind: 'drop', n: 1 }, { kind: 'replace', n: 1, text: 'x' }], related, DAY)).toEqual({ memory: now, ops: [] });
  });
});
