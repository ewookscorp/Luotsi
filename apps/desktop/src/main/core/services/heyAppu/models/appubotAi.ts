/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * A planner on Luotsi AI: the cloud's fast lane (`../cloudLane.ts`), on the plan's credit, no key needed. Haiku by
 * default; Sonnet when picked, marked Slow. The screen goes to Anthropic through our cloud.
 */
import { APPUBOT_AI_DEFAULT_MODEL, type HeyAppuPlanRequest, type HeyAppuUsage } from '@appubot/protocol';
import type { CloudLane } from '../cloudLane';
import type { PlannerModel } from '../contracts';
import { claudeApiModel, claudeSlow, modelLabel } from './catalog';

export class AppubotAiPlanner implements PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company = 'Anthropic';
  readonly space = 'pixels' as const;
  readonly slow: boolean;
  private readonly model: string;

  constructor(private lane: Pick<CloudLane, 'plan' | 'warm' | 'usage'>, model?: string) {
    this.model = model ? claudeApiModel(model) : APPUBOT_AI_DEFAULT_MODEL;
    this.id = `appubot-ai:${this.model}`;
    this.label = modelLabel(this.model);
    this.slow = claudeSlow(this.model);
  }

  warm(): Promise<void> { return this.lane.warm(); }
  plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncIterable<string> { return this.lane.plan({ ...request, model: this.model }, signal); }
  usage(): HeyAppuUsage | undefined { return this.lane.usage(); }
  close(): void { /* the lane is shared */ }
}
