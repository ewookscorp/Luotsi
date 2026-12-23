/**
 * What the window's analytics follow as they change: who is signed in and the account paying for them (only the web
 * build's client needs it; main reads this Mac's own), the pages whose use is looking at them, and the window's uncaught
 * errors.
 */
import type { AnalyticsFeature } from '@appubot/chat-core/analytics';
import { useCloud } from '../features/cloud/cloudAccount';
import { featureUsed, watchErrors } from './analytics';
import { native } from './native';
import { type MainPage, useStore } from './store';

/** the pages that are a feature of their own just by being looked at */
const PAGE_FEATURE: Partial<Record<MainPage, AnalyticsFeature>> = { dashboard: 'dashboard', library: 'library' };

export function watchAnalytics(): () => void {
  const offErrors = watchErrors();
  const offPages = useStore.subscribe((s, prev) => {
    const feature = s.mainPage && s.mainPage !== prev.mainPage ? PAGE_FEATURE[s.mainPage] : undefined;
    if (feature) featureUsed(feature);
  });
  const bridge = native().analytics;
  if (!bridge?.account) return () => { offErrors(); offPages(); };
  let account: string | null = null;
  const sync = () => {
    const view = useCloud.getState().view;
    const acct = view?.signedIn ? view.account : undefined;
    const group = view?.teams?.[0]?.team.id ?? acct?.id;
    const key = acct ? `${acct.id}|${group}` : '';
    if (key === account || (!acct && !view)) return;
    account = key;
    bridge.account?.(acct ? { id: acct.id, group: group! } : null);
  };
  sync();
  const offCloud = useCloud.subscribe(sync);
  return () => { offErrors(); offPages(); offCloud(); };
}
