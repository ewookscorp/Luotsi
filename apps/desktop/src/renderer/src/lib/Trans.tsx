import { Fragment, type ReactNode } from 'react';
import { tParts, type MessageKey } from '@appubot/chat-core';
import { useLocale } from './i18n';

/**
 * A translated sentence with parts that aren't plain text: `<Trans k="billing.paused" params={{ name: <b>{name}</b> }} />`
 * draws the current language's string with each `{param}` replaced by its node, wherever the language puts it. One
 * span, so a flex parent doesn't drop the spaces between the parts.
 */
export function Trans({ k, params }: { k: MessageKey | (string & {}); params: Record<string, ReactNode> }) {
  useLocale();
  return <span>{tParts(k, params).map((p, i) => <Fragment key={i}>{p}</Fragment>)}</span>;
}
