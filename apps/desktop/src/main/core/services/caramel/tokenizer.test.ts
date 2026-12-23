import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUDIO_START_ID, BOS_ID, caramelTokenizer, PAUSE_TOKENS } from './tokenizer';
import { tinyTokenizer } from './tokenizer.fixture';

/** Ids the Python reference (`tokenizers` 0.22) gives for the tiny tokenizer above. */
const TINY: [string, number[]][] = [
  ['hello world', [1, 274, 279]],
  ['  hello\n\tworld  ', [1, 274, 279]],
  ['hello<p:500>world', [1, 274, 73443, 279]],
  ['<p:200>hello <p:900>', [1, 73442, 274, 73444]],
  ['aaaa', [1, 259, 280, 280]],
  ['aaa', [1, 259, 281]],
  ['baaa', [1, 259, 268, 281]],
  ['hello  é!', [1, 274, 259, 198, 172, 269]],
  ['x', [1, 259, 123]],
  ['<s>hello</s> world', [1, 1, 274, 2, 259, 279]],
  ['héllo', [1, 259, 260, 198, 172, 271, 263]],
  ['😀', [1, 259, 243, 162, 155, 131]],
];

/** Ids the Python reference gives with Caramel-2's real tokenizer.json. */
const REAL: [string, number[]][] = [
  ['Hello there.', [1, 21045, 1887, 72]],
  ['  Hello,\n\n  world!  ', [1, 21045, 59342, 2809, 73]],
  ['Wait<p:500>what?', [1, 27159, 73443, 2024, 74]],
  ['<p:200>', [1, 73442]],
  ['One <p:200> two <p:900> three', [1, 4502, 73442, 1939, 73444, 2566]],
  ["It's 10:30 and I've got $45.50.", [1, 1826, 59361, 59328, 59320, 59345, 59344, 59358, 59362, 59344, 1384, 1417, 59361, 1412, 3596, 1538, 59370, 59367, 72, 59367, 59344, 72]],
  ['Naïve café résumé, São Paulo.', [1, 11367, 62949, 1412, 33903, 60025, 35748, 4689, 60025, 59342, 41221, 38226, 72]],
  ['東京は今日も晴れです。', [1, 59320, 66872, 59926, 61579, 13602, 62235, 61480, 61991, 51163, 66]],
  ['안녕하세요', [1, 59320, 63750, 1324, 1222, 1238, 62153, 1325, 1221, 1273, 63282]],
  ['🙂👍🏽🎉', [1, 58505, 63193, 69037, 71879]],
  ['👨‍👩‍👧 family', [1, 59320, 65678, 72217, 69282, 72217, 65573, 2994]],
  ['Tabs\tand\u3000ideographic\u00a0spaces', [1, 1408, 6116, 1384, 3086, 7337, 8922]],
  ['AppuBot on GitHub with an iPhone', [1, 5216, 59334, 24334, 1432, 17175, 1450, 1458, 14051]],
  ['<s> and </s> stay special', [1, 1, 1345, 1483, 59320, 2, 1345, 58752, 3475]],
  ['<|im_start|>user', [1, 73441, 3060]],
  ['ab'.repeat(30), [1, 1628, ...Array<number>(29).fill(1456)]],
  ['e\u0301 combining', [1, 1401, 63814, 20471]],
  ['\u2014 \u201cquoted\u201d \u2026 \u2018single\u2019 \u2014', [1, 3934, 2573, 1462, 8988, 59449, 10860, 5760, 20526, 59550, 3934]],
  ['x\u200by zero width', [1, 1949, 70479, 59339, 7039, 7014]],
  ['Mixed: 1,234,567.89 % ½ ™ ©', [1, 45626, 59358, 59320, 59345, 59342, 59349, 59362, 59370, 59342, 59367, 59381, 59387, 72, 59384, 59373, 2498, 59320, 62927, 59320, 61834, 17140]],
];

describe('caramelTokenizer', () => {
  const tok = caramelTokenizer(tinyTokenizer());

  it('exports the ids the model expects', () => {
    expect(BOS_ID).toBe(1);
    expect(AUDIO_START_ID).toBe(101);
    expect(PAUSE_TOKENS).toEqual({ '<p:200>': 73442, '<p:500>': 73443, '<p:900>': 73444 });
  });

  it.each(TINY)('encodes %j as the reference does', (text, ids) => {
    expect(tok.encode(text)).toEqual(ids);
  });

  it('collapses whitespace the way Python does', () => {
    expect(tok.encode('hello\x1c\x85\u2003world')).toEqual(tok.encode('hello world'));
    expect(tok.encode('hello\ufeffworld')).not.toEqual(tok.encode('hello world'));
  });

  it('refuses empty text', () => {
    expect(() => tok.encode('')).toThrow('Input text cannot be empty.');
    expect(() => tok.encode(' \n\t ')).toThrow('Input text cannot be empty.');
  });

  it('refuses a tokenizer it would read wrong', () => {
    const spec = JSON.parse(tinyTokenizer());
    expect(() => caramelTokenizer(JSON.stringify({ ...spec, pre_tokenizer: { type: 'Metaspace' } }))).toThrow('pre-tokenizer');
    expect(() => caramelTokenizer(JSON.stringify({ ...spec, model: { ...spec.model, type: 'Unigram' } }))).toThrow('Unigram');
  });

  it('reads merges written as pairs', () => {
    const spec = JSON.parse(tinyTokenizer());
    spec.model.merges = spec.model.merges.map((m: string) => m.split(' '));
    expect(caramelTokenizer(JSON.stringify(spec)).encode('hello world')).toEqual([1, 274, 279]);
  });

  const real = process.env.CARAMEL_TOKENIZER;
  let realTok: ReturnType<typeof caramelTokenizer> | undefined;
  it.skipIf(!real).each(REAL)('encodes %j with the real tokenizer as the reference does', (text, ids) => {
    realTok ??= caramelTokenizer(readFileSync(real!, 'utf8'));
    expect(realTok.encode(text)).toEqual(ids);
  });
});
