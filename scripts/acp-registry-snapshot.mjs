#!/usr/bin/env node
// Writes packages/agent-runtime/src/registry/snapshot.ts: the ACP registry and its icons as they are now, the list
// AppuBot shows when it has never reached the registry (no network at first start, the CDN down). The live registry
// replaces it as soon as it is read. Run: node scripts/acp-registry-snapshot.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_ = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'agent-runtime', 'src', 'registry', 'snapshot.ts');
const KEEP = ['id', 'name', 'version', 'description', 'website', 'repository', 'icon', 'distribution'];

const res = await fetch(URL_);
if (!res.ok) throw new Error(`registry: ${res.status}`);
const body = await res.json();
const entries = body.agents.map((a) => Object.fromEntries(KEEP.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])));
const icons = {};
await Promise.all(entries.map(async (e) => {
  if (!e.icon?.startsWith('https://')) return;
  const r = await fetch(e.icon);
  const svg = r.ok ? (await r.text()).trim() : '';
  if (svg.length <= 16 * 1024 && /^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg) && /<\/svg>$/i.test(svg)) icons[e.icon] = svg;
}));
const text = `// Written by scripts/acp-registry-snapshot.mjs from ${URL_} on ${new Date().toISOString().slice(0, 10)} (${entries.length} agents). Don't edit by hand.
import type { RegistrySnapshot } from './catalog';

export const REGISTRY_SNAPSHOT: RegistrySnapshot = ${JSON.stringify({ fetchedAt: 0, entries, icons }, null, 2)};
`;
writeFileSync(OUT, text);
console.log(`${entries.length} agents, ${Object.keys(icons).length} icons → ${OUT}`);
