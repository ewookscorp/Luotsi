/**
 * Words and rows for the "remove a device to connect" dialog (`CloudDevicesDialog`): a cloud computer keeps a few
 * paired devices only, and a computer it refuses as one too many can't reach its Settings › Devices, so the account
 * lists them here and removes one. Pure, so it is tested without a window.
 */
import type { CloudPairedDevice } from '@appubot/protocol';
import { getLocale, timeAgo } from '@appubot/chat-core';
import { t } from '../../lib/i18n';

export interface DeviceRow {
  id: string;
  name: string;
  kind: 'phone' | 'computer';
  /** when it was last used, in words */
  seen: string;
  /** not used for a while: the likeliest to go */
  stale: boolean;
}

const DAY = 24 * 60 * 60_000;
/** a device not used this long is pointed out as the one to remove */
export const STALE_AFTER_MS = 7 * DAY;

/** when a device was last used: never, just now, a while ago ("3d"), or on a date (a week or more, as `timeAgo` says it) */
function lastSeen(lastSeenAt: number | undefined, now: number): { kind: 'never' } | { kind: 'justNow' } | { kind: 'ago'; ago: string } | { kind: 'on'; date: string } {
  if (!lastSeenAt) return { kind: 'never' };
  const s = Math.round((now - lastSeenAt) / 1000);
  if (s < 45) return { kind: 'justNow' };
  const ago = timeAgo(lastSeenAt, now);
  return Math.round(s / 86_400) < 7 ? { kind: 'ago', ago } : { kind: 'on', date: ago };
}

export function seenText(lastSeenAt: number | undefined, now: number): string {
  const l = lastSeen(lastSeenAt, now);
  if (l.kind === 'never') return t('cloud.devices.never');
  if (l.kind === 'justNow') return t('cloud.devices.justNow');
  return l.kind === 'ago' ? t('cloud.devices.lastUsedAgo', { ago: l.ago }) : t('cloud.devices.lastUsedOn', { date: l.date });
}

/** the rows, the one unused longest first */
export function deviceRows(devices: CloudPairedDevice[], now: number): DeviceRow[] {
  return [...devices]
    .sort((a, b) => (a.lastSeenAt ?? 0) - (b.lastSeenAt ?? 0))
    .map((d) => ({
      id: d.id,
      name: d.name || t('cloud.devices.device'),
      kind: d.platform === 'ios' || d.platform === 'android' ? 'phone' : 'computer',
      seen: seenText(d.lastSeenAt, now),
      stale: !d.lastSeenAt || now - d.lastSeenAt >= STALE_AFTER_MS,
    }));
}

/** the line under the dialog's title */
export function devicesFullLine(count: number, max: number, computer: string, thisMachine: string): string {
  return t(count >= max ? 'cloud.devices.line.full' : 'cloud.devices.line', { computer, max, count, thisMachine });
}

/**
 * The notice after a pairing for which the computer made room by itself: which device was removed, so someone who
 * still uses it knows why it asks to connect again. Short: a toast shows two lines of its body.
 */
export function madeRoomNotice(replaced: CloudPairedDevice[], max: number, computer: string, now: number): { title: string; body: string } {
  const name = (d: CloudPairedDevice): string => `“${d.name || t('cloud.devices.device')}”`;
  const first = replaced[0];
  if (replaced.length === 1 && first) {
    const l = lastSeen(first.lastSeenAt, now);
    const body = l.kind === 'ago' ? t('cloud.devices.removed.ago', { computer, max, ago: l.ago })
      : l.kind === 'on' ? t('cloud.devices.removed.on', { computer, max, date: l.date })
        : t(`cloud.devices.removed.${l.kind}`, { computer, max });
    return { title: t('cloud.devices.removed', { name: name(first) }), body };
  }
  const names = new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(replaced.map(name));
  return { title: t('cloud.devices.removedMany', { count: replaced.length }), body: t('cloud.devices.removedMany.body', { computer, max, names }) };
}
