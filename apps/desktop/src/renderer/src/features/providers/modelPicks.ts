/**
 * Each model's own options. What was last picked for a model in the model picker (its level, its speed, its other
 * options, and the row it runs by where it has a choice of context window) is kept on this computer, so the model has
 * it again the next time it is picked, in any chat or bot. A model nothing was picked for starts on its defaults.
 */
import { pickSelections, reasoningSelect, type CatalogModel, type ProviderOptionSelection, type ServerProviderModel } from '@appubot/protocol';

/** What was picked for a model: its level ('' is none of its own), its speed, its other options, and the row it runs by. */
export interface KeptPick { effort?: string; fast?: boolean; options?: ProviderOptionSelection[]; row?: string }

const KEY = 'appubot.modelPicks';
const keyOf = (providerId: string, modelId: string) => `${providerId}::${modelId}`;

function read(): Record<string, KeptPick> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, KeptPick] => !!e[1] && typeof e[1] === 'object' && !Array.isArray(e[1]))) : {};
  } catch { return {}; }
}
let kept = read();

/** Keep what was picked for a model; what `pick` doesn't name stays as it was kept. */
export function rememberPick(providerId: string, modelId: string, pick: KeptPick): void {
  const key = keyOf(providerId, modelId);
  const next = { ...kept[key], ...pick };
  if (JSON.stringify(kept[key] ?? {}) === JSON.stringify(next)) return;
  kept = { ...kept, [key]: next };
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* private mode: this session only */ }
}

/**
 * What is kept for a model, as far as the model still offers it: a level, a choice or a row it has no more is left
 * out. `rows` are the model's options that are rows of its agent's session (`CatalogModel.optionModelIds`).
 */
export function rememberedPick(providerId: string, model: ServerProviderModel | undefined, rows: CatalogModel['optionModelIds']): { effort: string; fast: boolean; options: ProviderOptionSelection[]; row?: string } {
  const was = (model ? kept[keyOf(providerId, model.slug)] : undefined) ?? {};
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const effort = typeof was.effort === 'string' && reasoningSelect(descriptors)?.options.some((o) => o.id === was.effort) ? was.effort : '';
  const said = Array.isArray(was.options) ? was.options.filter((o) => !!o && typeof o === 'object' && typeof o.id === 'string' && !rows?.[o.id]) : [];
  const row = typeof was.row === 'string' && Object.values(rows ?? {}).some((byChoice) => Object.values(byChoice).includes(was.row!)) ? was.row : undefined;
  return { effort, fast: was.fast === true, options: pickSelections(descriptors, { modelOptions: said }), ...(row ? { row } : {}) };
}
