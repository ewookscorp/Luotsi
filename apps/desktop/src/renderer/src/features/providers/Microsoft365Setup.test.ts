// @vitest-environment happy-dom
// Luotsi: verify that Microsoft setup opens the correct CLI path only on request.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ProviderSchema } from '@appubot/protocol';
import { setLocale } from '@appubot/chat-core';
import { expect, it, vi } from 'vitest';
import * as actions from '../../lib/actions';
import { Microsoft365Setup } from './Microsoft365Setup';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
it('opens Microsoft setup explicitly and never starts a sign-in on mount', async () => {
  setLocale('fi');
  const call = vi.spyOn(actions, 'call').mockResolvedValue(undefined);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    const provider = ProviderSchema.parse({ id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'], builtin: true, installed: true, enabled: true });
    await act(async () => root.render(createElement(Microsoft365Setup, { provider })));
    expect(call).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Rajattu esikatselu');
    expect(container.textContent).toContain('Organisaatiosi käyttörajat ja maksut');
    expect(container.textContent).toContain('kirjoita copilot ja paina Enter');
    expect(container.textContent).toContain('ei Windowsin tavalliseen komentokehotteeseen');
    const open = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Avaa Copilot CLI');
    expect(open?.disabled).toBe(false);
    await act(async () => open?.click());
    expect(call).toHaveBeenCalledExactlyOnceWith('providers.authenticate', { id: 'copilot', methodId: 'microsoft-365-login' });
    await act(async () => root.render(createElement(Microsoft365Setup, { provider: { ...provider, installed: false } })));
    expect(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Avaa Copilot CLI')?.disabled).toBe(true);
  } finally { await act(async () => root.unmount()); call.mockRestore(); }
});
