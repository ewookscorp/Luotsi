/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Dev-only: Settings › Storage in the browser preview: the summary, and what each part holds to pick and delete there
 * (files in Appu's and Ledger's chats, two weeks of logs, three voice models with two in use, Codex that Ledger runs on
 * and an added agent). Deleting takes entries out and shrinks the summary to match. `?storage=empty` holds nothing.
 */
import type { StorageEntry, StoragePartId, StorageSummary } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import { DAY, HOUR, IDS, T0 } from './mockIds';

type StorageHandlers = Pick<Handlers, 'storage.summary' | 'storage.clean' | 'storage.list' | 'storage.remove'>;

const PATHS: Record<StoragePartId, string> = {
  files: '/Users/you/Library/Application Support/Luotsi/files',
  logs: '/Users/you/Library/Logs/Luotsi',
  voice: '/Users/you/Library/Application Support/Luotsi/voice-models',
  agents: '/Users/you/Library/Application Support/Luotsi/agents',
};

const FILES: [string, number, string, string, number][] = [
  ['Invoice-INV-2041.pdf', 182_000, IDS.ledger, 'Invoices for December', 2 * HOUR],
  ['goa-itinerary.pdf', 1_240_000, IDS.appu, 'Goa trip', 5 * HOUR],
  ['beach-sunset.jpg', 4_820_000, IDS.appu, 'Goa trip', 9 * HOUR],
  ['Q4-expenses.xlsx', 96_000, IDS.ledger, 'Invoices for December', DAY],
  ['voice-2026-12-16T09-14-02.ogg', 61_000, IDS.appu, 'Morning digest', DAY + 3 * HOUR],
  ['desktop-cleanup.png', 2_310_000, IDS.appu, 'Desktop clean-up', 2 * DAY],
  ['team-offsite-deck.pdf', 18_700_000, IDS.appu, 'Offsite plan', 3 * DAY],
  ['receipt-uber-1203.jpg', 640_000, IDS.ledger, 'Expenses', 4 * DAY],
  ['sales-report.html', 220_000, IDS.appu, 'Sales numbers', 5 * DAY],
  ['product-demo.mov', 142_000_000, IDS.appu, 'Launch video', 6 * DAY],
  ['contract-signed.pdf', 3_100_000, IDS.ledger, 'Vendor contract', 8 * DAY],
  ['whiteboard.jpg', 3_900_000, IDS.appu, 'Planning', 9 * DAY],
  ['podcast-intro.mp3', 9_400_000, IDS.appu, 'Podcast', 11 * DAY],
  ['tax-summary-2026.pdf', 410_000, IDS.ledger, 'Taxes', 13 * DAY],
];

function seed(empty: boolean): Record<StoragePartId, StorageEntry[]> {
  if (empty) return { files: [], logs: [], voice: [], agents: [] };
  const day = (n: number) => new Date(T0 - n * DAY).toISOString().slice(0, 10);
  return {
    files: FILES.map(([name, bytes, botId, chat, age], i) => ({ id: `file_mock_${i}`, name, bytes, at: T0 - age, threadId: `th_mock_${i}`, botId, chat })),
    logs: Array.from({ length: 14 }, (_, i) => ({ id: `appubot-${day(i)}.log`, name: `appubot-${day(i)}.log`, bytes: [2_400_000, 880_000, 640_000, 1_120_000][i % 4]!, at: T0 - i * DAY })),
    voice: [
      { id: 'whisper-turbo', name: 'Whisper large-v3 turbo', bytes: 1_036_613_791 },
      { id: 'parakeet-unified-en', name: 'Parakeet Unified English', bytes: 663_043_117, inUse: true },
      { id: 'supertonic-3', name: 'Supertonic 3', bytes: 145_296_838, inUse: true },
    ],
    agents: [
      { id: 'codex', name: 'Codex', bytes: 168_000_000, at: T0 - 6 * DAY, inUse: true, bots: ['Ledger'] },
      { id: 'kimi-cli', name: 'Kimi CLI', bytes: 46_000_000, at: T0 - 20 * DAY },
    ],
  };
}

export function createStorageHandlers(): StorageHandlers {
  const empty = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('storage') === 'empty';
  const parts = seed(empty);
  const summary = (): StorageSummary => ({
    items: (['files', 'logs', 'voice', 'agents'] as const).map((id) => ({
      id, bytes: parts[id].reduce((n, e) => n + e.bytes, 0), path: PATHS[id], ...(id === 'files' || id === 'logs' ? { count: parts[id].length } : {}),
    })),
  });
  return {
    'storage.summary': () => summary(),
    'storage.clean': () => ({ ...summary(), cleanedAt: Date.now(), freedBytes: 0 }),
    'storage.list': (p) => ({ entries: parts[p.part].map((e) => ({ ...e })) }),
    'storage.remove': async (p) => {
      await new Promise((r) => setTimeout(r, 400));
      const ids = new Set(p.ids);
      const removed = parts[p.part].filter((e) => ids.has(e.id)).map((e) => e.id);
      parts[p.part] = parts[p.part].filter((e) => !ids.has(e.id));
      return { removed, failed: p.ids.filter((id) => !removed.includes(id)), summary: summary() };
    },
  };
}
