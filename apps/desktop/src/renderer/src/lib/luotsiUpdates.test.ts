// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkUpdates, configureUpdates, day, remindLater, useUpdates, watchUpdates } from './luotsiUpdates';
const check = vi.hoisted(() => vi.fn());
vi.mock('./native', () => ({ native: () => ({ checkLuotsi: check }) }));
const offer = { version:'0.1.15', file:'Luotsi-Setup-0.1.15-x64.exe', preview:true };
beforeEach(() => {
  vi.useFakeTimers();
  check.mockReset().mockResolvedValue(offer);
  useUpdates.setState(useUpdates.getInitialState(), true);
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

it('checks after startup and daily, with later scoped to one version',async()=>{
  const stop = watchUpdates();
  await vi.advanceTimersByTimeAsync(15000);
  expect(useUpdates.getState().notify).toBe(true);
  remindLater();
  await checkUpdates(false);
  expect(useUpdates.getState().notify).toBe(false);
  await vi.advanceTimersByTimeAsync(day);
  expect(check).toHaveBeenCalledTimes(3);
  expect(useUpdates.getState().notify).toBe(true);
  remindLater();
  check.mockResolvedValue({...offer,version:'0.1.16'});
  await checkUpdates(false);
  expect(useUpdates.getState().notify).toBe(true);
  stop();
});
it('respects disabled checks but allows manual checks and reports offline errors',async()=>{
  configureUpdates({auto:false});
  const stop = watchUpdates();
  await vi.advanceTimersByTimeAsync(day+15000);
  expect(check).not.toHaveBeenCalled();
  await checkUpdates(true);
  expect(useUpdates.getState()).toMatchObject({offer,notify:false});
  check.mockRejectedValueOnce(Error('offline'));
  await checkUpdates(true);
  expect(useUpdates.getState().failed).toBe(true);
  stop();
});
it('discards obsolete results after a channel change and coalesces concurrent checks',async()=>{
  const pending = checkUpdates(false);
  await checkUpdates(false);
  expect(check).toHaveBeenCalledTimes(1);
  check.mockResolvedValue(null);
  configureUpdates({previews:false});
  await pending;
  expect(check).toHaveBeenLastCalledWith(false);
  expect(useUpdates.getState().offer).toBeNull();
});
