/**
 * The web app's own analytics client (appu.bot/app; the desktop app's goes through main): chat-core's
 * `AnalyticsClient` with its ids in this browser's localStorage, app `web`. Always on and cookieless; a build without
 * a Client ID (`VITE_DATABUDDY_CLIENT_ID`, given to the release build only) sends nothing. The site's tracker on the
 * same origin keeps its visitor id in localStorage (`did`): the first use takes it as this browser's id, so a visit to
 * the site and the web app are one visitor. Signed in, events are the account's, and the site's tracker reads the
 * account kept here (`webAnalyticsKey('account')`) to count this browser's visits as that person's.
 */
import { AnalyticsClient, type AnalyticsEvent, type AnalyticsFeature, type AnalyticsKey, ANALYTICS_FEATURES, webAnalyticsKey } from '@appubot/chat-core/analytics';
import type { AnalyticsBridge } from '../../../preload/api';

const KEY = webAnalyticsKey;
/** the site tracker's visitor id */
const SITE_ID = 'did';
const WINDOW_EVENTS = new Set<string>(['bot_created', 'onboarding_completed', 'channel_connected', 'app_connected', 'checkout_started']);

const storage = {
  get: (k: AnalyticsKey) => { try { return localStorage.getItem(KEY(k)); } catch { return null; } },
  set: (k: AnalyticsKey, v: string) => { try { localStorage.setItem(KEY(k), v); } catch { /* no storage */ } },
  remove: (k: AnalyticsKey) => { try { localStorage.removeItem(KEY(k)); } catch { /* no storage */ } },
};

/** this browser's id from the site's visit, when it has none yet */
function seedFromSite(): void {
  try {
    const did = localStorage.getItem(SITE_ID);
    if (did && /^[\w-]{8,128}$/.test(did) && !storage.get('id')) storage.set('id', did);
  } catch { /* no storage */ }
}

export function webAnalytics(clientId: string | undefined = import.meta.env.VITE_DATABUDDY_CLIENT_ID): AnalyticsBridge {
  seedFromSite();
  let pending: Record<string, unknown> | null = null;
  const client = new AnalyticsClient({
    clientId: clientId || undefined,
    app: 'web',
    storage,
    // the last batch may go as the page closes
    fetch: (url, init) => fetch(url, { ...init, keepalive: true }),
  });
  client.start();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void client.flush(); });
  return {
    track: (event, props) => { if (WINDOW_EVENTS.has(event)) client.track(event as AnalyticsEvent, props as never); },
    featureUsed: (feature) => { if ((ANALYTICS_FEATURES as readonly string[]).includes(feature)) client.featureUsed(feature as AnalyticsFeature); },
    traits: (props) => {
      if (client.profileId) client.setTraits(props as never);
      else pending = props;
    },
    error: (e) => {
      const err = new Error(String(e.message ?? ''));
      if (e.name) err.name = e.name;
      err.stack = e.stack ?? '';
      client.captureException(err);
    },
    account: (a) => {
      if (!a) { client.signOut(); return; }
      client.identify(a.id, { group: a.group, ...(pending ? { traits: pending as never } : {}) });
      pending = null;
    },
  };
}
