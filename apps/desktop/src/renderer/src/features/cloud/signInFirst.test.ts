import { describe, expect, it } from 'vitest';
import type { CloudAccountView, CloudCatalog } from '@appubot/protocol';
import { gateState } from './signInFirst';

const catalog = (requireSignIn?: boolean): CloudCatalog => ({ plans: [], asOf: 0, ...(requireSignIn === undefined ? {} : { requireSignIn }) });
const out = (c?: CloudCatalog): CloudAccountView => ({ signedIn: false, paired: false, ...(c ? { catalog: c } : {}) });
const base = { asks: true, supported: true, view: null, remembered: false, onboarded: true, waited: false };

describe('the sign-in gate', () => {
  it('asks a signed-out person to sign in only while the catalog says so', () => {
    expect(gateState({ ...base, view: out(catalog(true)) })).toBe('sign-in');
    expect(gateState({ ...base, view: out(catalog(false)) })).toBe('open');
    // a backend from before: no field, as before
    expect(gateState({ ...base, view: out(catalog()) })).toBe('open');
    // a remembered "required" doesn't outlive a catalog that says otherwise
    expect(gateState({ ...base, remembered: true, view: out(catalog()) })).toBe('open');
  });

  it('never stands in front of someone signed in', () => {
    expect(gateState({ ...base, remembered: true, view: { signedIn: true, paired: false, catalog: catalog(true) } })).toBe('open');
  });

  it('without a catalog (offline), goes by the last one seen', () => {
    expect(gateState({ ...base, view: out(), remembered: true })).toBe('sign-in');
    expect(gateState({ ...base, view: out(), remembered: false })).toBe('open');
  });

  it('waits on the splash for the first answer on a new install or a remembered "required", and not past GATE_WAIT_MS', () => {
    expect(gateState({ ...base, onboarded: false })).toBe('wait');
    expect(gateState({ ...base, remembered: true })).toBe('wait');
    expect(gateState({ ...base })).toBe('open');
    expect(gateState({ ...base, onboarded: false, waited: true })).toBe('open');
  });

  it('is off in a build that doesn’t ask, and on a core with no cloud account', () => {
    expect(gateState({ ...base, asks: false, view: out(catalog(true)) })).toBe('open');
    expect(gateState({ ...base, supported: false, onboarded: false })).toBe('open');
  });
});
