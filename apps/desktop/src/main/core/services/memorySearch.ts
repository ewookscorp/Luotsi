/**
 * Memory search (`ctx.s.memory`): finds the facts of a bot's MEMORY.md closest to some text, for the `recall` tool and
 * for a new thread's first prompt once the memory is longer than that loads (chat-core `pickMemory`). On this
 * computer only: the model (memoryModel.ts) is downloaded on first use, runs in a worker thread (memoryEmbedder.ts),
 * and the vectors live in an index beside the files (memoryIndex.ts). Until the model is there, or when anything about
 * it fails, every caller falls back to what worked before (the newest lines, a word search): nothing waits on it.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { MemoryFact } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { MEMORY_MODEL_ID, MEMORY_MODEL_SPEC, MEMORY_MODEL_TAG, memoryModelStore, type MemoryModelId } from './memoryModel';
import { WorkerEmbedder, type Embedder } from './memoryEmbedder';
import { MemoryIndex, type MemoryHit } from './memoryIndex';
import type { ModelFilesStore } from './voiceModels';
import { errMsg } from '../util';

/** a failed download is tried again after this long (on the next search that wants it) */
const RETRY_MS = 60 * 60_000;
/** how long a new thread's first prompt waits for the search before going on with the newest lines */
export const PREFACE_WAIT_MS = 3_000;
/** a bot's index is brought up to date this long after its memory was last written */
const TOUCH_MS = 2_000;

export class MemorySearchService {
  private store: ModelFilesStore<MemoryModelId>;
  private embedderInstance: Embedder | null = null;
  private indexInstance: MemoryIndex | null = null;
  private failedAt = 0;
  private touches = new Map<string, NodeJS.Timeout>();
  private closed = false;

  constructor(private ctx: CoreCtx) {
    this.store = memoryModelStore({ root: join(ctx.paths.dataDir, 'memory-model'), log: ctx.log });
  }

  /** the model's folder: the cloud image's copy when it has one, else the downloaded one */
  private modelDir(): string | null {
    const baked = this.ctx.paths.memoryModelDir;
    if (baked && MEMORY_MODEL_SPEC.files.every((f) => existsSync(join(baked, f.name)))) return baked;
    return this.store.onDisk(MEMORY_MODEL_ID) ? this.store.dir(MEMORY_MODEL_ID) : null;
  }

  /** the index, when search can run now; else null, and the model starts downloading if it isn't there */
  private index(): MemoryIndex | null {
    if (this.closed) return null;
    if (this.indexInstance) return this.indexInstance;
    const embedder = this.ctx.deps.memoryEmbedder ?? this.workerEmbedder();
    if (!embedder) return null;
    try {
      const path = join(this.ctx.paths.dataDir, 'memory-index.sqlite');
      mkdirSync(dirname(path), { recursive: true });
      this.indexInstance = new MemoryIndex(embedder, { path, log: this.ctx.log });
      this.embedderInstance = embedder;
      return this.indexInstance;
    } catch (e) {
      this.ctx.log.warn('memory: the search index could not open', errMsg(e));
      return null;
    }
  }

  private workerEmbedder(): Embedder | null {
    const { memoryWorkerPath, memoryWasmPath } = this.ctx.paths;
    if (!memoryWorkerPath || !memoryWasmPath || !existsSync(memoryWorkerPath)) return null;
    const modelDir = this.modelDir();
    if (!modelDir) { this.fetchModel(); return null; }
    return new WorkerEmbedder({ tag: MEMORY_MODEL_TAG, workerPath: memoryWorkerPath, wasmPath: memoryWasmPath, modelDir, log: this.ctx.log });
  }

  /** first use: the model downloads in the background (once at a time; again an hour after a failure) */
  private fetchModel(): void {
    if (this.store.downloading(MEMORY_MODEL_ID) || Date.now() - this.failedAt < RETRY_MS) return;
    this.ctx.log.info('memory: downloading the search model');
    this.store.download(MEMORY_MODEL_ID).then(
      () => this.ctx.log.info('memory: the search model is ready'),
      (e: unknown) => { this.failedAt = Date.now(); this.ctx.log.warn('memory: the search model did not download', errMsg(e)); },
    );
  }

  /** the facts closest to `query`, best first; null when search can't run (the caller falls back to words) */
  async search(botId: string, memory: string, query: string, limit = 8): Promise<MemoryHit[] | null> {
    const index = this.index();
    if (!index || !query.trim()) return null;
    try { return await index.search(botId, memory, query, limit); } catch (e) {
      this.ctx.log.warn('memory: search failed', errMsg(e));
      return null;
    }
  }

  /** groups of facts that look alike, for a clean-up; null when search can't run */
  async alike(botId: string, memory: string): Promise<MemoryFact[][] | null> {
    const index = this.index();
    if (!index) return null;
    try { return await index.alike(botId, memory); } catch (e) {
      this.ctx.log.warn('memory: grouping failed', errMsg(e));
      return null;
    }
  }

  /** line numbers of the memory's facts, closest to `query` first, for a new thread's first prompt; null past `waitMs` */
  async relevantLines(botId: string, memory: string, query: string, waitMs = PREFACE_WAIT_MS): Promise<number[] | null> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), waitMs); });
    const hits = await Promise.race([this.search(botId, memory, query, 60), late]).finally(() => clearTimeout(timer));
    return hits ? hits.map((h) => h.fact.index) : null;
  }

  /** the bot's memory was written: its index catches up shortly (only once search runs on this computer) */
  touched(botId: string, read: () => string): void {
    if (!this.indexInstance) return;
    clearTimeout(this.touches.get(botId));
    const t = setTimeout(() => {
      this.touches.delete(botId);
      this.indexInstance?.sync(botId, read()).catch((e: unknown) => this.ctx.log.warn('memory: index update failed', errMsg(e)));
    }, TOUCH_MS);
    t.unref?.();
    this.touches.set(botId, t);
  }

  /** a deleted bot */
  forget(botId: string): void { this.indexInstance?.forget(botId); }

  shutdown(): void {
    this.closed = true;
    for (const t of this.touches.values()) clearTimeout(t);
    this.store.cancel(MEMORY_MODEL_ID);
    this.embedderInstance?.close?.();
    this.indexInstance?.close();
    this.indexInstance = null;
  }
}
