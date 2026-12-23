import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installIdFor } from './installId';

describe('installIdFor', () => {
  it('is the machine id hashed: the same for the same machine, never the id itself', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'install-id-'));
    const a = await installIdFor(dir, async () => 'EXAMPLE-MACHINE-0001');
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toContain('EXAMPLE');
    expect(await installIdFor(mkdtempSync(join(tmpdir(), 'install-id-')), async () => 'EXAMPLE-MACHINE-0001')).toBe(a);
    expect(await installIdFor(dir, async () => 'EXAMPLE-MACHINE-0002')).not.toBe(a);
  });
  it('without a machine id, a random one kept in the data folder stands in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'install-id-'));
    const none = async () => null;
    const a = await installIdFor(dir, none);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await installIdFor(dir, none)).toBe(a);
    expect(await installIdFor(mkdtempSync(join(tmpdir(), 'install-id-')), none)).not.toBe(a);
  });
});
