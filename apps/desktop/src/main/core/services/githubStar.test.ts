/**
 * Asking once for a star on GitHub (`githubStar.ts`): when the record allows asking, how gh and Apps decide whether a
 * yes can star, what a yes runs, and the page that opens when starring fails. The GitHub CLI and the Apps connection are
 * stand-ins: nothing here reaches GitHub.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { silentLogger } from '../util';
import { firstToolAnswer } from './composio';
import type { GitIo, GitRunResult } from './github';
import {
  APPS_CHECK_TOOL, APPS_STAR_TOOL, GitHubStar, STAR_LATER_MS, STAR_PAGE, STAR_PATH, dayOf, ghScopes, scopesCanStar, starAskDue,
  type StarApps, type StarDeps, type StarRecord,
} from './githubStar';

const DAY = 24 * 60 * 60_000;
const T0 = new Date(2026, 11, 1, 10, 0).getTime();
const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

const SIGNED_IN = "github.com\n  ✓ Logged in to github.com account ada-l (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token: gho_****\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'\n";
const NOT_STARRED: GitRunResult = { code: 1, stdout: '{"message":"Not Found","status":"404"}', stderr: 'gh: Not Found (HTTP 404)' };

interface Rig { star: GitHubStar; calls: string[][]; opened: string[]; apps: { tool: string; args: Record<string, unknown> }[]; dir: string; clock: { now: number } }

/** `gh`: undefined when it isn't installed, else an answer per command (`auth status`, `api …`, `api -X PUT …`) */
function rig(o: {
  gh?: { status?: GitRunResult; check?: GitRunResult; put?: GitRunResult };
  apps?: { connected: boolean; check?: { successful: boolean; error?: string }; star?: { successful: boolean; error?: string } };
  openFails?: boolean; dir?: string; now?: number;
} = {}): Rig {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'appubot-star-'));
  if (!o.dir) roots.push(dir);
  const calls: string[][] = [];
  const opened: string[] = [];
  const appCalls: Rig['apps'] = [];
  const clock = { now: o.now ?? T0 };
  const io: GitIo = {
    which: async (n) => (n === 'gh' && o.gh ? '/fake/gh' : undefined),
    run: async (cmd, args) => {
      if (cmd !== '/fake/gh') throw new Error(`ran ${cmd}`);
      calls.push(args);
      const g = o.gh!;
      if (args[0] === 'auth') return g.status ?? { code: 0, stdout: '', stderr: SIGNED_IN };
      if (args[0] === 'api' && args[1] === '-X') return g.put ?? { code: 0, stdout: '', stderr: '' };
      if (args[0] === 'api') return g.check ?? NOT_STARRED;
      return { code: 1, stdout: '', stderr: 'unknown' };
    },
  };
  const apps: StarApps | undefined = o.apps && {
    connected: () => o.apps!.connected,
    run: async (tool, args) => {
      appCalls.push({ tool, args });
      return tool === APPS_CHECK_TOOL ? (o.apps!.check ?? { successful: false, error: 'Not Found (404)' }) : (o.apps!.star ?? { successful: true });
    },
  };
  const deps: StarDeps = {
    dataDir: dir, io, env: async () => ({ PATH: '/usr/bin' }), ...(apps ? { apps } : {}),
    openPage: async (url) => { if (o.openFails) throw new Error('no browser'); opened.push(url); },
    now: () => clock.now, log: silentLogger,
  };
  return { star: new GitHubStar(deps), calls, opened, apps: appCalls, dir, clock };
}

/** a record that has used the app on two days */
function twoDays(r: Rig): void {
  r.star.launched();
  r.clock.now += DAY;
  r.star.launched();
}

const saved = (dir: string): StarRecord => JSON.parse(readFileSync(join(dir, 'star-prompt.json'), 'utf8')) as StarRecord;

describe('when the record allows asking', () => {
  const base: StarRecord = { days: ['2026-12-01', '2026-12-02'], launches: 2 };
  it('asks after two days of use, or a finished reply on a later launch, never on the first', () => {
    expect(starAskDue({ days: ['2026-12-01'], launches: 1 }, T0)).toBe(false);
    expect(starAskDue({ days: ['2026-12-01'], launches: 1, finished: true }, T0)).toBe(false);
    expect(starAskDue({ days: ['2026-12-01'], launches: 3 }, T0)).toBe(false);
    expect(starAskDue({ days: ['2026-12-01'], launches: 2, finished: true }, T0)).toBe(true);
    expect(starAskDue(base, T0)).toBe(true);
  });
  it('never asks again after a star, a yes that opened the page, or "Don\u2019t ask again"', () => {
    for (const answer of ['starred', 'opened', 'never'] as const) expect(starAskDue({ ...base, answer, answeredAt: T0 }, T0 + 400 * DAY)).toBe(false);
  });
  it('"Not now" asks once more, two weeks later', () => {
    const later: StarRecord = { ...base, answer: 'later', answeredAt: T0, later: 1 };
    expect(starAskDue(later, T0 + STAR_LATER_MS - 1)).toBe(false);
    expect(starAskDue(later, T0 + STAR_LATER_MS)).toBe(true);
    expect(starAskDue({ ...later, later: 2 }, T0 + 400 * DAY)).toBe(false);
  });
  it('counts days by the local date', () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
  });
});

describe('gh token scopes', () => {
  it('reads the scopes gh auth status lists', () => {
    expect(ghScopes(SIGNED_IN)).toEqual(['gist', 'read:org', 'repo', 'workflow']);
    expect(ghScopes('  - Token scopes: none')).toEqual([]);
    expect(ghScopes('  ✓ Logged in to github.com account ada-l (GH_TOKEN)')).toBeUndefined();
  });
  it('stars with repo or public_repo only', () => {
    expect(scopesCanStar(['repo'])).toBe(true);
    expect(scopesCanStar(['public_repo'])).toBe(true);
    expect(scopesCanStar(['gist', 'read:org'])).toBe(false);
  });
});

describe('whether to ask', () => {
  it('not on the first day of use, and nothing runs', async () => {
    const r = rig({ gh: {} });
    r.star.launched();
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.calls).toEqual([]);
  });

  it('not without gh or GitHub in Apps', async () => {
    const r = rig({ apps: { connected: false } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.apps).toEqual([]);
  });

  it('not when gh is there but signed out, and GitHub isn\u2019t asked', async () => {
    const r = rig({ gh: { status: { code: 1, stdout: '', stderr: 'You are not logged into any GitHub hosts. To log in, run: gh auth login' } } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.calls).toEqual([['auth', 'status', '--hostname', 'github.com']]);
  });

  it('not with a gh token whose scopes can\u2019t star', async () => {
    const r = rig({ gh: { status: { code: 0, stdout: '', stderr: "  - Token scopes: 'gist', 'read:org'" } } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.calls.some((c) => c[0] === 'api')).toBe(false);
  });

  it('not when it is starred already, and never again (kept on disk)', async () => {
    const r = rig({ gh: { check: { code: 0, stdout: '', stderr: '' } } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.calls).toEqual([['auth', 'status', '--hostname', 'github.com'], ['api', STAR_PATH]]);
    expect(saved(r.dir).answer).toBe('starred');
    const next = rig({ gh: {}, dir: r.dir, now: r.clock.now + 30 * DAY });
    next.star.launched();
    expect(await next.star.check()).toEqual({ show: false });
    expect(next.calls).toEqual([]);
  });

  it('asks when gh is signed in and it isn\u2019t starred', async () => {
    const r = rig({ gh: {} });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: true, via: 'gh' });
  });

  it('asks after a finished reply, on a later launch', async () => {
    const r = rig({ gh: {} });
    r.star.launched();
    r.star.finished();
    expect(await r.star.check()).toEqual({ show: false });
    r.star.launched();
    expect(await r.star.check()).toEqual({ show: true, via: 'gh' });
  });

  it('not while GitHub can\u2019t be reached: another launch looks again', async () => {
    const r = rig({ gh: { check: { code: 1, stdout: '', stderr: 'error connecting to api.github.com' } } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(r.star.record().answer).toBeUndefined();
  });

  it('looks once per launch', async () => {
    const r = rig({ gh: {} });
    twoDays(r);
    await r.star.check();
    await r.star.check();
    expect(r.calls.filter((c) => c[0] === 'auth')).toHaveLength(1);
  });

  it('uses GitHub in Apps when gh can\u2019t star', async () => {
    const r = rig({ apps: { connected: true } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: true, via: 'apps' });
    expect(r.apps).toEqual([{ tool: APPS_CHECK_TOOL, args: { owner: 'sarthakguptadev', repo: 'AppuBot' } }]);
  });

  it('not when Apps says it is starred already', async () => {
    const r = rig({ apps: { connected: true, check: { successful: true } } });
    twoDays(r);
    expect(await r.star.check()).toEqual({ show: false });
    expect(saved(r.dir).answer).toBe('starred');
  });

  it('never after "Don\u2019t ask again", across an update', async () => {
    const r = rig({ gh: {} });
    twoDays(r);
    await r.star.check();
    r.star.answer('never');
    const next = rig({ gh: {}, dir: r.dir, now: r.clock.now + 400 * DAY });
    next.star.launched();
    expect(await next.star.check()).toEqual({ show: false });
    expect(next.calls).toEqual([]);
  });

  it('"Not now" asks once more after two weeks, then never', async () => {
    const r = rig({ gh: {} });
    twoDays(r);
    await r.star.check();
    r.star.answer('later');
    const soon = rig({ gh: {}, dir: r.dir, now: r.clock.now + 13 * DAY });
    expect(await soon.star.check()).toEqual({ show: false });
    const later = rig({ gh: {}, dir: r.dir, now: r.clock.now + 15 * DAY });
    expect(await later.star.check()).toEqual({ show: true, via: 'gh' });
    later.star.answer('later');
    const last = rig({ gh: {}, dir: r.dir, now: r.clock.now + 60 * DAY });
    expect(await last.star.check()).toEqual({ show: false });
  });
});

describe('a yes', () => {
  it('stars with gh api -X PUT and opens nothing', async () => {
    const r = rig({ gh: {} });
    twoDays(r);
    await r.star.check();
    expect(await r.star.star()).toEqual({ starred: true, via: 'gh' });
    expect(r.calls.at(-1)).toEqual(['api', '-X', 'PUT', '/user/starred/sarthakguptadev/AppuBot']);
    expect(r.opened).toEqual([]);
    expect(saved(r.dir).answer).toBe('starred');
  });

  it('opens the repository\u2019s page when gh can\u2019t star (offline, a refused token)', async () => {
    const r = rig({ gh: { put: { code: 1, stdout: '', stderr: 'gh: Resource not accessible by personal access token (HTTP 403)' } } });
    twoDays(r);
    await r.star.check();
    expect(await r.star.star()).toEqual({ starred: false, via: 'gh', opened: true });
    expect(r.opened).toEqual([STAR_PAGE]);
    expect(saved(r.dir).answer).toBe('opened');
  });

  it('stars with GitHub in Apps', async () => {
    const r = rig({ apps: { connected: true } });
    twoDays(r);
    await r.star.check();
    expect(await r.star.star()).toEqual({ starred: true, via: 'apps' });
    expect(r.apps.at(-1)).toEqual({ tool: APPS_STAR_TOOL, args: { owner: 'sarthakguptadev', repo: 'AppuBot' } });
    expect(r.opened).toEqual([]);
  });

  it('opens the page when Apps can\u2019t star', async () => {
    const r = rig({ apps: { connected: true, star: { successful: false, error: 'Must have admin rights to Repository. (403)' } } });
    twoDays(r);
    await r.star.check();
    expect(await r.star.star()).toEqual({ starred: false, via: 'apps', opened: true });
    expect(r.opened).toEqual([STAR_PAGE]);
  });

  it('says so when the page couldn\u2019t open either', async () => {
    const r = rig({ gh: { put: { code: -1, stdout: '', stderr: 'timed out' } }, openFails: true });
    twoDays(r);
    await r.star.check();
    expect(await r.star.star()).toEqual({ starred: false, via: 'gh', opened: false });
  });
});

describe('the Apps answer', () => {
  const reply = (response: unknown) => JSON.stringify({ successful: true, data: { results: [{ response, tool_slug: APPS_STAR_TOOL, index: 0 }] }, error: null });
  it('reads the tool\u2019s own success or error', () => {
    expect(firstToolAnswer(reply({ successful: true, data: {} }))).toEqual({ successful: true });
    expect(firstToolAnswer(reply({ successful: false, error: 'Not Found (404)' }))).toEqual({ successful: false, error: 'Not Found (404)' });
    expect(firstToolAnswer('not json', true)).toEqual({ successful: false, error: 'not json' });
    expect(firstToolAnswer(JSON.stringify({ successful: false, error: 'No connected account' }))).toEqual({ successful: false, error: 'No connected account' });
  });
});
