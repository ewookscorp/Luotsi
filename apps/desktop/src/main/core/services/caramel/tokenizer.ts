/**
 * Caramel-2's text tokenizer: text as the token ids the model reads. A port of caramel.py's `CaramelTokenizer`
 * (Caramel-2 by Cloudy, Apache-2.0) together with the part of Hugging Face `tokenizers` its `tokenizer.json` uses:
 * added tokens split out whole, a normalizer that prepends and replaces, and BPE with byte fallback. Pure, node only.
 */

export const BOS_ID = 1;
export const AUDIO_START_ID = 101;
export const PAUSE_TOKENS: Readonly<Record<string, number>> = { '<p:200>': 73442, '<p:500>': 73443, '<p:900>': 73444 };

/** Python's `\s` (`str.isspace`), which differs from JavaScript's */
const WS_RUN = /[\t\n\v\f\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
const WS_EDGES = /^[\t\n\v\f\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;
const PAUSE_SPLIT = new RegExp(`(${Object.keys(PAUSE_TOKENS).join('|')})`);

const strip = (s: string): string => s.replace(WS_EDGES, '');

interface AddedToken { content: string; id: number; normalized?: boolean; lstrip?: boolean; rstrip?: boolean; single_word?: boolean }
interface NormalizerJson { type: string; normalizers?: NormalizerJson[]; prepend?: string; pattern?: { String?: string; Regex?: string }; content?: string }
interface BpeJson {
  type: string;
  vocab: Record<string, number>;
  merges: (string | [string, string])[];
  unk_token?: string | null;
  fuse_unk?: boolean;
  byte_fallback?: boolean;
  ignore_merges?: boolean;
  dropout?: number | null;
  continuing_subword_prefix?: string | null;
  end_of_word_suffix?: string | null;
}
interface TokenizerJson { added_tokens?: AddedToken[]; normalizer?: NormalizerJson | null; pre_tokenizer?: unknown; model: BpeJson }

/** The normalizer as a string function: Sequence, Prepend and plain-string Replace are what these files use. */
function normalizerOf(n: NormalizerJson | null | undefined): (s: string) => string {
  if (!n) return (s) => s;
  switch (n.type) {
    case 'Sequence': {
      const steps = (n.normalizers ?? []).map(normalizerOf);
      return (s) => steps.reduce((acc, f) => f(acc), s);
    }
    case 'Prepend': {
      const p = n.prepend ?? '';
      return (s) => (s ? p + s : s);
    }
    case 'Replace': {
      const from = n.pattern?.String;
      if (from === undefined) throw new Error('Unsupported tokenizer: Replace by regex');
      const to = n.content ?? '';
      return (s) => s.split(from).join(to);
    }
    default:
      throw new Error(`Unsupported tokenizer normalizer: ${n.type}`);
  }
}

/** Splits `text` on the leftmost-longest occurrences of `tokens`, keeping them as `{ id }` pieces. */
function splitAdded(text: string, tokens: AddedToken[]): (string | { id: number })[] {
  if (!tokens.length || !text) return text ? [text] : [];
  const out: (string | { id: number })[] = [];
  let from = 0;
  for (;;) {
    let at = -1;
    let hit: AddedToken | null = null;
    for (const t of tokens) {
      const i = text.indexOf(t.content, from);
      if (i < 0) continue;
      if (at < 0 || i < at || (i === at && t.content.length > hit!.content.length)) { at = i; hit = t; }
    }
    if (!hit) break;
    if (at > from) out.push(text.slice(from, at));
    out.push({ id: hit.id });
    from = at + hit.content.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** A min-heap of candidate merges ordered by rank, then position (as `tokenizers` orders them). */
class MergeQueue {
  private rank: number[] = [];
  private pos: number[] = [];
  private id: number[] = [];
  get size(): number { return this.rank.length; }
  private less(a: number, b: number): boolean {
    return this.rank[a]! < this.rank[b]! || (this.rank[a] === this.rank[b] && this.pos[a]! < this.pos[b]!);
  }
  private swap(a: number, b: number): void {
    const r = this.rank[a]!, p = this.pos[a]!, i = this.id[a]!;
    this.rank[a] = this.rank[b]!; this.pos[a] = this.pos[b]!; this.id[a] = this.id[b]!;
    this.rank[b] = r; this.pos[b] = p; this.id[b] = i;
  }
  push(rank: number, pos: number, id: number): void {
    this.rank.push(rank); this.pos.push(pos); this.id.push(id);
    for (let k = this.rank.length - 1; k > 0;) {
      const up = (k - 1) >> 1;
      if (!this.less(k, up)) break;
      this.swap(k, up);
      k = up;
    }
  }
  /** Removes the smallest entry into `top`. */
  pop(top: { rank: number; pos: number; id: number }): void {
    top.rank = this.rank[0]!; top.pos = this.pos[0]!; top.id = this.id[0]!;
    const last = this.rank.length - 1;
    this.swap(0, last);
    this.rank.pop(); this.pos.pop(); this.id.pop();
    for (let k = 0; ;) {
      const l = 2 * k + 1, r = l + 1;
      let m = k;
      if (l < last && this.less(l, m)) m = l;
      if (r < last && this.less(r, m)) m = r;
      if (m === k) break;
      this.swap(k, m);
      k = m;
    }
  }
}

const PAIR = 0x100000;

/** BPE over one normalized piece: the piece's characters (or their bytes) merged lowest rank first. */
function bpe(model: BpeJson): (word: string) => number[] {
  if (model.type !== 'BPE') throw new Error(`Unsupported tokenizer model: ${model.type}`);
  if (model.dropout) throw new Error('Unsupported tokenizer: BPE dropout');
  if (model.continuing_subword_prefix || model.end_of_word_suffix) throw new Error('Unsupported tokenizer: subword prefix or suffix');
  const vocab = new Map(Object.entries(model.vocab));
  for (const id of vocab.values()) if (id >= PAIR) throw new Error('Unsupported tokenizer: vocabulary too large');
  const merges = new Map<number, number>();
  const ranks: number[] = [];
  const ids: number[] = [];
  model.merges.forEach((m, rank) => {
    const parts = typeof m === 'string' ? m.split(' ') : m;
    if (parts.length !== 2) throw new Error(`Bad tokenizer merge at ${rank + 1}`);
    const [a, b] = parts as [string, string];
    const ai = vocab.get(a), bi = vocab.get(b), ni = vocab.get(a + b);
    if (ai === undefined || bi === undefined || ni === undefined) throw new Error(`Bad tokenizer merge at ${rank + 1}`);
    merges.set(ai * PAIR + bi, ranks.length);
    ranks.push(rank);
    ids.push(ni);
  });
  const bytes = Array.from({ length: 256 }, (_, b) => vocab.get(`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`));
  const unk = model.unk_token == null ? undefined : vocab.get(model.unk_token);
  const encoder = new TextEncoder();
  const top = { rank: 0, pos: 0, id: 0 };

  return (word) => {
    if (model.ignore_merges) {
      const whole = vocab.get(word);
      if (whole !== undefined) return [whole];
    }
    const c: number[] = [];
    let unkRun = false;
    for (const ch of word) {
      const id = vocab.get(ch);
      if (id !== undefined) { c.push(id); unkRun = false; continue; }
      if (model.byte_fallback) {
        const bs = encoder.encode(ch);
        const tokens = Array.from(bs, (b) => bytes[b]);
        if (tokens.every((t) => t !== undefined)) { for (const t of tokens) c.push(t!); unkRun = false; continue; }
      }
      if (unk === undefined) throw new Error(`Tokenizer has no token for "${ch}" and no unknown token`);
      if (!(model.fuse_unk && unkRun)) c.push(unk);
      unkRun = true;
    }
    const n = c.length;
    if (n < 2) return c;
    const prev = new Int32Array(n), next = new Int32Array(n), alive = new Uint8Array(n).fill(1);
    for (let i = 0; i < n; i++) { prev[i] = i - 1; next[i] = i + 1 < n ? i + 1 : -1; }
    const q = new MergeQueue();
    for (let i = 0; i + 1 < n; i++) {
      const m = merges.get(c[i]! * PAIR + c[i + 1]!);
      if (m !== undefined) q.push(ranks[m]!, i, ids[m]!);
    }
    while (q.size) {
      q.pop(top);
      const p = top.pos;
      if (!alive[p]) continue;
      const r = next[p]!;
      if (r < 0) continue;
      const m = merges.get(c[p]! * PAIR + c[r]!);
      if (m === undefined || ids[m] !== top.id) continue;
      c[p] = top.id;
      alive[r] = 0;
      const rn = next[r]!;
      next[p] = rn;
      if (rn >= 0) prev[rn] = p;
      const l = prev[p]!;
      if (l >= 0) {
        const lm = merges.get(c[l]! * PAIR + c[p]!);
        if (lm !== undefined) q.push(ranks[lm]!, l, ids[lm]!);
      }
      if (rn >= 0) {
        const rm = merges.get(c[p]! * PAIR + c[rn]!);
        if (rm !== undefined) q.push(ranks[rm]!, p, ids[rm]!);
      }
    }
    const out: number[] = [];
    for (let i = 0; i >= 0; i = next[i]!) out.push(c[i]!);
    return out;
  };
}

/**
 * A tokenizer from the text of Caramel-2's `tokenizer.json`. `encode` collapses whitespace, starts with BOS, reads
 * the pause tags (`<p:200>`, `<p:500>`, `<p:900>`) as their own ids and everything else through the file's model.
 */
export function caramelTokenizer(json: string): { encode(text: string): number[] } {
  const spec = JSON.parse(json) as TokenizerJson;
  if (spec.pre_tokenizer) throw new Error('Unsupported tokenizer: pre-tokenizer');
  const normalize = normalizerOf(spec.normalizer);
  const added = spec.added_tokens ?? [];
  const raw = added.filter((t) => !t.normalized);
  const normalized = added.filter((t) => t.normalized).map((t) => ({ ...t, content: normalize(t.content) }));
  const model = bpe(spec.model);

  const encodeChunk = (chunk: string, ids: number[]): void => {
    for (const piece of splitAdded(chunk, raw)) {
      if (typeof piece !== 'string') { ids.push(piece.id); continue; }
      for (const part of splitAdded(normalize(piece), normalized)) {
        if (typeof part !== 'string') ids.push(part.id);
        else for (const id of model(part)) ids.push(id);
      }
    }
  };

  return {
    encode(text) {
      const clean = strip(text).replace(WS_RUN, ' ');
      if (!clean) throw new Error('Input text cannot be empty.');
      const ids = [BOS_ID];
      for (const chunk of clean.split(PAUSE_SPLIT)) {
        const pause = Object.hasOwn(PAUSE_TOKENS, chunk) ? PAUSE_TOKENS[chunk] : undefined;
        if (pause !== undefined) ids.push(pause);
        else if (strip(chunk)) encodeChunk(strip(chunk), ids);
      }
      return ids;
    },
  };
}
