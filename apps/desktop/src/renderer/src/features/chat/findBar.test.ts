// @vitest-environment happy-dom
/**
 * Find over one conversation (a bot's chat or a group's room): ⌘F opens it, typing counts the matches in what is
 * drawn, a step scrolls to one after telling the conversation, and no match with more to read pages back by itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { FindBar, openFind } = await import('./ThreadSearch');

let root: Root;
let host: HTMLDivElement;
let room: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
  room = document.createElement('div');
  room.innerHTML = '<p>Send the invoice to Priya</p><p>The invoice is paid</p><button>invoice</button>';
  document.body.appendChild(room);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  room.remove();
  vi.useRealTimers();
});

const props = (over: Partial<Parameters<typeof FindBar>[0]> = {}) => ({ scope: 'grp_1', root: () => room, hasMore: false, loadOlder: vi.fn(), ...over });
const show = (p: Parameters<typeof FindBar>[0]) => act(() => { root.render(createElement(FindBar, p)); });
const open = () => act(() => { openFind(); vi.advanceTimersByTime(20); });
const type = (text: string) => act(() => {
  const input = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const status = () => host.querySelector('[aria-live]')?.textContent ?? '';

describe('find in a conversation', () => {
  it('opens on request, and counts matches in the messages, not in buttons', () => {
    const onOpen = vi.fn();
    show(props({ onOpen }));
    expect(host.querySelector('[role="search"]')).toBeNull();
    open();
    expect(host.querySelector('[role="search"]')).not.toBeNull();
    expect(onOpen).toHaveBeenCalledOnce();
    type('invoice');
    expect(status()).toBe('1 of 2');
  });

  it('tells the conversation before it scrolls to a match, and steps round', () => {
    const onJump = vi.fn();
    show(props({ onJump }));
    open();
    type('invoice');
    expect(onJump).toHaveBeenCalled();
    onJump.mockClear();
    act(() => { (host.querySelector('[aria-label="Next match"]') as HTMLButtonElement).click(); });
    expect(status()).toBe('2 of 2');
    expect(onJump).toHaveBeenCalledOnce();
    act(() => { (host.querySelector('[aria-label="Next match"]') as HTMLButtonElement).click(); });
    expect(status()).toBe('1 of 2');
  });

  it('reads older messages by itself when nothing loaded matches and there are more', () => {
    const loadOlder = vi.fn();
    show(props({ hasMore: true, loadOlder }));
    open();
    type('refund');
    expect(loadOlder).toHaveBeenCalledOnce();
    act(() => { loadOlder.mock.calls[0]![0](0); });
    expect(status()).toBe('None');
    expect(host.querySelector('[aria-label="Search older messages"]')).not.toBeNull();
  });

  it('starts over in another conversation', () => {
    show(props());
    open();
    type('invoice');
    show(props({ scope: 'grp_2' }));
    expect(host.querySelector('[role="search"]')).toBeNull();
  });
});
