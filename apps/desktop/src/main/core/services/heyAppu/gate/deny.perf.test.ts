/**
 * The deny rules take time in step with the text's length, whatever the text, up to the 2,000-character cap. Timed in a
 * child process, so the rest of the suite doesn't skew it and a slow pattern can be stopped.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

describe('the deny rules stay linear', () => {
  it('on adversarial repeats up to 2,000 characters', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', join(here, 'deny.perf.child.ts')], { cwd: here, encoding: 'utf8', timeout: 120_000 });
    expect(run.error).toBeUndefined();
    expect(run.stderr).toBe('');
    const result = JSON.parse(run.stdout.trim().split('\n').pop()!) as { slow: string[]; worstMs: number };
    expect(result.slow).toEqual([]);
    expect(result.worstMs).toBeLessThan(50);
  }, 150_000);
});
