import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, unknownKeys } from '@appubot/chat-core';

// the desktop app's src and chat-core's: every key they read by name is one en.ts has
const root = join(__dirname, '../../../../../..');

function sources(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') sources(p, out); continue; }
    if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out[relative(root, p)] = readFileSync(p, 'utf8');
  }
  return out;
}

describe('the strings the desktop reads', () => {
  it('are all real keys', () => {
    const files = { ...sources(join(root, 'apps/desktop/src')), ...sources(join(root, 'packages/chat-core/src')) };
    expect(unknownKeys(files, en)).toEqual([]);
  });
});
