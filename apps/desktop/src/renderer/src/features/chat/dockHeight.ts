import { useCallback, useRef } from 'react';

/**
 * The composer's height (with what is docked on it), as --chat-dock-h on the chat's column: with the glass on (macOS)
 * the composer floats over the chat, and the messages keep that much room under them to rest above it (index.css).
 */
export function useDockHeight(): (el: HTMLDivElement | null) => void {
  const watch = useRef<ResizeObserver | null>(null);
  return useCallback((el: HTMLDivElement | null) => {
    watch.current?.disconnect();
    watch.current = null;
    const column = el?.parentElement;
    if (!el || !column) return;
    // the observer reports at once, then each time the composer or what is docked on it changes height
    watch.current = new ResizeObserver(() => column.style.setProperty('--chat-dock-h', `${Math.round(el.offsetHeight)}px`));
    watch.current.observe(el);
  }, []);
}
