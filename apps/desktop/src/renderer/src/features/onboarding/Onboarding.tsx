import { luotsiText as copy, modelCostNotice } from '../../lib/luotsiText';
/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { useState } from 'react';
import { Button, Logo } from '../../components/ui';
import { call } from '../../lib/actions';
import { getState, setState } from '../../lib/store';
import { savePersonalNames } from '../../lib/personalNames';
import { useT } from '../../lib/i18n';
import { COMPUTER_USE } from '../../lib/platform';
import { AgentsStep } from './AgentsStep';
import { Pilot } from '../bots/Autopilot';
import { PermissionsStep } from './PermissionsStep';
import { StepContext } from './ui';
import type { OnboardingStep } from './setupFlow';
export type { OnboardingStep };
export function Onboarding() {
  const t = useT();
  const [step, setStep] = useState<OnboardingStep>('welcome');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [preferredName, setPreferredName] = useState(() => getState().settings?.preferredName ?? '');
  const [assistantName, setAssistantName] = useState(() => getState().bots[0]?.name ?? 'Luotsi');
  const continueFromWelcome = async () => {
    setSaving(true); setError(false);
    const saved = await savePersonalNames(preferredName, assistantName, t('onboarding.saveFailed'));
    setSaving(false);
    if (saved) setStep('agents'); else setError(true);
  };
  const finish = async () => {
    setSaving(true); setError(false);
    const settings = await call('settings.update', { onboarded: true }, { errorTitle: t('onboarding.saveFailed') });
    setSaving(false);
    if (settings) setState({ settings }); else setError(true);
  };
  const afterAgents = () => setStep(COMPUTER_USE ? 'permissions' : 'done');
  return <div className="relative flex h-full flex-col overflow-hidden bg-content"><StepContext.Provider value={step}>
    {step === 'welcome' ? <div className="mx-auto my-auto flex max-h-full max-w-[640px] flex-col items-center gap-5 overflow-y-auto px-12 py-8 text-center">
      <Logo size={100} />
      <h1 className="font-display text-5xl font-semibold tracking-tight">Luotsi</h1>
      <p className="text-xl text-fg">{copy("Your computer. Your models.","Oma koneesi. Omat mallisi.")}</p>
      <p className="text-copy leading-relaxed text-muted">{copy("Mistral is our featured European model option. You can also connect OpenAI, Claude, Gemini, local models or your own model endpoint. Choose the connection that suits you.","Mistral on esillä eurooppalaisena mallivaihtoehtona. Voit myös yhdistää OpenAI:n, Clauden, Geminin, paikallisen mallin tai oman mallirajapinnan. Valitse itsellesi sopiva yhteys.")}</p>
      <p className="text-note text-muted">{copy("Run tasks on this computer and connect model services with your own account or API key.","Suorita tehtävät tällä koneella ja yhdistä mallipalvelut omalla tililläsi tai API-avaimellasi.")}</p>
      <p role="note" className="rounded-xl border border-accent/30 bg-accent-soft p-4 text-note leading-relaxed text-fg">{modelCostNotice()}</p>
      <div className="grid w-full gap-3 text-left sm:grid-cols-2">
        <label className="text-note font-medium text-fg">{copy('What should I call you?', 'Millä nimellä puhuttelen sinua?')}
          <input className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-copy text-fg" maxLength={60} value={preferredName} onChange={(e) => setPreferredName(e.target.value)} placeholder={copy('Your name (optional)', 'Nimesi (valinnainen)')} />
        </label>
        <label className="text-note font-medium text-fg">{copy('What would you like to call me?', 'Millä nimellä haluat kutsua minua?')}
          <input className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-copy text-fg" maxLength={60} value={assistantName} onChange={(e) => setAssistantName(e.target.value)} placeholder="Luotsi" />
        </label>
      </div>
      {error ? <p role="alert" className="text-danger">{t('onboarding.saveFailed')}</p> : null}
      <Button variant="primary" loading={saving} disabled={!assistantName.trim()} onClick={() => void continueFromWelcome()}>{t('onboarding.continue')}</Button>
    </div> : null}
    {step === 'agents' ? <AgentsStep onNext={afterAgents} onSkip={afterAgents} onBack={() => setStep('welcome')} /> : null}
    {step === 'permissions' ? <PermissionsStep onNext={() => setStep('done')} onSkip={() => setStep('done')} onBack={() => setStep('agents')} /> : null}
    {step === 'done' ? <div className="m-auto flex max-h-full max-w-[600px] flex-col items-center gap-4 overflow-y-auto p-8 text-center">
      <Logo size={80} /><h1 className="text-3xl font-semibold">{copy("Ready to start","Valmis aloittamaan")}</h1>
      {getState().bots[0] && <Pilot id={getState().bots[0]!.id} place="setup" />}
      <p className="text-copy text-muted">{copy("Your conversations, files and settings are stored on this computer. A task sends the required content to the model service you select. You can change models and permissions in Settings.","Keskustelut, tiedostot ja asetukset tallennetaan tälle tietokoneelle. Tehtävä lähettää tarvittavan sisällön valitsemaasi mallipalveluun. Voit vaihtaa malleja ja oikeuksia asetuksista.")}</p>
      {!getState().providers.some((p) => p.enabled) ? <p className="text-note text-muted">{copy("You can connect a model later in Settings.","Voit yhdistää mallin myöhemmin asetuksista.")}</p> : null}
      {error ? <p role="alert" className="text-danger">{t('onboarding.saveFailed')}</p> : null}
      <Button variant="primary" loading={saving} onClick={() => void finish()}>{t('onboarding.done.start')}</Button>
      <Button variant="ghost" onClick={() => setStep('agents')}>{t('common.back')}</Button>
    </div> : null}
  </StepContext.Provider></div>;
}
