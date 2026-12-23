/**
 * The demo bot's script (DemoStep.tsx): a bot to try before anything is set up, on this computer alone. Everything it
 * says is written here; nothing is sent anywhere and no AI runs. Each job is the ask, the lines its work status runs
 * through while a replay of its computer's screen plays (mocks.tsx `MockScreen`), and its reply. Anything typed that
 * isn't one of the jobs gets the same honest answer: it's a demo. Pure: tested with vitest.
 */
import { t } from '../../lib/i18n';

/** Which replay of the computer's screen a job plays. */
export type DemoScreen = 'research' | 'form' | 'routine';

export interface DemoJob {
  id: string;
  /** the chip under the chat, and what is "sent" when it's clicked */
  ask: string;
  /** what the work status says, one line after another, while the screen plays */
  steps: readonly string[];
  screen: DemoScreen;
  /** the reply, as bubbles */
  reply: readonly string[];
}

export const DEMO_BOT_NAME = 'Appu';

/** The first bubbles, naming this computer ("Mac", "PC"). */
export function demoGreeting(machine: string): string[] {
  return [t('onboarding.demo.hi', { machine }), t('onboarding.demo.pick')];
}

/** words that follow the interface's language: each read is the current language's (a list of keys read as strings) */
function words(keys: readonly string[]): readonly string[] {
  const list: string[] = [];
  keys.forEach((k, i) => Object.defineProperty(list, i, { get: () => t(k), enumerable: true }));
  return list;
}

/** a job whose words are read in the current language */
function job(id: string, screen: DemoScreen, steps: number, replies: number): DemoJob {
  const k = `onboarding.demo.${id}`;
  return {
    id, screen,
    get ask() { return t(`${k}.ask`); },
    steps: words(Array.from({ length: steps }, (_, i) => `${k}.step${i + 1}`)),
    reply: words(Array.from({ length: replies }, (_, i) => `${k}.reply${i + 1}`)),
  };
}

export const DEMO_JOBS: readonly DemoJob[] = [
  job('research', 'research', 4, 3),
  job('form', 'form', 4, 2),
  job('routine', 'routine', 4, 2),
];

/** The answer to anything typed that isn't a job. */
export const DEMO_TYPED_REPLY: readonly string[] = words(['onboarding.demo.typed1', 'onboarding.demo.typed2']);

/** how long each status line shows, and the pause before the reply */
export const DEMO_STEP_MS = 1500;
export const DEMO_REPLY_GAP_MS = 500;
/** how long the bot "reads" before it starts */
export const DEMO_ACK_MS = 700;

/** The job a sent text is (a chip's ask, typed or clicked), or null. */
export function demoJobFor(text: string): DemoJob | null {
  const t = text.trim().toLowerCase();
  return DEMO_JOBS.find((j) => j.ask.toLowerCase() === t) ?? null;
}

/** When each status line starts and when the reply comes, in ms from the ask. */
export function demoTimeline(job: Pick<DemoJob, 'steps'>): { steps: number[]; reply: number } {
  const steps = job.steps.map((_, i) => DEMO_ACK_MS + i * DEMO_STEP_MS);
  return { steps, reply: DEMO_ACK_MS + job.steps.length * DEMO_STEP_MS + DEMO_REPLY_GAP_MS };
}

/** The jobs still to try (each once), so the chips change as they're done. */
export function jobsLeft(done: readonly string[]): DemoJob[] {
  return DEMO_JOBS.filter((j) => !done.includes(j.id));
}
