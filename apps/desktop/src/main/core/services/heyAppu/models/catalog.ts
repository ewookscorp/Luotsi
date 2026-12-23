/**
 * The models Hey Appu can plan and check with: the id map and Slow tagging live in protocol's `heyAppuModels.ts`
 * (Settings reads the same table); here, the coordinate space each model writes in and its label.
 */
import { modelDisplayName, type HeyAppuCoordinateSpace } from '@appubot/protocol';

export { claudeApiModel, claudeSlow, openCodeModel } from '@appubot/protocol';

/** Models that write coordinates on a 0–1000 grid over the picture rather than in its pixels. */
export function coordinateSpaceOf(model: string): HeyAppuCoordinateSpace {
  return /gemini/i.test(model) ? 'grid1000' : 'pixels';
}

/** a label for the island and the history: the model's own words, short */
export function modelLabel(model: string): string {
  if (/^claude-/.test(model)) return modelDisplayName(model);
  return model.split('/').pop()!.slice(0, 40);
}
