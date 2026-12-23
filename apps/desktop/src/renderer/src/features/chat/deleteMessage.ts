// Delete one message, from a bot's chat or a group's room: asked first, gone here at once, and back with an error if
// the computer refuses. The computer takes it out of the chat on every device (`threads.deleteMessage`,
// `groups.deleteMessage`); in a bot's chat the bot's next turn starts afresh from the turns left, so it no longer reads it.
import { DELETE_MESSAGE_FEATURE, groupChatOf, type GroupMessage, type Message } from '@appubot/protocol';
import { arriveMessage, dropMessage, getState, setState } from '../../lib/store';
import { call, confirm } from '../../lib/actions';
import { serverHas } from '../../lib/gateway';
import { isLocalId } from '../../lib/outbox';
import { t } from '../../lib/i18n';

/** the computer on screen deletes single messages */
export const canDeleteMessages = (): boolean => serverHas(DELETE_MESSAGE_FEATURE);

/** a message Delete is offered on: one the computer has (not a copy still on its way), settled, not waiting for the bot */
export function deletable(m: Pick<Message, 'id' | 'status'>, o: { waiting?: boolean } = {}): boolean {
  return !isLocalId(m.id) && m.status !== 'streaming' && !o.waiting;
}

/** Ask, then delete a message of a bot's chat. */
export function deleteChatMessage(m: Pick<Message, 'id' | 'threadId'>): void {
  const s = getState();
  const botId = s.threads.find((x) => x.id === m.threadId)?.botId;
  const name = s.bots.find((b) => b.id === botId)?.name;
  confirm({
    title: t('chat.deleteMessage.title'),
    body: name ? t('chat.deleteMessage.body', { name }) : t('chat.deleteMessage.bodyNoName'),
    confirmLabel: t('common.delete'), danger: true,
    onConfirm: async () => {
      const was = dropMessage(m.threadId, m.id);
      const done = await call('threads.deleteMessage', { threadId: m.threadId, messageId: m.id }, { errorTitle: t('chat.deleteMessage.failed') });
      if (!done && was) arriveMessage(m.threadId, was);
    },
  });
}

/** Ask, then delete a message of a group's room. */
export function deleteRoomMessage(m: GroupMessage): void {
  const key = groupChatOf(m);
  confirm({
    title: t('chat.deleteMessage.title'),
    body: t('groups.deleteMessage.body'),
    confirmLabel: t('common.delete'), danger: true,
    onConfirm: async () => {
      setState((s) => ({ groupMessages: { ...s.groupMessages, [key]: (s.groupMessages[key] ?? []).filter((x) => x.id !== m.id) } }));
      const done = await call('groups.deleteMessage', { id: m.groupId, ...(m.chatId ? { chatId: m.chatId } : {}), messageId: m.id }, { errorTitle: t('chat.deleteMessage.failed') });
      if (!done) setState((s) => ({ groupMessages: { ...s.groupMessages, [key]: [...(s.groupMessages[key] ?? []).filter((x) => x.id !== m.id), m].sort((a, b) => a.createdAt - b.createdAt) } }));
    },
  });
}
