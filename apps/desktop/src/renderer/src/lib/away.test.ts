// @vitest-environment happy-dom
/** The window counts as away while it is hidden or another app is in front, and only for as long. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAway, watchAway } from './away';

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; vi.restoreAllMocks(); });

describe('away', () => {
  it('marks the root while the window has no focus, and clears it when focus comes back', () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    stop = watchAway(window);
    expect(isAway()).toBe(false);
    focus.mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    expect(isAway()).toBe(true);
    focus.mockReturnValue(true);
    window.dispatchEvent(new Event('focus'));
    expect(isAway()).toBe(false);
  });

  it('marks the root while the page is hidden, and the stop clears it', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    stop = watchAway(window);
    expect(isAway()).toBe(true);
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isAway()).toBe(false);
    state.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    stop();
    stop = null;
    expect(isAway()).toBe(false);
  });
});
