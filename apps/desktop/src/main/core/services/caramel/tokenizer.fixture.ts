/** A tokenizer.json shaped like Caramel-2's: added specials, Prepend/Replace normalizer, BPE with byte fallback. */
export function tinyTokenizer(): string {
  const vocab: Record<string, number> = { '<unk>': 0, '<s>': 1, '</s>': 2 };
  const add = (t: string) => { if (!(t in vocab)) vocab[t] = Object.keys(vocab).length; };
  for (let b = 0; b < 256; b++) add(`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`);
  for (const ch of ['▁', 'h', 'e', 'l', 'o', 'w', 'r', 'd', 'a', 'b', '!']) add(ch);
  const merges: [string, string][] = [['h', 'e'], ['l', 'l'], ['he', 'll'], ['hell', 'o'], ['▁', 'hello'], ['o', 'r'], ['w', 'or'], ['wor', 'l'], ['worl', 'd'], ['▁', 'world'], ['a', 'a'], ['aa', 'a'], ['▁', 'a'], ['b', 'a'], ['▁', '▁']];
  for (const [a, b] of merges) add(a + b);
  return JSON.stringify({
    version: '1.0',
    added_tokens: [['<unk>', 0], ['<s>', 1], ['</s>', 2]].map(([content, id]) => ({ id, content, single_word: false, lstrip: false, rstrip: false, normalized: false, special: true })),
    normalizer: { type: 'Sequence', normalizers: [{ type: 'Prepend', prepend: '▁' }, { type: 'Replace', pattern: { String: ' ' }, content: '▁' }] },
    pre_tokenizer: null,
    model: { type: 'BPE', dropout: null, unk_token: '<unk>', continuing_subword_prefix: null, end_of_word_suffix: null, fuse_unk: true, byte_fallback: true, ignore_merges: false, vocab, merges: merges.map(([a, b]) => `${a} ${b}`) },
  });
}
