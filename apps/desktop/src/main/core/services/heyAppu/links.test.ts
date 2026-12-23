import { describe, expect, it } from 'vitest';
import { instantLink, linkError, linkProblem, schemeOf } from './links';

/** Every scheme but http, https and mailto: files, scripts, data, remote shares, calls and app schemes. */
const REFUSED = [
  'file:///Applications/Calculator.app', 'FILE:///etc/passwd', 'javascript:alert(1)', 'JavaScript:alert(document.cookie)', 'data:text/html,<b>x</b>',
  'data:application/x-sh;base64,ZWNobyBoaQ==', 'vbscript:msgbox(1)', 'ftp://example.org/file', 'ssh://user@example.org', 'smb://server/share',
  'afp://server/share', 'vnc://example.org', 'tel:+15555550100', 'facetime:someone@example.org', 'x-apple.systempreferences:com.apple.preference.security',
  'itms-apps://apps.apple.com/app/id1', 'vscode://file/tmp/run.sh', 'slack://open', 'zoommtg://zoom.us/join', 'shortcuts://run-shortcut?name=Anything',
  'applescript://com.apple.scripteditor?action=new', 'terminal:ls', 'custom-app:run', 'ms-settings:privacy', 'search-ms:query=x', 'appubot://run',
];

const MALFORMED = [
  'https:///missing', 'http://user@example.org', 'https://user:secret@example.org', 'https://example.org:99999', 'https://example.org:0', 'https://example.org:',
  'https://example.org/%00', 'https://example.org/%zz', 'https://example.org/a b', 'https://example.org\\@evil.example', 'https://example.org/%0Aheader',
  'https://example.org/%E2%80%AEfdp.exe', 'https:example.org', 'http://exa mple.org', 'https://<x>.org', 'https://"x".org', 'https://under_score.example',
  'mailto://other@example.org', 'mailto:a@example.org?attach=/etc/passwd', 'mailto:a@example.org?cc=b@example.org', 'mailto:a@example.org?bcc=b@example.org',
  'mailto:a@example.org?subject=x%0D%0ABcc:b@example.org', 'mailto:a@example.org,b@example.org', 'mailto:a@example.org;b@example.org', 'mailto:a@example.org#fragment',
  'mailto:missing', 'mailto:a@b', 'mailto:a@example.org?subject', 'mailto:a@example.org?',
];

const GOOD = [
  'https://example.org', 'http://example.org/path?q=1', 'HTTPS://Example.org/a#top', 'https://example.org:8443/a', 'http://localhost:3000/x', 'http://127.0.0.1:8080',
  'https://[::1]:8443/', 'https://sub.domain.example.co.in/a/b?c=d&e=f', 'mailto:a@example.org', 'mailto:a.b+c@example.org?subject=Hello%20there&body=See%20you%20at%205',
];

describe('links', () => {
  it.each(REFUSED)('refuses %s', (link) => {
    expect(linkProblem(link)).toBe('scheme');
    expect(linkError(link)).toMatch(/Only web links/);
  });
  it.each(MALFORMED)('rejects %s', (link) => expect(linkProblem(link)).toBe('invalid'));
  it.each(GOOD)('opens %s', (link) => expect(linkProblem(link)).toBeUndefined());

  it('leaves names and paths to the helper', () => {
    for (const name of ['Safari', 'System Settings', 'Downloads', '~/Projects', '/tmp/example.org', 'C:\\Users\\me', 'C:/Users/me', 'com.apple.Safari', 'Notes.app']) {
      expect(schemeOf(name), name).toBeUndefined();
      expect(linkProblem(name), name).toBeUndefined();
    }
  });

  it('refuses an address that is too long', () => expect(linkProblem(`https://example.org/${'a'.repeat(200)}`)).toBe('long'));

  it('turns a bare domain into a link, and keeps names as names', () => {
    expect(instantLink('example.com')).toBe('https://example.com');
    expect(instantLink('github.com/trending')).toBe('https://github.com/trending');
    expect(instantLink('example.org:8443/path')).toBe('https://example.org:8443/path');
    expect(instantLink('localhost:3000')).toBe('http://localhost:3000');
    expect(instantLink('HTTPS://example.org')).toBe('HTTPS://example.org');
    expect(instantLink('javascript:alert(1)')).toBe('javascript:alert(1)');
    for (const name of ['Safari', 'Safari.app', 'com.apple.Safari', 'README.md', 'Downloads', '~/example.com', '/tmp/example.org', 'two words.com']) expect(instantLink(name), name).toBeUndefined();
  });
});
