/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * The approval level as a menu: the shared two-line menu row per level (its icon, title and a short line), the
 * current one with a ✓. Luotsi offers four (Ask, Edits, Auto, Full access); their names and lines are the agent runtime's
 * (`PROVIDER_MODES`, through the modes a session or `providers.choices` reports), only the icons are chosen here.
 * Used by the composer (the running thread, changeable mid-turn), the bot editor and Settings' default. A bot's Details
 * end the menu with "Default": the level Settings › Global has, which the bot follows again once it is picked.
 */
import { useRef, useState, type KeyboardEvent } from 'react';
import type { ApprovalLevel, SessionMode } from '@appubot/protocol';
import { genericModeId, modeText, permissionModeKind, shownMode } from '@appubot/chat-core';
import { Check, ChevronDown, Pencil, RotateCcw, ShieldQuestion, Sparkles, Zap, type IconComponent } from '../../components/ui/icons';
import { Icon, MENU_ICON_SIZE, MENU_ICON_STROKE, MENU_ITEM_IDLE, MENU_ITEM_TALL, MENU_SEPARATOR, Popover, cn } from '../../components/ui';
import { CHROME_TRIGGER, FIELD_TRIGGER } from './ModelPicker';
import { useChoices } from './useChoices';
import { confirm } from '../../lib/actions';
import { t, useT } from '../../lib/i18n';

const LEVEL_ICON: Record<ApprovalLevel, IconComponent> = { ask: ShieldQuestion, edits: Pencil, auto: Sparkles, full: Zap };
/** before the agent has said which modes it has */
const LEVEL_FALLBACK = { ask: 'shared.mode.ask', edits: 'shared.mode.edits', auto: 'shared.mode.auto', full: 'shared.mode.bypass' } as const;

const iconOf = (id: string): IconComponent => LEVEL_ICON[permissionModeKind(id) ?? 'auto'];

/** A mode as Luotsi's own level, stored as Claude Code's id (`default`, `acceptEdits`, `auto`, `bypassPermissions`); '' when it is none. */
export function genericMode(id: string): string {
  return permissionModeKind(id) ? genericModeId(id) : '';
}

/** A mode's name among the agent's `modes` (`modeText`'d): a level it doesn't list yet by its own name, else the id as it is. */
export function modeName(modes: readonly { id: string; name: string }[], id: string): string {
  const shown = shownMode(modes, id);
  const kind = permissionModeKind(shown);
  return modes.find((m) => m.id === shown)?.name ?? (kind ? t(LEVEL_FALLBACK[kind]) : id);
}

export function PermissionPicker({ providerId, value, onChange, modes: own, generic, variant = 'field', side = 'bottom', align = 'start', label = t('bots.panel.permissions'), className, toDefault }: {
  providerId: string;
  value: string;
  onChange: (modeId: string) => void;
  /** the thread's own modes (the composer); otherwise read with `useChoices` */
  modes?: SessionMode[];
  /** store the pick as Claude Code's id (`default`, `acceptEdits`, `auto`, `bypassPermissions`), as Settings' default is */
  generic?: boolean;
  variant?: 'chrome' | 'field';
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  label?: string;
  className?: string;
  /** a bot's way back to Settings › Global's level (`modeId`), the menu's last item: `on` while the bot follows it already */
  toDefault?: { on: boolean; modeId: string; onPick: () => void };
}) {
  const tr = useT();
  const read = useChoices(providerId, !own);
  const modes = (own ?? read.modes).map(modeText);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const shown = shownMode(modes, value);
  const current = modes.find((m) => m.id === shown);
  const kind = permissionModeKind(shown);
  // while the agent's own list is read, a known level already has its name: the label doesn't change under the pointer
  const name = current?.name ?? (kind ? tr(LEVEL_FALLBACK[kind]) : read.loading && !own ? tr('groups.loading') : value || tr('agents.mode.default'));
  const pickable = modes.length > 1 || (modes.length === 1 && !current) || (!!toDefault && !toDefault.on);

  const content = (
    <>
      <Icon icon={iconOf(shown)} size={variant === 'chrome' ? 14 : 15} className={cn('shrink-0', variant === 'field' && 'text-fg-2')} />
      <span className="min-w-0 truncate">{name}</span>
    </>
  );

  // Full access is turned on only after a yes
  const pick = (id: string) => {
    const go = () => onChange(generic ? genericModeId(id) : id);
    if (permissionModeKind(id) !== 'full') { go(); return; }
    confirm({ title: tr('bots.fullAccess.title'), body: tr('bots.fullAccess.body'), confirmLabel: tr('bots.fullAccess.turnOn'), danger: true, onConfirm: go });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  if (!pickable) {
    return variant === 'chrome'
      ? <span className={cn(CHROME_TRIGGER, 'hover:bg-transparent hover:text-muted', className)}>{content}</span>
      : <span className={cn('inline-flex w-full min-w-0', className)}><button type="button" disabled aria-label={label} className={FIELD_TRIGGER}>{content}</button></span>;
  }

  return (
    <>
      <span ref={anchor} className={cn('inline-flex min-w-0', variant === 'field' && 'w-full', className)}>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={variant === 'chrome' ? cn(CHROME_TRIGGER, kind === 'full' && 'text-accent hover:text-accent aria-expanded:text-accent') : FIELD_TRIGGER}
        >
          {content}
          <Icon icon={ChevronDown} size={variant === 'chrome' ? 12 : 14} className={cn('shrink-0 text-muted', variant === 'chrome' ? 'opacity-70' : 'ms-auto')} />
        </button>
      </span>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side={side} align={align} label={label} className="squircle w-[300px] rounded-menu">
        <div ref={panel} role="menu" aria-label={label} onKeyDown={onKey} className="flex flex-col gap-0.5 p-[5px]">
          {modes.map((m, i) => {
            const on = m.id === shown;
            return (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                autoFocus={on || (!current && i === 0)}
                onClick={() => { setOpen(false); if (!on) pick(m.id); }}
                className={cn(MENU_ITEM_TALL, MENU_ITEM_IDLE)}
              >
                <Icon icon={iconOf(m.id)} size={MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} className="mt-0.5 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-copy">{m.name}</span>
                  {m.description ? <span className="block truncate text-note text-muted">{m.description}</span> : null}
                </span>
                {on ? <Icon icon={Check} size={14} className="mt-[3px] -me-0.5 text-fg" /> : null}
              </button>
            );
          })}
          {toDefault ? (
            <>
              <div role="separator" className={MENU_SEPARATOR} />
              <button
                type="button"
                role="menuitemradio"
                aria-checked={toDefault.on}
                data-mode-default
                onClick={() => { setOpen(false); if (!toDefault.on) toDefault.onPick(); }}
                className={cn(MENU_ITEM_TALL, MENU_ITEM_IDLE)}
              >
                <Icon icon={RotateCcw} size={MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} className="mt-0.5 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-copy">{tr('agents.model.default')}</span>
                  <span className="block truncate text-note text-muted">{modeName(modes, toDefault.modeId)}</span>
                </span>
                {toDefault.on ? <Icon icon={Check} size={14} className="mt-[3px] -me-0.5 text-fg" /> : null}
              </button>
            </>
          ) : null}
        </div>
      </Popover>
    </>
  );
}
