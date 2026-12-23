// A run's steps on the island, newest last: each line in our words ("Click “Search”") with a mark for how far it
// got. The step under way shimmers; one waiting on the confirm pill wears the ask's amber. A fallback model shows once,
// as one word on the step under way.
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { HeyAppuStep } from '@appubot/protocol';
import { Icon, cn } from '../../../components/ui';
import { Check, Minus, ShieldQuestion, X, AlertTriangle, type IconComponent } from '../../../components/ui/icons';
import { Shimmer } from '../../../components/rare/AiStatus';
import { EASE_OUT } from '../../../lib/motion';
import { stepLive, visibleSteps } from './heyAppuModel';

const MARK: Partial<Record<HeyAppuStep['state'], IconComponent>> = { done: Check, asking: ShieldQuestion, denied: X, skipped: Minus, failed: AlertTriangle };
const ROW = { type: 'spring', stiffness: 380, damping: 34 } as const;

function Mark({ state }: { state: HeyAppuStep['state'] }) {
  const icon = MARK[state];
  if (icon) return <Icon icon={icon} size={14} className="ha-step-mark" />;
  return <span className="ha-step-dot" data-state={state} />;
}

export function StepTimeline({ steps, fallback }: { steps: readonly HeyAppuStep[]; fallback?: string }) {
  const reduced = useReducedMotion() ?? false;
  const { shown, earlier } = visibleSteps(steps);
  const live = shown.findLast((s) => stepLive(s) || s.state === 'asking');
  return (
    <ol className="ha-steps">
      {earlier > 0 ? <li className="ha-step-earlier" aria-hidden>+{earlier}</li> : null}
      <AnimatePresence initial={false}>
        {shown.map((s) => (
          <motion.li
            key={s.cmdId}
            className="ha-step"
            data-state={s.state}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1, transition: { height: ROW, opacity: { duration: 0.16, ease: EASE_OUT } } }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }}
          >
            <span className="ha-step-in">
              <span className="ha-step-icon"><Mark state={s.state} /></span>
              <span dir="auto" className={cn('min-w-0 truncate', s.state === 'denied' || s.state === 'skipped' ? 'line-through decoration-[0.5px]' : null)}>
                {stepLive(s) ? <Shimmer reduced={reduced}>{s.label}</Shimmer> : s.label}
              </span>
              {fallback && s === live ? <span className="ha-chip ha-chip-quiet">{fallback}</span> : null}
            </span>
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}
