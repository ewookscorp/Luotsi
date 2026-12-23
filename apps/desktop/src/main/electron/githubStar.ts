/**
 * The star prompt's main side (`appubot:githubStar`; core `services/githubStar.ts` holds the rules): gh and the Apps
 * connection of this computer, whichever computer the window shows.
 */
import { ipcMain } from 'electron';
import { getPathString, resolveExecutable } from '@appubot/agent-runtime';
import type { Core } from '../core/app';
import { runProgram } from '../core/services/github';
import { GitHubStar } from '../core/services/githubStar';

export type GithubStarRequest = { op: 'check' } | { op: 'finished' } | { op: 'answer'; answer: 'later' | 'never' } | { op: 'star' };

export function registerGithubStarIpc(core: Core, openPage: (url: string) => Promise<void>): void {
  const { ctx } = core;
  const star = new GitHubStar({
    dataDir: ctx.paths.dataDir,
    io: { which: resolveExecutable, run: runProgram, ...(ctx.deps.gitIo ?? {}) },
    env: async () => ({
      ...process.env,
      PATH: await getPathString().catch(() => process.env.PATH ?? ''),
      GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0',
    }),
    apps: {
      connected: () => ctx.s.composio.connectedSlugs().includes('github'),
      run: (tool, args) => ctx.s.composio.runForApp(tool, args),
    },
    openPage,
    log: ctx.log,
  });
  star.launched();
  ipcMain.handle('appubot:githubStar', async (_e, req: GithubStarRequest) => {
    switch (req?.op) {
      case 'check': return star.check();
      case 'finished': star.finished(); return null;
      case 'answer': star.answer(req.answer === 'never' ? 'never' : 'later'); return null;
      case 'star': return star.star();
      default: throw new Error('unknown request');
    }
  });
}
