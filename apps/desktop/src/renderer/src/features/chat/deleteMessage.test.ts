/** One message deleted: gone from its chat or room here when the computer says so, and offered only where it can go. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { GroupMessage, Message } from '@appubot/protocol';
import { getState, setState } from '../../lib/store';
import { applyEvent } from '../../lib/events';
import { deletable } from './deleteMessage';

const msg = (id: string, over: Partial<Message> = {}): Message => ({ id, threadId: 'th_1', role: 'user', status: 'complete', via: 'desktop', createdAt: 1, updatedAt: 1, parts: [{ type: 'text', text: id }], ...over } as Message);
const room = (id: string, chatId?: string): GroupMessage => ({ id, groupId: 'grp_1', ...(chatId ? { chatId } : {}), from: { kind: 'user' }, text: id, mentions: [], hop: 0, createdAt: 1 });

beforeEach(() => {
  setState({
    convo: { th_1: { ids: ['msg_a', 'msg_b'], byId: { msg_a: msg('msg_a'), msg_b: msg('msg_b', { role: 'agent' }) }, loaded: true, loading: false, hasMore: false } },
    groupMessages: { grp_1: [room('gm_a'), room('gm_b')], gc_2: [room('gm_c', 'gc_2')] },
  });
});

describe('a deleted message', () => {
  it('leaves its chat here, the rest as it was', () => {
    applyEvent('message.deleted', { threadId: 'th_1', messageId: 'msg_a' });
    expect(getState().convo.th_1!.ids).toEqual(['msg_b']);
    expect(getState().convo.th_1!.byId.msg_a).toBeUndefined();
    applyEvent('message.deleted', { threadId: 'th_other', messageId: 'msg_b' });
    expect(getState().convo.th_1!.ids).toEqual(['msg_b']);
  });

  it('leaves its room’s thread here', () => {
    applyEvent('group.messageDeleted', { groupId: 'grp_1', messageId: 'gm_a' });
    expect(getState().groupMessages.grp_1!.map((m) => m.id)).toEqual(['gm_b']);
    applyEvent('group.messageDeleted', { groupId: 'grp_1', chatId: 'gc_2', messageId: 'gm_c' });
    expect(getState().groupMessages.gc_2).toEqual([]);
  });
});

describe('Delete on a message', () => {
  it('is offered on a settled message the computer has, not on one on its way, streaming or waiting for the bot', () => {
    expect(deletable(msg('msg_a'))).toBe(true);
    expect(deletable(msg('local:123'))).toBe(false);
    expect(deletable(msg('msg_a', { status: 'streaming' }))).toBe(false);
    expect(deletable(msg('msg_a'), { waiting: true })).toBe(false);
  });
});
