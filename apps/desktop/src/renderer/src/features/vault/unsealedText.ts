/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * What a page says about an Luotsi computer whose Vault isn't encrypted (cloud-gateway `secretBox.ts`: it has no key
 * of its own yet). "Update it" is only said while an update is there to take (`CloudComputer.fix.upToDate` false):
 * until 2026-11-15 no computer could make a key on its host whatever its version, and the pages told people on the
 * newest one to update all the same.
 */
import { t } from '../../lib/i18n';

export type UnsealedPlace = 'carry' | 'page';

export function unsealedVaultText(cap: string, upToDate: boolean | undefined, place: UnsealedPlace): string {
  const lead = place === 'carry' ? t('vault.unsealed.carry', { computer: cap }) : t('vault.unsealed.page', { computer: cap });
  if (upToDate === false) return `${lead} ${place === 'carry' ? t('vault.unsealed.updateFirst') : t('vault.unsealed.updateToEncrypt')}`;
  return `${lead} ${t('vault.unsealed.notOut')}`;
}
