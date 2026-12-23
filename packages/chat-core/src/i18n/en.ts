/**
 * The interface's English, the source every other language is a translation of. The strings live in areas
 * (`areas/<area>/en.ts`, each with its 19 translations beside it) so each part of the apps can be worked on on its
 * own; this joins them. `{name}` is a parameter; a key ending in `_one`/`_other` is a plural form picked by `tn()`
 * with `Intl.PluralRules`. `{machine}` is the kind of computer in words ("Mac", "PC", "computer"), `{thisMachine}`
 * "this Mac" and so on, both already in the current language (`machine.*`). A key lives in one area only.
 */
import { en as core } from './areas/core/en';
import { en as shared } from './areas/shared/en';
import { en as prefs } from './areas/prefs/en';
import { en as cloud } from './areas/cloud/en';
import { en as chat } from './areas/chat/en';
import { en as shell } from './areas/shell/en';
import { en as main } from './areas/main/en';
import { en as heyAppu } from './areas/heyAppu/en';

/** each area's English, by area (for the check that every language has every key) */
export const EN_AREAS = { core, shared, prefs, cloud, chat, shell, main, heyAppu } as const;

export const en = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main, ...heyAppu } as const;

export type MessageKey = keyof typeof en;
