import { describe, expect, it } from 'vitest';
import { isRetiredServiceUrl, PRODUCT_ID, PRODUCT_NAME } from './luotsi';

describe('Luotsi desktop identity and retired services', () => {
  it('uses its own OS identity', () => {
    expect(PRODUCT_NAME).toBe('Luotsi');
    expect(PRODUCT_ID).toBe('fi.ewooks.luotsi');
  });
  it.each([
    'https://appu.bot/pricing', 'https://appu.bot/app/v1/catalog',
    'https://account.appubot.com/v1/checkout', 'wss://connect.appu.bot/relay',
    'https://connect.appubot.com/push', 'mailto:sarthak@appubot.com',
    'https://x.com/appudotbot', 'https://t.me/appubotcom',
    'https://apps.apple.com/app/id6829390070',
    'https://play.google.com/store/apps/details?id=com.appubot.app',
  ])('retires %s', (url) => expect(isRetiredServiceUrl(url)).toBe(true));
  it.each([
    'https://api.mistral.ai/v1/models', 'https://api.openai.com/v1/responses',
    'https://api.anthropic.com/v1/messages', 'https://generativelanguage.googleapis.com/v1beta/models',
    'http://127.0.0.1:11434/v1/models', 'https://my-model.example/v1/chat/completions',
    'https://github.com/ewookscorp/Luotsi', 'https://github.com/sarthakguptadev/AppuBot',
    'https://rareui.com',
  ])('keeps model connections and source attribution available: %s', (url) => expect(isRetiredServiceUrl(url)).toBe(false));
});
