/**
 * The memory search worker: a worker thread of main that turns text into vectors (`MemoryEmbedCore`), so a search
 * never holds up the app. Built to out/main/memoryWorker.js (electron.vite.config.ts); started and stopped by
 * `MemoryEmbedder` (core/services/memoryEmbedder.ts), which hands it the model's folder and the wasm file's path.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { MemoryEmbedCore, type EmbedRequest, type EmbedResponse } from './core/services/memoryEmbedCore';

const port = parentPort!;
const ready = MemoryEmbedCore.load(workerData as { modelDir: string; wasmPath: string });
port.on('message', (req: EmbedRequest) => {
  ready
    .then((core) => core.embed(req.texts, req.kind))
    .then(
      (vectors) => port.postMessage({ id: req.id, vectors } satisfies EmbedResponse),
      (e: unknown) => port.postMessage({ id: req.id, error: e instanceof Error ? e.message : String(e) } satisfies EmbedResponse),
    );
});
