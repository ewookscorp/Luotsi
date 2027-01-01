// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { setLocale } from '@appubot/chat-core';
import { UpdateNotice, UpdateSettings } from './LuotsiUpdates';
import { useUpdates } from '../../lib/luotsiUpdates';

const open = vi.hoisted(() => vi.fn());
vi.mock('../../lib/native', () => ({ native: () => ({
  platform: 'win32', version: '0.1.14', openExternal: open,
  checkLuotsi: async () => ({version:'0.1.15',preview:true,file:'Luotsi-Setup-0.1.15-x64.exe'}),
}) }));

it('shows a Finnish update, defers it and keeps manual downloads available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const el = document.createElement('div');
  const root = createRoot(el);
  try {
    setLocale('fi');
    useUpdates.setState({notify:true,offer:{version:'0.1.15',file:'Luotsi-Setup-0.1.15-x64.exe',preview:true}});
    await act(async () => root.render(<><UpdateNotice /><UpdateSettings /></>));
    expect(el.querySelector('aside')?.textContent).toContain('0.1.15 on saatavilla');
    const press = async (label: string) => {
      const button = Array.from(el.querySelectorAll('button')).find(b => b.textContent === label);
      expect(button).toBeDefined();
      await act(async () => button!.click());
    };
    await press('Myöhemmin');
    expect(el.querySelector('aside')).toBeNull();
    await press('Tarkista päivitykset');
    expect(open).not.toHaveBeenCalled();
    await press('Julkaisutiedot');
    expect(open).toHaveBeenCalledWith('https://github.com/ewookscorp/Luotsi/releases/tag/v0.1.15');
    await press('Lataa exe');
    expect(open).toHaveBeenCalledWith('https://github.com/ewookscorp/Luotsi/releases/download/v0.1.15/Luotsi-Setup-0.1.15-x64.exe');
  } finally {
    await act(async () => root.unmount());
    setLocale('en');
    vi.unstubAllGlobals();
  }
});
