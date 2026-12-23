// Modified for Luotsi on 2026-12-22: feature a European synced-folder option; keep every existing template.
// Luotsi's bundled catalog. Descriptions/configuration only; nothing connects until the user adds it.
import type { ConnectorSave } from '@appubot/protocol';
export const GOOGLE_SETUP = 'https://developers.google.com/workspace/guides/configure-mcp-servers';
export const STARTER_CONNECTORS = [
  { id: 'nextcloud', name: 'Nextcloud (synced folder)', kind: 'folder', description: 'Read a folder synced by the Nextcloud desktop app. No direct Nextcloud account connection.', fi: 'Lue Nextcloudin työpöytäsovelluksen synkronoimaa kansiota. Ei suoraa Nextcloud-tiliyhteyttä.', requirement: 'Nextcloud desktop + Node.js + npx', source: 'https://docs.nextcloud.com/server/latest/user_manual/en/files/access_webdav.html' },
  { id: 'files', name: 'Files / Tiedostot', kind: 'folder', description: 'Read files in a folder you choose.', fi: 'Lue itse valitsemasi kansion tiedostoja.', requirement: 'Node.js + npx', source: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem' },
  { id: 'fetch', name: 'Web / Verkkosivut', kind: 'local', description: 'Read public web pages. Requires uv and uvx.', fi: 'Lue julkisia verkkosivuja. Tarvitsee uv- ja uvx-ohjelmat.', requirement: 'Python + uvx', source: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch' },
  { id: 'github', name: 'GitHub', kind: 'token', description: 'Read repositories and issues through GitHub’s official MCP server.', fi: 'Lue repoja ja issueita GitHubin virallisella MCP-palvelimella.', requirement: 'GitHub PAT', url: 'https://api.githubcopilot.com/mcp/readonly', source: 'https://github.com/github/github-mcp-server' },
  { id: 'gmail', name: 'Gmail', kind: 'google', description: 'Read email. Uses your Google OAuth client.', fi: 'Lue sähköpostia. Käyttää omaa Google OAuth -asiakastasi.', requirement: 'Google OAuth', url: 'https://gmailmcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/gmail.readonly'], source: GOOGLE_SETUP },
  { id: 'drive', name: 'Google Drive', kind: 'google', description: 'Find and read Drive files.', fi: 'Etsi ja lue Drive-tiedostoja.', requirement: 'Google OAuth', url: 'https://drivemcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/drive.readonly'], source: GOOGLE_SETUP },
  { id: 'calendar', name: 'Google Calendar', kind: 'google', description: 'Read calendars and events.', fi: 'Lue kalentereita ja tapahtumia.', requirement: 'Google OAuth', url: 'https://calendarmcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'], source: GOOGLE_SETUP },
  { id: 'docs', name: 'Google Docs', kind: 'google', description: 'Read Google documents.', fi: 'Lue Google-asiakirjoja.', requirement: 'Google OAuth', url: 'https://docsmcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/documents.readonly'], source: GOOGLE_SETUP },
  { id: 'sheets', name: 'Google Sheets', kind: 'google', description: 'Read Google spreadsheets.', fi: 'Lue Google-laskentataulukoita.', requirement: 'Google OAuth', url: 'https://sheetsmcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets.readonly'], source: GOOGLE_SETUP },
  { id: 'slides', name: 'Google Slides', kind: 'google', description: 'Read Google presentations.', fi: 'Lue Google-esityksiä.', requirement: 'Google OAuth', url: 'https://slidesmcp.googleapis.com/mcp/v1', scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/presentations.readonly'], source: GOOGLE_SETUP },
] as const;
export type StarterId = typeof STARTER_CONNECTORS[number]['id'];
export function starterConnector(id: StarterId, input: { folder?: string; token?: string; clientId?: string; clientSecret?: string }): ConnectorSave {
  const preset = STARTER_CONNECTORS.find(p => p.id === id);
  if (!preset) throw new Error('Unknown connector');
  // The user explicitly assigns bots after discovery in the existing connector view.
  const base = { name: preset.name.split(' / ')[0]!, bots: [] as string[] };
  if (preset.kind === 'folder') {
    const folder = input.folder?.trim() ?? '';
    if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(folder)) throw new Error('folder');
    return { ...base, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '--read-only', folder] };
  }
  if (preset.kind === 'local') return { ...base, transport: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] };
  if (preset.kind === 'token') {
    const token = input.token?.trim();
    if (!token || /[\r\n]/.test(token)) throw new Error('token');
    return { ...base, transport: 'http', url: preset.url, headers: [{ name: 'Authorization', value: `Bearer ${token}` }] };
  }
  if (!input.clientId?.trim()) throw new Error('clientId');
  return { ...base, transport: 'http', url: preset.url, oauthClient: { clientId: input.clientId.trim(), ...(input.clientSecret?.trim() ? { clientSecret: input.clientSecret.trim() } : {}), scopes: [...preset.scopes] } };
}
