/**
 * Each box in the side panel ends in a tile holding two marks: the box's own picture at rest, and the way it opens
 * (a chevron that turns round in right-to-left languages) shown under the pointer, on keyboard focus and while open.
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

describe('the side panel\'s box tiles', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { innerWidth: 1280, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState } = await import('../../lib/store');
  const { RightPanel } = await import('./RightPanel');
  const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
  const tilesOf = () => {
    setState({ bots: [ada], groups: [], threads: [], selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: true, rightTab: 'overview' } as never);
    return renderToStaticMarkup(createElement(RightPanel)).match(/<span class="panel-box-end"[^>]*>.*?<\/span><\/span>(?=<\/button>)/g) ?? [];
  };

  it('shows the box\'s picture and keeps the chevron for hover, focus and open', () => {
    const tiles = tilesOf();
    expect(tiles.length).toBeGreaterThanOrEqual(6);
    for (const tile of tiles) {
      expect(tile).toMatch(/<span class="panel-box-glyph"><svg/);
      expect(tile).toMatch(/<span class="panel-box-arrow" data-rtl-mirror=""><svg/);
    }
  });

  it('gives each box a picture of its own', () => {
    const tiles = tilesOf();
    const pictures = tiles.map((tile) => /<span class="panel-box-glyph">(<svg.*?<\/svg>)/.exec(tile)?.[1]);
    expect(new Set(pictures).size).toBe(tiles.length);
  });
});
