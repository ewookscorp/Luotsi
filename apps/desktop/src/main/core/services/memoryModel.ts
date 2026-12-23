/**
 * The memory search model: multilingual-e5-small (intfloat, MIT; int8 ONNX by Xenova), downloaded once on first use
 * into `<dataDir>/memory-model/` (pinned revision, sha256 each, through `ModelFilesStore` like the speech models), or
 * found where the cloud image keeps it (`CorePaths.memoryModelDir`). 100 languages, so Hinglish and Hindi work too.
 */
import { ModelFilesStore, type ModelFilesSpec } from './voiceModels';
import type { Logger } from '../util';

export const MEMORY_MODEL_ID = 'multilingual-e5-small';
export type MemoryModelId = typeof MEMORY_MODEL_ID;

export const MEMORY_MODEL_SPEC: ModelFilesSpec<MemoryModelId> = {
  id: MEMORY_MODEL_ID,
  dir: 'multilingual-e5-small-int8',
  base: 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/',
  files: [
    { name: 'model.onnx', from: 'onnx/model_quantized.onnx', bytes: 118_308_185, sha256: 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193' },
    { name: 'tokenizer.json', bytes: 17_082_730, sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39' },
    { name: 'tokenizer_config.json', bytes: 443, sha256: 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b' },
  ],
};

/** what the vectors are tagged with in the index: a new model (or revision) means every fact is embedded again */
export const MEMORY_MODEL_TAG = 'e5-small@761b726';

export function memoryModelStore(o: { root: string; log?: Logger; fetch?: () => typeof fetch; onChange?: () => void; spec?: ModelFilesSpec<MemoryModelId> }): ModelFilesStore<MemoryModelId> {
  return new ModelFilesStore<MemoryModelId>({
    root: o.root, log: o.log, fetch: o.fetch, onChange: o.onChange,
    specs: { [MEMORY_MODEL_ID]: o.spec ?? MEMORY_MODEL_SPEC },
    label: () => 'the memory search model',
    tag: 'memory',
  });
}
