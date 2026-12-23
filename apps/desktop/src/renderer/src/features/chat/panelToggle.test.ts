/**
 * The bot chat's header has no bar: the bot itself (its face, its name) is the side panel's button, marked as the
 * panel's toggle only while the panel is shut (the panel's own close button has the mark while open), with no chat tabs,
 * back or forward.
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

describe('the chat\'s header', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState, computerOnScreen } = await import('../../lib/store');
  const { useChatTabs } = await import('../../components/layout/chatTabState');
  const { ChatHeader } = await import('./ChatHeader');
  const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
  const ben = BotSchema.parse({ id: 'ben', slug: 'ben', name: 'Ben', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
  const bar = (tabs: string[], rightOpen: boolean) => {
    setState({ bots: [ada, ben], groups: [], threads: [], pendingPermissions: [], unread: {}, selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen } as never);
    useChatTabs.setState({ computer: computerOnScreen(), ids: tabs, on: 'b:ada' }, true);
    return renderToStaticMarkup(createElement(ChatHeader, { bot: ada, thread: undefined }));
  };

  it('makes the bot the side panel\'s button, marked as its toggle while the panel is shut and left to the panel while open', () => {
    expect(bar(['b:ada'], false)).toMatch(/aria-label="Bot details" aria-expanded="false" data-panel-toggle/);
    const open = bar(['b:ada'], true);
    expect(open).toMatch(/aria-label="Bot details" aria-expanded="true"/);
    expect(open).not.toContain('data-panel-toggle');
  });

  it('shows the bot\'s name and no tabs, back or forward, however many chats are open', () => {
    const html = bar(['b:ada', 'b:ben'], false);
    expect(html).toContain('>Ada<');
    expect(html).not.toContain('Ben');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('data-tab-close');
    expect(html).not.toContain('aria-label="Back"');
  });
});
