import { describe, expect, it } from 'vitest';
import type { VoiceModelStatus } from '@appubot/protocol';
import { callNeeds, storedLabel, storedModels } from './voiceChoices';

const model = (id: VoiceModelStatus['id'], phase: VoiceModelStatus['phase'], bytes: number): VoiceModelStatus =>
  ({ id, kind: id === 'supertonic-3' || id === 'kokoro-en' ? 'tts' : 'stt', name: id, bytes, phase, progress: null, message: null });

describe('storage', () => {
  it('lists only downloaded models, hearing first, with their total', () => {
    const { models, bytes } = storedModels([
      model('kokoro-en', 'ready', 50),
      model('supertonic-3', 'ready', 100),
      model('whisper-turbo', 'downloading', 1000),
      model('indicconformer-hi', 'ready', 20),
      model('parakeet-tdt-0.6b-v3', 'missing', 600),
    ]);
    expect(models.map(storedLabel)).toEqual(['Speech · IndicConformer Hindi', 'Voice · Supertonic 3', 'Voice · Kokoro']);
    expect(bytes).toBe(170);
  });
});

describe('what calls still need', () => {
  const none = { available: false };
  const live = { available: true };
  it('is nothing while calls work with what was picked', () => {
    // Automatic talks on this device where no live call can be had: a plan without them is not in its way
    expect(callNeeds('auto', none, true)).toEqual({ live: false, device: false });
    expect(callNeeds('auto', live, true)).toEqual({ live: false, device: false });
    expect(callNeeds('device', none, true)).toEqual({ live: false, device: false });
    // a live call needs nothing downloaded
    expect(callNeeds('live', live, false)).toEqual({ live: false, device: false });
  });
  it('is why a live call can’t be had, only with calls set to it', () => {
    expect(callNeeds('live', none, true)).toEqual({ live: true, device: false });
    // not while that is still being asked
    expect(callNeeds('live', null, true)).toEqual({ live: false, device: false });
  });
  it('is this device’s download, wherever calls may talk on it', () => {
    expect(callNeeds('auto', live, false)).toEqual({ live: false, device: true });
    expect(callNeeds('auto', none, false)).toEqual({ live: false, device: true });
    expect(callNeeds('device', live, false)).toEqual({ live: false, device: true });
  });
});
