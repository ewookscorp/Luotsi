import { describe, expect, it } from 'vitest';
import { HeyAppuRunStatus } from '@appubot/protocol';
import { errorText, redact, runMessage, stepLabel } from './messages';

const env = { ANTHROPIC_API_KEY: 'zz-very-secret-value-123', HOME: '/Users/me', SHORT_KEY: 'abc' } as NodeJS.ProcessEnv;

describe('secrets in messages', () => {
  it('scrubs configured key values, header tokens, query keys and known key shapes', () => {
    expect(redact('bad key zz-very-secret-value-123 here', [], env)).toBe('bad key [redacted] here');
    expect(redact('home is /Users/me, abc', [], env)).toBe('home is /Users/me, abc');
    expect(redact('Authorization: Bearer abcdef123456', [], env)).toBe('Authorization: Bearer [redacted]');
    expect(redact('authorization: Token qwertyuiop', [], env)).toBe('authorization: Token [redacted]');
    expect(redact('GET /v1?key=AKIA123456&x=1', [], env)).toBe('GET /v1?key=[redacted]&x=1');
    expect(redact('x-api-key: abcdefghij', [], env)).toBe('x-api-key: [redacted]');
    expect(redact('use sk-ant-api03-abcdefgh1234', [], env)).toBe('use [redacted]');
    expect(redact('proxy http://me:p@ss/w@proxy.local:8080 failed', [], env)).toBe('proxy http://[redacted]@proxy.local:8080 failed');
    expect(redact('token eyJhbGciOiJIUzI1.eyJzdWIiOiIx.c2lnbmF0dXJl', [], env)).toBe('token [redacted]');
    expect(redact('the extra one-time-pass', ['one-time-pass'], env)).toBe('the extra [redacted]');
  });

  it('scrubs a key of no known shape, and keeps ids, model names and words', () => {
    expect(redact('key gsk_ab12****************wxyz rejected', [], env)).toBe('key [redacted] rejected');
    expect(redact('key q8Zr2LmX9vT4kP7nW3yB was revoked', [], env)).toBe('key [redacted] was revoked');
    expect(redact('request id req_011CXabcdef1234567890xyz on claude-haiku-5-5', [], env)).toBe('request id req_011CXabcdef1234567890xyz on claude-haiku-5-5');
    expect(redact('cf-ray 8f1a2b3c4d5e6f70-CDG, uuid 123e4567-e89b-12d3-a456-426614174000', [], env)).toContain('8f1a2b3c4d5e6f70-CDG');
  });

  it('makes an error one line, cut to its limit, with URLs cut to their host', () => {
    const err = new Error('fetch failed:\n https://api.example.com/v1/messages?key=abc123456789 (503)');
    expect(errorText(err)).toBe('fetch failed: https://api.example.com/… (503)');
    expect(errorText('x'.repeat(500))).toHaveLength(300);
    expect(errorText({})).toBe('Something went wrong');
  });
});

describe('run messages', () => {
  it('has one short line for every run that did not finish, and none for one that did', () => {
    for (const status of HeyAppuRunStatus.options) {
      const m = runMessage(status, 'detail');
      if (['done', 'answered', 'asked', 'handed-off'].includes(status)) expect(m).toBeUndefined();
      else expect(m && m.length <= 300 && !m.includes('\n')).toBe(true);
    }
    expect(runMessage('busy', 'Ada')).toBe('Ada is using the computer.');
    expect(runMessage('model-failed', 'key sk-ant-abcdefghijkl was refused')).toBe("The model didn't answer: key [redacted] was refused");
  });
});

describe('step labels', () => {
  it('names each line in plain words', () => {
    const el = { n: 3, role: 'button', title: 'Search', enabled: true, layer: 'window' as const, x: 0, y: 0, w: 10, h: 10 };
    expect(stepLabel({ verb: 'click', x: 1, y: 2, button: 'left', count: 1 }, el)).toBe('Click "Search"');
    expect(stepLabel({ verb: 'press', keys: ['cmd', 'l'] })).toBe('Press Cmd+L');
    expect(stepLabel({ verb: 'elType', el: 3, text: 'Goa' }, el)).toBe('Type "Goa" in "Search"');
    expect(stepLabel({ verb: 'type', text: 'a'.repeat(80) })).toHaveLength(39);
    expect(stepLabel({ verb: 'scroll', x: 0, y: 0, dx: 0, dy: -3 })).toBe('Scroll up');
    expect(stepLabel({ verb: 'open', target: 'Safari' })).toBe('Open "Safari"');
  });
});
