/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import type { ReleaseNotes } from './whatsNew';
export const RELEASES: readonly ReleaseNotes[] = [{
  version: '0.1.5', headline: 'Luotsi: your computer, your models', features: [{
    id: 'local-desktop', icon: 'computer', title: 'Independent desktop assistant',
    summary: 'A new identity and a local setup without vendor accounts or cloud plans.',
    description: 'Luotsi runs on your computer with the model providers you choose. This development version removes upstream cloud, billing and promotional screens. Provider usage is handled by your own model accounts.'
  }]
}];
