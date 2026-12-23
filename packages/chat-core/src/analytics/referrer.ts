/**
 * Where a site visit came from (first touch): the referring site, the UTM tags and the first page, read on the
 * visit's first page and kept for that visit only (in memory or the tab's session storage, never a cookie). The
 * site links into checkout and sign-in carry it as `ref_*` params, checkout passes it to the payment provider beside
 * the account id, and the backend keeps it on the profile once (`first_ref_domain`…), so revenue reads by source.
 */
import { cleanValue } from './catalog';

export interface FirstTouch {
  ref_domain?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  landing_path?: string;
}

/** the visit's source from its first page's URL and `document.referrer`; a referrer on our own site counts as none */
export function firstTouch(pageUrl: string, referrer: string | undefined, ownHosts: readonly string[] = ['appu.bot', 'appubot.com']): FirstTouch {
  const out: FirstTouch = {};
  let url: URL;
  try { url = new URL(pageUrl); } catch { return out; }
  const path = cleanValue('path', url.pathname);
  if (typeof path === 'string') out.landing_path = path;
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
    const v = cleanValue('tag', url.searchParams.get(key)?.slice(0, 60) ?? undefined);
    if (typeof v === 'string') out[key] = v;
  }
  if (referrer) {
    try {
      const host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, '');
      const own = ownHosts.some((h) => host === h || host.endsWith(`.${h}`));
      const domain = cleanValue('domain', host);
      if (!own && typeof domain === 'string') out.ref_domain = domain;
    } catch { /* not a URL */ }
  }
  return out;
}

/** first touch as checkout metadata (string values, prefixed so they sit apart from `account_id`) */
export function firstTouchMetadata(touch: FirstTouch | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!touch) return out;
  for (const [k, v] of Object.entries(touch)) {
    const clean = cleanValue(k === 'ref_domain' ? 'domain' : k === 'landing_path' ? 'path' : 'tag', v);
    if (typeof clean === 'string') out[`ref_${k.replace(/^ref_/, '')}`] = clean;
  }
  return out;
}

/** first touch back from checkout metadata (the backend's side of `firstTouchMetadata`) */
export function firstTouchFromMetadata(meta: Record<string, unknown> | null | undefined): FirstTouch {
  const out: FirstTouch = {};
  if (!meta) return out;
  const pick = (key: string, kind: 'domain' | 'path' | 'tag') => {
    const v = cleanValue(kind, meta[key]);
    return typeof v === 'string' ? v : undefined;
  };
  const d = pick('ref_domain', 'domain'); if (d) out.ref_domain = d;
  const s = pick('ref_utm_source', 'tag'); if (s) out.utm_source = s;
  const m = pick('ref_utm_medium', 'tag'); if (m) out.utm_medium = m;
  const c = pick('ref_utm_campaign', 'tag'); if (c) out.utm_campaign = c;
  const l = pick('ref_landing_path', 'path'); if (l) out.landing_path = l;
  return out;
}

/** the site visit's Databuddy ids (its tracker's `getIds()`), carried into checkout so the payment joins that visit */
export interface VisitIds { anonymousId?: string; sessionId?: string }

const VISIT_ID = /^[\w-]{1,256}$/;

/** visit ids as checkout metadata (`db_anonymous_id`, `db_session_id`) or link params */
export function visitIdsMetadata(ids: VisitIds | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (ids?.anonymousId && VISIT_ID.test(ids.anonymousId)) out.db_anonymous_id = ids.anonymousId;
  if (ids?.sessionId && VISIT_ID.test(ids.sessionId)) out.db_session_id = ids.sessionId;
  return out;
}

/** visit ids back from checkout metadata or a link's params (the backend's side of `visitIdsMetadata`) */
export function visitIdsFromMetadata(meta: Record<string, unknown> | null | undefined): VisitIds {
  const out: VisitIds = {};
  const a = meta?.db_anonymous_id;
  const s = meta?.db_session_id;
  if (typeof a === 'string' && VISIT_ID.test(a)) out.anonymousId = a;
  if (typeof s === 'string' && VISIT_ID.test(s)) out.sessionId = s;
  return out;
}
