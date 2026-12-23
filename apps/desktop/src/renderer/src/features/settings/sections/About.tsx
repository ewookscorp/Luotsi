import { luotsiText as copy } from '../../../lib/luotsiText';
/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { useState } from 'react';
import { PROJECT_URL } from '@appubot/protocol';
import { Logo, Button } from '../../../components/ui';
import { native } from '../../../lib/native';
import { useT } from '../../../lib/i18n';
import { useMacSystem } from '../../../lib/thisMac';
import { CreditsDialog } from '../CreditsDialog';
import { SettingsCard, SettingRow } from './shared';
export function AboutSection() {
  useT();
  const version = useMacSystem((s) => s.version, native().version);
  return <div className="space-y-6"><SettingsCard>
    <div className="flex items-center gap-4 p-5"><Logo size={48} /><div><h3 className="text-lg font-semibold">Luotsi</h3><p className="selectable text-note text-muted">{version}</p></div></div>
    <SettingRow title={copy("Independent desktop assistant", "Itsenäinen työpöytäavustaja")} description={copy("Your models and files, on your computer. Updates are installed manually from Luotsi releases.", "Omat mallit ja tiedostot omalla koneellasi. Luotsin päivitykset asennetaan käsin.")} />
    <SettingRow title={copy("Project", "Projekti")}><Button variant="outline" onClick={() => void native().openExternal(PROJECT_URL)}>GitHub</Button></SettingRow>
  </SettingsCard></div>;
}
export function AboutCredits() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return <div className="space-y-3 text-center text-note text-muted">
    <p>{copy("Luotsi is an independent derivative of AppuBot by Sarthak Gupta, licensed under Apache-2.0.", "Luotsi on itsenäinen jatkokehitysversio Sarthak Guptan AppuBotista. Alkuperäisen koodin lisenssi on Apache-2.0.")}</p>
    <div className="flex flex-wrap justify-center gap-3">
      <Button variant="ghost" onClick={() => void native().openExternal('https://github.com/sarthakguptadev/AppuBot')}>{copy("Original source", "Alkuperäinen lähdekoodi")}</Button>
      <Button variant="ghost" onClick={() => void native().openExternal(PROJECT_URL + '/blob/main/LICENSE')}>Apache-2.0</Button>
      <Button variant="ghost" onClick={() => void native().openExternal('https://rareui.com')}>Rare UI</Button>
      <Button variant="ghost" onClick={() => setOpen(true)}>{t('prefs.about.viewCredits')}</Button>
    </div><CreditsDialog open={open} onClose={() => setOpen(false)} />
  </div>;
}
