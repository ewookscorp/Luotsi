/**
 * Turns text into vectors with the memory search model (memoryModel.ts): onnxruntime-web's WebAssembly build (the one
 * the renderer's voice detection uses, so no native binary on any OS) and the model's own tokenizer
 * (@huggingface/tokenizers), mean-pooled and normalised, one text at a time (no padding; memory stays small). Runs in
 * a worker thread (`src/main/memoryWorker.ts`), never on main's own thread: one text takes 30-60 ms.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import * as ort from 'onnxruntime-web/wasm';

/** the vectors' length */
const MEMORY_MODEL_DIMS = 384;
/** e5 wants these in front of a search and of a stored fact */
const QUERY_PREFIX = 'query: ';
const PASSAGE_PREFIX = 'passage: ';

/** longer texts are cut to this many tokens (a memory entry is a line; a search a message's start) */
const MAX_TOKENS = 256;

export type EmbedKind = 'query' | 'passage';
export interface EmbedRequest { id: number; texts: string[]; kind: EmbedKind }
export type EmbedResponse = { id: number; vectors: Float32Array[] } | { id: number; error: string };

export class MemoryEmbedCore {
  private constructor(private session: ort.InferenceSession, private tokenizer: Tokenizer) {}

  /** `modelDir` holds model.onnx and the tokenizer's files; `wasmPath` is ort-wasm-simd-threaded.wasm */
  static async load(o: { modelDir: string; wasmPath: string }): Promise<MemoryEmbedCore> {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmBinary = readFileSync(o.wasmPath);
    const tokenizer = new Tokenizer(JSON.parse(readFileSync(join(o.modelDir, 'tokenizer.json'), 'utf8')), JSON.parse(readFileSync(join(o.modelDir, 'tokenizer_config.json'), 'utf8')));
    const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(join(o.modelDir, 'model.onnx'))), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return new MemoryEmbedCore(session, tokenizer);
  }

  async embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (const t of texts) out.push(await this.one((kind === 'query' ? QUERY_PREFIX : PASSAGE_PREFIX) + t));
    return out;
  }

  private async one(text: string): Promise<Float32Array> {
    const enc = this.tokenizer.encode(text);
    let ids = enc.ids;
    if (ids.length > MAX_TOKENS) ids = [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]!];
    const n = ids.length;
    const feeds: Record<string, ort.Tensor> = {};
    for (const name of this.session.inputNames) {
      const data = name === 'input_ids' ? BigInt64Array.from(ids, (x) => BigInt(x)) : name === 'attention_mask' ? new BigInt64Array(n).fill(1n) : new BigInt64Array(n);
      feeds[name] = new ort.Tensor('int64', data, [1, n]);
    }
    const res = await this.session.run(feeds);
    const hidden = res[this.session.outputNames[0]!]!;
    const h = hidden.data as Float32Array;
    const d = MEMORY_MODEL_DIMS;
    const v = new Float32Array(d);
    for (let j = 0; j < n; j++) for (let k = 0; k < d; k++) v[k]! += h[j * d + k]!;
    let norm = 0;
    for (let k = 0; k < d; k++) { v[k]! /= n; norm += v[k]! * v[k]!; }
    norm = Math.sqrt(norm) || 1;
    for (let k = 0; k < d; k++) v[k]! /= norm;
    for (const t of Object.values(res)) t.dispose?.();
    return v;
  }
}
