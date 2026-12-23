/* Luotsi: user-owned Microsoft 365 Copilot preview setup, with no organization defaults. */
import { useState } from 'react';
import type { Provider } from '@appubot/protocol';
import { Button } from '../../components/ui';
import { call } from '../../lib/actions';
import { luotsiText as copy } from '../../lib/luotsiText';
import { native } from '../../lib/native';
import { pushToast } from '../../lib/store';
import { refreshProviders } from './ProviderRow';

export function Microsoft365Setup({ provider }: { provider?: Provider }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (!provider) return;
    setBusy(true);
    try {
      const result = await call('providers.authenticate', { id: provider.id, methodId: 'microsoft-365-login' });
      if (result) pushToast({ title: 'Microsoft 365 Copilot', body: result.ok
        ? copy('In Copilot CLI, run /login and choose Your organization (Microsoft Entra).', 'Anna Copilot CLI:ssä /login ja valitse Your organization (Microsoft Entra).')
        : result.message, level: result.ok ? 'info' : 'warning' });
    } finally { setBusy(false); }
  };
  return <div className="flex flex-col gap-3 text-ui">
    <p className="rounded-control border border-line p-3"><strong>{copy('Requires an eligible Microsoft 365 Copilot subscription. ', 'Tarvitset soveltuvan Microsoft 365 Copilot -tilauksen. ')}</strong>{copy('This is a paid Microsoft service and the appropriate license must be assigned to your work account. A standard Microsoft 365 subscription, free Copilot chat or CLI installation is not enough. Administrator-enabled preview access is also required, and additional usage charges may apply.', 'Kyseessä on Microsoftin maksullinen palvelu, ja oikean lisenssin pitää olla määritetty työtilillesi. Tavallinen Microsoft 365 -tilaus, ilmainen Copilot-chat tai CLI:n asennus ei riitä. Lisäksi tarvitaan ylläpitäjän sallima esikatseluoikeus, ja käytöstä voi tulla erillisiä maksuja.')}</p>
    <p className="text-warning">{copy('Restricted public preview — account compatibility has not yet been verified in Luotsi.', 'Rajattu esikatselu — tilin yhteensopivuutta Luotsin kanssa ei ole vielä varmennettu.')}</p>
    <p>{copy('Requires Copilot CLI 1.0.113 or newer on Windows/macOS, eligible Microsoft 365 Copilot Frontier access and administrator-enabled CLI and spending policies. Your organization’s limits and charges apply. Luotsi does not change these settings.', 'Tarvitset Copilot CLI:n version 1.0.113 tai uudemman Windowsissa tai macOS:ssä, soveltuvan Microsoft 365 Copilot Frontier -käyttöoikeuden sekä ylläpitäjän sallimat CLI- ja kulutusasetukset. Organisaatiosi käyttörajat ja maksut ovat voimassa. Luotsi ei muuta näitä asetuksia.')}</p>
    <h3 className="font-medium">{copy('1. Install Copilot CLI', '1. Asenna Copilot CLI')}</h3>
    <p>{copy('Turn on the switch above. If Install is shown, use it. You can also install manually in your own terminal:', 'Laita yllä oleva kytkin päälle. Jos Asenna-painike näkyy, käytä sitä. Voit myös asentaa ohjelman käsin omassa päätteessäsi:')}</p>
    <p><strong>Windows (PowerShell)</strong><code className="mt-1 block select-all overflow-x-auto rounded-control bg-surface-2 p-3">winget install GitHub.Copilot</code></p>
    <p><strong>macOS (Homebrew)</strong><code className="mt-1 block select-all overflow-x-auto rounded-control bg-surface-2 p-3">brew install --cask copilot-cli</code></p>
    <p className="text-muted">{copy('If you already use Node.js 22 or newer, npm install -g @github/copilot is another option. Choose one installation method. After installation, close and reopen Luotsi and your terminal. Check the installation with copilot --version.', 'Jos käytät jo Node.js:n versiota 22 tai uudempaa, vaihtoehto on npm install -g @github/copilot. Valitse yksi asennustapa. Sulje ja avaa Luotsi sekä pääte asennuksen jälkeen. Tarkista asennus komennolla copilot --version.')}</p>
    <h3 className="font-medium">{copy('2. Open the CLI and sign in', '2. Avaa CLI ja kirjaudu')}</h3>
    <ol className="list-decimal space-y-1 ps-5">
      <li>{copy('Press Open Copilot CLI below.', 'Paina alla Avaa Copilot CLI.')}</li>
      <li>{copy('If the window shows only a normal command prompt such as C:\\Users\\…>, enter copilot and press Enter. Wait for the Copilot CLI interface.', 'Jos ikkunassa näkyy vain tavallinen komentokehote, kuten C:\\Users\\…>, kirjoita copilot ja paina Enter. Odota Copilot CLI:n näkymää.')}</li>
      <li>{copy('Run /login and select Your organization (Microsoft Entra). Choose your own work account.', 'Anna /login ja valitse Your organization (Microsoft Entra). Valitse oma työtilisi.')}</li>
      <li>{copy('Use /model to check available models. Return to Luotsi and check again.', 'Tarkista saatavilla olevat mallit komennolla /model. Palaa Luotsiin ja valitse Tarkista uudelleen.')}</li>
    </ol>
    <p className="rounded-control border border-line p-3">{copy('The command /login is entered inside Copilot CLI, not at a normal Windows command prompt. If copilot is not recognized, install the CLI above and reopen it. If the Microsoft Entra option is absent, ask your administrator to check preview eligibility.', 'Komento /login annetaan Copilot CLI:n sisällä, ei Windowsin tavalliseen komentokehotteeseen. Jos copilot-komentoa ei tunnisteta, asenna CLI yllä ja avaa se uudelleen. Jos Microsoft Entra -valinta puuttuu, pyydä ylläpitäjää tarkistamaan esikatseluoikeudet.')}</p>
    <p className="text-muted">{copy('This uses the same Copilot CLI agent as GitHub Copilot. The CLI controls the active account and model; opening this page does not switch them. If the organization option is missing, check eligibility with your administrator.', 'Tämä käyttää samaa Copilot CLI -agenttia kuin GitHub Copilot. Aktiivinen tili ja malli valitaan CLI:ssä; tämän sivun avaaminen ei vaihda niitä. Jos organisaatiovalinta puuttuu, tarkista käyttöoikeudet ylläpitäjältä.')}</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" loading={busy} disabled={!provider?.installed || !provider.enabled} onClick={() => void open()}>{copy('Open Copilot CLI', 'Avaa Copilot CLI')}</Button>
      <Button variant="secondary" onClick={() => void refreshProviders(provider ? [provider.id] : undefined)}>{copy('Check again', 'Tarkista uudelleen')}</Button>
      <Button variant="ghost" onClick={() => void native().openExternal('https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli')}>{copy('Sign-in guide', 'Kirjautumisohje')}</Button>
      <Button variant="ghost" onClick={() => void native().openExternal('https://luotsi.ewooks.fi/ohjeet/microsoft-365-copilot/')}>{copy('Luotsi step-by-step guide', 'Luotsin vaiheittainen ohje')}</Button>
    </div>
  </div>;
}
