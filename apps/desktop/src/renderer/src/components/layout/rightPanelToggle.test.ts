/**
 * The side panel has no bar: a round × in its top corner, pressed, hides it and carries the panel's toggle mark. A bot's
 * panel calls it "Hide details" with ⌥⌘B; a room's (only a remote computer's screen) "Hide the computer’s screen".
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotSchema } from '@appubot/protocol';

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});
vi.mock('../../features/cloud/cloudClient', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/cloudClient')>();
  const useCloudLink = Object.assign(<T,>(sel: (s: ReturnType<typeof real.useCloudLink.getState>) => T): T => sel(real.useCloudLink.getState()), real.useCloudLink);
  return { ...real, useCloudLink };
});
vi.mock('../../features/bots/BotHero', () => ({ BotHero: () => null }));
vi.mock('../../features/cloud/ComputerPanel', () => ({ ComputerPanel: () => null }));

describe('the side panel\'s close button', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { innerWidth: 1280, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState } = await import('../../lib/store');
  const { useCloudLink } = await import('../../features/cloud/cloudClient');
  const { RightPanel } = await import('./RightPanel');
  const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
  const panel = (o: object) => {
    setState({ bots: [ada], groups: [], threads: [], selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: true, rightTab: 'overview', ...o } as never);
    return renderToStaticMarkup(createElement(RightPanel));
  };

  it('closes it from its top corner, pressed, with no bar over the panel', () => {
    const html = panel({});
    expect(html).toMatch(/aria-label="Hide details" aria-expanded="true" data-panel-toggle="" class="panel-close/);
    expect(html).not.toContain('page-top');
  });

  it('hides a room\'s computer screen with the same button', () => {
    useCloudLink.setState({ computer: 'cloud' });
    expect(panel({ selectedGroupId: 'team', rightTab: 'computer' })).toMatch(/aria-label="Hide the computer’s screen" aria-expanded="true" data-panel-toggle/);
    useCloudLink.setState({ computer: 'local' });
  });
});
