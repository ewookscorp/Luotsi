/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { settingsPageOf, type SettingsSection } from '../../lib/store';
import { SHOW_COMPUTER_SETTINGS } from './nav';
import { useHeyAppuShown } from './sections/HeyAppu';
/** Cloud, commerce, remote pairing and the upstream app broker are absent from this release. */
export function useSettingsShown(): (id: SettingsSection) => boolean {
  const heyAppu = useHeyAppuShown();
  return (id) => {
    if (['account', 'billing', 'team', 'transfer', 'devices', 'apps', 'whats-new'].includes(id)) return false;
    if (settingsPageOf(id) === 'account') return false;
    if (id === 'computer' && !SHOW_COMPUTER_SETTINGS) return false;
    if (id === 'heyAppu') return heyAppu;
    return true;
  };
}
