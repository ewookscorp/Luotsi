// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPEAR_MS, LANDED_MS, SETTLE_MS, landOn, landWhenReady } from './landOn';

const scrolls: ScrollIntoViewOptions[] = [];
Element.prototype.scrollIntoView = function (o?: boolean | ScrollIntoViewOptions) { scrolls.push(o as ScrollIntoViewOptions); };

function row(tag = 'div') {
  const el = document.createElement(tag);
  el.innerHTML = '<h3>Interface sounds</h3><button disabled>Off</button><button role="switch" aria-checked="false">x</button>';
  document.body.append(el);
  return el;
}

describe('landing on a settings search result', () => {
  afterEach(() => { vi.useRealTimers(); scrolls.length = 0; document.body.innerHTML = ''; });

  it('centres the row, lights it for a moment and focuses its control', () => {
    vi.useFakeTimers();
    const el = row();
    landOn(el, false);
    expect(scrolls).toEqual([{ block: 'center', behavior: 'smooth' }]);
    expect(el.classList.contains('settings-lit')).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('[role="switch"]'));
    vi.advanceTimersByTime(LANDED_MS);
    expect(el.classList.contains('settings-lit')).toBe(false);
    expect(el.classList.contains('settings-landed')).toBe(true);
    vi.advanceTimersByTime(600);
    expect(el.classList.contains('settings-landed')).toBe(false);
  });

  it('jumps without the glide with Reduce motion', () => {
    landOn(row(), true);
    expect(scrolls[0]!.behavior).toBe('auto');
  });

  it('scrolls a whole group to its top, unlit', () => {
    const el = row('section');
    landOn(el, false);
    expect(scrolls).toEqual([{ block: 'start', behavior: 'smooth' }]);
    expect(el.classList.contains('settings-lit')).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('lets go at once when stopped', () => {
    const el = row();
    landOn(el, false)();
    expect(el.className).toBe('');
  });
});

describe('landing on a place of a page that may still be filling', () => {
  /** the page's observer of its own height, driven by hand */
  let resized: ((height: number) => void) | null = null;
  const realResize = globalThis.ResizeObserver;
  class FakeResize {
    constructor(private readonly cb: (entries: { contentRect: { height: number } }[]) => void) {}
    observe(): void { resized = (height) => this.cb([{ contentRect: { height } }]); }
    disconnect(): void { resized = null; }
    unobserve(): void { resized = null; }
  }
  function page() {
    const root = document.createElement('div');
    root.innerHTML = '<div class="settings-page"></div>';
    document.body.append(root);
    return { root, inner: root.firstElementChild as HTMLElement };
  }
  function part(id: string, tag = 'section') {
    const el = document.createElement(tag);
    el.id = id;
    el.innerHTML = '<button>x</button>';
    return el;
  }
  const settled = () => new Promise((r) => setTimeout(r, 0));

  afterEach(() => { vi.useRealTimers(); scrolls.length = 0; document.body.innerHTML = ''; resized = null; globalThis.ResizeObserver = realResize; });

  it('is at a section at once on a page that has just opened, and travels to it on one already showing', () => {
    const { root, inner } = page();
    inner.append(part('settings-part-vault'));
    landWhenReady(root, 'settings-part-vault', { instant: true, reduce: false })();
    landWhenReady(root, 'settings-part-vault', { instant: false, reduce: false })();
    expect(scrolls).toEqual([{ block: 'start', behavior: 'auto' }, { block: 'start', behavior: 'smooth' }]);
  });

  it('lights a row as a search result does', () => {
    const { root, inner } = page();
    const row = part('setting-keep-logs', 'div');
    inner.append(row);
    const stop = landWhenReady(root, 'setting-keep-logs', { instant: true, reduce: false });
    expect(scrolls).toEqual([{ block: 'center', behavior: 'auto' }]);
    expect(row.classList.contains('settings-lit')).toBe(true);
    stop();
    expect(row.className).toBe('');
  });

  it('waits for a place that is not there yet', async () => {
    const { root, inner } = page();
    const stop = landWhenReady(root, 'settings-part-team', { instant: true, reduce: false });
    expect(scrolls).toEqual([]);
    inner.append(part('settings-part-team'));
    await settled();
    expect(scrolls).toEqual([{ block: 'start', behavior: 'auto' }]);
    stop();
  });

  it('gives up on a place that never comes', async () => {
    vi.useFakeTimers();
    const { root, inner } = page();
    landWhenReady(root, 'settings-part-team', { instant: true, reduce: false });
    vi.advanceTimersByTime(APPEAR_MS);
    vi.useRealTimers();
    inner.append(part('settings-part-team'));
    await settled();
    expect(scrolls).toEqual([]);
  });

  it('looks on its own page only, never at a copy of one that is going', async () => {
    const copy = part('settings-part-vault');
    document.body.append(copy);
    const { root, inner } = page();
    const stop = landWhenReady(root, 'settings-part-vault', { instant: true, reduce: false });
    expect(scrolls).toEqual([]);
    const own = part('settings-part-vault');
    inner.append(own);
    await settled();
    expect(scrolls).toHaveLength(1);
    stop();
  });

  it('stays at its place while the page above it grows, until the person moves or it has settled', () => {
    vi.useFakeTimers();
    globalThis.ResizeObserver = FakeResize as unknown as typeof ResizeObserver;
    const { root, inner } = page();
    inner.append(part('settings-part-backups'));
    const stop = landWhenReady(root, 'settings-part-backups', { instant: true, reduce: false });
    expect(scrolls).toHaveLength(1);
    // the observer's first word is the height as it is: nothing moved
    resized!(400);
    expect(scrolls).toHaveLength(1);
    resized!(900);
    expect(scrolls).toEqual([{ block: 'start', behavior: 'auto' }, { block: 'start', behavior: 'auto' }]);
    // the same height again is no change
    resized!(900);
    expect(scrolls).toHaveLength(2);
    // the person scrolls: the page stays where they put it
    root.dispatchEvent(new Event('wheel'));
    expect(resized).toBeNull();
    stop();

    const again = landWhenReady(root, 'settings-part-backups', { instant: true, reduce: false });
    expect(resized).not.toBeNull();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(resized).toBeNull();
    again();
  });
});
