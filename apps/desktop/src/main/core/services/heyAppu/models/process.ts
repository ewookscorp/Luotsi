/**
 * What the planners that run a program of the person's (the Codex app-server, the Claude CLI) share: the program
 * started on the talk key, kept warm while it's used, and stopped after a minute with nothing to do; and a queue of
 * messages that a turn reads with a deadline.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { killTree, launchSpec } from '@appubot/agent-runtime';

/** a warm program with nothing to do is stopped after this long (ms) */
export const IDLE_EXIT_MS = 60_000;

/** How to run a program: its path, the arguments before ours, and its environment (a test's fake: node and a script). */
export interface ProgramCli { command: string; args: string[]; env: NodeJS.ProcessEnv }

export type Spawner = (cli: ProgramCli, args: string[], cwd: string | undefined) => ChildProcess;

export const spawnProgram: Spawner = (cli, args, cwd) => {
  const launch = launchSpec(cli.command, [...cli.args, ...args], process.platform, cli.env);
  return spawn(launch.command, launch.args, { cwd, env: cli.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
};

export function stopProgram(child: ChildProcess | undefined): void {
  if (!child || child.exitCode !== null || child.killed) return;
  try { killTree(child); } catch { child.kill(); }
}

/** A timer that stops something after `ms` with nothing to do; `touch` starts the minute again, `hold` while busy. */
export class IdleTimer {
  private timer: NodeJS.Timeout | undefined;
  private busy = 0;
  constructor(private ms: number, private onIdle: () => void) {}
  touch(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.busy ? undefined : setTimeout(() => { this.timer = undefined; this.onIdle(); }, this.ms);
    this.timer?.unref?.();
  }
  hold(): void { this.busy++; if (this.timer) { clearTimeout(this.timer); this.timer = undefined; } }
  release(): void { this.busy = Math.max(0, this.busy - 1); this.touch(); }
  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = undefined; }
}

/** Messages for one reader, taken one at a time with a deadline; `end` wakes the reader with null. */
export class MessageQueue<T> {
  private items: (T | null)[] = [];
  private waiter: ((v: T | null) => void) | undefined;
  push(item: T | null): void {
    if (this.waiter) { const w = this.waiter; this.waiter = undefined; w(item); } else this.items.push(item);
  }
  end(): void { this.push(null); }
  /** the next message, null when it ended; rejects at the deadline or on the signal */
  next(deadline: number, signal: AbortSignal): Promise<T | null> {
    if (this.items.length) return Promise.resolve(this.items.shift()!);
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); this.waiter = undefined; };
      const onAbort = () => { done(); reject(signal.reason); };
      const timer = setTimeout(() => { done(); reject(Object.assign(new Error('deadline'), { name: 'TimeoutError' })); }, Math.max(0, deadline - Date.now()));
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiter = (v) => { done(); resolve(v); };
    });
  }
}
