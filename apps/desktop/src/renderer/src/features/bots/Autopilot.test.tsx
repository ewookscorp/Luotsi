// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { PilotView } from '../../../../preload/api';
import { Pilot } from './Autopilot';
import { PilotDay, suggestedConnectors } from './PilotDay';
import { getState, setState } from '../../lib/store';
import { EDIT_SEND_EVENT } from '../chat/editSend';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/native', async (original) => ({
  ...await original<typeof import('../../lib/native')>(),
  native: () => ({ autopilot: api }),
}));

it('suggests installed templates without connecting or sending the interview anywhere', () => {
  expect(suggestedConnectors('Kansion tiedostot ja kokoukset')).toEqual([expect.stringContaining('Nextcloud'),'Google Calendar']);
  expect(suggestedConnectors('Review inbox')).toContain('Gmail');
  expect(suggestedConnectors('Walk home')).toEqual([]);
});

it('hands off a summary without transferring paths, filenames or permissions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const previous = getState();
  const draft = vi.fn();
  window.addEventListener(EDIT_SEND_EVENT, draft);
  setState({ bots: [{id:'a',name:'Ada'},{id:'b',name:'Ben'}] as typeof previous.bots, threads:[] });
  api.mockReset().mockImplementation(async (id:string) => ({
    paused:false, mode:id === 'a' ? 'work' : 'off', folder:id === 'a' ? '/private' : '',
    history:id === 'a' ? [{at:123,changes:[{name:'Secret.pdf',kind:'added'}]}] : [],
  }));
  try {
    await act(async () => root.render(<PilotDay />));
    const select = el.querySelector('select')!;
    await act(async () => {
      select.value = 'b';
      select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    expect(getState().selectedBotId).toBe('b');
    await act(async () => root.render(<Pilot id="b" threadId="b-chat" place="chat" />));
    expect(el.textContent).not.toContain('Secret.pdf');
    expect(draft).not.toHaveBeenCalled();
    await act(async () => el.querySelector('button')!.click());
    expect(draft).toHaveBeenCalledOnce();
    expect(draft.mock.calls[0]![0].detail.threadId).toBe('b-chat');
    expect(draft.mock.calls[0]![0].detail.text).not.toMatch(/Secret|private/);
    expect(api.mock.calls.every(args => args[1] === 'status')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    window.removeEventListener(EDIT_SEND_EVENT,draft);
    setState(previous);
    vi.unstubAllGlobals();
  }
});

it('filters activity across bots and snoozes the exact matching event', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const bots = getState().bots;
  const now = Date.now();
  setState({ bots: [{id:'a',name:'Ada'},{id:'b',name:'Ben'}] as typeof bots });
  api.mockReset().mockImplementation(async (id:string) => ({
    paused:false, mode:'suggest', folder:'project', history:[
      {at:id === 'a' ? now : now-10, changes:[{name:id === 'a' ? 'Budget.pdf' : 'Notes.txt',kind:'added'}]},
    ],
  }));
  try {
    await act(async () => root.render(<PilotDay />));
    expect(el.textContent).toContain('Ada');
    expect(el.textContent).toContain('Ben');
    const input = el.querySelector('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'notes');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    expect(el.textContent).not.toContain('Budget.pdf');
    expect(el.textContent).toContain('Notes.txt');
    const later = Array.from(el.querySelectorAll('button')).find(b => /In an hour|Tunnin päästä/.test(b.textContent ?? ''));
    await act(async () => later!.click());
    expect(api).toHaveBeenCalledWith('b','later',now-10);
  } finally {
    await act(async () => root.unmount());
    setState({bots});
    vi.unstubAllGlobals();
  }
});

it('keeps answers local through the preview until the user adds them to the composer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const draft = vi.fn();
  window.addEventListener(EDIT_SEND_EVENT, draft);
  api.mockReset().mockResolvedValue({ paused:false, mode:'suggest', folder:'', history:[], seen:0 });
  const click = () => act(async () => el.querySelector('button')!.click());
  try {
    await act(async () => root.render(<Pilot id="a" threadId="planning" place="chat" />));
    await click();
    for (const answer of ['Finish report','Review invoices']) {
      const input = el.querySelector('input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,answer);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await click();
    }
    expect(el.textContent).toContain('Review invoices');
    expect(draft).not.toHaveBeenCalled();
    await click();
    expect(draft).toHaveBeenCalledOnce();
    expect(draft.mock.calls[0]![0].detail.text).toContain('Finish report');
    expect(JSON.stringify(api.mock.calls)).not.toContain('Finish report');
  } finally {
    await act(async () => root.unmount());
    window.removeEventListener(EDIT_SEND_EVENT,draft);
    vi.unstubAllGlobals();
  }
});

it('prepares an editable draft for this thread only on request, and hides paused suggestions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const draft = vi.fn();
  window.addEventListener(EDIT_SEND_EVENT, draft);
  const view: PilotView = { paused:false, mode:'digest', folder:'project', seen:0, snooze:0, checked:1, error:false,
    history:[{ at:2, mode:'digest', changes:[{name:'report.pdf',kind:'added'}] }] };
  api.mockResolvedValue(view);
  try {
    await act(async () => root.render(<Pilot id="a" threadId="my-thread" place="chat" />));
    expect(el.textContent).toContain('PDF × 1');
    expect(draft).not.toHaveBeenCalled();
    await act(async () => el.querySelector('button')!.click());
    expect(draft).toHaveBeenCalledOnce();
    expect(draft.mock.calls[0]![0].detail).toMatchObject({ threadId:'my-thread', text:expect.stringContaining('report.pdf'), files:[] });
    expect(api).toHaveBeenCalledWith('a','dismiss',2);
    api.mockResolvedValue({ ...view, paused:true });
    await act(async () => { window.dispatchEvent(new Event('luotsi-pilot')); });
    expect(el.textContent).toBe('');
  } finally {
    await act(async () => root.unmount());
    window.removeEventListener(EDIT_SEND_EVENT, draft);
    vi.unstubAllGlobals();
  }
});
