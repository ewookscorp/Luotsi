// The confirm pill: what the step does, in our words, then Deny and Allow. Allow drains as its countdown runs out; the
// pointer on the pill (on any screen's island) holds it. Running out is No, and a pill that goes away unanswered (any
// change of state) sends nothing, since main already counts it as No. It never takes the keyboard: a Return typed
// into another app must never answer it. The consent pill asks once per company before the screen first goes there:
// Not now and Allow, with no countdown, since the run waits on it.
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { HeyAppuConfirm } from '@appubot/protocol';
import { Button, Icon } from '../../../components/ui';
import { MonitorUp, ShieldQuestion } from '../../../components/ui/icons';
import { t } from '../../../lib/i18n';
import { countdown, expired, hold, shareLeft } from './heyAppuModel';

/** where the islands on every screen say whether the pointer holds a pill (one page per screen, one origin) */
const HOLD_KEY = 'appubot:heyAppu.hold';
/** a pill's start more than this far from now (another clock, a late event) counts from now instead */
const SKEW_MS = 5_000;

/** True while the pointer holds this pill on this island or another screen's. */
function useHeld(pill: string, mine: boolean): boolean {
  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== HOLD_KEY) return;
      try {
        const v = JSON.parse(e.newValue ?? 'null') as { pill?: string; held?: boolean } | null;
        setElsewhere(!!v && v.pill === pill && !!v.held);
      } catch { setElsewhere(false); }
    };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, [pill]);
  useEffect(() => {
    try { localStorage.setItem(HOLD_KEY, JSON.stringify({ pill, held: mine })); } catch { /* storage off: this island alone */ }
  }, [pill, mine]);
  return mine || elsewhere;
}

export function ConfirmPill({ confirm, onAnswer }: { confirm: HeyAppuConfirm; onAnswer: (allow: boolean) => void }) {
  const [hover, setHover] = useState(false);
  const held = useHeld(confirm.confirmId, hover);
  const clock = useRef(countdown(confirm.countdownS, Math.abs(Date.now() - confirm.startedAt) <= SKEW_MS ? confirm.startedAt : Date.now()));
  const drain = useRef<HTMLSpanElement>(null);
  const answered = useRef(false);
  const answer = useRef(onAnswer);
  answer.current = onAnswer;
  const heldRef = useRef(held);
  heldRef.current = held;
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const now = Date.now();
      clock.current = hold(clock.current, heldRef.current, now);
      if (drain.current) drain.current.style.transform = `scaleX(${1 - shareLeft(clock.current, now)})`;
      if (expired(clock.current, now)) {
        if (!answered.current) { answered.current = true; answer.current(false); }
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  const send = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answer.current(allow);
  };
  return (
    <motion.div
      role="group"
      aria-label={confirm.summary}
      className="ha-confirm"
      data-held={held || undefined}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 380, damping: 34, opacity: { duration: 0.16 } } }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.14 } }}
    >
      <Icon icon={ShieldQuestion} size={16} className="shrink-0 text-attention" />
      <span dir="auto" className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{confirm.summary}</span>
      <Button size="sm" variant="secondary" onClick={() => send(false)}>{t('floating.glance.deny')}</Button>
      <Button size="sm" variant="primary" className="relative overflow-hidden" onClick={() => send(true)}>
        <span ref={drain} aria-hidden className="ha-drain" />
        <span className="relative">{t('floating.glance.allow')}</span>
      </Button>
    </motion.div>
  );
}

/** Asks whether the screen may go to `company` (`state.consent`); the run waits for the answer. */
export function ConsentPill({ company, onAnswer }: { company: string; onAnswer: (allow: boolean) => void }) {
  const answered = useRef(false);
  const send = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    onAnswer(allow);
  };
  const ask = t('heyAppu.consent.ask', { company });
  return (
    <motion.div
      role="group"
      aria-label={ask}
      className="ha-confirm ha-consent"
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 380, damping: 34, opacity: { duration: 0.16 } } }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.14 } }}
    >
      <Icon icon={MonitorUp} size={16} className="shrink-0 text-fg-2" />
      <span dir="auto" className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{ask}</span>
      <Button size="sm" variant="secondary" onClick={() => send(false)}>{t('heyAppu.consent.notNow')}</Button>
      <Button size="sm" variant="primary" onClick={() => send(true)}>{t('floating.glance.allow')}</Button>
    </motion.div>
  );
}
