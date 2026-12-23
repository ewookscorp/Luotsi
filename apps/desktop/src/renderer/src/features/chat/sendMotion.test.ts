import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEND_RISE_MS } from './Transcript';

const SRC = join(__dirname, '../..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

describe('sending a message', () => {
  it('springs a new bubble in from CSS alone, on transform with a quick fade, only for messages that turn up while the chat is open, and not with Reduce motion', () => {
    const css = read('index.css');
    expect(css).toMatch(/--ease-spring: linear\(0, [^)]*, 1\);/);
    expect(css).toMatch(/\.chat-sent \{[^}]*animation: ab-sent-in 330ms var\(--ease-spring\) both, ab-fade-in 1\d\dms ease-out both;/);
    expect(css).toMatch(/\.chat-reply \{[^}]*animation: ab-reply-in 330ms var\(--ease-spring\) both, ab-fade-in 1\d\dms ease-out both;/);
    for (const k of ['ab-sent-in', 'ab-reply-in']) {
      const frame = css.match(new RegExp(`@keyframes ${k} \\{ from \\{ ([^}]*) \\} \\}`))?.[1] ?? '';
      expect(frame).toMatch(/^transform: /);
      expect(frame).not.toContain('scale(0)');
    }
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*:is\([^)]*\.chat-sent, \.chat-reply\) \{ animation: none; \}/);
    const src = read('features/chat/Transcript.tsx');
    expect(src).toContain("enter && (msg.role === 'user' ? 'chat-sent' : 'chat-reply')");
    expect(src).toContain('!known.current.has(item.id)');
  });

  it('springs a reply\'s bubbles in once as they come after its row, not when the chat opens or the reply settles, never as its text grows', () => {
    const src = read('features/chat/AgentTurn.tsx');
    expect(src).toContain('const [enter] = useState(() => !!turn?.mounted && !turn.shown.has(index));');
    expect(src).toContain("enter && 'chat-reply'");
    expect(src).toContain('if (enter) turn?.rise?.();');
  });

  it('moves the rows on screen up under a new message with the same spring, on translate alone, from where they are, and jumps with Reduce motion on', () => {
    expect(SEND_RISE_MS).toBe(330);
    const src = read('features/chat/Transcript.tsx');
    expect(src).toContain("n.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], { duration: SEND_RISE_MS, easing: spring() })");
    expect(src).toContain("getPropertyValue('--ease-spring')");
    expect(src).toContain("riseFrom.current = row ? { id: last, top: row.getBoundingClientRect().top } : null;");
    expect(src).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches) return;");
    expect(src).not.toContain('glideFrame');
  });
});
