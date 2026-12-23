/**
 * Hey Appu's element table on Windows and Linux, from Cua's walk of one window (UI Automation on Windows, AT-SPI on
 * Linux): the rows the planner reads, in the same words as the Mac's (`button`, `textfield`, `text`…).
 *
 * - Password fields and everything under them are never listed: on Linux by their role, on Windows by the reader's
 *   password bounds (Cua's walk doesn't say), and every field those bounds cover.
 * - An open menu, popup or dialog comes first and is marked; then, within each layer, enabled controls, disabled ones,
 *   then text and pictures, each in reading order; at most 150, numbered from 1. Values are capped at 120 characters.
 * - Each row keeps what is checked again right before acting on it: its role, name and bounds.
 */
import { HEY_APPU_LIMITS, type HeyAppuElement, type HeyAppuLayer, type HeyAppuPlatform } from '@appubot/protocol';
import { pixelsOf, type FrameArea, type ScreenRect } from './screen';

/** An element as Cua's walk gives it, its bounds already in points (`rect`). */
export interface WalkedNode {
  index?: number;
  token?: string;
  role?: string;
  label?: string;
  value?: unknown;
  enabled?: boolean;
  parent?: number;
  actions?: string[];
  web?: boolean;
  rect?: ScreenRect;
}

/** A row as shown, with what the helper keeps of it to act on it. */
export interface DesktopRow { row: HeyAppuElement; token: string; rect: ScreenRect; name: string; pressable: boolean; web: boolean }

const ROLE: Record<string, string> = {
  // Windows (UI Automation control types)
  button: 'button', splitbutton: 'button', edit: 'textfield', hyperlink: 'link', checkbox: 'checkbox', radiobutton: 'radio',
  combobox: 'combobox', listitem: 'cell', treeitem: 'row', dataitem: 'cell', menuitem: 'menuitem', tabitem: 'tab', slider: 'slider',
  spinner: 'incrementor', text: 'text', image: 'image', headeritem: 'button',
  // Linux (AT-SPI roles)
  'push button': 'button', 'toggle button': 'button', entry: 'textfield', 'search entry': 'searchfield', 'spin button': 'incrementor',
  'check box': 'checkbox', 'radio button': 'radio', 'combo box': 'combobox', link: 'link', 'menu item': 'menuitem', 'check menu item': 'menuitem',
  'radio menu item': 'menuitem', 'page tab': 'tab', 'list item': 'cell', 'table cell': 'cell', 'tree item': 'row', label: 'text', 'static': 'text',
  heading: 'heading', icon: 'image', 'toggle switch': 'switch', 'menu button': 'popup',
};
const TEXT_ROLES = new Set(['textfield', 'searchfield', 'combobox']);
const PRESS_ROLES = new Set(['button', 'checkbox', 'radio', 'popup', 'menuitem', 'link', 'tab', 'slider', 'incrementor', 'cell', 'row', 'switch']);
const SECURE_ROLES = new Set(['password text', 'passwordtext']);

/** The role as the session reads it, or undefined for a node that isn't listed (a pane, a group, a window). */
export function rowRole(role: string | undefined, platform: HeyAppuPlatform): string | undefined {
  const r = (role ?? '').trim().toLowerCase();
  if (platform === 'linux' && r === 'text') return 'textfield';
  return ROLE[r];
}

/** A layer a node opens: an open menu, popup or dialog. */
function layerOf(role: string | undefined): HeyAppuLayer | undefined {
  const r = (role ?? '').trim().toLowerCase();
  if (r === 'menu' || r === 'popup menu') return 'menu';
  if (r === 'dialog' || r === 'file chooser' || r === 'color chooser') return 'dialog';
  if (r === 'alert') return 'alert';
  if (r === 'tooltip' || r === 'tool tip') return 'popover';
  return undefined;
}

const line = (s: unknown, limit: number): string => (typeof s === 'string' ? s.split(/\s+/).filter(Boolean).join(' ').slice(0, limit) : '');

const overlaps = (a: ScreenRect, b: ScreenRect): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export interface TableInput {
  nodes: readonly WalkedNode[];
  platform: HeyAppuPlatform;
  area: FrameArea;
  /** password fields' bounds (points) from the reader: nothing they cover is listed */
  secure?: readonly ScreenRect[];
  limit?: number;
}

/** The rows of one window's table. `truncated`: more rows were found than fit. */
export function buildTable(o: TableInput): { rows: DesktopRow[]; truncated: boolean } {
  const limit = o.limit ?? HEY_APPU_LIMITS.elementRows;
  const textLimit = HEY_APPU_LIMITS.elementValueChars;
  const byIndex = new Map<number, WalkedNode>();
  for (const n of o.nodes) if (n.index !== undefined) byIndex.set(n.index, n);
  const secureNode = (n: WalkedNode): boolean => SECURE_ROLES.has((n.role ?? '').toLowerCase());
  /** a node under a password field (or one itself), its layer, and the dialog text it sits in */
  const memo = new Map<number, { hidden: boolean; layer: HeyAppuLayer; dialog?: string; ancestor?: string }>();
  const context = (n: WalkedNode, depth = 0): { hidden: boolean; layer: HeyAppuLayer; dialog?: string; ancestor?: string } => {
    if (n.index !== undefined && memo.has(n.index)) return memo.get(n.index)!;
    const parent = n.parent !== undefined && depth < 200 ? byIndex.get(n.parent) : undefined;
    const up = parent ? context(parent, depth + 1) : { hidden: false, layer: 'window' as HeyAppuLayer };
    const own = layerOf(n.role);
    const name = line(n.label, textLimit);
    const out = {
      hidden: up.hidden || secureNode(n),
      layer: own ?? up.layer,
      ...(own === 'dialog' || own === 'alert' ? { dialog: name || up.dialog } : up.dialog ? { dialog: up.dialog } : {}),
      ...(rowRole(parent?.role, o.platform) === undefined && parent && line(parent.label, textLimit) ? { ancestor: line(parent.label, textLimit) } : up.ancestor ? { ancestor: up.ancestor } : {}),
    };
    if (n.index !== undefined) memo.set(n.index, out);
    return out;
  };
  const found: (DesktopRow & { order: number })[] = [];
  o.nodes.forEach((n, order) => {
    const role = rowRole(n.role, o.platform);
    if (!role || !n.token || !n.rect || n.rect.width <= 1 || n.rect.height <= 1) return;
    const c = context(n);
    if (c.hidden) return;
    if (TEXT_ROLES.has(role) && o.secure?.some((s) => overlaps(s, n.rect!))) return;
    const box = pixelsOf(o.area, n.rect);
    if (!box) return;
    const label = line(n.label, textLimit);
    const value = role === 'text' || TEXT_ROLES.has(role) || role === 'slider' || role === 'checkbox' || role === 'radio' ? line(typeof n.value === 'number' ? String(n.value) : n.value, textLimit) : '';
    const pressable = PRESS_ROLES.has(role) || TEXT_ROLES.has(role);
    if (!label && !value && !(pressable && c.ancestor)) return;
    const row: HeyAppuElement = {
      n: 1, role, enabled: n.enabled !== false, layer: c.layer, x: box.x, y: box.y, w: box.w, h: box.h,
      ...(label ? { label } : {}),
      ...(value && value !== label ? { value } : {}),
      ...(!label && c.ancestor ? { ancestor: c.ancestor.slice(0, textLimit) } : {}),
      ...(c.dialog ? { dialog: c.dialog.slice(0, 300) } : {}),
    };
    found.push({ row, token: n.token, rect: n.rect, name: `${role}\u001f${label}`, pressable, web: n.web === true, order });
  });
  const group = (r: DesktopRow): number => (r.row.layer === 'window' ? 3 : 0) + (r.pressable ? (r.row.enabled ? 0 : 1) : 2);
  found.sort((a, b) => group(a) - group(b) || Math.floor(a.row.y / 8) - Math.floor(b.row.y / 8) || a.row.x - b.row.x || a.order - b.order);
  const rows = found.slice(0, limit).map(({ order: _order, ...r }, i) => ({ ...r, row: { ...r.row, n: i + 1 } }));
  return { rows, truncated: found.length > rows.length };
}

/** The same rows as before, as the session sees them: it may say "unchanged". */
export function sameRows(a: readonly DesktopRow[], b: readonly DesktopRow[]): boolean {
  return a.length === b.length && a.every((r, i) => JSON.stringify(r.row) === JSON.stringify(b[i]!.row));
}

/** Bounds may differ this much (points) from rounding alone. */
const TOLERANCE = 1.5;

/** The row as walked again right before acting on it: its newest self, or why it isn't the element shown. */
export function recheck(shown: DesktopRow, now: readonly DesktopRow[]): { row: DesktopRow } | { changed: string } {
  const same = now.filter((r) => r.name === shown.name);
  if (!same.length) return { changed: now.some((r) => close(r.rect, shown.rect)) ? 'its name changed' : 'it is gone' };
  const hit = same.find((r) => close(r.rect, shown.rect));
  return hit ? { row: hit } : { changed: 'it moved' };
}

const close = (a: ScreenRect, b: ScreenRect): boolean =>
  Math.abs(a.x - b.x) <= TOLERANCE && Math.abs(a.y - b.y) <= TOLERANCE && Math.abs(a.width - b.width) <= TOLERANCE && Math.abs(a.height - b.height) <= TOLERANCE;
