/**
 * What an `open` line may open. A plain name (an app, a folder, a path) is resolved by the helper. A link must be http,
 * https or a mailto draft to one address with only a subject and a body; every other scheme (file, javascript, data,
 * app and system schemes) is refused, and a malformed link is rejected. No network, DNS or app lookup here.
 */

export type LinkProblem = 'scheme' | 'invalid' | 'long';

/** The reasons as the model and the person read them. */
export const LINK_REASONS: Readonly<Record<LinkProblem, string>> = {
  scheme: 'Only web links (http, https) and email drafts (mailto) can be opened',
  invalid: 'That link is malformed: check the address and write spaces as %20',
  long: 'That address is too long to open',
};

const OPEN_CHARS = 200;
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const ALLOWED = new Set(['http', 'https', 'mailto']);
const LABEL = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^\[[0-9a-f:.]{2,45}\]$/i;
const LOCAL_SUFFIX = /\.(?:app|exe|txt|md|pdf|docx?|xlsx?|pptx?|csv|json|png|jpe?g|zip|dmg|pkg)$/i;
const BUNDLE_PREFIX = /^(?:com|org|net|io|dev|app)\./i;
/** Control and format characters (a right-to-left override can disguise a file name) and line breaks. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * The scheme a target starts with, or undefined for a name or a path. `C:\\Users` and `C:/Users` are Windows paths,
 * not a scheme called "c".
 */
export function schemeOf(target: string): string | undefined {
  const m = SCHEME.exec(target.trim());
  if (!m) return undefined;
  const scheme = m[1]!.toLowerCase();
  if (scheme.length === 1 && /^[a-z]:[\\/]/i.test(target.trim())) return undefined;
  return scheme;
}

function decodes(text: string): string | undefined {
  try { return decodeURIComponent(text); } catch { return undefined; }
}

function hostOk(authority: string): boolean {
  if (!authority || authority.includes('@') || authority.includes('%')) return false;
  let host = authority;
  let port: string | undefined;
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) return false;
    host = authority.slice(0, end + 1);
    const rest = authority.slice(end + 1);
    if (rest) { if (!rest.startsWith(':')) return false; port = rest.slice(1); }
  } else {
    const at = authority.lastIndexOf(':');
    if (at >= 0) { host = authority.slice(0, at); port = authority.slice(at + 1); }
  }
  if (port !== undefined && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535)) return false;
  const h = host.toLowerCase();
  return h === 'localhost' || LABEL.test(h) || IPV4.test(h) || IPV6.test(h);
}

/** Why `target` can't be opened, or undefined when it can (a name, a path, or a good link). */
export function linkProblem(target: string): LinkProblem | undefined {
  const s = target.trim();
  if (s.length > OPEN_CHARS) return 'long';
  const scheme = schemeOf(s);
  if (scheme === undefined) return undefined;
  if (!ALLOWED.has(scheme)) return 'scheme';
  if (/[\s\\"<>]/.test(s) || /%(?![0-9a-f]{2})/i.test(s)) return 'invalid';
  const decoded = decodes(s);
  if (decoded === undefined || UNPRINTABLE.test(decoded)) return 'invalid';
  const rest = s.slice(scheme.length + 1);
  if (scheme === 'mailto') {
    if (rest.startsWith('/') || rest.includes('#')) return 'invalid';
    const q = rest.indexOf('?');
    const address = q < 0 ? rest : rest.slice(0, q);
    if (!/^[^@/:,;?&%]+@[A-Za-z0-9.-]+$/.test(address) || !LABEL.test(address.slice(address.indexOf('@') + 1))) return 'invalid';
    if (q >= 0) {
      const query = rest.slice(q + 1);
      if (!query) return 'invalid';
      for (const field of query.split('&')) {
        const eq = field.indexOf('=');
        if (eq < 0 || !['subject', 'body'].includes(field.slice(0, eq).toLowerCase())) return 'invalid';
      }
    }
    return undefined;
  }
  if (!rest.startsWith('//')) return 'invalid';
  const after = rest.slice(2);
  const end = after.search(/[/?#]/);
  return hostOk(end < 0 ? after : after.slice(0, end)) ? undefined : 'invalid';
}

/** The reason in words, or undefined when `target` can be opened. */
export function linkError(target: string): string | undefined {
  const problem = linkProblem(target);
  return problem ? LINK_REASONS[problem] : undefined;
}

/**
 * A request's `open <x>` as a link: a bare domain becomes https (`example.com/a` → `https://example.com/a`), a
 * target with a scheme stays as written (so a refused scheme is refused at once, never planned). App names, bundle ids
 * (`com.apple.Safari`) and file names (`Notes.app`, `README.md`) are no link: undefined.
 */
export function instantLink(name: string): string | undefined {
  const s = name.trim();
  if (!s || /\s/.test(s)) return undefined;
  const host = s.split(/[/?#]/, 1)[0]!;
  const colon = host.indexOf(':');
  const domain = colon < 0 ? host : host.slice(0, colon);
  const port = colon < 0 ? '' : host.slice(colon + 1);
  const local = (BUNDLE_PREFIX.test(domain) && domain.split('.').length >= 3) || LOCAL_SUFFIX.test(domain);
  const portOk = port === '' || /^\d{1,5}$/.test(port);
  if (portOk && (domain.toLowerCase() === 'localhost' || IPV4.test(domain))) return `http://${s}`;
  if (!local && LABEL.test(domain) && portOk) return `https://${s}`;
  if (schemeOf(s) !== undefined) return s;
  return undefined;
}
