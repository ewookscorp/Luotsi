/**
 * Whether a connection works: its model list read with the key (most), else one tiny answer from a model the person
 * named (providers with no list). What the person sees on save: a tick and the models, or why not.
 */
import { presetModels } from './models';
import type { ProviderPreset } from './presets';
import { completeModel } from './stream';
import { ModelApiError, type CallOptions, type Connection } from './types';

export type CheckResult =
  | { ok: true; models: string[] }
  | { ok: false; reason: 'unauthorized' | 'unreachable' | 'refused' | 'no-models'; status?: number; message?: string };

export async function checkConnection(preset: ProviderPreset | undefined, c: Connection, o: CallOptions & { model?: string } = {}): Promise<CheckResult> {
  try {
    if (preset?.models === 'none') {
      const model = o.model ?? preset.suggested?.[0];
      if (!model) return { ok: true, models: [] };
      await completeModel(c, { model, messages: [{ role: 'user', content: 'Say OK.' }], maxTokens: 16 }, o);
      return { ok: true, models: [...new Set([model, ...(preset.suggested ?? [])])] };
    }
    const models = await presetModels(preset, c, o);
    return models.length ? { ok: true, models } : { ok: false, reason: 'no-models' };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    if (e instanceof ModelApiError) {
      if (e.unauthorized) return { ok: false, reason: 'unauthorized', status: e.status, message: e.message };
      if (e.status === 0) return { ok: false, reason: 'unreachable', message: e.message };
      return { ok: false, reason: 'refused', status: e.status, message: e.message };
    }
    return { ok: false, reason: 'refused', message: e instanceof Error ? e.message : String(e) };
  }
}
