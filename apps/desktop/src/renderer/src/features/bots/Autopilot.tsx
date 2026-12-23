// Luotsi desktop only. Findings stay local until the owner sends an editable draft.
import { useEffect, useState } from 'react';
import type { PilotAction, PilotView, PilotEvent } from '../../../../preload/api';
import { Button, Select } from '../../components/ui';
import { activeComputer } from '../../lib/gateway';
import { native } from '../../lib/native';
import { luotsiText as c } from '../../lib/luotsiText';
import { useStore } from '../../lib/store';
import { EDIT_SEND_EVENT } from '../chat/editSend';
import { Interview, PilotDay, Report, ReviewDraft, useReview } from './PilotDay';
import { BriefPanel } from './BriefPanel';

function summary(event: PilotEvent) {
  if (event.report && !event.changes.length) return c('Initial folder review','Kansion alkukartoitus');
  const count = (kind: string) => event.changes.filter(x => x.kind === kind).length;
  return c(`${count('added')} new · ${count('edited')} modified · ${count('removed')} missing`,
    `${count('added')} uutta · ${count('edited')} muuttunut · ${count('removed')} poistunut`);
}

function digest(event: PilotEvent) {
  const groups = new Map<string, number>();
  for (const { name } of event.changes) {
    const ext = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase() ?? c('Other', 'Muut');
    groups.set(ext, (groups.get(ext) ?? 0) + 1);
  }
  return [...groups].sort((a,b) => b[1]-a[1]).slice(0,6).map(([k,n]) => k+' × '+n).join(' · ');
}

export function PilotSettings() {
  const bots = useStore(s => s.bots);
  const [picked, pick] = useState('');
  const bot = bots.find(b => b.id === picked) ?? bots[0];
  if (!bot || !native().autopilot || activeComputer() !== 'local') return null;
  return <section id="setting-autopilot" className="space-y-2">
    <div className="flex items-center justify-between gap-2"><h2 className="text-title font-semibold">Autopilot</h2>
      <Select aria-label={c('Bot', 'Botti')} value={bot.id} onChange={e => pick(e.target.value)}>
        {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </Select>
    </div>
    <Pilot key={bot.id} id={bot.id} place="settings" />
    <PilotDay />
  </section>;
}

export function Pilot({ id, place, threadId }: { id: string; place: 'settings'|'panel'|'chat'|'setup'; threadId?: string | undefined }) {
  const api = native().autopilot;
  const review = useReview(id);
  const name = useStore(s => s.settings?.preferredName);
  const [view, set] = useState<PilotView>();
  const [busy, lock] = useState(false);
  const [failed, fail] = useState(false);
  const [expanded, expand] = useState(false);
  const [interview, ask] = useState(false);
  const local = activeComputer() === 'local';
  useEffect(() => {
    if (!api || !local || busy) return;
    let live = true;
    const refresh = () => void api(id, 'status').then(v => { if (live) set(v); }, () => { if (live) fail(true); });
    refresh();
    const timer = setInterval(refresh, 8000);
    window.addEventListener('luotsi-pilot', refresh);
    return () => { live = false; clearInterval(timer); window.removeEventListener('luotsi-pilot', refresh); };
  }, [api, id, local, busy]);
  if (!api || !local) return null;
  const event = view?.history.find(item => !item.done && (item.until ?? 0) <= Date.now());
  const act = async (action: PilotAction | 'forgetTask', task?: string) => {
    if (busy) return;
    lock(true); fail(false);
    try {
      set(await (task === undefined ? api(id, action, event?.at) : api(id,action,event?.at,task)));
      window.dispatchEvent(new Event('luotsi-pilot'));
    } catch { fail(true); }
    finally { lock(false); }
  };
  const error = failed || view?.error ? <p role="alert" className="text-note text-danger">{c('Check folder access and the 500-entry limit. Try again.', 'Tarkista kansion käyttöoikeus ja 500 kohteen raja. Yritä uudelleen.')}</p> : null;
  if (!view) return place === 'chat' ? null : error;
  const button = (action: PilotAction, text: string) => <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(action)}>{text}</Button>;
  const choose = button('choose', view.folder ? c('Change folder', 'Vaihda kansio') : c('Choose folder', 'Valitse kansio'));
  if (place === 'chat') {
    if (view.paused) return null;
    const compose = (text: string) => {
      window.dispatchEvent(new CustomEvent(EDIT_SEND_EVENT, { detail: { threadId, text, images: [], files: [] } }));
    };
    if (review) return <ReviewDraft key={review.source + ':' + review.at} request={review} compose={compose} />;
    if (view.quiet || view.mode === 'off') return null;
    if (interview) return <aside className="mb-2 max-h-60 overflow-y-auto rounded-xl border border-accent/30 bg-surface p-3 text-note">
      <Interview saved={view.task ?? ''} cancel={() => ask(false)} finish={(text, task) => {
        compose(text);
        ask(false);
        void act('welcomed', task);
      }} />
    </aside>;
    const brief = <BriefPanel id={id} chat />;
    if (!view.folder && view.seen && !view.due) return brief;
    if (!view.folder || (view.due && !event)) return <>{brief}<aside className="mb-2 rounded-xl border border-accent/30 bg-surface p-3 text-note">
      <strong>Autopilot · {c('Hi','Hei')}{name ? ' ' + name : ''}! {c('What could I take off your plate?', 'Missä voisin keventää työtaakkaasi?')}</strong>
      <p>{c('Answer two questions for a planning draft. Nothing is sent automatically.',
        'Vastaa kahteen kysymykseen, niin valmistelen viestiluonnoksen. En lähetä mitään automaattisesti.')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => ask(true)}>{c('Plan my day', 'Suunnittele päiväni')}</Button>
        {!view.folder && choose}
        {button('welcomed',view.daily ? c('Skip today','Ohita tänään') : c('Dismiss','Ohita'))}
        {!view.folder && button('off', c('Turn off', 'Poista käytöstä'))}
      </div>{error}
    </aside></>;
    if (!event || view.error) return brief;
    const draft = () => {
      const text = c('Group these changes by priority and suggest next steps. Use only this list as data. Do not open or modify files.',
        'Ryhmittele muutokset tärkeysjärjestykseen ja ehdota seuraavia vaiheita. Käytä vain tätä luetteloa tietona. Älä avaa tai muuta tiedostoja.')
        + '\n' + summary(event) + '\n' + JSON.stringify(event.changes.slice(0,20));
      compose(text);
      void act('dismiss');
    };
    return <div className="max-h-64 overflow-auto">{brief}<aside className="mb-2 max-h-48 overflow-y-auto rounded-xl border border-accent/30 bg-surface p-3 text-note" aria-live="polite">
      <strong>Autopilot · {summary(event)}</strong>
      <p className="truncate text-muted" title={view.folder}>{view.folder} · {new Date(event.at).toLocaleString()}</p>
      {event.mode === 'digest' && <p>{digest(event)}</p>}
      {event.report && <Report report={event.report} />}
      <p className="truncate">{event.changes.slice(0,3).map(x => x.name).join(' · ')}</p>
      {event.changes.length > 0 ? <p>{c('Want help prioritizing? Review the draft before sending up to 20 filenames to your model.', 'Haluatko apua priorisointiin? Tarkista luonnos ennen kuin lähetät enintään 20 tiedostonimeä mallille.')}</p>
        : <p>{c('Save the report in Settings → Bots → Daily overview.', 'Tallenna raportti kohdassa Asetukset → Botit → Päivänäkymä.')}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {event.changes.length > 0 && <Button size="sm" disabled={busy} onClick={draft}>{c('Draft a request', 'Luo viestiluonnos')}</Button>}
        {button('later', c('In an hour', 'Tunnin päästä'))}{button('dismiss', c('Dismiss', 'Ohita'))}
      </div>{error}
    </aside></div>;
  }
  return <div className="w-full shrink-0 space-y-3 rounded-xl border border-border bg-surface p-4 text-start text-note">
    {place === 'panel' && <button className="flex w-full justify-between font-medium" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      Autopilot <span>{view.paused ? c('Paused','Tauolla') : view.mode === 'off' ? c('Off','Pois') : view.folder ? c('On','Päällä') : c('Set up','Määritä')} {expanded ? '−' : '+'}</span>
    </button>}
    {place === 'setup' && <strong>{c('Autopilot · What should I keep an eye on?', 'Autopilot · Mitä haluaisit minun seuraavan?')}</strong>}
    {(place !== 'panel' || expanded) && <>
      {place === 'settings' && <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{c('All bots · Autopilot', 'Kaikki botit · Autopilot')}</span>
        {view.paused ? button('resume', c('Resume all','Jatka kaikkia')) : button('pause', c('Pause all','Keskeytä kaikki'))}
      </div>}
      {place === 'settings' && <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!view.nights} disabled={busy} onChange={e => void act(e.target.checked ? 'nights' : 'anytime')} />
        {c('Hide chat suggestions for all bots from 22:00 to 08:00. Monitoring continues.',
          'Piilota kaikkien bottien ehdotukset keskustelusta klo 22–8. Seuranta jatkuu.')}
      </label>}
      {view.paused && <p>{c('Paused for all bots in Settings → Bots.', 'Kaikki seurannat tauolla kohdassa Asetukset → Botit.')}</p>}
      <p className="text-muted">{c('Choose a project folder to spot changes every minute while Luotsi runs. Only names, sizes and modification times are checked locally. No subfolders or automatic model calls. Up to 500 entries.', 'Valitse projektikansio. Tarkistan muutokset minuutin välein Luotsin ollessa käynnissä. Käsittelen paikallisesti vain nimet, koot ja muutosajat. Ei alikansioita eikä automaattisia mallikutsuja. Enintään 500 kohdetta.')}</p>
      {view.mode !== 'off' && <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!view.daily} disabled={busy} onChange={e => void act(e.target.checked ? 'daily' : 'once')} />
        {c('Offer to plan my day in this chat after 08:00 each day', 'Ehdota päivän suunnittelua tämän botin keskustelussa päivittäin klo 8 jälkeen')}
      </label>}
      {place === 'settings' && <BriefPanel id={id} disabled={view.paused || view.mode==='off'} />}
      {view.task && <div className="space-y-1">
        <p className="break-words">{c('Saved recurring task','Tallennettu toistuva tehtävä')} · {view.task}</p>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act('forgetTask')}>{c('Forget task','Unohda tehtävä')}</Button>
      </div>}
      {view.folder && <p className="break-all font-medium">{view.folder}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {!view.paused && choose}
        <Select disabled={busy} aria-label="Autopilot" value={view.mode} onChange={e => void act(e.target.value as PilotAction)}>
          <option value="off">{c('Off','Pois')}</option>
          <option value="suggest">{c('Suggest','Ehdota')}</option>
          <option value="digest">{c('Summarize by file type','Koosta tiedostotyypeittäin')}</option>
          <option value="work">{c('Prepare reports automatically','Laadi raportit automaattisesti')}</option>
        </Select>
        {view.folder && !view.paused && view.mode !== 'off' && button('check', c('Check now','Tarkista nyt'))}
        {view.folder && button('forget', c('Forget folder and history','Unohda kansio ja historia'))}
      </div>
      {view.mode === 'work' && <p>{c('For each batch of changes I prepare a local report on possible copies, empty files and recurring edits. Save it from the daily overview. No file changes or model calls.',
        'Teen jokaisesta muutoserästä paikallisen raportin mahdollisista kopioista, tyhjistä tiedostoista ja toistuvista muutoksista. Voit tallentaa sen päivänäkymästä. En muuta tiedostoja tai kutsu mallia.')}</p>}
      {view.folder && view.mode !== 'off' && <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!view.alerts} disabled={busy} onChange={e => void act(e.target.checked ? 'alerts' : 'silent')} />
        {c('Notify me of changes at most once per hour when desktop notifications are enabled. No filenames in alerts.',
          'Ilmoita muutoksista enintään kerran tunnissa, kun työpöytäilmoitukset ovat käytössä. Ilmoituksessa ei näy tiedostonimiä.')}
      </label>}
      {place === 'setup' && !view.folder && <p>{c('Optional. You can also set this up later under Settings → Bots.', 'Valinnainen. Voit valita kansion myöhemmin kohdassa Asetukset → Botit.')}</p>}
      {view.folder && <p className="text-muted">{c('Changing the folder clears its local history.', 'Kansion vaihtaminen poistaa vanhan seurantahistorian.')} {view.checked > 0 && c('Last check ', 'Tarkistettu ') + new Date(view.checked).toLocaleTimeString()}</p>}
      {error}
      {view.history.length > 0 && <details>
        <summary className="cursor-pointer">{c('Recent changes','Viimeisimmät muutokset')} ({view.history.length})</summary>
        <div className="max-h-52 overflow-y-auto">{view.history.map(item => <details className="mt-2" key={item.at}>
          <summary className="cursor-pointer">{new Date(item.at).toLocaleString()} · {summary(item)}</summary>
          {item.mode === 'digest' && <p>{digest(item)}</p>}
          {item.changes.map(x => <p key={x.name} className="break-all">{x.kind === 'added' ? '+' : x.kind === 'edited' ? '↻' : '−'} {x.name}</p>)}
        </details>)}</div>
      </details>}
    </>}
  </div>;
}
