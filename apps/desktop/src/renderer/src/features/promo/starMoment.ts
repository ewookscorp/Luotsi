/** When the star prompt (`StarPrompt.tsx`) may open: main's `githubStar` decides whether to ask at all, this says when. */

/** in the app this long before asking: never as it opens */
export const STAR_SETTLE_MS = 45_000;
/** free this long before it opens */
export const STAR_OPEN_DELAY_MS = 1500;
/** the thanks stays this long */
export const STAR_THANKS_MS = 2200;

export interface StarMoment {
  /** this window's main process can star (absent on the web and from an older main) */
  available: boolean;
  onboarded: boolean;
  loaded: boolean;
  inFront: boolean;
  /** in the app for `STAR_SETTLE_MS` */
  settled: boolean;
  /** anything else on screen: a dialog, Settings, a call, a bot asking or working */
  busy: boolean;
}

export function starPromptOpensNow(m: StarMoment): boolean {
  return m.available && m.onboarded && m.loaded && m.inFront && m.settled && !m.busy;
}
