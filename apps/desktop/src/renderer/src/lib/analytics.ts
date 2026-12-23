/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Usage analytics from the window (chat-core `analytics`, the catalog every Luotsi app shares): what the person does
 * here (bots made, onboarding, channels and apps connected, checkouts) and the features they use, once a day each. In
 * the desktop app main sends them (`native().analytics`, this app's own whichever computer is on screen); in the web
 * build its own client does. Only catalog events and properties leave, never message text, names, files or paths.
 */
import type { AnalyticsEvent, AnalyticsFeature, EventProps, ProfileTraits } from '@appubot/chat-core/analytics';
import { native } from './native';

/** the events the window sends; the computer counts the rest itself */
export type WindowEvent = Extract<AnalyticsEvent, 'bot_created' | 'onboarding_completed' | 'channel_connected' | 'app_connected' | 'checkout_started'>;

/** one catalog event */
export function track<E extends WindowEvent>(event: E, props?: EventProps<E>): void {
  try { native().analytics?.track(event, props as Record<string, unknown> | undefined); } catch { /* never in the way */ }
}

const usedOn = new Map<AnalyticsFeature, string>();
/** a feature used: `feature_used`, sent once a day */
export function featureUsed(feature: AnalyticsFeature): void {
  const day = new Date().toISOString().slice(0, 10);
  if (usedOn.get(feature) === day) return;
  usedOn.set(feature, day);
  try { native().analytics?.featureUsed(feature); } catch { /* never in the way */ }
}

/** profile traits (the onboarding's "Where did you hear about Luotsi?") */
export function setTraits(traits: ProfileTraits): void {
  try { native().analytics?.traits(traits as Record<string, unknown>); } catch { /* never in the way */ }
}

/** an error the window caught; scrubbed before it leaves */
export function reportError(e: unknown): void {
  const err = e instanceof Error ? e : new Error(typeof e === 'string' ? e : 'Non-error thrown');
  try { native().analytics?.error({ name: err.name, message: err.message, stack: err.stack ?? '' }); } catch { /* never in the way */ }
}

/** the window's uncaught errors and rejections, from now on */
export function watchErrors(): () => void {
  const onError = (e: ErrorEvent) => reportError(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); };
}
