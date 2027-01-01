import { useEffect } from 'react';
import { PROJECT_URL } from '@appubot/protocol';
import { Button } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { luotsiText as copy } from '../../lib/luotsiText';
import { native } from '../../lib/native';
import { checkUpdates, configureUpdates, remindLater, useUpdates, watchUpdates } from '../../lib/luotsiUpdates';
import { SettingsCard, SettingRow } from './sections/shared';

function ReleaseActions({ banner = false }: { banner?: boolean }) {
  const offer = useUpdates(s => s.offer);
  if (!offer || offer.pending) return null;
  const { version, file, preview } = offer;
  const open = async (path: string) => {
    await native().openExternal(PROJECT_URL + '/releases/' + path);
    if (banner) remindLater();
  };
  return <div className="space-y-3">
    <strong>{copy('Luotsi ' + version + ' is available', 'Luotsi ' + version + ' on saatavilla')}
      {preview && copy(' · Preview', ' · Esiversio')}</strong>
    <p className="text-note text-muted">{copy('Installed', 'Asennettu')} {native().version} · {copy('Install manually', 'Asenna käsin')}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={() => void open('download/v' + version + '/' + file)}>{copy('Download', 'Lataa')} {file.split('.').pop()}</Button>
      <Button size="sm" variant="outline" onClick={() => void open('tag/v' + version)}>{copy('Release notes', 'Julkaisutiedot')}</Button>
      {banner && <Button size="sm" variant="ghost" onClick={remindLater}>{copy('Later', 'Myöhemmin')}</Button>}
    </div>
  </div>;
}

export function UpdateNotice() {
  useT();
  const notify = useUpdates(s => s.notify);
  useEffect(watchUpdates, []);
  return notify ? <aside role="status" className="fixed bottom-5 right-5 z-40 w-96 max-w-[90vw] rounded-2xl border border-[var(--ab-line)] bg-[var(--ab-bg)] p-5 text-fg shadow-xl">
    <ReleaseActions banner />
  </aside> : null;
}

export function UpdateSettings() {
  useT();
  const s = useUpdates();
  if (!native().checkLuotsi) return null;
  const message = s.busy ? copy('Checking…', 'Tarkistetaan…')
    : s.failed ? copy('Could not check. Try again later.', 'Tarkistus epäonnistui. Yritä myöhemmin uudelleen.')
    : s.offer?.pending ? copy('A newer release has no package for this device yet.', 'Uudemmasta versiosta ei vielä ole pakettia tälle laitteelle.')
    : s.checked && !s.offer ? copy('No newer version on this channel.', 'Tällä kanavalla ei ole uudempaa versiota.') : '';
  return <SettingsCard>
    <SettingRow title={copy('Updates', 'Päivitykset')} description={s.last ? copy('Last checked ', 'Tarkistettu viimeksi ') + new Date(s.last).toLocaleString() : copy('Not checked yet', 'Ei vielä tarkistettu')}>
      <Button variant="outline" disabled={s.busy} onClick={() => void checkUpdates(true)}>{copy('Check for updates','Tarkista päivitykset')}</Button>
    </SettingRow>
    <SettingRow title={<label><input type="checkbox" checked={s.auto} onChange={e => configureUpdates({auto:e.target.checked})} /> {copy('Check automatically', 'Tarkista automaattisesti')}</label>}
      description={copy('Checks GitHub on startup and daily. No automatic installation.', 'Tarkistaa GitHubin käynnistettäessä ja vuorokauden välein. Ei automaattista asennusta.')} />
    <SettingRow title={copy('Release channel', 'Julkaisukanava')}>
      <select className="rounded-lg bg-surface-2 p-2 text-fg" aria-label={copy('Release channel','Julkaisukanava')} value={s.previews ? 'preview':'stable'} onChange={e => configureUpdates({previews:e.target.value === 'preview'})}>
        <option value="stable">{copy('Stable only','Vain vakaat')}</option>
        <option value="preview">{copy('Stable and preview','Vakaat ja esiversiot')}</option>
      </select>
    </SettingRow>
    {(message || s.offer) && <div role="status" className="px-5 pb-4">{message || <ReleaseActions />}</div>}
  </SettingsCard>;
}
