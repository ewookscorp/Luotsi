import { useEffect, type RefObject } from 'react';

/**
 * `data-away` on the page's root while the window is hidden or another app is in front. Loops that run all the time
 * for looks only (the bots breathing and blinking, the cloud card's sky, a group's turning tile: `ab-idle-loop`) hold
 * still then (index.css, botAvatar.css), so a window left open behind others costs nothing at rest; they carry on
 * where they were when it comes back. The main window only: the windows over other apps never take focus.
 */
export function watchAway(win: Window = window): () => void {
  const doc = win.document;
  const read = () => doc.documentElement.toggleAttribute('data-away', doc.visibilityState !== 'visible' || !doc.hasFocus());
  win.addEventListener('focus', read);
  win.addEventListener('blur', read);
  doc.addEventListener('visibilitychange', read);
  read();
  return () => {
    win.removeEventListener('focus', read);
    win.removeEventListener('blur', read);
    doc.removeEventListener('visibilitychange', read);
    doc.documentElement.removeAttribute('data-away');
  };
}

/** The window is away (`watchAway`): nothing that moves only for looks should start. */
export const isAway = (doc: Document = document): boolean => doc.documentElement.hasAttribute('data-away');

/**
 * An `ab-idle-loop` element out of sight (scrolled away, or under the sidebar's edge) is marked `data-off`, and its loops
 * hold still too (index.css).
 */
export function useOffscreenPause(ref: RefObject<HTMLElement | null>, on = true): void {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => el.toggleAttribute('data-off', !e?.isIntersecting));
    io.observe(el);
    return () => { io.disconnect(); el.removeAttribute('data-off'); };
  }, [ref, on]);
}
