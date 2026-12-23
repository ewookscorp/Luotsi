/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/** Where Luotsi lives outside the app: shared by Settings › About's links and onboarding. */
import { PROJECT_URL } from '@appubot/protocol';

/** the site's terms and privacy policy (setup's welcome links them) */
export const TERMS_URL = PROJECT_URL;
export const PRIVACY_URL = PROJECT_URL;

/** Luotsi's X account (the same as the website's). */
export const X_HANDLE = 'Luotsi';
export const X_URL = 'https://github.com/ewookscorp/Luotsi';

/** the phone apps themselves (the same links as the website's): drawn as codes by `PhoneAppCodes`. The App Store link names no country, so it opens each person's own store. */
export const IOS_APP_URL = 'https://github.com/ewookscorp/Luotsi';
export const ANDROID_APP_URL = 'https://github.com/ewookscorp/Luotsi';
/** the site's phone downloads: opened on a phone, it offers that phone's store (the account menu's code) */
export const PHONE_DOWNLOAD_URL = PROJECT_URL;

/** the maker's own X account (the site's `FOUNDER`) */
export const FOUNDER_X_HANDLE = 'Luotsi';
export const FOUNDER_X_URL = 'https://github.com/ewookscorp/Luotsi';

/** Luotsi's Telegram group for people using it ('' hides its row in Settings › About) */
export const TELEGRAM_GROUP_URL = '';
export const TELEGRAM_GROUP_HANDLE = '';
