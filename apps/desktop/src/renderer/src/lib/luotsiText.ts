// Luotsi interface copy, 2026-12-21. Keep independent product copy available in Finnish and English.
import { getLocale } from '@appubot/chat-core';
import { MODEL_COST_NOTICE } from '@appubot/protocol';
export const luotsiText = (english: string, finnish: string): string => getLocale() === 'fi' ? finnish : english;
export const modelCostNotice = (): string => luotsiText(MODEL_COST_NOTICE,
  'Vastaat itse valitsemasi LLM-palvelun maksuista. Käytä omaa tiliäsi tai API-avaintasi. Luotsi ei sisällä mallipalvelutilausta tai API-krediittejä eikä maksa mallien käyttöä.');
