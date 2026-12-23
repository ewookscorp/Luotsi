/**
 * Scheduled workflows on an AppuBot Cloud computer, which sleeps between its work: the heartbeat names when the next
 * schedule trigger fires (`nextRunAt`, told as it changes), and a run whose minute passed while the computer was
 * asleep or starting runs once when it starts, as routines do. A Mac doesn't replay missed runs.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, type Workflow, type WorkflowNode } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 };
const roots: string[] = [];
const cores: Core[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function makeCore(root: string, cloud: boolean): Core {
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'AppuBot Cloud', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    ...(cloud ? { cloud: CLOUD } : {}),
  });
  cores.push(core);
  return core;
}

const at = { x: 0, y: 0, retries: 0, onFail: 'stop' as const };
const every5 = (): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'trigger', trigger: { type: 'schedule', cron: '*/5 * * * *' } });
const notify = (): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'output', target: 'notify', title: '', message: 'Report ready' } as WorkflowNode);

/** a computer with one scheduled workflow, made an hour ago, that never ran: then started again on the same folder */
async function restartedWithMissedRun(cloud: boolean): Promise<{ core: Core; id: string }> {
  const root = mkdtempSync(join(tmpdir(), 'appubot-wf-cloud-'));
  roots.push(root);
  const first = makeCore(root, cloud);
  await first.start();
  const t = every5(), n = notify();
  const w = first.services.workflows.create({ name: 'Report', enabled: true, nodes: [t, n], edges: [{ id: newId('wfe'), from: t.id, to: n.id }] });
  await first.stop();
  const file = join(root, 'data', 'workflows.json');
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Workflow[];
  writeFileSync(file, JSON.stringify(saved.map((x) => (x.id === w.id ? { ...x, createdAt: Date.now() - 3_600_000 } : x))));
  const core = makeCore(root, cloud);
  await core.start();
  return { core, id: w.id };
}

const until = async (ok: () => boolean, ms = 10_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

describe('scheduled workflows on a cloud computer', () => {
  it('name their next run for the heartbeat, and say when it changes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'appubot-wf-cloud-'));
    roots.push(root);
    const core = makeCore(root, true);
    await core.start();
    const wf = core.services.workflows;
    const told: (number | undefined)[] = [];
    wf.onNextRunChange((at) => told.push(at));
    expect(wf.nextRunAt()).toBeUndefined();
    const t = every5();
    const w = wf.create({ name: 'Report', enabled: true, nodes: [t, notify()], edges: [] });
    const next = wf.nextRunAt();
    expect(next).toBeGreaterThan(Date.now());
    expect(next! - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    expect(told).toEqual([next]);
    wf.delete(w.id);
    expect(wf.nextRunAt()).toBeUndefined();
    expect(told).toEqual([next, undefined]);
  });

  it('runs once a scheduled run missed while the computer was asleep', async () => {
    const { core, id } = await restartedWithMissedRun(true);
    await until(() => core.services.workflows.runs(id).length > 0);
    await new Promise((r) => setTimeout(r, 100));
    expect(core.services.workflows.runs(id).map((r) => r.trigger)).toEqual(['schedule']);
  });

  it('a Mac does not replay it', async () => {
    const { core, id } = await restartedWithMissedRun(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(core.services.workflows.runs(id)).toEqual([]);
  });
});
