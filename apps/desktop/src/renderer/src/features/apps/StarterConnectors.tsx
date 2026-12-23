// Modified for Luotsi on 2026-12-22: show European options first without hiding other connections.
// Luotsi, 2026-12-21: local catalog with user-owned credentials; no vendor catalog/broker.
import { useState } from 'react';
import { Button, Dialog, Field, Input } from '../../components/ui';
import { native } from '../../lib/native';
import { useT } from '../../lib/i18n';
import { luotsiText as copy } from '../../lib/luotsiText';
import { call } from '../../lib/actions';
import { saveConnector } from './connectorsData';
import { STARTER_CONNECTORS, starterConnector, type StarterId } from './luotsiConnectorCatalog';

export function StarterConnectors({ onAdded }: { onAdded: (id: string) => void }) {
  useT();
  const [picked, setPicked] = useState<StarterId | null>(null);
  const [folder, setFolder] = useState('');
  const [token, setToken] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [callback, setCallback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const preset = STARTER_CONNECTORS.find(p => p.id === picked);
  const card = (p: typeof STARTER_CONNECTORS[number]) => <button key={p.id} type="button" className="rounded-xl border border-border p-3 text-start hover:bg-surface-2" onClick={() => void pick(p.id)}>
    <span className="block text-copy font-medium">{p.id === 'files' ? copy('Files', 'Tiedostot') : p.kind === 'local' ? copy('Web pages', 'Verkkosivut') : p.name}</span>
    <span className="mt-1 block text-note text-muted">{copy(p.description, p.fi)}</span>
    <span className="mt-2 block text-note text-muted">{p.requirement} · {copy('Set up', 'Määritä')}</span>
  </button>;
  const close = () => { setPicked(null); setToken(''); setClientSecret(''); setClientId(''); setFolder(''); setError(''); setCallback(''); };
  const pick = async (id: StarterId) => {
    close(); setPicked(id);
    if (STARTER_CONNECTORS.find(p => p.id === id)?.kind === 'google') {
      const info = await call('system.info', {}, { errorTitle: copy('Could not read the local callback address', 'Paikallisen paluuosoitteen lukeminen epäonnistui') });
      if (info) setCallback(`http://127.0.0.1:${info.gateway.port}/connectors/signed-in`);
    }
  };
  const add = async () => {
    if (!picked) return;
    setError('');
    let payload;
    try { payload = starterConnector(picked, { folder, token, clientId, clientSecret }); }
    catch { setError(copy('Fill in the required account details or an absolute folder path.', 'Täytä tarvittavat tilitiedot tai kansion koko polku.')); return; }
    setBusy(true);
    try {
      const connector = await saveConnector(payload);
      if (connector) { close(); onAdded(connector.id); }
    } finally { setBusy(false); }
  };
  return <div className="space-y-3">
    <div><h3 className="text-copy font-medium">{copy('Choose a connector', 'Valitse liitin')}</h3>
      <p className="mt-1 text-note text-muted">{copy('Built-in setup templates. Use your own accounts. Read access is the starting point; choose allowed bots after adding. Nothing is connected automatically.', 'Valmiit liitinpohjat omille tileillesi. Aloitusasetuksena on lukukäyttö. Valitse sallitut botit lisäämisen jälkeen. Yhteyksiä ei muodosteta automaattisesti.')}</p></div>
    <div className="space-y-2">
      <h4 className="text-copy font-medium">{copy('European options', 'Eurooppalaiset vaihtoehdot')}</h4>
      <p className="text-note text-muted">{copy('Mistral is available under Model & service. For files, connect a local Nextcloud sync folder. Where data is stored depends on your chosen service and server.', 'Mistral löytyy kohdasta Malli ja palvelu. Tiedostoille voit liittää paikallisen Nextcloud-synkronointikansion. Tietojen sijainti riippuu valitsemastasi palvelusta ja palvelimesta.')}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{STARTER_CONNECTORS.filter(p => p.id === 'nextcloud').map(card)}
        <div className="rounded-xl border border-border p-3">
          <span className="block text-copy font-medium">Proton Mail</span>
          <span className="mt-1 block text-note text-muted">{copy('Planned. Proton Mail Bridge provides local IMAP/SMTP, but Luotsi does not have a tested mail connector for it yet.', 'Suunnitteilla. Proton Mail Bridge tarjoaa paikallisen IMAP/SMTP-yhteyden, mutta Luotsissa ei vielä ole sille testattua sähköpostiliitintä.')}</span>
          <Button variant="ghost" size="sm" onClick={() => void native().openExternal('https://proton.me/mail/bridge')}>{copy('About Proton Mail Bridge', 'Tietoa Proton Mail Bridgestä')}</Button>
        </div>
        <div className="rounded-xl border border-border p-3">
          <span className="block text-copy font-medium">Qwant</span>
          <span className="mt-1 block text-note text-muted">{copy('Planned web search option. Luotsi does not yet have a tested Qwant search connection.', 'Suunniteltu verkkohakuvaihtoehto. Luotsissa ei vielä ole testattua Qwant-hakuyhteyttä.')}</span>
          <Button variant="ghost" size="sm" onClick={() => void native().openExternal('https://www.qwant.com/')}>{copy('About Qwant', 'Tietoa Qwantista')}</Button>
        </div>
      </div>
    </div>
    <div className="space-y-2"><h4 className="text-copy font-medium">{copy('Other connections', 'Muut yhteydet')}</h4>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{STARTER_CONNECTORS.filter(p => p.id !== 'nextcloud').map(card)}</div>
    </div>
    {preset ? <Dialog open onClose={busy ? () => undefined : close} title={preset.name} size="md" footer={<><Button variant="ghost" disabled={busy} onClick={close}>{copy('Cancel', 'Peruuta')}</Button><Button variant="primary" loading={busy} onClick={() => void add()}>{copy('Add connection', 'Lisää yhteys')}</Button></>}>
      <div className="space-y-4">
        <p className="text-note text-muted">{copy(preset.description, preset.fi)}</p>
        {preset.kind === 'folder' ? <Field label={copy('Allowed folder (absolute path)', 'Sallittu kansio (koko polku)')} hint={copy('Read-only access inside this folder. npx may download the official MCP package when added.', 'Vain lukuoikeus tähän kansioon. npx voi ladata virallisen MCP-paketin yhteyttä lisättäessä.')}><Input value={folder} onChange={e => setFolder(e.target.value)} placeholder="C:\Users\…\Test" /></Field> : null}
        {preset.kind === 'local' ? <p className="text-note text-muted">{copy('Requires uvx on PATH. It may download and run mcp-server-fetch. This reads pages; it is not a search engine or a browser.', 'Tarvitsee uvx-ohjelman PATH-polkuun. Se voi ladata ja käynnistää mcp-server-fetch-ohjelman. Tämä lukee sivuja, eikä ole hakukone tai selain.')}</p> : null}
        {preset.kind === 'token' ? <Field label={copy('GitHub personal access token', 'GitHubin henkilökohtainen token')} hint={copy('Grant only the repository read permissions you need. The token stays in the connector secret store.', 'Salli vain tarvitsemasi repojen lukuoikeudet. Token säilytetään liittimen salaisuussäilössä.')}><Input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></Field> : null}
        {preset.kind === 'google' ? <>
          <p className="text-note text-muted">{copy('First enable the Google Workspace MCP service in your own Google Cloud project and create an AI-agent OAuth client. This setup has no Luotsi-operated OAuth app or broker.', 'Ota ensin kyseinen Workspace MCP -palvelu käyttöön omassa Google Cloud -projektissasi ja luo tekoälyagentin OAuth-asiakas. Tämä määritys käyttää omaa asiakastasi ilman Luotsin kirjautumisvälityspalvelinta.')}</p>
          <Field label={copy('Register this callback URL in your OAuth client', 'Rekisteröi tämä paluuosoite OAuth-asiakkaallesi')}><Input readOnly value={callback} placeholder={copy('Reading local address…', 'Luetaan paikallista osoitetta…')} /></Field>
          <Field label="OAuth Client ID"><Input autoComplete="off" value={clientId} onChange={e => setClientId(e.target.value)} /></Field>
          <Field label={copy('OAuth client secret (if required)', 'OAuth-asiakassalaisuus (jos tarpeen)')}><Input type="password" autoComplete="off" value={clientSecret} onChange={e => setClientSecret(e.target.value)} /></Field>
          <p className="text-note text-muted">{copy('After adding, choose Sign in and approve access at Google. These templates request read scopes. End-to-end Google sign-in still needs verification with your own client.', 'Valitse lisäämisen jälkeen Kirjaudu ja hyväksy käyttöoikeudet Googlessa. Nämä pohjat pyytävät lukuoikeuksia. Koko Google-kirjautumisketju pitää vielä varmistaa omalla asiakkaallasi.')}</p>
        </> : null}
        <Button variant="ghost" onClick={() => void native().openExternal(preset.source)}>{copy('Official setup documentation', 'Virallinen käyttöönotto-ohje')}</Button>
        <p className="text-note text-muted">{copy('External service charges and terms are yours. After discovery, choose the bots that may use this connection.', 'Vastaat ulkoisen palvelun maksuista ja ehdoista. Valitse yhteyden tarkistamisen jälkeen sitä käyttävät botit.')}</p>
        {error ? <p role="alert" className="text-note text-danger">{error}</p> : null}
      </div>
    </Dialog> : null}
  </div>;
}
