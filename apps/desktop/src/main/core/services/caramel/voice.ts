/**
 * Caramel-2 in the voice host: its native module (native/caramel, MLX on the Mac's GPU) makes takes from token ids;
 * this turns text into those ids, keeps the cleanest take and masters it, as caramel.py's CaramelEngine.generate does
 * (Caramel-2 by Cloudy, Apache-2.0). Node only, no Electron.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spellNumbers } from '../kokoroText';
import { opusCondition } from './condition';
import { masterAudio } from './master';
import { bestTake } from './takes';
import { AUDIO_START_ID, caramelTokenizer } from './tokenizer';

export const CARAMEL_RATE = 48_000;
/** the seed of the first take; a text always reads the same */
export const CARAMEL_SEED = 697;
/** caramel.py's tones: what its prompt says before the words */
export const CARAMEL_STYLES: Record<string, string> = {
  happy: 'warm, smiling, cheerful tone',
  thinking: 'thoughtful and warm, speaking clearly with little pauses',
  excited: 'joyful, warm and animated, speaking clearly at an easy pace',
  serious: 'serious, lower pitched, slow and restrained',
};
/** MLX may hold at most this much (caramel.py's own limits, so the Mac stays responsive) */
const MEMORY_LIMIT = 6 * 2 ** 30;
const CACHE_LIMIT = 256 * 2 ** 20;

type Engine = object;
export interface CaramelTake { audio: Float32Array; patches: Float32Array; stopped: boolean }
/** what native/caramel's module exports */
export interface CaramelAddon {
  open(o: { model: string; vocoder: string; voices: string; config: CaramelConfig; memoryLimit?: number; cacheLimit?: number }): Engine;
  voices(e: Engine): { name: string; vec: Float32Array }[];
  generate(e: Engine, o: { ids: Int32Array; voice: string; seed: number; steps: number; takes: number }): CaramelTake[];
  close(e: Engine): void;
  memory(reset?: boolean): { active: number; peak: number; cache: number };
}

interface StackJson { hidden_size: number; intermediate_size: number; num_layers: number; num_heads: number; head_dim: number }
interface ConfigJson {
  sample_rate: number; patch_size: number; feat_dim: number; max_length: number; fsq_scale: number; vocoder_rates: number[];
  encoder: StackJson; flow: StackJson;
  backbone: StackJson & {
    vocab_size: number; num_kv_heads: number; rms_eps: number; rope_theta: number; max_pos: number; rope_orig_max_pos: number;
    rope_short_factor: number[]; rope_long_factor: number[]; residual_layers: number; residual_no_rope: boolean;
  };
}
interface Shape { hidden: number; intermediate: number; layers: number; heads: number; kvHeads: number; headDim: number }
export interface CaramelConfig {
  backbone: Shape; encoder: Shape; flow: Shape; vocabSize: number; residualLayers: number; residualNoRope: number;
  rmsEps: number; ropeTheta: number; maxPos: number; ropeOrigMaxPos: number; ropeShortFactor: number[]; ropeLongFactor: number[];
  patchSize: number; featDim: number; maxLength: number; fsqScale: number; sampleRate: number; vocoderRates: number[];
}

/** config.json as the module takes it */
export function caramelConfig(json: string): CaramelConfig {
  const c = JSON.parse(json) as ConfigJson;
  const b = c.backbone;
  const shape = (s: StackJson): Shape => ({ hidden: s.hidden_size, intermediate: s.intermediate_size, layers: s.num_layers, heads: s.num_heads, kvHeads: b.num_kv_heads, headDim: s.head_dim });
  return {
    backbone: shape(b), encoder: shape(c.encoder), flow: shape(c.flow), vocabSize: b.vocab_size, residualLayers: b.residual_layers,
    residualNoRope: b.residual_no_rope ? 1 : 0, rmsEps: b.rms_eps, ropeTheta: b.rope_theta, maxPos: b.max_pos, ropeOrigMaxPos: b.rope_orig_max_pos,
    ropeShortFactor: b.rope_short_factor, ropeLongFactor: b.rope_long_factor, patchSize: c.patch_size, featDim: c.feat_dim,
    maxLength: c.max_length, fsqScale: c.fsq_scale, sampleRate: c.sample_rate, vocoderRates: c.vocoder_rates,
  };
}

/** a voice of Settings › Voice ("female", "male-happy") as the model's voice and the tone's prompt */
export function caramelVoice(id: string): { voice: string; style: string } {
  const [who, tone = ''] = id.split('-');
  return { voice: who === 'male' ? 'caramel-2-male' : 'caramel-2-female', style: CARAMEL_STYLES[tone] ?? '' };
}

/** capitals said as letters though they have an A, E, I or O (those without one are: URL, PDF, GPU, SMS) */
const LETTERS = new Set(['AI', 'UI', 'API', 'IOS', 'USA', 'EU', 'UK', 'OS', 'IO', 'ETA', 'FAQ', 'CEO', 'CTO', 'CFO', 'COO', 'ID', 'IP', 'CI', 'IDE', 'OTA']);
const spelled = (caps: string): boolean => LETTERS.has(caps) || !/[AEIOY]/.test(caps);

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/**
 * Text as Caramel-2 reads it right: numbers, money and times as words, and a code of letters and digits ("QX7R2") or
 * an acronym ("API", "PDF") letter by letter, since it misreads those as written. Its pause tags stay.
 */
export function caramelText(text: string): string {
  return text.split(/(<p:\d+>)/).map((part) => (/^<p:\d+>$/.test(part) ? part : caramelWords(part))).join(' ').replace(/\s+/g, ' ').trim();
}

function caramelWords(text: string): string {
  return spellNumbers(text)
    .replace(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,}\b/g, (w) => w.split('').map((c) => DIGITS[Number(c)] ?? c).join(' '))
    .replace(/\b([A-Z]{2,5})(s?)\b/g, (w, caps: string, plural: string) => (spelled(caps) ? `${caps.split('').join(' ')}${plural ? "'s" : ''}` : w))
    .replace(/\s+/g, ' ')
    .trim();
}

/** float samples as 16-bit, clipped */
export function toPcm16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(x[i]! * 32767)));
  return out;
}

/** One loaded Caramel-2: its engine in the module, its tokenizer and its voices' reference vectors. */
export class CaramelVoice {
  private refs: Map<string, Float32Array>;
  private tokenizer: ReturnType<typeof caramelTokenizer>;

  private constructor(private addon: CaramelAddon, private engine: Engine, dir: string) {
    this.tokenizer = caramelTokenizer(readFileSync(join(dir, 'tokenizer.json'), 'utf8'));
    this.refs = new Map(addon.voices(engine).map((v) => [v.name, v.vec]));
  }

  /** loads the model in `dir` and reads a short line once per take count, so the first real reading doesn't wait for MLX to compile */
  static open(addon: CaramelAddon, dir: string): CaramelVoice {
    const config = caramelConfig(readFileSync(join(dir, 'config.json'), 'utf8'));
    const engine = addon.open({ model: join(dir, 'model.safetensors'), vocoder: join(dir, 'vocoder.safetensors'), voices: join(dir, 'voices.safetensors'), config, memoryLimit: MEMORY_LIMIT, cacheLimit: CACHE_LIMIT });
    const voice = new CaramelVoice(addon, engine, dir);
    try {
      voice.speak('Hi.', 'female', { takes: 1, steps: 2 });
      voice.speak('Hi.', 'female', { takes: 4, steps: 2 });
    } catch (e) { voice.close(); throw e; }
    return voice;
  }

  /** `text` read in `voiceId`: the cleanest of `takes` takes (one per seed), mastered, at 48 kHz */
  speak(text: string, voiceId: string, o: { takes: number; steps: number }): Int16Array {
    const { voice, style } = caramelVoice(voiceId);
    const words = caramelText(text);
    if (!words) return new Int16Array(0);
    const ids = Int32Array.from([...this.tokenizer.encode(style ? `(${style})${words}` : words), AUDIO_START_ID]);
    const takes = this.addon.generate(this.engine, { ids, voice, seed: CARAMEL_SEED, steps: o.steps, takes: o.takes });
    const best = takes.length > 1 ? takes[bestTake(takes, this.refs.get(voice) ?? new Float32Array(64), 64, CARAMEL_RATE)]! : takes[0]!;
    return toPcm16(masterAudio(best.audio, CARAMEL_RATE, { condition: opusCondition }));
  }

  close(): void {
    try { this.addon.close(this.engine); } catch { /* closed already */ }
  }
}
