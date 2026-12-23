/**
 * The voice conditioning pass of Caramel-2's mastering: the line through libopus and back (48 kHz mono, VoIP mode,
 * 48 kb/s unconstrained VBR, 20 ms frames), which smooths the vocoder's grain. A port of the ffmpeg round trip in
 * caramel.py's `_master_audio` (Caramel-2 by Cloudy, Apache-2.0) onto `opusscript`, as `audio/opus.ts` uses it.
 */
import OpusScript from 'opusscript';

const RATE = 48_000;
/** 20 ms at 48 kHz */
const FRAME = 960;
/** libopus's look-ahead at 48 kHz: how late the decoded audio comes out */
const PRE_SKIP = 312;
const OPUS_SET_BITRATE = 4002;
const OPUS_SET_VBR = 4006;
const OPUS_SET_VBR_CONSTRAINT = 4020;

/** `x` (-1…1 floats at 48 kHz) encoded to Opus and decoded again, time-aligned and the same length. */
export function opusCondition(x: Float64Array, rate: number): Float64Array {
  if (rate !== RATE) throw new Error(`Opus conditioning runs at ${RATE} Hz, not ${rate}`);
  const frames = Math.max(1, Math.ceil((x.length + PRE_SKIP) / FRAME));
  const pcm = new Int16Array(frames * FRAME);
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    pcm[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v < 0 ? v * 32768 : v * 32767);
  }
  const out = new Float64Array(x.length);
  const enc = new OpusScript(RATE, 1, OpusScript.Application.VOIP, { wasm: true });
  const dec = new OpusScript(RATE, 1, OpusScript.Application.VOIP, { wasm: true });
  try {
    enc.encoderCTL(OPUS_SET_BITRATE, 48_000);
    enc.encoderCTL(OPUS_SET_VBR, 1);
    enc.encoderCTL(OPUS_SET_VBR_CONSTRAINT, 0);
    let at = -PRE_SKIP;
    for (let f = 0; f < frames && at < out.length; f++) {
      const packet = enc.encode(Buffer.from(pcm.buffer, f * FRAME * 2, FRAME * 2), FRAME);
      const back = dec.decode(packet);
      for (let i = 0; i + 1 < back.length; i += 2, at++) {
        if (at >= 0 && at < out.length) out[at] = back.readInt16LE(i) / 32768;
      }
    }
  } finally {
    enc.delete();
    dec.delete();
  }
  return out;
}
