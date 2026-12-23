// A run's written answer on the island, in the chat's own Markdown: Copy puts it on the clipboard, Insert types it
// where the person is (main sends it through the gate like any other line).
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Button } from '../../../components/ui';
import { Check, Copy, TextType } from '../../../components/ui/icons';
import { t } from '../../../lib/i18n';
import { ChatMarkdown } from '../../chat/Markdown';

export function AnswerCard({ text, onInsert }: { text: string; onInsert: (() => void) | null }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    }, () => undefined);
  };
  return (
    <motion.section
      aria-label={t('heyAppu.answer')}
      className="ha-answer chat-composer-surface squircle"
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 380, damping: 34, opacity: { duration: 0.16 } } }}
    >
      <div className="ha-answer-text">
        <ChatMarkdown text={text} />
      </div>
      <div className="ha-answer-actions">
        <Button size="xs" variant="secondary" icon={copied ? Check : Copy} onClick={copy}>{copied ? t('chat.markdown.copied') : t('chat.markdown.copy')}</Button>
        {onInsert ? <Button size="xs" variant="secondary" icon={TextType} onClick={onInsert}>{t('heyAppu.insert')}</Button> : null}
      </div>
    </motion.section>
  );
}
