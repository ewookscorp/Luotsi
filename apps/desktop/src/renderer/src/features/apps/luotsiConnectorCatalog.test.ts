// Modified for Luotsi on 2026-12-22: verify the featured Nextcloud path preserves the existing connectors.
import { describe, expect, it } from 'vitest';
import { ConnectorSaveSchema } from '@appubot/protocol';
import { STARTER_CONNECTORS, starterConnector } from './luotsiConnectorCatalog';
describe('Luotsi direct connector setup', () => {
  it('reads a Nextcloud sync folder locally and retains every existing template', () => {
    const folder = String.raw`C:\Users\Test Person\Nextcloud`;
    const c = starterConnector('nextcloud', { folder });
    expect(c.transport).toBe('stdio');
    expect(c.args).toEqual(['-y', '@modelcontextprotocol/server-filesystem', '--read-only', folder]);
    expect(STARTER_CONNECTORS.map(p => p.id)).toEqual(expect.arrayContaining(['files', 'fetch', 'github', 'gmail', 'drive', 'calendar', 'docs', 'sheets', 'slides']));
  });
  it('requires an explicit absolute folder and passes paths with spaces as one argument', () => {
    expect(() => starterConnector('files', {})).toThrow('folder');
    expect(() => starterConnector('files', { folder: 'relative/path' })).toThrow('folder');
    const c = starterConnector('files', { folder: String.raw`C:\Users\Test Person\Documents` });
    expect(c.args).toEqual(['-y', '@modelcontextprotocol/server-filesystem', '--read-only', String.raw`C:\Users\Test Person\Documents`]);
    expect(c.bots).toEqual([]);
  });
  it('requires a personal token for GitHub and selects its official read-only endpoint', () => {
    expect(() => starterConnector('github', {})).toThrow('token');
    expect(() => starterConnector('github', { token: 'bad\nheader' })).toThrow('token');
    const c = starterConnector('github', { token: ' own-test-token ' });
    expect(c.url).toBe('https://api.githubcopilot.com/mcp/readonly');
    expect(c.headers).toEqual([{ name: 'Authorization', value: 'Bearer own-test-token' }]);
  });
  it('uses the user’s OAuth client and read scopes for every Google template', () => {
    for (const p of STARTER_CONNECTORS.filter(p => p.kind === 'google')) {
      expect(() => starterConnector(p.id, {})).toThrow('clientId');
      const c = starterConnector(p.id, { clientId: 'own-client', clientSecret: 'test-secret' });
      expect(ConnectorSaveSchema.safeParse(c).success).toBe(true);
      expect(c.url).toMatch(/^https:\/\/[a-z]+mcp\.googleapis\.com\/mcp\/v1$/);
      expect(c.oauthClient?.scopes?.every(s => s.endsWith('.readonly'))).toBe(true);
      expect(c.bots).toEqual([]);
    }
  });
  it('does not enable private-network fetching in the web template', () => {
    expect(starterConnector('fetch', {}).args).toEqual(['mcp-server-fetch']);
  });
});
