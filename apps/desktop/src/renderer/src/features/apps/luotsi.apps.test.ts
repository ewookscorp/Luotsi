// @vitest-environment happy-dom
// Luotsi regression: startup/read paths must not contact the removed hosted Apps broker.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppToolkit } from '@appubot/protocol';
const h = vi.hoisted(() => ({ rpc: vi.fn(), call: vi.fn() }));
vi.mock('../../lib/gateway', async (original) => ({ ...await original<typeof import('../../lib/gateway')>(), rpc: h.rpc }));
vi.mock('../../lib/actions', async (original) => ({ ...await original<typeof import('../../lib/actions')>(), call: h.call }));
import { loadAppsStatus, loadConnections, signIn, startConnect, useAppsUi } from './appsData';
import { getState, setState, ui } from '../../lib/store';

beforeEach(() => {
  vi.clearAllMocks();
  setState({ apps: null });
  useAppsUi.setState({ connections: null, connectionsError: 'old error', starting: {}, afterSignIn: null });
});
describe('retired broker compatibility boundary', () => {
  it('answers repeated legacy status/connection reads locally without RPC or an error toast', async () => {
    await loadAppsStatus(); await loadConnections();
    await loadAppsStatus(); await loadConnections();
    expect(h.call).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(getState().apps).toEqual({ configured: false, signingIn: false, pending: [], direct: false });
    expect(useAppsUi.getState().connections).toEqual([]);
    expect(useAppsUi.getState().connectionsError).toBeUndefined();
  });
  it('takes an old sign-in or connect action to Luotsi connector settings without starting a vendor flow', async () => {
    const open = vi.spyOn(ui, 'openSettings');
    try {
      await signIn();
      expect(await startConnect({ slug: 'gmail', name: 'Gmail' } as AppToolkit)).toBe(false);
      expect(open).toHaveBeenNthCalledWith(1, 'connections');
      expect(open).toHaveBeenNthCalledWith(2, 'connections');
      expect(h.call).not.toHaveBeenCalled();
      expect(h.rpc).not.toHaveBeenCalled();
      expect(useAppsUi.getState().afterSignIn).toBeNull();
    } finally { open.mockRestore(); }
  });
});
