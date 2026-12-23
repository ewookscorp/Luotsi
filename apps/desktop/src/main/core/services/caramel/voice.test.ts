import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIO_START_ID, BOS_ID } from './tokenizer';
import { tinyTokenizer } from './tokenizer.fixture';
import { voice as speech } from './signals.fixture';
import { CARAMEL_RATE, CARAMEL_SEED, CaramelVoice, caramelConfig, caramelText, caramelVoice, toPcm16, type CaramelAddon, type CaramelTake } from './voice';

const CONFIG = {
  sample_rate: 48000, patch_size: 4, feat_dim: 64, max_length: 8192, fsq_scale: 9, vocoder_rates: [8, 5, 4, 3, 2],
  backbone: { vocab_size: 73448, hidden_size: 2048, intermediate_size: 3072, num_layers: 14, num_heads: 16, num_kv_heads: 2, head_dim: 128, rms_eps: 1e-5, rope_theta: 10000, max_pos: 32768, rope_orig_max_pos: 32768, rope_short_factor: [1, 2], rope_long_factor: [3, 4], residual_layers: 8, residual_no_rope: true },
  encoder: { hidden_size: 1024, intermediate_size: 4096, num_layers: 4, num_heads: 16, head_dim: 64 },
  flow: { hidden_size: 1024, intermediate_size: 4096, num_layers: 4, num_heads: 16, head_dim: 64 },
};

describe('caramelText', () => {
  it('reads numbers, codes and acronyms as Caramel-2 says them right', () => {
    expect(caramelText('It costs $45 at 3:30 pm.')).toBe('It costs forty five dollars at three thirty p m');
    expect(caramelText('Your code is QX7R2.')).toBe('Your code is Q X seven R two.');
    expect(caramelText('The API sends a PDF to two GPUs.')).toBe('The A P I sends a P D F to two G P U\'s.');
    // shouting stays words, and so do I and OK
    expect(caramelText('NO WAY, I said OK!')).toBe('NO WAY, I said OK!');
  });

  it('keeps its pause tags as they are', () => {
    expect(caramelText('Well <p:500> 2 things.')).toBe('Well <p:500> two things.');
  });
});

describe('caramelVoice', () => {
  it('turns a Settings voice into the model’s voice and the tone’s prompt', () => {
    expect(caramelVoice('female')).toEqual({ voice: 'caramel-2-female', style: '' });
    expect(caramelVoice('male-serious')).toEqual({ voice: 'caramel-2-male', style: 'serious, lower pitched, slow and restrained' });
    expect(caramelVoice('nobody-unknown')).toEqual({ voice: 'caramel-2-female', style: '' });
  });
});

describe('caramelConfig', () => {
  it('reads config.json as the module takes it', () => {
    const c = caramelConfig(JSON.stringify(CONFIG));
    expect(c.backbone).toEqual({ hidden: 2048, intermediate: 3072, layers: 14, heads: 16, kvHeads: 2, headDim: 128 });
    expect(c.flow).toMatchObject({ hidden: 1024, layers: 4, kvHeads: 2, headDim: 64 });
    expect(c).toMatchObject({ residualLayers: 8, residualNoRope: 1, patchSize: 4, featDim: 64, maxLength: 8192, ropeShortFactor: [1, 2], vocoderRates: [8, 5, 4, 3, 2] });
  });
});

describe('CaramelVoice', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  /** a module that makes `takes` takes, the second the cleanest (a voiced line), the rest noise */
  function fakeAddon() {
    const calls: { ids: number[]; voice: string; seed: number; steps: number; takes: number }[] = [];
    let closed = 0;
    const addon: CaramelAddon = {
      open: () => ({}),
      voices: () => [{ name: 'caramel-2-female', vec: new Float32Array(64).fill(0.1) }, { name: 'caramel-2-male', vec: new Float32Array(64).fill(-0.1) }],
      generate: (_e, o) => {
        calls.push({ ...o, ids: [...o.ids] });
        return Array.from({ length: o.takes }, (_, k): CaramelTake => {
          const audio = k === 1 ? speech(1.2, 160, 220, 0.3, 0.002, 7) : Float32Array.from({ length: 57_600 }, (_, i) => Math.sin(i * 12.9898 + k) * 0.3);
          return { audio, patches: new Float32Array(30 * 4 * 64).fill(k === 1 ? 0.1 : 2), stopped: true };
        });
      },
      close: () => { closed++; },
      memory: () => ({ active: 0, peak: 0, cache: 0 }),
    };
    return { addon, calls, closed: () => closed };
  }

  function open() {
    dir = mkdtempSync(join(tmpdir(), 'caramel-'));
    writeFileSync(join(dir, 'tokenizer.json'), tinyTokenizer());
    writeFileSync(join(dir, 'config.json'), JSON.stringify(CONFIG));
    const fake = fakeAddon();
    return { ...fake, voice: CaramelVoice.open(fake.addon, dir) };
  }

  it('warms up once per take count, then reads with the tone’s prompt and the audio start', () => {
    const { voice, calls } = open();
    expect(calls.map((c) => c.takes)).toEqual([1, 4]);
    calls.length = 0;
    const pcm = voice.speak('hello world', 'female', { takes: 1, steps: 16 });
    expect(calls).toEqual([{ ids: [BOS_ID, 274, 279, AUDIO_START_ID], voice: 'caramel-2-female', seed: CARAMEL_SEED, steps: 16, takes: 1 }]);
    expect(pcm).toBeInstanceOf(Int16Array);
    expect(pcm.length).toBeGreaterThan(0);
    voice.speak('hello', 'male-happy', { takes: 1, steps: 10 });
    expect(calls[1]!.voice).toBe('caramel-2-male');
    // "(warm, smiling, cheerful tone)" comes first: more ids than the word alone
    expect(calls[1]!.ids.length).toBeGreaterThan(4);
  });

  it('keeps the cleanest take and masters it', () => {
    const { voice } = open();
    const pcm = voice.speak('hello', 'female', { takes: 4, steps: 16 });
    // the voiced line: 1.2 s, not the noise's
    expect(Math.abs(pcm.length - 1.2 * CARAMEL_RATE)).toBeLessThan(10);
    let peak = 0;
    for (const v of pcm) peak = Math.max(peak, Math.abs(v));
    expect(peak / 32767).toBeLessThan(10 ** (-1.35 / 20) + 0.01);
  });

  it('reads nothing for no words, and frees the engine once when closed', () => {
    const { voice, closed } = open();
    expect(voice.speak('   ', 'female', { takes: 1, steps: 16 }).length).toBe(0);
    voice.close();
    expect(closed()).toBe(1);
  });
});

describe('toPcm16', () => {
  it('clips', () => {
    expect([...toPcm16(Float32Array.from([0, 0.5, 1.5, -2]))]).toEqual([0, 16384, 32767, -32768]);
  });
});
