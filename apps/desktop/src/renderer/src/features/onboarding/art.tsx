/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Setup's pictures, drawn in the app's own look (the bots' own avatars, no glows): a crew of bots standing on one line,
 * and the X logo.
 */
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { BOT_COLORS, type BotShape } from '@appubot/protocol';
import { botAvatarLook } from '@appubot/chat-core';
import { BotAvatar } from '../../components/ui';
import { useT } from '../../lib/i18n';

/** Luotsi's own orange (the default bot). */
export const APPU_ORANGE = BOT_COLORS[1];

interface CrewMember { shape: BotShape; color: string; size: number }

/** Appu in the middle, four friends of other shapes and colours. */
const CREW: CrewMember[] = [
  { shape: 'squircle', color: BOT_COLORS[5], size: 56 },
  { shape: 'drop', color: BOT_COLORS[3], size: 72 },
  { shape: 'circle', color: APPU_ORANGE, size: 124 },
  { shape: 'hex', color: BOT_COLORS[6], size: 72 },
  { shape: 'cloud', color: BOT_COLORS[7], size: 56 },
];

/**
 * Bots side by side, standing on one line, each arriving a beat after the last; the middle one cheers once they're
 * all there. `scale` sizes the whole crew.
 */
export function BotCrew({ scale = 1, still }: { scale?: number; still?: boolean }) {
  const t = useT();
  const [cheer, setCheer] = useState(0);
  useEffect(() => {
    if (still) return;
    const timer = setTimeout(() => setCheer(1), CREW.length * 90 + 520);
    return () => clearTimeout(timer);
  }, [still]);
  const middle = Math.floor((CREW.length - 1) / 2);
  return (
    <div className="flex items-end justify-center" role="img" aria-label={t('onboarding.crew')}>
      {CREW.map((m, i) => {
        const size = Math.round(m.size * scale);
        // every body stands on the same line (each shape's body ends at its own height in the box)
        const base = botAvatarLook(m.shape, m.color).base;
        return (
          <motion.div
            key={i}
            initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, delay: 0.08 + i * 0.09, ease: [0.25, 1, 0.5, 1] }}
            style={{ marginLeft: i ? -6 * scale : 0, marginBottom: -((100 - base) / 100) * size }}
          >
            <BotAvatar shape={m.shape} color={m.color} size={size} cheerKey={i === middle ? cheer : 0} still={still} />
          </motion.div>
        );
      })}
    </div>
  );
}

/** X's mark. */
export function XLogo({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
