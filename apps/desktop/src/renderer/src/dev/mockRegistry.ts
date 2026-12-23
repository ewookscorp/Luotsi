/** Dev-only: the ACP registry as it ships with the app, for the mock gateway's Settings › Agents › Add, read as on an Intel Mac (two agents have no build for one). */
import type { FoundProfile, ProviderAuth, RegistryAgent, RegistryUnavailableAgent } from '@appubot/protocol';
import { registryAvailability, registryPlatforms } from '@appubot/agent-runtime/registry/catalog';
import { REGISTRY_SNAPSHOT } from '@appubot/agent-runtime/registry/snapshot';

const TARGET = 'darwin-x86_64';

export const MOCK_REGISTRY: RegistryAgent[] = [];
export const MOCK_UNAVAILABLE: RegistryUnavailableAgent[] = [];
for (const e of REGISTRY_SNAPSHOT.entries) {
  const iconSvg = e.icon ? REGISTRY_SNAPSHOT.icons[e.icon] : undefined;
  const about = { id: e.id, name: e.name, version: e.version, description: e.description ?? '', ...(e.website ? { website: e.website } : {}), ...(e.repository ? { repository: e.repository } : {}), ...(iconSvg ? { iconSvg } : {}) };
  const how = registryAvailability(e, TARGET);
  if (!how.ok) {
    const platforms = registryPlatforms(e);
    MOCK_UNAVAILABLE.push({ ...about, reason: how.reason, ...(how.aliasOf ? { aliasOf: how.aliasOf } : {}), ...(platforms !== 'any' ? { platforms } : {}) });
    continue;
  }
  // goose is added, one version behind the registry
  MOCK_REGISTRY.push({ ...about, install: how.install.kind, ...(how.builtinId ? { builtinId: how.builtinId } : {}), ...(e.id === 'goose' ? { providerId: 'goose', installedVersion: '1.11.2' } : {}) });
}

/** Profile folders on a Mac that has them (`~/.claude-*`, `~/.codex-*`), added as agents when Agents opens, with the login each one's check finds */
export const MOCK_FOUND_PROFILES: (FoundProfile & { auth: ProviderAuth })[] = [
  { of: 'claude-code', name: 'sarthakfour', source: 'folder', home: '/Users/sarthak/.claude-sarthakfour', auth: { state: 'logged_in', account: 's***@gmail.com', plan: 'Max', checkedAt: 0 } },
  { of: 'claude-code', name: 'sarthakthree', source: 'folder', home: '/Users/sarthak/.claude-sarthakthree', auth: { state: 'logged_out', account: 's***@appgrowthkit.com', checkedAt: 0 } },
  { of: 'codex', name: 'work', source: 'folder', home: '/Users/sarthak/.codex-work', auth: { state: 'logged_in', account: 's***@appgrowthkit.com', plan: 'ChatGPT Plus', checkedAt: 0 } },
];
