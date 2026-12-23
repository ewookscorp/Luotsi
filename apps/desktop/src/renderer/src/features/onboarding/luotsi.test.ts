import { ProviderSchema } from '@appubot/protocol';
import { AgentsStep } from './AgentsStep';
import { setLocale, addTranslations } from '@appubot/chat-core';
import { loadLocale } from '@appubot/chat-core/locale';
// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import * as actions from '../../lib/actions';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Onboarding } from './Onboarding';
import { Logo } from '../../components/ui/Logo';
import { settingRows } from '../settings/settingsSearch';
import { ui, getState, setState } from '../../lib/store';

// This test checks setup choices, not entrance animation; avoid Happy DOM animation cancellation on unmount.
vi.mock('./StepShell', () => ({ StepShell: ({ children, title, body }: { children?: ReactNode; title: ReactNode; body?: ReactNode }) => createElement('section', null, title, body, children) }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

describe('Luotsi first run', () => {
  it.each(['en', 'fi'] as const)('starts locally in %s without a sales funnel, original product links or account requirement', async (code) => {
    const fi = await loadLocale('fi');
    if (fi) addTranslations({ fi });
    setLocale(code);
    const html = renderToStaticMarkup(createElement(Onboarding));
    expect(html).toContain('Luotsi');
    expect(html).toContain('Mistral');
    expect(html).toContain(code === 'fi' ? 'Vastaat itse valitsemasi LLM-palvelun maksuista.' : 'You are responsible for any fees charged by your selected LLM provider.');
    expect(html).toContain(code === 'fi' ? 'ei sisällä mallipalvelutilausta tai API-krediittejä' : 'does not include an LLM subscription or API credits');
    expect(html).not.toMatch(/appu\.bot|appubot\.com|checkout|Start trial|Upgrade plan|\$19/);
    expect(html).not.toContain('I have an account');
  });
  it('shows a missing Copilot CLI as a primary setup card and explains Microsoft 365 prerequisites', async () => {
    setLocale('en');
    const providers = getState().providers;
    const request = vi.spyOn(actions, 'call').mockResolvedValue(undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      setState({ providers: [ProviderSchema.parse({ id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'], builtin: true, installed: false, authStatus: 'not_installed' })] });
      await act(async () => { root.render(createElement(AgentsStep, { onNext: () => undefined, onBack: () => undefined })); });
      const html = container.innerHTML;
      expect(html).toMatch(/<span[^>]*>Copilot CLI<\/span>/);
      expect(html).toContain('CLI not detected');
      expect(html).toContain('Microsoft Entra');
      expect(html).toContain('administrator-enabled');
      expect(html).toContain('spending settings');
    } finally { await act(async () => root.unmount()); setState({ providers }); request.mockRestore(); }
  });
  it('does not advertise retired settings through search', () => {
    const rows = settingRows();
    expect(rows.some((r) => ['account', 'billing', 'team', 'transfer', 'devices', 'apps'].includes(r.section))).toBe(false);
  });
  it('uses a compass logo with its own accessible product name', () => {
    const html = renderToStaticMarkup(createElement(Logo));
    expect(html).toContain('aria-label="Luotsi"');
    expect(html).not.toContain('app-icon.png');
  });
  it('does not reopen retired billing and pairing screens through old entry points', () => {
    ui.closeModal(); ui.closeBilling(); ui.closePlans();
    ui.openBilling(); ui.openPlans(); ui.openModal({ kind: 'pair' });
    expect(getState().billingOpen).toBe(false);
    expect(getState().plans).toBeNull();
    expect(getState().modal).toBeNull();
  });
});
