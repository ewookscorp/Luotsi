// Luotsi desktop · explicit read-only source grants, per bot.
import { useEffect, useRef, useState } from 'react';
import type { BriefAction, BriefOptions, BriefView } from '../../../../preload/api';
import { Button, Select } from '../../components/ui';
import { native } from '../../lib/native';
import { luotsiText as c } from '../../lib/luotsiText';
import { ui } from '../../lib/store';

export function BriefPanel({id,chat=false,disabled=false}:{id:string;chat?:boolean;disabled?:boolean}) {
  const api=native().brief;
  const [view,set]=useState<BriefView>();
  const [edit,change]=useState<BriefOptions>();
  const [failed,fail]=useState(false);
  const [pending,lock]=useState(false);
  const sequence=useRef(0);
  useEffect(()=>{
    if (!api) return;
    let live=true;
    const refresh=async()=>{
      const n=++sequence.current;
      try {
        const next=await api(id,'status');
        if (live && n===sequence.current) { set(next); fail(false); }
      } catch { if(live && n===sequence.current) fail(true); }
    };
    void refresh();
    const timer=setInterval(refresh,15000);
    window.addEventListener('luotsi-brief',refresh);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('luotsi-brief',refresh);};
  },[api,id]);
  if(!api || (chat && (disabled || !view))) return null;
  const run=async(action:BriefAction)=>{
    fail(false);
    ++sequence.current;
    lock(true);
    try {
      const next=await api(id,action);
      set(next);
      if (typeof action==='object'||action==='clear') change(undefined);
      window.dispatchEvent(new Event('luotsi-brief'));
    } catch {fail(true);}
    finally {lock(false);}
  };
  if(!view) return failed ? <p role="alert">{c('Overview unavailable','Kooste ei ole saatavilla')}</p> : null;
  const prefs=edit ?? view.options;
  const d=view.data;
  if(chat && !view.pending) {
    if(!view.options.mail) return null;
    const state=failed ? c('Status unavailable','Tilaa ei saatu')
      : view.error ? c('Checks paused','Tarkistukset keskeytetty')
      : view.busy || pending ? c('Checking…','Tarkistetaan…')
      : view.at && d?.unread!==undefined
        ? c('Last successful check','Viimeisin onnistunut tarkistus')+' '+new Date(view.at).toLocaleString()
        : c('Waiting for first check','Odotetaan ensimmäistä tarkistusta');
    return <button type="button" className="mb-1 text-start text-note text-muted hover:underline"
      onClick={()=>ui.openSettings('global','setting-autopilot')}>{c('Inbox monitoring','Sähköpostiseuranta')} · {state}</button>;
  }
  const configured=!!(view.options.mail||view.options.calendar);
  const select=(k:'mail'|'calendar',label:string)=><label className="block">{label}
    <Select native value={prefs[k]} onChange={e=>change({...prefs,[k]:e.target.value})}>
      <option value="">{c('Off','Pois')}</option>
      {view.sources.filter(x=>x.kind===k).map(s=><option key={s.session} value={s.session}>{s.label}</option>)}
    </Select>
  </label>;
  return <section className="mb-2 max-h-80 space-y-2 overflow-auto rounded-xl border border-border bg-surface p-3 text-note">
    <strong>{c('Inbox and next 24 hours','Saapuneet ja seuraavat 24 tuntia')}</strong>
    {d && <div className="space-y-1">
      <p className="text-muted">{new Date(view.at).toLocaleString()} {d.more && c('· Partial results','· Osittaiset tulokset')}</p>
      {d.unread!==undefined && <p>{c('Unread','Lukematta')} · {d.unread}{d.important!==undefined && <> · {c('Important','Tärkeitä')} · {d.important}</>}</p>}
      {d.meetings!==undefined && <p>{c('Timed events','Ajastettuja tapahtumia')} · {d.meetings} · {c('All day','Koko päivä')} · {d.allDay} · {c('Overlaps','Päällekkäisyyksiä')} · {d.conflicts}</p>}
      {!!d.next && <p>{c('Next event','Seuraava tapahtuma')} · {new Date(d.next).toLocaleString()}</p>}
      {!!d.focus && d.focus>Date.now() && <p>{d.unread ? c('Suggested inbox review','Ehdotus sähköpostien käsittelyyn') : c('Suggested focus time','Ehdotus keskittymisajaksi')} · {new Date(d.focus).toLocaleString()} · 30 min · {c('Not booked','Ei varattu')}</p>}
      {!!d.conflicts && <p>{c('Check overlapping events before accepting invitations.','Tarkista päällekkäisyydet ennen kutsujen hyväksymistä.')}</p>}
      {!!d.important && <p>{c('Review important unread messages first.','Tarkista ensin tärkeiksi merkityt lukemattomat viestit.')}</p>}
      {view.summary && <p className="whitespace-pre-wrap break-words">{view.summary}</p>}
      {view.modelError && <p>{c('Local summary unavailable. Check your installed Ollama model.','Paikallinen yhteenveto ei onnistunut. Tarkista asennettu Ollama-malli.')}</p>}
    </div>}
    {chat ? <Button size="sm" onClick={()=>void run('dismiss')}>{c('Dismiss','Ohita')}</Button> : <>
      <p>{c('Allow this bot to check every 15 minutes while Luotsi runs. IMAP checks inbox counters only. Gmail checks up to 50 unread IDs per list. Calendar reads up to 100 event times. No subjects, bodies, edits or sending.',
        'Anna tälle botille lupa tarkistaa tiedot 15 minuutin välein Luotsin ollessa käynnissä. IMAP tarkistaa vain Saapuneet-kansion laskurit, Gmail enintään 50 lukemattoman viestin tunnistetta luetteloa kohti ja kalenteri 100 tapahtuma-aikaa. Botti ei lue otsikoita tai sisältöä, tee muutoksia tai lähetä viestejä.')}</p>
      {select('mail',c('Email · IMAP or Gmail','Sähköposti · IMAP tai Gmail'))}{select('calendar','Google Calendar')}
      <p className="text-muted">{c('Add an IMAP account in Connections. Google accounts require Gmail API or Calendar API and bot access.',
        'Lisää IMAP-tili kohdassa Yhteydet. Google-tileille tarvitaan Gmail API tai Calendar API ja käyttöoikeus botille.')}</p>
      <Button size="sm" variant="secondary" onClick={()=>ui.openSettings('connections')}>{c('Connections','Liitännät')}</Button>
      <label className="block">{c('Local Ollama model (optional)','Paikallinen Ollama-malli (valinnainen)')}
        <input className="mt-1 w-full rounded-lg border border-border bg-surface p-2" value={prefs.model} maxLength={100} onChange={e=>change({...prefs,model:e.target.value})} /></label>
      <label>{c('Summary attempts per rolling 24 hours','Koosteyrityksiä 24 tunnin aikana')}
        <Select native value={prefs.limit} onChange={e=>change({...prefs,limit:Number(e.target.value)})}>
          {[0,1,2,4,8,12,24].map(n=><option key={n} value={n}>{n}</option>)}
        </Select></label>
      <p>{c('Used','Käytetty')} · {view.used} / {view.options.limit} · {c('Automatic cloud calls disabled. Only counts and times go to local Ollama. Manual chat and routines are separate.',
        'Automaattiset pilvimallikutsut estetty. Paikallinen Ollama saa vain lukumäärät ja ajat. Keskustelut ja rutiinit ovat erillisiä.')}</p>
      {disabled && <p>{c('Enable Autopilot and resume monitoring first.','Ota Autopilot käyttöön ja jatka seurantaa ensin.')}</p>}
      {view.error && <p role="alert">{c('Checks paused. Verify access, reselect the account after signing in and retry.',
        'Tarkistukset keskeytettiin. Tarkista oikeudet, valitse tili uudelleen kirjautumisen jälkeen ja yritä uudestaan.')}</p>}
      {failed && <p role="alert">{c('Check the selected sources and local model name.','Tarkista lähteet ja paikallisen mallin nimi.')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled||pending||view.busy||(!prefs.mail&&!prefs.calendar)||!!(prefs.limit&&!prefs.model.trim())}
          onClick={()=>void run(prefs)}>{c('Allow and check','Salli ja tarkista')}</Button>
        {configured && !edit && <Button size="sm" variant="secondary" disabled={disabled||pending||view.busy} onClick={()=>void run('check')}>{c('Check now','Tarkista nyt')}</Button>}
        {(pending||view.busy) && <Button size="sm" variant="secondary" onClick={()=>void run('stop')}>{c('Stop check','Keskeytä tarkistus')}</Button>}
        {configured && <Button size="sm" variant="ghost" onClick={()=>void run('clear')}>{c('Revoke and clear','Peru lupa ja tyhjennä')}</Button>}
      </div>
    </>}
  </section>;
}
