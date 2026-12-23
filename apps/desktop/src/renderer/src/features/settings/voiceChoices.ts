// Settings › Voice's downloaded files: the stored models in the page's order (hearing first, then the voices), named
// by what they are; and what a call still needs from the person, the only call state the page shows. The model lists
// themselves are chat-core's `voiceModelRows`. Pure, so it's tested without the window.
import { VOICE_MODELS, findVoiceModel, type CallWith, type LiveCallStatus, type VoiceModelId, type VoiceModelStatus } from '@appubot/protocol';
import { t } from '@appubot/chat-core';

/** "Speech · Parakeet v3", "Voice · Kokoro" */
export const storedLabel = (m: Pick<VoiceModelStatus, 'id' | 'kind' | 'name'>): string =>
  t(m.kind === 'stt' ? 'prefs.voice.stored.speech' : 'prefs.voice.stored.voice', { name: findVoiceModel(m.id)?.name ?? m.name });

/** the downloaded models, in the page's order, and their total size */
export function storedModels(models: readonly VoiceModelStatus[]): { models: VoiceModelStatus[]; bytes: number } {
  const order: string[] = VOICE_MODELS.map((m) => m.id);
  const rank = (id: VoiceModelId) => (order.includes(id) ? order.indexOf(id) : order.length);
  const ready = models.filter((m) => m.phase === 'ready').sort((a, b) => rank(a.id) - rank(b.id));
  return { models: ready, bytes: ready.reduce((n, m) => n + m.bytes, 0) };
}

/**
 * What calls still need from the person with what they picked: why a live call can't be had, only with calls set to
 * Live call (Automatic talks on this device instead, so a plan without live calls is not in its way), and this
 * device's download, wherever calls may talk on it. Nothing while calls work.
 */
export function callNeeds(choice: CallWith, live: Pick<LiveCallStatus, 'available'> | null, deviceReady: boolean): { live: boolean; device: boolean } {
  return { live: choice === 'live' && !!live && !live.available, device: choice !== 'live' && !deviceReady };
}
