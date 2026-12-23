/**
 * Personal and Shared bots on a team's cloud computer, as both apps offer them (the computer's memberAccess.ts decides
 * who reaches what): a bot is its maker's alone unless they share it with the team. The choice shows where the
 * computer has a team, on the bots that are this device's person's own.
 */
import type { Bot, SystemInfo } from '@appubot/protocol';

export type BotVisibility = 'personal' | 'shared';

/** the computer on screen has a team: the backend named its logins setting, or someone else's device is paired to it */
export function hasTeam(system: Pick<SystemInfo, 'cloud'> | null | undefined): boolean {
  const cloud = system?.cloud;
  return !!cloud && (!!cloud.logins || !!cloud.members?.length);
}

/**
 * Whether this device may make `bot` Personal or Shared: a team's computer, and the bot its person's own (`person`,
 * as the computer's snapshot named them; a bot of no member is the computer's own account's, which a team's admins,
 * `role` owner, change too).
 */
export function canShare(bot: Pick<Bot, 'memberId'>, system: Pick<SystemInfo, 'cloud'> | null | undefined, person: string | null | undefined, role: string | null | undefined): boolean {
  if (!hasTeam(system)) return false;
  return (bot.memberId ?? '') === (person ?? '') || (!bot.memberId && role === 'owner');
}
