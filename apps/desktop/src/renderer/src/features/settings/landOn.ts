// A settings search result landing: the page scrolls its row to the middle, lights it with the pressed fill for a
// moment (index.css `.settings-landed`, `.settings-lit`) and puts focus on its control, so the next key works it. A group (a whole
// card with its title) only scrolls to its top.

/** how long the row stays lit before it fades, and the fade */
export const LANDED_MS = 1500;
const FADE_MS = 600;

/** the row's own control first (a switch, a field, a picker), else its first button (not a help mark beside its title) */
const FIELD = '[role="switch"]:not([disabled]), [role="combobox"]:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
const CONTROL = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Lands on the element with `id`; returns a function that stops it (its light goes at once). */
export function landOn(el: HTMLElement, reduce: boolean): () => void {
  const row = el.tagName !== 'SECTION';
  el.scrollIntoView({ block: row ? 'center' : 'start', behavior: reduce ? 'auto' : 'smooth' });
  if (!row) return () => undefined;
  el.classList.add('settings-landed', 'settings-lit');
  (el.querySelector<HTMLElement>(FIELD) ?? el.querySelector<HTMLElement>(CONTROL))?.focus({ preventScroll: true });
  const fade = setTimeout(() => el.classList.remove('settings-lit'), LANDED_MS);
  const done = setTimeout(() => el.classList.remove('settings-landed'), LANDED_MS + FADE_MS);
  return () => { clearTimeout(fade); clearTimeout(done); el.classList.remove('settings-landed', 'settings-lit'); };
}

/** how long a landing waits for its place to appear (a section still reading what it lists), and how long it then holds it */
export const APPEAR_MS = 5000;
export const SETTLE_MS = 2000;

/**
 * Lands on the element with `id` inside the page `root` scrolls, once it is there, and keeps it in place while the page
 * around it settles (a section above arriving, a list filling), until the person scrolls or `SETTLE_MS` pass. On a
 * page that has only just opened (`instant`) it is there at once, with no travel. Returns a function that stops it.
 */
export function landWhenReady(root: HTMLElement, id: string, o: { instant: boolean; reduce: boolean }): () => void {
  let unlight = () => undefined as void;
  let el: HTMLElement | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const watch = new MutationObserver(() => find());
  // the page's height as it landed: only a change of it moves the page again (an observer also reports once as it starts)
  let height = -1;
  const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
    const now = entry?.contentRect.height ?? -1;
    if (el && height >= 0 && now !== height) el.scrollIntoView({ block: el.tagName === 'SECTION' ? 'start' : 'center', behavior: 'auto' });
    height = now;
  });
  const letGo = () => { sized?.disconnect(); for (const e of MOVES) root.removeEventListener(e, letGo); };
  function find(): void {
    // looked for on this page only: a copy of the page just closed may still be fading with the same ids in it (components/ui/leave.ts)
    const found = el ? null : root.querySelector<HTMLElement>(`[id="${id.replace(/["\\]/g, '\\$&')}"]`);
    if (!found) return;
    el = found;
    watch.disconnect();
    clearTimeout(appear);
    unlight = landOn(found, o.reduce || o.instant);
    // what is above it may still grow: it stays where it landed
    if (root.firstElementChild) sized?.observe(root.firstElementChild);
    for (const e of MOVES) root.addEventListener(e, letGo, { passive: true });
    settle = setTimeout(letGo, SETTLE_MS);
  }
  const appear = setTimeout(() => watch.disconnect(), APPEAR_MS);
  watch.observe(root, { childList: true, subtree: true });
  find();
  return () => { watch.disconnect(); clearTimeout(appear); clearTimeout(settle); letGo(); unlight(); };
}

/** what a person does to move the page themselves */
const MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
