import { describe, expect, it } from 'vitest';
import { heyAppuIdle } from '@appubot/protocol';
import { screenGoesTo } from './indicator';

describe('where the screen goes', () => {
  const run = { ...heyAppuIdle(true), status: 'working' as const, screenTo: 'Anthropic' };
  it('names the company while a run sends it frames', () => {
    expect(screenGoesTo(run)).toBe('Anthropic');
    expect(screenGoesTo({ ...run, status: 'asking' })).toBe('Anthropic');
  });
  it('names no one at rest, while only listening, with nowhere to send, or while off', () => {
    expect(screenGoesTo(null)).toBeNull();
    expect(screenGoesTo({ ...run, status: 'idle' })).toBeNull();
    expect(screenGoesTo({ ...run, status: 'listening' })).toBeNull();
    expect(screenGoesTo({ ...run, screenTo: undefined })).toBeNull();
    expect(screenGoesTo({ ...run, enabled: false })).toBeNull();
  });
});
