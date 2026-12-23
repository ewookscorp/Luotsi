/**
 * Hey Appu's tools for MCP clients on this computer (the API's `/heyappu/*`, desktop services/heyAppu/outside.ts):
 * look at the screen, start a task and follow it, send action lines, ask a fast check, stop, and pick the next run's
 * mode. Everything goes through the same gate, confirm pill and modes as the person's own requests. Each server (one
 * MCP connection) is one caller: it hears about its own tasks only, and one caller controls Hey Appu at a time.
 */
import { randomBytes } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export type HeyAppuApi = <T>(path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<T>;

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };
const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const err = (e: unknown): ToolResult => ({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });

interface Task { id: string; request: string; state: string; status?: string; message?: string; answer?: string; steps?: number }
interface Observed { jpeg?: string; frame?: { seq: number; width: number; height: number }; elements?: string; held?: string; status: string; mode: string; tasks: Task[] }

/** A task in words. */
export function taskText(t: Task): string {
  const head = `Task ${t.id} (${t.request}): ${t.state}${t.status && t.status !== t.state ? `, ${t.status}` : ''}${t.steps !== undefined ? `, ${t.steps} step${t.steps === 1 ? '' : 's'}` : ''}.`;
  return [head, t.message, t.answer ? `Answer: ${t.answer}` : ''].filter(Boolean).join('\n');
}

const MODE = z.enum(['background', 'drive', 'guide', 'dry-run']);
const QUESTION = z.enum(['addressed', 'target', 'stepDone', 'risk', 'stale', 'complete', 'route']);

/** A caller id for this MCP connection. */
export const newSession = (): string => randomBytes(16).toString('hex');

export function registerHeyAppuTools(server: McpServer, api: HeyAppuApi, session: string = newSession()): void {
  const call = <T>(path: string, init: { method?: string; body?: unknown } = {}) => api<T>(path, { ...init, headers: { 'x-appubot-session': session } });

  server.registerTool('heyappu_observe', {
    description: 'Look at the screen as Hey Appu sees it now: a JPEG (password fields blacked out), its size and frame number, the app\'s accessibility elements as #N rows, Hey Appu\'s status and mode, and your tasks. The person is asked once before the screen goes to outside agents.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const o = await call<Observed>('/heyappu/observe');
      const head = [`Status: ${o.status}. Mode: ${o.mode}.`, o.frame ? `Screenshot: ${o.frame.width}x${o.frame.height} px, frame ${o.frame.seq}. Coordinates in act lines are these pixels.` : '', o.held ?? '', o.elements ?? '', o.tasks.length ? `Your tasks:\n${o.tasks.map(taskText).join('\n')}` : ''].filter(Boolean).join('\n\n');
      return { content: [{ type: 'text', text: head }, ...(o.jpeg ? [{ type: 'image' as const, data: o.jpeg, mimeType: 'image/jpeg' }] : [])] };
    } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_run_task', {
    description: 'Give Hey Appu a task to do on this computer ("archive the newsletters in Mail"). It plans and acts step by step and asks the person before anything risky. Returns a task id; follow it with heyappu_task_status.',
    inputSchema: {
      text: z.string().min(1).max(4_000).describe('The task, in plain words.'),
      mode: MODE.optional().describe('background (the default: acts inside apps, the person keeps the pointer), drive (the real pointer and keyboard, only if the person allowed it), guide (shows, never acts) or dry-run (plans, posts nothing).'),
      planner_provider: z.string().optional().describe('Only a planner the person set up for Hey Appu, or a model server on this computer. Leave out to use theirs.'),
      planner_model: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async (a) => {
    try {
      const t = await call<Task>('/heyappu/tasks', { method: 'POST', body: { text: a.text, ...(a.mode ? { mode: a.mode } : {}), ...(a.planner_provider ? { planner: { providerId: a.planner_provider, ...(a.planner_model ? { modelId: a.planner_model } : {}) } } : {}) } });
      return text(taskText(t));
    } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_task_status', {
    description: 'Where one of your tasks stands: queued, running, done or ended (with why), and its answer. Only tasks this connection started.',
    inputSchema: { id: z.string().min(1).max(64).describe('The task id heyappu_run_task returned.') },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try { return text(taskText(await call<Task>(`/heyappu/tasks/${encodeURIComponent(a.id)}`))); } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_tasks', {
    description: 'The tasks this connection started, oldest first.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const { tasks } = await call<{ tasks: Task[] }>('/heyappu/tasks');
      return text(tasks.length ? tasks.map(taskText).join('\n') : 'No tasks yet.');
    } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_act', {
    description: 'Run action lines in order on the newest screen, through the same safety checks as Hey Appu\'s own (risky ones ask the person): click X Y, double X Y, drag X1 Y1 X2 Y2, scroll X Y DX DY, type "text", press cmd+l, open "App or link", press #N, type #N "text", focus #N, point X Y "label". X Y are pixels of the heyappu_observe screenshot; #N are its element rows. Look again with heyappu_observe first. Stops at the first line that doesn\'t run.',
    inputSchema: { lines: z.array(z.string().min(1).max(2_100)).min(1).max(20).describe('One action per item.') },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async (a) => {
    try {
      const r = await call<{ id: string; results: string[]; status?: string; message?: string }>('/heyappu/act', { method: 'POST', body: { lines: a.lines } });
      return text([...a.lines.map((l, i) => `${l} → ${r.results[i] ?? 'not run'}`), r.message ?? ''].filter(Boolean).join('\n'));
    } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_decide', {
    description: 'Ask Hey Appu\'s fast check about the screen now, without acting. Questions: stepDone (has what the text describes happened?), stale (has the screen changed so the plan in the text is wrong?), risk (how risky is the action in the text, 0-4), target (which of the options does the text point at?), route, complete, addressed.',
    inputSchema: {
      questions: z.array(z.object({ name: QUESTION, options: z.array(z.string().max(200)).max(40).optional() })).min(1).max(6),
      text: z.string().max(4_000).describe('What the questions are about.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (a) => {
    try {
      const { answers } = await call<{ answers: { name: string; probability?: number; choice?: string; score?: number }[] }>('/heyappu/decide', { method: 'POST', body: a });
      return text(answers.length ? answers.map((x) => `${x.name}: ${x.probability ?? x.choice ?? x.score ?? 'no answer'}`).join('\n') : 'No answer.');
    } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_stop', {
    description: 'Stop what Hey Appu is doing, and the tasks waiting behind it.',
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async () => {
    try { await call('/heyappu/stop', { method: 'POST' }); return text('Stopped.'); } catch (e) { return err(e); }
  });

  server.registerTool('heyappu_set_mode', {
    description: 'The mode Hey Appu\'s next task starts in. Drive works only if the person allowed it in Settings.',
    inputSchema: { mode: MODE },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async (a) => {
    try { const r = await call<{ mode: string }>('/heyappu/mode', { method: 'POST', body: a }); return text(`The next task starts in ${r.mode}.`); } catch (e) { return err(e); }
  });
}
