// The ACP registry's agents (agentclientprotocol.com/registry) for Settings › Agents: the ones that run on this
// computer, and the ones that can't, each with why. Settings › Agents › Add lists them with every other agent and model
// provider (`AddDialog`); an added one shows in the agents list with an Update button when the registry has a newer
// version.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ACP_REGISTRY, type RegistryAgent, type RegistryUnavailableAgent } from '@appubot/protocol';
import { call } from '../../lib/actions';
import { t } from '../../lib/i18n';
import { byId, setState, upsertBy } from '../../lib/store';

export interface Registry {
  agents: RegistryAgent[];
  unavailable: RegistryUnavailableAgent[];
  error?: string;
  loading: boolean;
  /** the registry entry an added agent came from, by provider id */
  byProvider: Map<string, RegistryAgent>;
  refresh: () => Promise<void>;
  /** add (or update) one; resolves once it is saved */
  add: (id: string) => Promise<void>;
  adding: ReadonlySet<string>;
}

/** The catalog, fetched when Settings › Agents opens (the computer caches it). */
export function useRegistry(): Registry {
  const [agents, setAgents] = useState<RegistryAgent[]>([]);
  const [unavailable, setUnavailable] = useState<RegistryUnavailableAgent[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    const res = await call('providers.registry', { refresh }, { errorTitle: t('agents.registry.loadFailed') });
    setLoading(false);
    if (!res) return;
    setAgents(res.agents);
    setUnavailable(res.unavailable ?? []);
    setError(res.error);
  }, []);
  useEffect(() => { if (ACP_REGISTRY) void load(false); }, [load]);

  const add = useCallback(async (id: string) => {
    const agent = agents.find((a) => a.id === id);
    setAdding((s) => new Set(s).add(id));
    const updating = !!agent?.providerId;
    const res = await call('providers.addFromRegistry', { id }, {
      errorTitle: updating ? t('agents.registry.updateFailed', { name: agent?.name ?? id }) : t('agents.profile.addFailed', { name: agent?.name ?? id }),
      success: agent ? (updating ? t('agents.registry.updated', { name: agent.name, version: agent.version }) : t('agents.custom.added', { name: agent.name })) : undefined,
    });
    setAdding((s) => { const n = new Set(s); n.delete(id); return n; });
    if (!res) return;
    setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
    setAgents((list) => list.map((a) => (a.id === id ? { ...a, providerId: res.id, installedVersion: a.version } : a)));
  }, [agents]);

  const byProvider = useMemo(() => new Map(agents.filter((a) => a.providerId).map((a) => [a.providerId!, a])), [agents]);
  return { agents, unavailable, error, loading, byProvider, refresh: () => load(true), add, adding };
}
