// @vitest-environment happy-dom
/**
 * Tooltips off (Settings › Appearance, the default): hovering or focusing a control shows nothing, the rail's and the
 * folded sidebar's included, and no element keeps a `title` for the system to show, a cut-off name's or one set
 * while the pointer is on it included. What a title told a screen reader stays. Turning tooltips on or off applies at
 * once, in this window and in the others.
 */
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { appearance, appearanceNow } = await import('../../lib/appearance');
const { Tooltip, TooltipHost } = await import('./Tooltip');
const { Rail } = await import('../layout/Rail');

/** a button a Tooltip wraps */
const trigger = (props: Record<string, string>) => createElement('button', { type: 'button', ...props }) as ReactElement<{ onMouseEnter?: () => void }>;

describe('with tooltips off', () => {
  let root: Root;
  let host: HTMLDivElement;
  const mount = (...children: ReactElement[]) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(createElement('div', null, createElement(TooltipHost), ...children)));
  };
  const tips = () => document.querySelectorAll('[role="tooltip"]').length;
  const hover = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: null }));
      (el as HTMLElement).focus?.();
      el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(1500);
    });
  };
  const leave = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      (el as HTMLElement).blur?.();
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(50);
    });
  };

  beforeAll(() => { vi.useFakeTimers(); localStorage.clear(); appearance.setTooltips(false); });
  afterAll(() => { vi.useRealTimers(); });
  afterEach(() => { act(() => root.unmount()); host.remove(); appearance.setTooltips(false); });

  it('is the default', () => {
    localStorage.clear();
    expect(appearanceNow().tooltips).toBe(false);
    expect(localStorage.getItem('appubot:tooltips')).toBeNull();
    mount();
  });

  it('shows nothing over the rail, whose buttons are icons alone', async () => {
    mount(createElement(Rail));
    const buttons = [...host.querySelectorAll('button[aria-label]')];
    expect(buttons.length).toBeGreaterThan(2);
    for (const b of buttons) {
      await hover(b);
      expect(tips(), b.getAttribute('aria-label')!).toBe(0);
      await leave(b);
    }
  });

  it('shows nothing over a sample of controls, and leaves no title for the system to show', async () => {
    const icon = createElement('button', { type: 'button', title: 'Copy', 'data-k': 'icon' }, createElement('svg'));
    const named = createElement('button', { type: 'button', title: 'Mute (M)', 'aria-label': 'Mute', 'data-k': 'named' }, createElement('svg'));
    const cut = createElement('span', { title: 'Quarterly invoices for the finance team', 'data-k': 'cut', style: { display: 'block', width: 40, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, 'Quarterly invoices for the finance team');
    const wrapped = createElement(Tooltip, { label: 'New chat', keys: 'Ctrl+N', children: trigger({ 'aria-label': 'New chat', 'data-k': 'wrapped' }) });
    mount(icon, named, cut, wrapped);
    await act(async () => { await Promise.resolve(); });
    // none waits for a hover: the system's own tooltip can't show on any of them
    expect(host.querySelectorAll('[title]').length).toBe(0);
    for (const k of ['icon', 'named', 'cut', 'wrapped']) {
      const el = host.querySelector(`[data-k="${k}"]`)!;
      await hover(el);
      expect(tips(), k).toBe(0);
      expect(el.hasAttribute('title'), k).toBe(false);
      await leave(el);
    }
    // what the titles told a screen reader stays
    expect(host.querySelector('[data-k="icon"]')!.getAttribute('aria-label')).toBe('Copy');
    expect(host.querySelector('[data-k="named"]')!.getAttribute('aria-label')).toBe('Mute');
    expect(host.querySelector('[data-k="named"]')!.getAttribute('aria-description')).toBe('Mute (M)');
  });

  it('takes a title set while the pointer is on its control (a cut-off name measured on hover)', async () => {
    mount(createElement('span', { 'data-k': 'late' }, 'A name cut short'));
    const el = host.querySelector('[data-k="late"]')!;
    await hover(el);
    await act(async () => { el.setAttribute('title', 'A name cut short, read whole'); await vi.advanceTimersByTimeAsync(1500); });
    expect(el.hasAttribute('title')).toBe(false);
    expect(tips()).toBe(0);
  });
});

describe('turning tooltips on and off', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeAll(() => { vi.useFakeTimers(); localStorage.clear(); });
  afterAll(() => { vi.useRealTimers(); appearance.setTooltips(false); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  const mount = () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(createElement('div', null,
      createElement(TooltipHost),
      createElement(Tooltip, { label: 'Search', children: trigger({ 'aria-label': 'Search', 'data-k': 'tip' }) }),
      createElement('button', { type: 'button', title: 'Pin', 'data-k': 'title' }, createElement('svg')),
    )));
  };
  const hover = async (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: null })); await vi.advanceTimersByTimeAsync(1500); });
  const shown = () => [...document.querySelectorAll('[role="tooltip"]')].map((x) => x.textContent);

  it('shows them once on, and hides an open one the moment they go off, with no restart', async () => {
    mount();
    await act(async () => { appearance.setTooltips(true); });
    await hover(host.querySelector('[data-k="tip"]')!);
    expect(shown()).toEqual(['Search']);
    await act(async () => { appearance.setTooltips(false); });
    expect(shown()).toEqual([]);
    await act(async () => { appearance.setTooltips(true); });
    await hover(host.querySelector('[data-k="title"]')!);
    expect(shown()).toContain('Pin');
    await act(async () => { appearance.setTooltips(false); });
    expect(shown()).toEqual([]);
  });

  it('shows the rail\'s names once on', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(createElement('div', null, createElement(TooltipHost), createElement(Rail))));
    await act(async () => { appearance.setTooltips(true); });
    const b = host.querySelector('button[aria-label]')!;
    await hover(b);
    expect(shown()).toEqual([b.getAttribute('aria-label')]);
    await act(async () => { appearance.setTooltips(false); });
  });

  it('follows a change made in another window', async () => {
    mount();
    await act(async () => { appearance.setTooltips(true); });
    expect(appearanceNow().tooltips).toBe(true);
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'appubot:tooltips', newValue: null })); });
    expect(appearanceNow().tooltips).toBe(false);
    await hover(host.querySelector('[data-k="tip"]')!);
    expect(shown()).toEqual([]);
  });
});
