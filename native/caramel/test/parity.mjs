// caramel.node against caramel.py's own takes (reference.py): node parity.mjs <caramel.node> <weights> <reference out>.
// Both run the same graph from the same noise. A take is made one patch at a time from the ones before it, so the last
// bits of bfloat16 rounding (a table's cosine a step off, kernels summing in another order) grow until two runs part
// ways within a take, as caramel.py's own runs on two different Macs do. The check: every take's first patch is the
// same to within rounding, it ends on the model's own stop, it comes out about as long, and the patches take no longer
// than caramel.py's on the same runner. How far the takes agree beyond that is printed alongside.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [addonPath, weights, refDir] = process.argv.slice(2);
const PREFIX_PATCHES = 12;
/** the first patch's relative error, at most */
const FIRST_PATCH_MAX = 0.03;
const LENGTH_SPREAD = 0.2;
/** the patches' time against caramel.py's, at most */
const SLOWER_MAX = Number(process.env.SLOWER_MAX ?? 1.5);
const m = { exports: {} };
process.dlopen(m, addonPath);
const caramel = m.exports;
const cfg = JSON.parse(readFileSync(join(weights, 'config.json'), 'utf8'));
const b = cfg.backbone;
const shape = (s, kv) => ({ hidden: s.hidden_size, intermediate: s.intermediate_size, layers: s.num_layers, heads: s.num_heads, kvHeads: kv, headDim: s.head_dim });
const config = {
  backbone: shape(b, b.num_kv_heads), encoder: shape(cfg.encoder, b.num_kv_heads), flow: shape(cfg.flow, b.num_kv_heads),
  vocabSize: b.vocab_size, residualLayers: b.residual_layers, residualNoRope: b.residual_no_rope ? 1 : 0, rmsEps: b.rms_eps,
  ropeTheta: b.rope_theta, maxPos: b.max_pos, ropeOrigMaxPos: b.rope_orig_max_pos, ropeShortFactor: b.rope_short_factor,
  ropeLongFactor: b.rope_long_factor, patchSize: cfg.patch_size, featDim: cfg.feat_dim, maxLength: cfg.max_length,
  fsqScale: cfg.fsq_scale, sampleRate: cfg.sample_rate, vocoderRates: cfg.vocoder_rates,
};
let t = performance.now();
const engine = caramel.open({ model: join(weights, 'model.safetensors'), vocoder: join(weights, 'vocoder.safetensors'), voices: join(weights, 'voices.safetensors'), config, memoryLimit: 6 * 2 ** 30, cacheLimit: 256 * 2 ** 20 });
console.log(`open ${((performance.now() - t) / 1000).toFixed(1)} s`, caramel.voices(engine).map((v) => `${v.name} (${v.vec.length})`).join(', '));

const f32 = (p) => { const b = readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
function compare(a, r, n = Math.min(a.length, r.length)) {
  let maxAbs = 0, dot = 0, aa = 0, rr = 0, err = 0;
  for (let i = 0; i < n; i++) { const d = a[i] - r[i]; maxAbs = Math.max(maxAbs, Math.abs(d)); dot += a[i] * r[i]; aa += a[i] * a[i]; rr += r[i] * r[i]; err += d * d; }
  return { n, corr: +(dot / Math.sqrt(aa * rr || 1)).toFixed(5), snrDb: +(10 * Math.log10(rr / (err || 1e-20))).toFixed(1), maxAbs: +maxAbs.toFixed(5) };
}
/** each of the first `count` patches' error, relative to caramel.py's (RMS) */
function patchErrors(a, r, dim, count = 10) {
  const out = [];
  for (let i = 0; i < count && (i + 1) * dim <= Math.min(a.length, r.length); i++) {
    let err = 0, ref = 0;
    for (let j = i * dim; j < (i + 1) * dim; j++) { err += (a[j] - r[j]) ** 2; ref += r[j] ** 2; }
    out.push(+Math.sqrt(err / (ref || 1)).toFixed(4));
  }
  return out;
}
/** the patch where the two first differ by more than rounding (relative error over 5%), or -1 */
function parting(a, r, dim) {
  const rows = Math.min(a.length, r.length) / dim;
  for (let i = 0; i < rows; i++) {
    let err = 0, ref = 0;
    for (let j = i * dim; j < (i + 1) * dim; j++) { err += (a[j] - r[j]) ** 2; ref += r[j] ** 2; }
    if (err > 0.0025 * ref) return i;
  }
  return -1;
}

const dim = cfg.patch_size * cfg.feat_dim;
const cases = JSON.parse(readFileSync(join(refDir, 'cases.json'), 'utf8')).filter((c) => !process.env.CASES || process.env.CASES.split(',').includes(c.id));
const failures = [];
for (const c of cases) {
  for (const pass of [0, 1]) {
    caramel.memory(true);
    t = performance.now();
    const takes = caramel.generate(engine, { ids: Int32Array.from(c.ids), voice: c.voice, seed: c.seed, steps: c.steps, takes: c.takes });
    const took = (performance.now() - t) / 1000;
    if (pass === 0) continue;
    const mem = caramel.memory();
    takes.forEach((take, k) => {
      const refPatches = f32(join(refDir, `${c.id}-${k}.patches.f32`));
      const refAudio = f32(join(refDir, `${c.id}-${k}.audio.f32`));
      const samplesPerPatch = refAudio.length / (refPatches.length / dim);
      const prefix = compare(take.audio, refAudio, Math.min(take.audio.length, refAudio.length, Math.round(PREFIX_PATCHES * samplesPerPatch)));
      const lengths = [take.patches.length / dim, refPatches.length / dim];
      const row = {
        case: c.id, take: k, stopped: [take.stopped, c.out[k].stopped], patches: lengths, partsAt: parting(take.patches, refPatches, dim), patchErrors: patchErrors(take.patches, refPatches, dim),
        prefixAudio: prefix, wholeAudio: compare(take.audio, refAudio),
        seconds: { patches: [+(take.patchesMs / 1000).toFixed(2), c.seconds], vocoder: [+(take.decodeMs / 1000).toFixed(2), c.decodeSeconds ?? null], total: +took.toFixed(2) },
        peakGb: +(mem.peak / 2 ** 30).toFixed(2),
      };
      console.log(JSON.stringify(row));
      const first = patchErrors(take.patches, refPatches, dim, 1)[0] ?? 1;
      if (first > FIRST_PATCH_MAX) failures.push(`${c.id}/${k}: its first patch is off by ${first}`);
      if (k === 0 && take.patchesMs / 1000 > SLOWER_MAX * c.seconds) failures.push(`${c.id}: ${(take.patchesMs / 1000).toFixed(2)} s for the patches, caramel.py ${c.seconds} s`);
      if (take.stopped !== c.out[k].stopped) failures.push(`${c.id}/${k}: stopped ${take.stopped}, caramel.py ${c.out[k].stopped}`);
      if (Math.abs(lengths[0] - lengths[1]) > LENGTH_SPREAD * lengths[1]) failures.push(`${c.id}/${k}: ${lengths[0]} patches, caramel.py ${lengths[1]}`);
    });
  }
}
for (const f of failures) console.log(`FAIL ${f}`);
console.log(failures.length ? `${failures.length} failed` : 'parity ok');
process.exit(failures.length ? 1 : 0);
