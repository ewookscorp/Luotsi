import { describe, expect, it } from 'vitest';
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID } from './cloud';
import { claudeApiModel, claudeSlow, heyAppuCompany, heyAppuPickSupport, openCodeModel } from './heyAppuModels';

describe("Hey Appu's model table", () => {
  it('maps the ids the picker saves to API model ids', () => {
    expect(claudeApiModel(undefined)).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('haiku')).toBe('claude-haiku-5-5');
    expect(claudeApiModel('default')).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('claude-opus-5-5[1m]')).toBe('claude-opus-5-5');
    expect(claudeApiModel('us.anthropic.claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(openCodeModel('openrouter/google/gemini-3.1-flash-lite')).toEqual({ provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' });
    expect(openCodeModel('nothing')).toBeUndefined();
    expect(claudeSlow('claude-haiku-5-5')).toBe(false);
    expect(claudeSlow('claude-sonnet-5-5')).toBe(true);
  });

  it('greys out agents with no fast path and marks Slow ones', () => {
    expect(heyAppuPickSupport(APPUBOT_AI_PROVIDER_ID)).toEqual({ planner: 'fast', fastCheck: true });
    expect(heyAppuPickSupport(APPUBOT_AI_PROVIDER_ID, 'sonnet')).toEqual({ planner: 'slow', fastCheck: false });
    expect(heyAppuPickSupport('claude-code@work', 'haiku')).toEqual({ planner: 'fast', fastCheck: true });
    expect(heyAppuPickSupport('codex')).toEqual({ planner: 'slow', fastCheck: false });
    expect(heyAppuPickSupport('grok')).toEqual({ planner: 'fast', fastCheck: false });
    expect(heyAppuPickSupport('opencode', 'ollama/qwen3')).toEqual({ planner: 'slow', fastCheck: false });
    expect(heyAppuPickSupport('opencode', 'opencode/big-pickle')).toEqual({ planner: 'none', fastCheck: false });
    expect(heyAppuPickSupport('opencode')).toEqual({ planner: 'none', fastCheck: false });
    expect(heyAppuPickSupport('cursor')).toEqual({ planner: 'none', fastCheck: false });
  });

  it('names the company a pick sends the screen to, or none when it stays here', () => {
    expect(heyAppuCompany(undefined)).toBe('Anthropic');
    expect(heyAppuCompany(APPUBOT_AI_PROVIDER_ID, 'sonnet')).toBe('Anthropic');
    expect(heyAppuCompany('claude-code@work', 'haiku')).toBe('Anthropic');
    expect(heyAppuCompany('codex', 'gpt-5.5')).toBe('OpenAI');
    expect(heyAppuCompany('grok')).toBe('xAI');
    expect(heyAppuCompany('opencode', 'openrouter/google/gemini-3.1-flash-lite')).toBe('OpenRouter');
    expect(heyAppuCompany('opencode', 'google/gemini-3.1-flash')).toBe('Google');
    expect(heyAppuCompany('opencode', 'ollama/qwen3')).toBeNull();
    expect(heyAppuCompany('opencode', 'myserver/m')).toBe('myserver');
    expect(heyAppuCompany('opencode', 'myserver/m', { localServer: true })).toBeNull();
    expect(heyAppuCompany('opencode', 'opencode/big-pickle')).toBeNull();
    expect(heyAppuCompany('cursor')).toBeNull();
  });
});
