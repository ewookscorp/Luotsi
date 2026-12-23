/**
 * The macOS bench window (bench/computer/targets/mac_target.swift), with its heyappu role for Hey Appu's tests, still
 * compiles. Only on a Mac, where swiftc is.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = join(__dirname, '../../../../../bench/computer/targets/mac_target.swift');

describe.runIf(process.platform === 'darwin')('the macOS bench window', () => {
  it('typechecks with swiftc', () => {
    const checked = spawnSync('swiftc', ['-typecheck', SOURCE], { encoding: 'utf8', timeout: 120_000 });
    if (checked.status !== 0) console.error(checked.stderr || checked.error);
    expect(checked.status).toBe(0);
  }, 130_000);
});
