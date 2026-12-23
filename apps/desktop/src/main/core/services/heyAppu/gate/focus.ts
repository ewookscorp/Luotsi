/**
 * What has keyboard focus, as the gate trusts it: a report from the helper, tagged with the command that caused it.
 * The session expects a new report after each line that can move focus; until one for that command comes, focus is
 * unknown, and a report for an older command, from another app, or with no tag never counts.
 */
import type { HeyAppuAppRef } from '@appubot/protocol';
import type { FocusReport } from '../contracts';

export class FocusTracker {
  private expected: { cmdId: string; at: number; app?: HeyAppuAppRef } | undefined;
  private report: FocusReport | undefined;

  /** A line that can move focus was sent at `at`: only its own report counts from now. */
  expect(cmdId: string, at: number, app?: HeyAppuAppRef): void {
    this.expected = { cmdId, at, ...(app ? { app } : {}) };
    this.report = undefined;
  }

  /** A report from the helper; kept only when it answers the line we wait on. */
  record(report: FocusReport): boolean {
    const e = this.expected;
    if (!e || report.cmdId !== e.cmdId || report.at < e.at) return false;
    if (e.app && (report.app.pid !== e.app.pid || (e.app.startedAt !== undefined && report.app.startedAt !== undefined && report.app.startedAt !== e.app.startedAt))) return false;
    this.report = report;
    return true;
  }

  /** The focus the gate may go by, or undefined (unknown). */
  current(): FocusReport | undefined { return this.report; }

  /** Focus is unknown again (a new run, a click the helper didn't report on, the person typing). */
  forget(): void {
    this.expected = undefined;
    this.report = undefined;
  }
}

/** Whether a report given to the gate can count at all: tagged with a command. */
export const trusted = (focus: FocusReport | undefined): focus is FocusReport => !!focus && !!focus.cmdId;
