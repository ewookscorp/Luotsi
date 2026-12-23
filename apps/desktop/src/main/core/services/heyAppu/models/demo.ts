/**
 * The Demo model: a scripted planner on this computer, with no key and no network. It writes the same few lines on any
 * screen (on the 0-1000 grid, so its click is the middle whatever the size), and the session runs it in dry run only:
 * the plan shows on the island and nothing is posted to an app. Hey Appu uses it when nothing else can plan.
 */
import type { HeyAppuPlanRequest } from '@appubot/protocol';
import type { PlannerModel } from '../contracts';

export const DEMO_SCRIPT = [
  'say "This is a demo. I plan on your screen and post nothing. Pick a model in Settings to let me act."',
  'move 500 500',
  'click 500 500',
  'done "Demo finished. Nothing was sent to your apps."',
].join('\n') + '\n';

export class DemoPlanner implements PlannerModel {
  readonly id = 'demo';
  readonly label = 'Demo';
  readonly company = 'This computer';
  readonly space = 'grid1000' as const;
  readonly demo = true as const;

  async warm(): Promise<void> {}
  close(): void {}

  async *plan(_request: HeyAppuPlanRequest, signal: AbortSignal): AsyncIterable<string> {
    for (const line of DEMO_SCRIPT.split(/(?<=\n)/)) {
      if (signal.aborted) return;
      yield line;
    }
  }
}
