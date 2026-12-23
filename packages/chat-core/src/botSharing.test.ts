import { describe, expect, it } from 'vitest';
import { canShare, hasTeam } from './botSharing';

const team = { cloud: { state: 'ok' as const, members: [{ id: 'acc_bo', email: 'bo@acme.test' }] } };

describe('Personal and Shared', () => {
  it('shows only on a computer with a team', () => {
    expect(hasTeam(null)).toBe(false);
    expect(hasTeam({ cloud: { state: 'ok' } })).toBe(false);
    expect(hasTeam({ cloud: { state: 'ok', logins: 'own' } })).toBe(true);
    expect(hasTeam(team)).toBe(true);
    expect(canShare({}, { cloud: { state: 'ok' } }, undefined, 'owner')).toBe(false);
  });

  it('on the bots of this device’s person', () => {
    expect(canShare({ memberId: 'acc_bo' }, team, 'acc_bo', 'full')).toBe(true);
    expect(canShare({ memberId: 'acc_bo' }, team, 'acc_cy', 'owner')).toBe(false);
    expect(canShare({ memberId: 'acc_bo' }, team, '', 'owner')).toBe(false);
    // the computer's own account's bots: its devices, and a team's admins
    expect(canShare({}, team, '', 'full')).toBe(true);
    expect(canShare({}, team, 'acc_bo', 'full')).toBe(false);
    expect(canShare({}, team, 'acc_ada', 'owner')).toBe(true);
  });
});
