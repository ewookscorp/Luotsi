import type { ComputerAction } from '@appubot/protocol';
import { truncate } from './format';
import { t as tr } from './i18n';

const MOD: Record<string, string> = { cmd: '⌘', command: '⌘', shift: '⇧', alt: '⌥', option: '⌥', ctrl: '⌃', control: '⌃', fn: 'fn' };
const KEYS: Record<string, string> = { enter: '↵', return: '↵', tab: '⇥', escape: 'Esc', esc: 'Esc', space: 'Space', backspace: '⌫', delete: '⌦', up: '↑', down: '↓', left: '←', right: '→' };

export function prettyKey(key: string): string {
  return key.split('+').map((k) => MOD[k.toLowerCase()] ?? KEYS[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k)).join('');
}

const pt = (x?: number, y?: number) => (x !== undefined && y !== undefined ? ` (${Math.round(x)}, ${Math.round(y)})` : '');
/** Where a background window action landed: " in Safari" (element clicks carry no coordinates). */
const inApp = (a: ComputerAction) => (a.app && a.pid !== undefined ? ` ${tr('shared.computer.inApp', { app: a.app })}` : '');
const where = (a: ComputerAction) => (a.element ? inApp(a) : `${pt(a.x, a.y)}${inApp(a)}`);

/** `detail` is JSON from the bridge (or a bare string); pull one field out of it. */
function detailField(a: ComputerAction, key: string): string | undefined {
  if (!a.detail) return undefined;
  try {
    const v = (JSON.parse(a.detail) as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : undefined;
  } catch { return undefined; }
}

/** A scroll's direction in words ("up"); one the bridge names otherwise stays as it is. */
const direction = (a: ComputerAction) => {
  const d = detailField(a, 'direction');
  return d && ['up', 'down', 'left', 'right'].includes(d) ? tr(`shared.computer.dir.${d}`) : d ?? '';
};

/** Human summary of a computer-use action, e.g. "Click (412, 88)". */
export function actionSummary(a: ComputerAction): string {
  switch (a.type) {
    case 'screenshot': return tr('shared.computer.do.lookScreen');
    case 'window': return a.app ? tr('shared.computer.do.lookAt', { app: a.app }) : tr('shared.computer.do.lookWindow');
    case 'click': return tr('shared.computer.do.click', { at: where(a) });
    case 'double_click': return tr('shared.computer.do.doubleClick', { at: where(a) });
    case 'right_click': return tr('shared.computer.do.rightClick', { at: where(a) });
    case 'move': return tr('shared.computer.do.move', { at: pt(a.x, a.y) });
    case 'drag': return tr('shared.computer.do.drag', { at: pt(a.x, a.y), to: pt(a.toX, a.toY).trim() });
    case 'type': return a.text ? tr('shared.computer.do.typeText', { text: truncate(a.text, 40), in: inApp(a) }) : tr('shared.computer.do.type');
    case 'key': return a.key ? tr('shared.computer.do.press', { key: prettyKey(a.key) }) : tr('shared.computer.do.pressKey');
    case 'hotkey': return a.key ? tr('shared.computer.do.press', { key: prettyKey(a.key) }) : tr('shared.computer.do.pressShortcut');
    case 'scroll': return tr('shared.computer.do.scroll', { direction: direction(a), at: where(a) }).replace(/\s+/g, ' ').trim();
    case 'open_app': return a.app ? tr('shared.computer.do.open', { app: a.app }) : tr('shared.computer.do.openApp');
    case 'focus_window': return a.app ? tr('shared.computer.do.switchTo', { app: a.app }) : tr('shared.computer.do.focusWindow');
    case 'wait': return tr('shared.computer.do.wait');
    case 'accessibility': return a.app ? tr('shared.computer.do.readControls', { app: a.app }) : tr('shared.computer.do.readAppControls');
    case 'clipboard': return detailField(a, 'op') === 'write' ? tr('shared.computer.do.writeClipboard') : tr('shared.computer.do.readClipboard');
    default: return detailField(a, 'cmd')?.replace(/_/g, ' ') ?? tr('shared.computer.do.action');
  }
}

/** Transcript sentence for an action, past tense when done ("Clicked (412, 88)") or in progress ("Clicking …"). */
export function actionSentence(a: ComputerAction, running: boolean): string {
  // every sentence has a settled key and a live one ending in "Live" ("Clicked" / "Clicking")
  const t = (key: string, params?: Record<string, string>) => tr(running ? `${key}Live` : key, params);
  const at = where(a);
  switch (a.type) {
    case 'screenshot': return t('shared.computer.lookedScreen');
    case 'window': return a.app ? t('shared.computer.lookedAt', { app: a.app }) : t('shared.computer.lookedWindow');
    case 'click': return t('shared.computer.clicked', { at });
    case 'double_click': return t('shared.computer.doubleClicked', { at });
    case 'right_click': return t('shared.computer.rightClicked', { at });
    case 'move': return t('shared.computer.moved', { at });
    case 'drag': return t('shared.computer.dragged', { at, to: pt(a.toX, a.toY).trim() });
    case 'type': return a.text ? t('shared.computer.typedText', { text: truncate(a.text, 40), in: inApp(a) }) : t('shared.computer.typed');
    case 'key': case 'hotkey': return a.key ? t('shared.computer.pressed', { key: prettyKey(a.key) }) : t('shared.computer.pressedKey');
    case 'scroll': return t('shared.computer.scrolled', { direction: direction(a), at }).replace(/\s+/g, ' ').trim();
    case 'open_app': return a.app ? t('shared.computer.opened', { app: a.app }) : t('shared.computer.openedApp');
    case 'focus_window': return a.app ? t('shared.computer.switchedTo', { app: a.app }) : t('shared.computer.switchedWindow');
    case 'wait': return t('shared.computer.waited');
    case 'accessibility': return a.app ? t('shared.computer.readControls', { app: a.app }) : t('shared.computer.readAppControls');
    case 'clipboard': return detailField(a, 'op') === 'write' ? t('shared.computer.wroteClipboard') : t('shared.computer.readClipboard');
    default: {
      const cmd = detailField(a, 'cmd');
      return cmd === 'list_apps' ? t('shared.computer.listedApps') : cmd === 'list_windows' ? t('shared.computer.listedWindows') : t('shared.computer.usedComputer');
    }
  }
}
