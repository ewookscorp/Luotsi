import { describe, expect, it } from 'vitest';
import { ActorLeaseHolder } from './actorLease';

describe('who acts on this computer', () => {
  it('refuses whoever comes second, naming who is acting', () => {
    let now = 0;
    const lease = new ActorLeaseHolder(90_000, () => now);
    const appu = lease.acquire({ kind: 'heyAppu', name: 'Hey Appu' });
    expect(appu.ok).toBe(true);
    expect(lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' })).toEqual({ ok: false, holder: { kind: 'heyAppu', name: 'Hey Appu' } });
    if (appu.ok) appu.release();
    expect(lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' }).ok).toBe(true);
    expect(lease.acquire({ kind: 'bot', name: 'Bo', threadId: 't2' }).ok).toBe(true);
    expect(lease.acquire({ kind: 'heyAppu', name: 'Hey Appu' })).toEqual({ ok: false, holder: { kind: 'bot', name: 'Bo', threadId: 't2' } });
    now += 90_000;
    expect(lease.holder()).toBeUndefined();
  });

  it('lets go of a bot when its turn ends, and an old release never frees a newer hold', () => {
    const lease = new ActorLeaseHolder(90_000, () => 0);
    const first = lease.acquire({ kind: 'heyAppu', name: 'Hey Appu' });
    const second = lease.acquire({ kind: 'heyAppu', name: 'Hey Appu' });
    if (first.ok) first.release();
    expect(lease.holder()?.kind).toBe('heyAppu');
    if (second.ok) second.release();
    lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' });
    lease.turnEnded('t2');
    expect(lease.holder()?.name).toBe('Ada');
    lease.turnEnded('t1');
    expect(lease.holder()).toBeUndefined();
  });
});
