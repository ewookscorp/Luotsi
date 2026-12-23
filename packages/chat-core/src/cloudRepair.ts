// Modified for Luotsi on 2026-12-22: product name in displayed messages and bot instructions.
/**
 * Fix your computer (plan §6.9, D34): the words both apps use for Update, Recover and Reset: what each one keeps, its
 * one note, the confirmations, the steps as they run, the result, and the saved copies to pick from. Pure functions over
 * the protocol's `CloudRepair` / `CloudBackup`. The computer is "your Luotsi computer" here, never a product name.
 */
import type { CloudBackup, CloudComputer, CloudRepair, CloudRepairKind, CloudRepairState } from '@appubot/protocol';
import { clockTime } from './format';
import { shortDate } from './cloud';
import { t } from './i18n';

export const FIX_DESCRIPTION = 'If your Luotsi computer is slow, stuck or won’t answer. Each one pauses your bots first and brings everything back paired, so nothing needs setting up again.';
/** the word Reset's confirmation asks to be typed */
export const RESET_CONFIRM_WORD = 'reset';
/** the repair copy in the interface's language (Reset's typed word stays as it is) */
export type FixTextKey = 'computerName' | 'title' | 'description' | 'supportNote' | 'unreachableHint';
export const fixText = (key: FixTextKey): string => t(`shared.repair.${key}`);

export interface RepairOption {
  kind: CloudRepairKind;
  /** the button and the dialog's title */
  title: string;
  /** one line under the title */
  summary: string;
  /** when to use it */
  when: string;
  /** what it keeps (the home folder, the instance's own disk, is never replaced: tools installed there stay) */
  keeps: readonly string[];
  /** the one caveat under the list (Reset's loss is its own warning, `resetWarning`) */
  note: string;
  /** the confirm button */
  confirm: string;
  /** a destructive action (red) */
  danger: boolean;
}

export const REPAIR_OPTIONS: Readonly<Record<CloudRepairKind, RepairOption>> = {
  update: {
    kind: 'update', title: 'Update', confirm: 'Update now', danger: false,
    summary: 'Moves your Luotsi computer to the newest version.',
    when: 'Try this first.',
    keeps: ['Your bots, chats, files, memory and sign-ins', 'Apps and tools you installed in your home folder', 'Every paired phone, Mac and team member'],
    note: 'Running work restarts in about a minute.',
  },
  recover: {
    kind: 'recover', title: 'Recover', confirm: 'Recover now', danger: false,
    summary: 'Saves what it can, rebuilds your Luotsi computer on the newest version, then puts your files back.',
    when: 'For a computer that is stuck or won’t answer.',
    keeps: ['Your bots, chats, files, memory and sign-ins, as saved at the start', 'Apps and tools you installed in your home folder', 'Every paired phone, Mac and team member'],
    note: 'Running work restarts in about a minute. If a fresh copy can’t be saved, it uses the newest saved one.',
  },
  reset: {
    kind: 'reset', title: 'Reset', confirm: 'Reset', danger: true,
    summary: 'Puts your Luotsi computer back to a saved copy, on the newest version.',
    when: 'When something went wrong you can’t undo.',
    keeps: ['Your bots, chats, files, memory and tools as they were in that copy', 'Every paired phone, Mac and team member'],
    note: 'Running work stops.',
  },
};
export const REPAIR_KINDS: readonly CloudRepairKind[] = ['update', 'recover', 'reset'];
/** `REPAIR_OPTIONS` in the interface's language */
export function repairOptions(): Record<CloudRepairKind, RepairOption> {
  const one = (kind: CloudRepairKind): RepairOption => {
    const o = REPAIR_OPTIONS[kind], k = `shared.repair.${kind}`;
    return { ...o, title: t(`${k}.title`), confirm: t(`${k}.confirm`), summary: t(`${k}.summary`), when: t(`${k}.when`), note: t(`${k}.note`), keeps: o.keeps.map((_, i) => t(`${k}.keep${i + 1}`)) };
  };
  return { update: one('update'), recover: one('recover'), reset: one('reset') };
}

const STATE_KEYS: Record<CloudRepairState, string> = {
  queued: 'queued', 'backing-up': 'backingUp', rebuilding: 'rebuilding', restoring: 'restoring', starting: 'starting', done: 'done', failed: 'failed',
};
/** the step's words ("Putting your files back") */
export function repairStateText(state: CloudRepairState): string { return t(`shared.repair.state.${STATE_KEYS[state]}`); }

/** the steps a kind goes through, in order */
export function repairSteps(kind: CloudRepairKind): CloudRepairState[] {
  return kind === 'update' ? ['backing-up', 'rebuilding', 'starting'] : ['backing-up', 'rebuilding', 'restoring', 'starting'];
}

/** still running (queued or on a step) */
export function repairActive(r: Pick<CloudRepair, 'state'> | null | undefined): boolean {
  return !!r && r.state !== 'done' && r.state !== 'failed';
}

/** "Step 2 of 4" for a running repair; '' when queued or over */
export function repairStepText(r: Pick<CloudRepair, 'kind' | 'state'>): string {
  const steps = repairSteps(r.kind);
  const i = steps.indexOf(r.state);
  return i < 0 ? '' : t('shared.repair.step', { step: i + 1, count: steps.length });
}

/** how far it is, 0…1, for a progress bar */
export function repairFraction(r: Pick<CloudRepair, 'kind' | 'state'>): number {
  if (r.state === 'done') return 1;
  const steps = repairSteps(r.kind);
  const i = steps.indexOf(r.state);
  return i < 0 ? 0.05 : (i + 0.5) / steps.length;
}

/** "Recovering your Luotsi computer" / "Updated" / "Reset didn’t finish": the title of the progress card */
export function repairHeadline(r: Pick<CloudRepair, 'kind' | 'state'>): string {
  if (r.state === 'done') return t(`shared.repair.${r.kind}.done`);
  if (r.state === 'failed') return t(`shared.repair.${r.kind}.failed`);
  return t(`shared.repair.${r.kind}.running`);
}

/** a saved copy's date and time ("4 Nov, 02:10"), with "Last night" / "Today" where it fits */
export function backupWhen(createdAt: number, now = Date.now()): string {
  return whenText(createdAt, now, false);
}

/** `backupWhen`, inside a sentence ("last night, 02:10") when `inSentence` */
function whenText(createdAt: number, now: number, inSentence: boolean): string {
  const d = new Date(createdAt), n = new Date(now);
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now - 86_400_000);
  const time = clockTime(createdAt);
  // a nightly copy taken in the small hours is "last night" once the morning has come; yesterday evening's too
  const named = day(d) === day(n) ? (d.getHours() < 5 && n.getHours() >= 5 ? 'lastNight' : 'today')
    : day(d) === day(yesterday) ? (d.getHours() >= 18 ? 'lastNight' : 'yesterday') : null;
  if (named) return t(`shared.repair.when.${named}${inSentence ? 'Mid' : ''}`, { time });
  return t('shared.repair.when.date', { date: shortDate(createdAt, now), time });
}

/** a saved copy in a list: "Last night, 02:10" and what kind it is */
export function backupLabel(b: Pick<CloudBackup, 'kind' | 'createdAt'>, now = Date.now()): { title: string; detail: string } {
  return { title: backupWhen(b.createdAt, now), detail: b.kind === 'nightly' ? t('shared.repair.nightly') : t('shared.repair.onDemand') };
}

/** the copy Reset starts on: the newest nightly, else the newest of any */
export function defaultResetBackup<B extends Pick<CloudBackup, 'kind' | 'createdAt'>>(backups: readonly B[]): B | undefined {
  const newest = (xs: readonly B[]) => [...xs].sort((a, b) => b.createdAt - a.createdAt)[0];
  return newest(backups.filter((b) => b.kind === 'nightly')) ?? newest(backups);
}

/** Reset's warning, naming the copy: everything after it is lost */
export function resetWarning(b: Pick<CloudBackup, 'createdAt'>, now = Date.now()): string {
  return t('shared.repair.resetWarning', { when: whenText(b.createdAt, now, true) });
}

/** the line under a finished or failed repair */
export function repairResultText(r: Pick<CloudRepair, 'kind' | 'state' | 'message' | 'backup' | 'toVersion'>, now = Date.now()): string {
  if (r.state === 'failed') return `${r.message ? `${r.message.replace(/\.$/, '')}. ` : ''}${t('shared.repair.failedResult', { support: fixText('supportNote') })}`;
  if (r.state !== 'done') return '';
  if (r.message) return r.message;
  if (r.kind === 'update') return r.toVersion ? t('shared.repair.result.updatedTo', { version: r.toVersion }) : t('shared.repair.result.updated');
  const when = r.backup ? backupWhen(r.backup.createdAt, now) : '';
  if (r.kind === 'reset') return t('shared.repair.result.reset', { when });
  return when ? t('shared.repair.result.recoveredFrom', { when }) : t('shared.repair.result.recovered');
}

/** what is still to do after a repair: only a Reset leaves something (what came after its copy) */
export function repairAfterNote(r: Pick<CloudRepair, 'kind' | 'state'>): string {
  if (r.state !== 'done' || r.kind !== 'reset') return '';
  return t('shared.repair.afterReset');
}

// ---------------------------------------------------------------------------------------------------------------
// The section as both apps show it: whether it shows and for whom, the progress card, the unreachable pane's offer

/** computer states where a repair can't run (nothing set up yet, or stopped on purpose by billing) */
const NOT_FIXABLE: ReadonlySet<CloudComputer['state']> = new Set(['none', 'provisioning', 'on-hold', 'export-only', 'suspended', 'deleted']);

export interface FixOffer {
  /** the section shows */
  show: boolean;
  /** this person may press the buttons (the owner; a team's admins) */
  canFix: boolean;
  /** a repair is running: the buttons wait */
  running: boolean;
  repair?: CloudRepair;
  /** Update has nothing to do */
  upToDate: boolean;
  latestVersion?: number;
  /** why the buttons are off, in a line */
  note?: string;
}

/**
 * The section's state for a computer. `admin`: the person's own computer (always) or a team's they manage. A backend
 * from before repairs sends no `fix`: nothing shows. A member of a team sees a running repair but no buttons.
 */
export function fixOffer(c: CloudComputer | undefined | null, admin: boolean): FixOffer {
  if (!c?.fix || !c.computer || NOT_FIXABLE.has(c.state)) return { show: false, canFix: false, running: false, upToDate: false };
  const running = repairActive(c.repair);
  const out: FixOffer = { show: admin || running, canFix: admin, running, upToDate: c.fix.upToDate, ...(c.fix.latestVersion !== undefined ? { latestVersion: c.fix.latestVersion } : {}), ...(c.repair ? { repair: c.repair } : {}) };
  if (running) out.note = t('shared.repair.oneAtATime');
  else if (!admin) out.note = t('shared.repair.adminsOnly');
  return out;
}

/** what the Update row shows in its button's place when there's nothing to do: "Up to date · version 14" */
export function upToDateText(version?: number): string {
  return version !== undefined ? t('shared.repair.upToDateVersion', { version }) : t('shared.repair.upToDate');
}

/** the Update row's line: the version it moves to, or (up to date, `upToDateText` beside it) what Update does */
export function updateLine(o: Pick<FixOffer, 'upToDate' | 'latestVersion'>, version?: number): string {
  if (o.upToDate) return t('shared.repair.update.summary');
  return o.latestVersion !== undefined && version !== undefined && version !== o.latestVersion
    ? t('shared.repair.versionLine', { from: version, to: o.latestVersion, when: t('shared.repair.update.when') })
    : t('shared.repair.summaryLine', { summary: t('shared.repair.update.summary'), when: t('shared.repair.update.when') });
}

export interface RepairCard {
  headline: string;
  /** "Putting your files back · Step 3 of 4" while it runs */
  step: string;
  fraction: number;
  tone: 'running' | 'done' | 'failed';
  /** the saved copy it uses ("Files from Last night, 02:10") */
  backupLine: string;
  notes: string[];
  /** the result (done or failed) */
  result: string;
  /** what's left for the user after a rebuild */
  after: string;
}

export function repairCard(r: CloudRepair, now = Date.now()): RepairCard {
  const tone = r.state === 'done' ? 'done' : r.state === 'failed' ? 'failed' : 'running';
  const step = tone === 'running' ? [repairStateText(r.state), repairStepText(r)].filter(Boolean).join(' · ') : '';
  return {
    headline: repairHeadline(r), step, fraction: repairFraction(r), tone,
    backupLine: r.backup && r.kind !== 'update' ? t('shared.repair.backupLine', { when: whenText(r.backup.createdAt, now, true) }) : '',
    notes: r.notes, result: repairResultText(r, now), after: repairAfterNote(r),
  };
}

/**
 * The "couldn't reach your cloud computer" pane: Update, then Recover, when this person may fix it and nothing is
 * running; nothing for a member or an older backend.
 */
export function unreachableFixes(c: CloudComputer | undefined | null, admin: boolean): CloudRepairKind[] {
  const o = fixOffer(c, admin);
  if (!o.show || !o.canFix || o.running) return [];
  return o.upToDate ? ['recover'] : ['update', 'recover'];
}
