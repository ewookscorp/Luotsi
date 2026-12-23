/**
 * Grok also takes the reasoning effort on its command line: a chat starts it on the bot's level even before its ACP
 * option is set.
 */
import { describe, expect, it } from 'vitest';
import { BUILTIN_PROVIDERS, withStartEffort } from './providers';

const grok = BUILTIN_PROVIDERS.find((p) => p.id === 'grok')!;

describe('the effort an agent starts on', () => {
  it("goes on Grok's command line, before stdio", () => {
    expect(withStartEffort(grok, grok.args, 'low')).toEqual(['--permission-mode', 'default', 'agent', '--no-leader', '--reasoning-effort', 'low', 'stdio']);
  });

  it("adds nothing for no pick, the agent's own default, or another agent", () => {
    expect(withStartEffort(grok, grok.args, undefined)).toEqual(grok.args);
    expect(withStartEffort(grok, grok.args, '')).toEqual(grok.args);
    expect(withStartEffort(grok, grok.args, 'default')).toEqual(grok.args);
    const cursor = BUILTIN_PROVIDERS.find((p) => p.id === 'cursor')!;
    expect(withStartEffort(cursor, cursor.args, 'high')).toEqual(cursor.args);
  });
});
