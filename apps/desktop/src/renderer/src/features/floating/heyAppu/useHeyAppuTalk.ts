/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
// Hey Appu's voice on the island. Main sends the talk key to the island on the pointer's screen (`onHeyAppuTalk`):
// held, the request goes when the keys come up (the island holds the keyboard meanwhile, without bringing Luotsi
// forward); tapped, or the mic button, it listens until the speech ends or the key comes again. The mic's samples go
// through the VAD and a `TalkTurn` (talkTurn.ts), which hears each phrase as it is said and starts nothing before the
// keys come up; the pointer at that moment goes with the request (for "click"). A second press while the last words are
// still being heard is refused, and a turn is cut at `HEY_APPU_LIMITS.talkSeconds`. The island main names as Hey Appu's
// voice reads answers aloud (Settings › Hey Appu › Speak answers), and stops reading when the person talks or stops.
import { useEffect, useRef, useState } from 'react';
import { HEY_APPU_LIMITS, isCloudHearer, type HeyAppuState } from '@appubot/protocol';
import { rpc } from '../../../lib/gateway';
import { native } from '../../../lib/native';
import { getState } from '../../../lib/store';
import { capturePcm, closeStream, openMic, toBase64, type PcmCapture } from '../../voice/audio';
import { carefulHearing } from '../../voice/endpoint';
import { readiness } from '../../voice/models';
import { loadVad } from '../../voice/silero';
import { speaker } from '../../voice/speech';
import { VadFeed } from '../../voice/vad';
import { TalkTurn } from './talkTurn';

/** a press shorter than this was a tap: it listens until the speech ends or the key comes again */
const TAP_MS = 350;
/** a held press whose island hasn't the keyboard by then can't hear the keys come up: it listens as a tap */
const FOCUS_MS = 400;
const TICK_MS = 100;

type Phase = 'idle' | 'opening' | 'listening' | 'hearing';

interface Live {
  stream: MediaStream;
  capture: PcmCapture;
  turn: TalkTurn;
  held: boolean;
  startedAt: number;
  timer: ReturnType<typeof setInterval>;
  focusTimer: ReturnType<typeof setTimeout>;
}

/** a key of the shortcut: Space or a modifier (letting any of them go ends a held press) */
const shortcutKey = (e: KeyboardEvent): boolean => e.code === 'Space' || ['Alt', 'Control', 'Meta', 'Shift'].includes(e.key);

const taps = new Set<() => void>();
const cancels = new Set<() => void>();
/** The island's mic button: listen as a tap does (again: send what was said). */
export function talkTap(): void { for (const tap of taps) tap(); }
/** The island's Stop: what is being said is thrown away. */
export function talkCancel(): void { for (const cancel of cancels) cancel(); }

const call = (p: Promise<unknown>): void => { p.catch(() => undefined); };

/**
 * Runs Hey Appu's voice on this island. `state`: Hey Appu's state (null or a preview scene: nothing runs); `open`: the
 * island's panel is open, which warms the planner and the bot.
 */
export function useHeyAppuTalk(state: HeyAppuState | null, o: { preview: boolean; open: boolean }): Phase {
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const live = useRef<Live | null>(null);
  const on = !o.preview && !!state?.enabled;
  const onRef = useRef(on);
  onRef.current = on;
  const go = (p: Phase): void => { phaseRef.current = p; setPhase(p); };

  // warm the planner and the bot when the panel opens
  useEffect(() => { if (on && o.open) call(rpc('heyAppu.warm', {})); }, [on, o.open]);

  useEffect(() => {
    /** where the pointer was as the keys came up */
    let pointerAt: { x: number; y: number } | undefined;
    const stopMic = (): Live | null => {
      const l = live.current;
      live.current = null;
      if (!l) return null;
      clearInterval(l.timer);
      clearTimeout(l.focusTimer);
      l.capture.stop();
      closeStream(l.stream);
      return l;
    };

    const finish = async (): Promise<void> => {
      const l = stopMic();
      if (!l) return;
      go('hearing');
      native().heyAppuTalking(false);
      // where the pointer is as the keys come up, for "click"
      pointerAt = await native().heyAppuPointer().catch(() => undefined);
      try { await l.turn.release(); } catch { call(rpc('heyAppu.listen', { phase: 'end' })); }
      go('idle');
    };

    const cancel = (): void => {
      const l = stopMic();
      if (!l) return;
      l.turn.cancel();
      native().heyAppuTalking(false);
      go('idle');
    };

    const begin = async (held: boolean): Promise<void> => {
      const { voice, settings } = getState();
      if (readiness(voice, settings, 'dictate').state !== 'ready') {
        // no speech model yet: it downloads, and the island's box takes typing meanwhile
        call(rpc('voice.prepare', { only: 'speech' }));
        native().heyAppuTalking(false);
        return;
      }
      go('opening');
      speaker.stop();
      call(rpc('heyAppu.warm', {}));
      call(rpc('voice.warm', { only: 'speech' }));
      let stream: MediaStream;
      try { stream = await openMic(); } catch { go('idle'); native().heyAppuTalking(false); return; }
      const turn = new TalkTurn({
        hear: async (pcm) => (await rpc('voice.transcribe', { audio: toBase64(pcm), format: 'pcm16' }, { timeoutMs: 60_000 })).text,
        session: {
          listen: (p, text) => call(rpc('heyAppu.listen', { phase: p, ...(text ? { text } : {}) })),
          start: async (text) => {
            const res = await rpc('heyAppu.start', { text: text.slice(0, HEY_APPU_LIMITS.typedLineChars), origin: 'voice', ...(pointerAt ? { pointer: pointerAt } : {}) });
            if (res.status === 'stopped') speaker.stop();
          },
        },
        early: !isCloudHearer(settings?.voice.hearWith),
        careful: carefulHearing(settings?.voice),
        maxMs: HEY_APPU_LIMITS.talkSeconds * 1000,
      });
      const feed = new VadFeed((pcm, prob) => turn.push(pcm, prob));
      loadVad().then((m) => feed.use(m), () => undefined);
      const capture = await capturePcm(stream, (pcm) => feed.push(pcm));
      if (!capture) { closeStream(stream); turn.cancel(); go('idle'); native().heyAppuTalking(false); return; }
      pointerAt = undefined;
      const startedAt = Date.now();
      live.current = {
        stream, capture, turn, held, startedAt,
        timer: setInterval(() => { const l = live.current; if (l?.turn.over(l.held)) void finish(); }, TICK_MS),
        focusTimer: setTimeout(() => { const l = live.current; if (l?.held && !document.hasFocus()) l.held = false; }, FOCUS_MS),
      };
      go('listening');
    };

    const press = (): void => {
      if (!onRef.current) { native().heyAppuTalking(false); return; }
      // the last words are still being heard: this press is refused
      if (phaseRef.current === 'opening' || phaseRef.current === 'hearing') return;
      const l = live.current;
      if (l) { if (!l.held) void finish(); return; }
      void begin(true);
    };
    const tap = (): void => {
      if (!onRef.current || phaseRef.current === 'opening' || phaseRef.current === 'hearing') return;
      if (live.current) { void finish(); return; }
      native().heyAppuTalking(true);
      void begin(false);
    };

    const up = (e: KeyboardEvent): void => {
      const l = live.current;
      if (!l?.held || !shortcutKey(e)) return;
      if (Date.now() - l.startedAt < TAP_MS) { l.held = false; return; }
      void finish();
    };
    const down = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (live.current) cancel();
      else speaker.stop();
    };
    taps.add(tap);
    cancels.add(cancel);
    const off = native().onHeyAppuTalk(press);
    window.addEventListener('keyup', up);
    window.addEventListener('keydown', down);
    return () => {
      taps.delete(tap);
      cancels.delete(cancel);
      off();
      window.removeEventListener('keyup', up);
      window.removeEventListener('keydown', down);
      cancel();
    };
  }, []);

  useSpokenAnswers(on ? state : null);
  return phase;
}

/** Reads Hey Appu's answers aloud on the island that is its voice; quiet again when the person talks or stops a run. */
function useSpokenAnswers(state: HeyAppuState | null): void {
  const [here, setHere] = useState(false);
  useEffect(() => native().onHeyAppuVoice(setHere), []);
  const read = useRef('');
  const owner = useRef<string | null>(null);
  const status = state?.status;
  const result = state?.result?.status;
  const runId = state?.runId;
  const answer = state?.answer;
  useEffect(() => {
    if (status === 'listening' || status === 'paused' || result === 'stopped') {
      if (owner.current) speaker.stop(owner.current);
      return;
    }
    if (!here || !answer?.spoken || !answer.text.trim()) return;
    const key = `${runId ?? ''}|${answer.text}`;
    if (key === read.current) return;
    read.current = key;
    owner.current = `heyAppu:${runId ?? ''}`;
    speaker.read(owner.current, answer.text);
  }, [here, status, result, runId, answer]);
}
