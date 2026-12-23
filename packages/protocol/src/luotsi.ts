/** Luotsi product identity. Cloud hosting and vendor commerce are outside this desktop build. */
export const PRODUCT_NAME = 'Luotsi';
export const PRODUCT_ID = 'fi.ewooks.luotsi';
export const PROJECT_URL = 'https://github.com/ewookscorp/Luotsi';
export const LOCAL_DESKTOP_ONLY = true;
export const MODEL_COST_NOTICE = 'You are responsible for any fees charged by your selected LLM provider. Use your own account or API key. Luotsi does not include an LLM subscription or API credits and does not pay for model usage.';
/** Retired upstream product services. Source attribution on GitHub remains available in Credits. */
export function isRetiredServiceUrl(value: string): boolean {
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    if (u.protocol === 'mailto:') return /@(?:[^@]+\.)?appubot\.com$/i.test(u.pathname);
    return ['appu.bot', 'appubot.com'].some((h) => host === h || host.endsWith('.' + h))
      || (host === 'x.com' && /^\/(appudotbot|sarthakguptadev)(?:\/|$)/i.test(u.pathname))
      || (host === 't.me' && /^\/appubotcom(?:\/|$)/i.test(u.pathname))
      || (host === 'apps.apple.com' && u.pathname.includes('id6829390070'))
      || (host === 'play.google.com' && u.searchParams.get('id') === 'com.appubot.app');
  } catch { return false; }
}
