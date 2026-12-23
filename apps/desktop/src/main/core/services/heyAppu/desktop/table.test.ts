import { describe, expect, it } from 'vitest';
import { buildTable, recheck, rowRole, type WalkedNode } from './table';

const area = { x: 0, y: 0, width: 1000, height: 800, pixelsWide: 1000, pixelsHigh: 800 };
const rect = (x: number, y: number, width = 80, height = 24) => ({ x, y, width, height });

describe('element tables on Windows and Linux', () => {
  it('lists controls in our words, layers first, and never a password field', () => {
    const nodes: WalkedNode[] = [
      { index: 0, role: 'Window', label: 'Sign in', rect: rect(0, 0, 1000, 800) },
      { index: 1, parent: 0, token: 't1', role: 'Edit', label: 'User name', value: 'maya', rect: rect(10, 100) },
      { index: 2, parent: 0, token: 't2', role: 'Edit', label: 'Password', rect: rect(10, 140) },
      { index: 3, parent: 0, token: 't3', role: 'Button', label: 'Sign in', rect: rect(10, 180), actions: ['invoke'] },
      { index: 4, parent: 0, token: 't4', role: 'Button', label: 'Help', enabled: false, rect: rect(10, 220) },
      { index: 5, parent: 0, role: 'Menu', label: 'File', rect: rect(300, 30, 200, 200) },
      { index: 6, parent: 5, token: 't6', role: 'MenuItem', label: 'Open', rect: rect(300, 40) },
      { index: 7, parent: 0, token: 't7', role: 'Text', label: 'Welcome', rect: rect(10, 20) },
    ];
    const { rows } = buildTable({ nodes, platform: 'windows', area, secure: [rect(10, 140)] });
    expect(rows.map((r) => [r.row.n, r.row.role, r.row.label, r.row.layer])).toEqual([
      [1, 'menuitem', 'Open', 'menu'],
      [2, 'textfield', 'User name', 'window'],
      [3, 'button', 'Sign in', 'window'],
      [4, 'button', 'Help', 'window'],
      [5, 'text', 'Welcome', 'window'],
    ]);
    expect(rows[1]!.row.value).toBe('maya');
    expect(rows[3]!.row.enabled).toBe(false);
    expect(rows.some((r) => r.token === 't2')).toBe(false);
  });

  it('drops a Linux password field and everything under it by its role', () => {
    const nodes: WalkedNode[] = [
      { index: 0, token: 'a', role: 'password text', label: 'Password', rect: rect(10, 10) },
      { index: 1, parent: 0, token: 'b', role: 'label', label: 'hunter2', rect: rect(12, 12, 20, 10) },
      { index: 2, token: 'c', role: 'text', label: 'Name', rect: rect(10, 60) },
      { index: 3, token: 'd', role: 'push button', label: 'OK', rect: rect(10, 100) },
    ];
    const { rows } = buildTable({ nodes, platform: 'linux', area });
    expect(rows.map((r) => [r.row.role, r.row.label])).toEqual([['textfield', 'Name'], ['button', 'OK']]);
    expect(rowRole('text', 'windows')).toBe('text');
  });

  it('caps rows at the limit and says so', () => {
    const nodes = Array.from({ length: 200 }, (_, i): WalkedNode => ({ index: i, token: `t${i}`, role: 'Button', label: `B${i}`, rect: rect(0, i * 3, 20, 3) }));
    const out = buildTable({ nodes, platform: 'windows', area });
    expect(out.rows).toHaveLength(150);
    expect(out.truncated).toBe(true);
  });

  it('re-checks a row right before acting: same name and place, or why not', () => {
    const before = buildTable({ nodes: [{ index: 1, token: 'old', role: 'Button', label: 'Send', rect: rect(10, 10) }], platform: 'windows', area }).rows[0]!;
    const same = buildTable({ nodes: [{ index: 1, token: 'new', role: 'Button', label: 'Send', rect: rect(10.5, 10) }], platform: 'windows', area }).rows;
    expect(recheck(before, same)).toEqual({ row: same[0] });
    const moved = buildTable({ nodes: [{ index: 1, token: 'new', role: 'Button', label: 'Send', rect: rect(60, 10) }], platform: 'windows', area }).rows;
    expect(recheck(before, moved)).toEqual({ changed: 'it moved' });
    const renamed = buildTable({ nodes: [{ index: 1, token: 'new', role: 'Button', label: 'Delete', rect: rect(10, 10) }], platform: 'windows', area }).rows;
    expect(recheck(before, renamed)).toEqual({ changed: 'its name changed' });
    expect(recheck(before, [])).toEqual({ changed: 'it is gone' });
  });
});
