/**
 * The app's motion in one place (the 2026-11-14 overhaul, in Rare UI's manner: rareui.com): the curve its parts share,
 * for `motion/react`. CSS has the same curves as tokens (packages/theme
 * tokens.css: `ease-rare`, `ease-spring`…) and the press as `.ab-press` (index.css). Reduced motion is the root's
 * `MotionConfig reducedMotion="user"` (App.tsx) plus index.css's global rule, so nothing here checks it.
 *
 * What a shortcut opens many times a day (the command palette, find in chat) is on screen in the frame it's pressed, and a
 * hover changes colour in the frame the pointer arrives. Dialogs, Settings, menus and popovers come in with short CSS
 * entrances (index.css .ab-*) and leave with a shorter fade (components/ui/leave.ts); toasts and notices tween here.
 */

/** ease-out for anything that isn't a spring (fades, colour) */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
