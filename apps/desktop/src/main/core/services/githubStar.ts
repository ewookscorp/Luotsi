/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Asking once for a star on GitHub (the window's `StarPrompt`): only where Luotsi can star the repository itself,
 * and only after the person has used the app for a while. Runs on this computer, whatever computer the window shows.
 *
 * Two ways to star, the first that works: the GitHub CLI signed in here (`gh auth status`, with a token whose scopes
 * cover starring: `repo` or `public_repo`), else GitHub connected in Apps (its default sign-in asks for `repo`).
 * Nothing opens a window or asks anything while it checks. Someone who has starred already is never asked.
 *
 * The answers are kept in `star-prompt.json` in the data folder, so an update never asks again: "Don't ask again" and
 * a star are final, "Not now" asks once more two weeks later. Nothing is starred without the person's click; when
 * starring fails, the repository's page opens in the browser instead.
 */
import { join } from 'node:path';
import type { GitIo } from './github';
import { JsonFile } from '../store';
import type { Logger } from '../util';
import { errMsg } from '../util';

export const STAR_OWNER = 'sarthakguptadev';
export const STAR_REPO = 'Luotsi';
export const STAR_PATH = `/user/starred/${STAR_OWNER}/${STAR_REPO}`;
export const STAR_PAGE = `https://github.com/${STAR_OWNER}/${STAR_REPO}`;
/** "Not now" asks again after this long, once */
export const STAR_LATER_MS = 14 * 24 * 60 * 60_000;
/** the Apps tools that check and star (GitHub's `GET` and `PUT /user/starred/{owner}/{repo}`) */
export const APPS_CHECK_TOOL = 'GITHUB_CHECK_IF_A_REPOSITORY_IS_STARRED_BY_THE_AUTHENTICATED_USER';
export const APPS_STAR_TOOL = 'GITHUB_STAR_A_REPOSITORY_FOR_THE_AUTHENTICATED_USER';

export type StarRoute = 'gh' | 'apps';
/** `opened`: yes was clicked, starring failed and the page opened in the browser */
export type StarAnswer = 'starred' | 'opened' | 'never' | 'later';

export interface StarRecord {
  /** the days the app was used on (local dates, the first two are enough) */
  days: string[];
  launches: number;
  /** a bot finished a reply */
  finished?: boolean;
  answer?: StarAnswer;
  answeredAt?: number;
  /** how many times "Not now" was picked */
  later?: number;
}

export interface StarApps {
  /** GitHub is connected in Apps */
  connected(): boolean;
  /** runs one of the GitHub app's tools: whether GitHub answered with success, else its error */
  run(tool: string, args: Record<string, unknown>): Promise<{ successful: boolean; error?: string }>;
}

export interface StarDeps {
  dataDir: string;
  io: GitIo;
  /** what `gh` runs with: the full PATH, and never a prompt */
  env(): Promise<NodeJS.ProcessEnv>;
  apps?: StarApps;
  openPage(url: string): Promise<void>;
  now?(): number;
  log: Logger;
}

export const dayOf = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The record alone allows asking now: used on two days (or a finished reply after the first launch), and not answered for good. */
export function starAskDue(r: StarRecord, now: number): boolean {
  if (r.answer === 'starred' || r.answer === 'opened' || r.answer === 'never') return false;
  if (r.answer === 'later' && ((r.later ?? 1) >= 2 || now - (r.answeredAt ?? 0) < STAR_LATER_MS)) return false;
  return r.days.length >= 2 || (!!r.finished && r.launches >= 2);
}

/** The scopes `gh auth status` lists for the token (`- Token scopes: 'gist', 'repo'`); undefined when it lists none (a fine-grained token). */
export function ghScopes(out: string): string[] | undefined {
  const line = /Token scopes:\s*(.*)$/m.exec(out)?.[1];
  if (line === undefined) return undefined;
  return [...line.matchAll(/'([^']+)'|"([^"]+)"|([\w:]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!).filter((s) => s !== 'none');
}

/** Whether a classic token's scopes let it star a public repository. */
export const scopesCanStar = (scopes: string[]): boolean => scopes.includes('repo') || scopes.includes('public_repo');

const normalize = (raw: unknown): StarRecord => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StarRecord>;
  const answer = (['starred', 'opened', 'never', 'later'] as const).find((a) => a === r.answer);
  return {
    days: Array.isArray(r.days) ? r.days.filter((d): d is string => typeof d === 'string').slice(0, 2) : [],
    launches: typeof r.launches === 'number' ? r.launches : 0,
    ...(r.finished ? { finished: true } : {}),
    ...(answer ? { answer } : {}),
    ...(typeof r.answeredAt === 'number' ? { answeredAt: r.answeredAt } : {}),
    ...(typeof r.later === 'number' ? { later: r.later } : {}),
  };
};

type Probe = { route: StarRoute } | { starred: true } | null;

export class GitHubStar {
  private file: JsonFile<StarRecord>;
  /** this launch's look at gh and Apps (once: it runs programs and asks GitHub) */
  private probed: Promise<Probe> | null = null;
  private route: StarRoute | null = null;

  constructor(private deps: StarDeps) {
    this.file = new JsonFile<StarRecord>(join(deps.dataDir, 'star-prompt.json'), () => ({ days: [], launches: 0 }), 150, deps.log, normalize, 0o600);
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  record(): StarRecord { return this.file.get(); }

  private used(): void {
    const day = dayOf(this.now());
    this.file.update((r) => (r.days.includes(day) || r.days.length >= 2 ? r : { ...r, days: [...r.days, day] }));
  }

  /** The app started. */
  launched(): void {
    this.file.update((r) => ({ ...r, launches: r.launches + 1 }));
    this.used();
  }

  /** A bot finished a reply. */
  finished(): void {
    if (!this.file.get().finished) this.file.update((r) => ({ ...r, finished: true }));
  }

  /** Whether to ask now, and how a yes would star. */
  async check(): Promise<{ show: boolean; via?: StarRoute }> {
    this.used();
    if (!starAskDue(this.file.get(), this.now())) return { show: false };
    this.probed ??= this.probe().catch((e) => { this.deps.log.warn('star: the look at GitHub failed', errMsg(e)); return null; });
    const p = await this.probed;
    if (!p) return { show: false };
    if ('starred' in p) {
      if (this.file.get().answer !== 'starred') this.answerWith('starred');
      return { show: false };
    }
    this.route = p.route;
    return { show: true, via: p.route };
  }

  private async probe(): Promise<Probe> {
    const viaGh = await this.probeGh();
    if (viaGh) return viaGh;
    return this.probeApps();
  }

  private async probeGh(): Promise<Probe> {
    const gh = await this.deps.io.which('gh');
    if (!gh) return null;
    const env = await this.deps.env();
    const status = await this.deps.io.run(gh, ['auth', 'status', '--hostname', 'github.com'], { env, timeoutMs: 10_000 });
    if (status.code !== 0) return null;
    const scopes = ghScopes(`${status.stdout}\n${status.stderr}`);
    if (scopes && !scopesCanStar(scopes)) return null;
    const has = await this.deps.io.run(gh, ['api', STAR_PATH], { env, timeoutMs: 15_000 });
    if (has.code === 0) return { starred: true };
    // 404: not starred, and gh can reach GitHub; anything else (offline, a refused token) leaves it for another launch
    return /HTTP 404/.test(`${has.stderr}\n${has.stdout}`) ? { route: 'gh' } : null;
  }

  private async probeApps(): Promise<Probe> {
    const apps = this.deps.apps;
    if (!apps?.connected()) return null;
    const r = await apps.run(APPS_CHECK_TOOL, { owner: STAR_OWNER, repo: STAR_REPO });
    if (r.successful) return { starred: true };
    return /404|not found/i.test(r.error ?? '') ? { route: 'apps' } : null;
  }

  private answerWith(answer: StarAnswer): void {
    const now = this.now();
    this.file.update((r) => ({ ...r, answer, answeredAt: now, ...(answer === 'later' ? { later: (r.later ?? 0) + 1 } : {}) }));
    this.file.flush();
  }

  /** "Not now" (or the dialog put away) and "Don't ask again". */
  answer(a: 'later' | 'never'): void {
    this.answerWith(a);
  }

  /** The person clicked "Star on GitHub": star it, or open the page when that fails. */
  async star(): Promise<{ starred: boolean; via?: StarRoute; opened?: boolean }> {
    const via = this.route;
    let ok = false;
    try {
      if (via === 'gh') ok = await this.starWithGh();
      else if (via === 'apps') ok = (await this.deps.apps!.run(APPS_STAR_TOOL, { owner: STAR_OWNER, repo: STAR_REPO })).successful;
    } catch (e) {
      this.deps.log.warn('star: starring failed', errMsg(e));
    }
    if (ok) {
      this.answerWith('starred');
      this.deps.log.info(`star: starred with ${via === 'gh' ? 'the GitHub CLI' : 'the GitHub app'}`);
      return { starred: true, via: via! };
    }
    this.answerWith('opened');
    let opened = true;
    try { await this.deps.openPage(STAR_PAGE); } catch (e) { opened = false; this.deps.log.warn('star: the page did not open', errMsg(e)); }
    return { starred: false, ...(via ? { via } : {}), opened };
  }

  private async starWithGh(): Promise<boolean> {
    const gh = await this.deps.io.which('gh');
    if (!gh) return false;
    const r = await this.deps.io.run(gh, ['api', '-X', 'PUT', STAR_PATH], { env: await this.deps.env(), timeoutMs: 20_000 });
    if (r.code !== 0) this.deps.log.warn('star: gh did not star', r.stderr.trim().slice(0, 200));
    return r.code === 0;
  }

}
