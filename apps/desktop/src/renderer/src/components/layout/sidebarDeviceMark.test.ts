/**
 * The computer's icon after a bot's or group's name tells computers apart: with one computer there is nothing to tell
 * apart, so no row or pinned tile shows it (nor the folded strip); with two or more, every row and tile does.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BotSchema, type Group } from '@appubot/protocol';
import type { ComputerEntry } from '../../features/cloud/computers';

const shown = vi.hoisted(() => ({ computers: [] as ComputerEntry[], folded: false }));

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});
vi.mock('../../features/cloud/ComputerMenu', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/ComputerMenu')>();
  return { ...real, useComputers: () => ({ computers: shown.computers, canAdd: false, canAddMore: false, switching: false }) };
});
vi.mock('./sidebarFold', async (orig) => {
  const real = await orig<typeof import('./sidebarFold')>();
  const useSidebarFold = Object.assign(<T,>(sel: (s: { folded: boolean }) => T): T => sel({ folded: shown.folded }), real.useSidebarFold);
  return { ...real, useSidebarFold };
});

const computer = (key: string, kind: 'local' | 'cloud', current: boolean): ComputerEntry => ({ key, kind, name: key, short: key, current, warn: false, pending: false, needs: false });
const mac = computer('local', 'local', true);
const cloud = computer('cloud', 'cloud', false);

describe('the computer icon after a name in the sidebar', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { innerWidth: 1280, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  afterEach(() => { shown.folded = false; });
  const { setState } = await import('../../lib/store');
  const { Sidebar } = await import('./Sidebar');
  const bot = (id: string, pinned: boolean) => BotSchema.parse({ id, slug: id, name: id, providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0, pinned });
  const group = { id: 'team', name: 'Team', botIds: ['ada', 'bo'], working: [], createdAt: 0, lastActiveAt: 0, pinned: false } as unknown as Group;
  const marksOn = (computers: ComputerEntry[], folded = false): string[] => {
    shown.computers = computers;
    shown.folded = folded;
    setState({ hydrated: true, bots: [bot('ada', true), bot('bo', false)], groups: [group], groupsSupported: true, threads: [], selectedBotId: null, selectedGroupId: null, mainPage: null } as never);
    const html = renderToStaticMarkup(createElement(Sidebar));
    expect(html).toContain(folded ? 'aria-label="bo"' : '>bo<');
    return html.match(/data-device="[^"]*"/g) ?? [];
  };

  it('shows none with one computer', () => {
    expect(marksOn([mac])).toEqual([]);
    expect(marksOn([mac], true)).toEqual([]);
  });

  it('shows the computer on each row and tile with two', () => {
    // the pinned bot's tile, the listed bot's row and the group's row
    expect(marksOn([mac, cloud])).toEqual(Array(3).fill('data-device="local"'));
  });
});
