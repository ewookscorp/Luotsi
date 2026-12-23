// One push-to-talk turn for Hey Appu, heard while it is spoken. The mic's samples are cut at the pauses between phrases
// (voice/segmenter.ts) and each phrase is heard at once, so only the last moment is left when the key comes up. With
// speech heard on this computer, a pause of `EARLY_PAUSE_MS` before the key comes up already sends what was said since
// the last cut to be heard: if nothing audible follows, those words are the end of the request and no wait is left at
// all; if speech follows, they are thrown away and heard again with the rest. Silence is never sent to be heard, words a
// speech model makes of noise ("you", "thank you", "[coughs]") start nothing, and nothing reaches the session before
// the key comes up but the words so far for the island (`heyAppu.listen`). A tap listens until the speech ends
// (voice/endpoint.ts); every turn is cut at `maxMs`. Pure, so it runs in tests.
import { isNoise, speechWords } from '../../voice/bargeIn';
import { endQuietMs, junkHeard, pcmPeakDb, tooQuiet } from '../../voice/endpoint';
import { Segmenter, joinSegments } from '../../voice/segmenter';

/** quiet before the key comes up that already sends the last phrase to be heard */
export const EARLY_PAUSE_MS = 250;
/** a tap that hears no speech for this long ends with nothing */
export const NOTHING_SAID_MS = 8000;

export type Hear = (pcm: Int16Array) => Promise<string>;

export interface TalkPort {
  listen(phase: 'start' | 'partial' | 'end', text?: string): void;
  /** the request, once the key came up and its words are heard */
  start(text: string): Promise<unknown>;
}

export interface TalkTurnOptions {
  hear: Hear;
  session: TalkPort;
  /** speech is heard on this computer: the early hearing costs nothing */
  early: boolean;
  /** a slow speech model or a language other than English: the end of a tapped turn waits longer */
  careful: boolean;
  maxMs: number;
}

interface Early { audible: number; text: Promise<string> }

export class TalkTurn {
  private readonly seg = new Segmenter();
  private readonly parts: Promise<string>[] = [];
  private readonly done: (string | null)[] = [];
  private early: Early | null = null;
  private shown = '';
  private ended = false;
  /** the early hearing was the request's end (for the timing log and tests) */
  usedEarly = false;

  constructor(private readonly o: TalkTurnOptions) {
    o.session.listen('start');
  }

  /** what was taken in so far (ms) */
  get ms(): number { return (this.seg.total / 16_000) * 1000; }

  /** Speech was heard somewhere in the turn. */
  get spoke(): boolean { return this.parts.length > 0 || this.seg.rest().voiced; }

  /** The mic's next samples (16 kHz), with the VAD's speech probability for them. */
  push(pcm: Int16Array, prob?: number | null): void {
    if (this.ended) return;
    for (const cut of this.seg.push(pcm, prob)) {
      // the early hearing was of this same phrase, with nothing audible since: its words are this cut's
      const early = this.early && this.early.audible === this.seg.audibleFrames ? this.early.text : null;
      this.early = null;
      this.add(early ?? this.hearPiece(cut));
    }
    if (this.early && this.early.audible !== this.seg.audibleFrames) this.early = null;
    if (this.o.early && !this.early && this.seg.quietMs >= EARLY_PAUSE_MS) {
      const rest = this.seg.rest();
      if (rest.voiced) this.early = { audible: this.seg.audibleFrames, text: this.hearPiece(rest.pcm) };
    }
  }

  /** A tap's turn is over: speech came and then the quiet that ends a sentence (or a thought), or nothing came at all. */
  over(held: boolean): boolean {
    if (this.ms >= this.o.maxMs) return true;
    if (held) return false;
    if (!this.spoke) return this.ms >= NOTHING_SAID_MS;
    const last = this.done.length && this.done.every((t) => t !== null) ? this.done[this.done.length - 1] ?? null : null;
    return this.seg.quietMs >= endQuietMs(last, this.o.careful);
  }

  /** The key came up (or the tap's speech ended): what was said, heard in order, goes to the session; '' when nothing was. */
  async release(): Promise<string> {
    if (this.ended) return '';
    this.ended = true;
    const rest = this.seg.rest();
    if (this.early && this.early.audible === this.seg.audibleFrames) {
      this.add(this.early.text);
      this.usedEarly = true;
    } else if (rest.voiced) {
      this.add(this.hearPiece(rest.pcm));
    }
    this.early = null;
    const text = joinSegments(await Promise.all(this.parts));
    if (!text || noiseOnly(text)) {
      this.o.session.listen('end');
      return '';
    }
    await this.o.session.start(text);
    return text;
  }

  /** Thrown away (Esc): nothing goes to the session. */
  cancel(): void {
    if (this.ended) return;
    this.ended = true;
    this.early = null;
    this.o.session.listen('end');
  }

  private add(text: Promise<string>): void {
    const k = this.done.length;
    this.done.push(null);
    this.parts.push(text.then((t) => {
      this.done[k] = t;
      const ready: string[] = [];
      for (const x of this.done) { if (x === null) break; ready.push(x); }
      const so = joinSegments(ready);
      if (so && so !== this.shown && !this.ended) { this.shown = so; this.o.session.listen('partial', so); }
      return t;
    }));
  }

  /** A piece heard, unless it is far too quiet to be speech; what a model makes of silence comes back as ''. */
  private hearPiece(pcm: Int16Array): Promise<string> {
    const peak = pcmPeakDb(pcm);
    if (tooQuiet(peak, null)) return Promise.resolve('');
    return this.o.hear(pcm).then((t) => (junkHeard(t.trim(), peak, null) ? '' : t.trim()), () => '');
  }
}

/** sounds, not words */
const FILLERS = new Set(['mm', 'mmm', 'mhm', 'hmm', 'hm', 'uh', 'uhh', 'um', 'umm', 'uhm', 'ah', 'ahh', 'oh', 'er', 'erm', 'eh', 'huh', 'ugh', 'achoo', 'ahem']);

/** Words that are only a noise, a cough or a sound tag ("[coughs]", "(music)", "*sigh*"), or what noise is heard as. */
export function noiseOnly(text: string): boolean {
  const bare = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, ' ').trim();
  const words = speechWords(bare);
  return !words.length || words.every((w) => FILLERS.has(w)) || isNoise(bare);
}
