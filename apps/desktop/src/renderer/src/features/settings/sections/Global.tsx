/* Modified for Luotsi on 2026-12-21: prominent model/service selection and provider setup actions. */
import { luotsiText as copy, modelCostNotice } from '../../../lib/luotsiText';
import { AddDialog } from '../../providers/AddDialog';
import { useRegistry } from '../../providers/RegistryCatalog';
// Settings › Bots' first section (id `global`): what every bot takes unless it has its own. The model and permissions
// are followed by every bot that hasn't picked its own (`Bot.follows`; its Details' pickers end with "Default" for one
// it has), the language they write in and their backup models (a bot's own list replaces them). About you and the
// instructions every bot gets follow it on the page (Instructions.tsx).
import { useEffect, useState } from 'react';
import { offersFastMode, type Settings } from '@appubot/protocol';
import { Button, Select } from '../../../components/ui';
import { ChevronLeft, ChevronRight } from '../../../components/ui/icons';
import { useStore } from '../../../lib/store';
import { savePersonalNames } from '../../../lib/personalNames';
import { LOCALES, useT } from '../../../lib/i18n';
import { ModelPicker } from '../../providers/ModelPicker';
import { PermissionPicker } from '../../providers/PermissionPicker';
import { BackupList } from '../../bots/BackupModels';
import { PilotSettings } from '../../bots/Autopilot';
import { SectionLoading, SettingRow, SettingsGroup, updateSettings, useSolo } from './shared';

/** the pickers hug what they say, and give way (the profile's name truncating) before the row's title does */
const CONTROL = 'sm:min-w-0 sm:max-w-[60%] sm:shrink';

function PersonalNames({ preferredName }: { preferredName: string }) {
  const bot = useStore((s) => s.bots[0]);
  const [person, setPerson] = useState(preferredName);
  const [assistant, setAssistant] = useState(bot?.name ?? 'Luotsi');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => setPerson(preferredName), [preferredName]);
  useEffect(() => setAssistant(bot?.name ?? 'Luotsi'), [bot?.name]);
  const changed = person.trim() !== preferredName || assistant.trim() !== (bot?.name ?? 'Luotsi');
  const save = async () => {
    setSaving(true); setError(false);
    const saved = await savePersonalNames(person, assistant, copy('Could not save names', 'Nimien tallennus epäonnistui'));
    setSaving(false);
    if (!saved) setError(true);
  };
  return <SettingsGroup title={copy('Names', 'Nimet')}>
    <SettingRow title={copy('Your name', 'Oma nimesi')} description={copy('Bots can use this name when speaking to you. Leave it empty if you prefer.', 'Botit voivat puhutella sinua tällä nimellä. Kentän voi jättää tyhjäksi.')}>
      <input className="w-48 rounded-lg border border-border bg-surface px-3 py-2 text-copy text-fg" maxLength={60} value={person} onChange={(e) => setPerson(e.target.value)} aria-label={copy('Your name', 'Oma nimesi')} />
    </SettingRow>
    <SettingRow title={copy('Assistant name', 'Avustajan nimi')} description={copy('Rename the first bot on this computer.', 'Nimeä tämän koneen ensimmäinen botti uudelleen.')}>
      <input className="w-48 rounded-lg border border-border bg-surface px-3 py-2 text-copy text-fg" maxLength={60} value={assistant} onChange={(e) => setAssistant(e.target.value)} aria-label={copy('Assistant name', 'Avustajan nimi')} />
    </SettingRow>
    <div className="flex items-center justify-end gap-3 p-3">
      {error ? <span role="alert" className="text-note text-danger">{copy('Could not save names', 'Nimien tallennus epäonnistui')}</span> : null}
      <Button size="sm" variant="secondary" loading={saving} disabled={!changed || !assistant.trim()} onClick={() => void save()}>{copy('Save names', 'Tallenna nimet')}</Button>
    </div>
  </SettingsGroup>;
}

/** Backup models for every bot without its own list (`Settings.defaultBackups`): the page's own view */
function DefaultBackups({ settings, onBack }: { settings: Settings; onBack: () => void }) {
  const t = useT();
  return (
    <div className="space-y-4">
      <div className="-ms-2 flex items-center gap-1">
        <Button size="icon-sm" variant="ghost" icon={ChevronLeft} aria-label={t('common.back')} onClick={onBack} />
        <h2 className="text-title font-semibold text-fg">{t('bots.panel.backups')}</h2>
      </div>
      <BackupList
        settings
        list={settings.defaultBackups ?? []}
        own={{ providerId: settings.defaultProviderId, modelId: settings.defaultModelId }}
        save={(defaultBackups) => void updateSettings({ defaultBackups })}
      />
    </div>
  );
}

export function GlobalSection() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const backupModels = useStore((s) => !!s.system?.backupModels);
  const registry = useRegistry();
  const [adding, setAdding] = useState(false);
  const [backups, setBackups] = useState(false);
  // the backup models are a view of their own: the page shows them alone
  useSolo(backupModels && backups);
  if (!settings) return <SectionLoading />;
  if (backupModels && backups) return <DefaultBackups settings={settings} onBack={() => setBackups(false)} />;

  return (
    <div className="space-y-6">
      <PersonalNames preferredName={settings.preferredName} />
      <PilotSettings />
      <div className="space-y-3"><h2 className="text-title font-semibold">{copy('Model and service provider', 'Malli ja palveluntarjoaja')}</h2>
        <p className="text-note text-muted">{copy('Change the default model below. In an existing chat, use Model & service beside the message box to switch that chat. Add your own provider here.', 'Vaihda oletusmalli alta. Vaihda nykyisen keskustelun malli viestikentän Malli ja palvelu -valinnasta. Lisää oma palveluntarjoaja tästä.')}</p>
        <Button variant="primary" onClick={() => setAdding(true)}>{copy('Add model service', 'Lisää mallipalvelu')}</Button>
        <p className="text-note text-muted">{modelCostNotice()}</p>
      </div>
      {adding ? <AddDialog onClose={() => setAdding(false)} registry={registry} /> : null}
      <SettingsGroup title={t('global.bots')}>
        <SettingRow title={t('bots.panel.model')} controlClassName={CONTROL}>
          <ModelPicker
            context="defaults"
            label={t('bots.panel.model')}
            className="w-full sm:w-auto sm:max-w-[24rem]"
            align="end"
            providerId={settings.defaultProviderId}
            modelId={settings.defaultModelId}
            effort={settings.defaultEffort}
            fast={settings.defaultFast}
            fastAvailable={offersFastMode(settings.defaultProviderId)}
            // another agent has other models: the one picked there, else its own default
            onChange={(n) => void updateSettings({
              ...(n.providerId && n.providerId !== settings.defaultProviderId ? { defaultProviderId: n.providerId, defaultModelId: n.modelId ?? '' } : n.modelId !== undefined ? { defaultModelId: n.modelId } : {}),
              ...(n.effort !== undefined ? { defaultEffort: n.effort } : {}),
              ...(n.fast !== undefined ? { defaultFast: n.fast } : {}),
            })}
          />
        </SettingRow>
        <SettingRow title={t('bots.panel.permissions')} controlClassName={CONTROL}>
          <PermissionPicker
            generic
            label={t('bots.panel.permissions')}
            className="w-full sm:w-auto sm:max-w-[24rem]"
            align="end"
            providerId={settings.defaultProviderId}
            value={settings.defaultModeId}
            onChange={(defaultModeId) => void updateSettings({ defaultModeId })}
          />
        </SettingRow>
        <SettingRow title={t('general.language')}>
          <Select fit aria-label={t('general.language')} value={settings.replyLanguage ?? ''} onChange={(e) => void updateSettings({ replyLanguage: e.target.value })}>
            <option value="">{t('prefs.voice.automatic')}</option>
            {LOCALES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
          </Select>
        </SettingRow>
        {/* a computer from before backup models keeps none */}
        {backupModels ? (
          <SettingRow title={t('bots.panel.backups')} description={t('prefs.global.backups.desc')} controlClassName={CONTROL}>
            <Button size="sm" variant="secondary" iconRight={ChevronRight} className="tabular-nums" onClick={() => setBackups(true)}>
              {settings.defaultBackups?.length || t('bots.panel.backups.none')}
            </Button>
          </SettingRow>
        ) : null}
      </SettingsGroup>
    </div>
  );
}
