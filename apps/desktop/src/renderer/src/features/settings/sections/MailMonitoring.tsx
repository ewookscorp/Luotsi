// Luotsi · explicit, per-bot consent after connecting a mailbox.
import { useEffect, useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { luotsiText as c } from '../../../lib/luotsiText';
import { ui, useStore } from '../../../lib/store';
import type { BriefView, MailAccount } from '../../../../../preload/api';

const button='rounded-full border border-border px-3 py-1.5 hover:bg-surface disabled:opacity-50';
type Status={id:string;view:BriefView;paused:boolean;off:boolean};

export function MailMonitoring({account,close}:{account:MailAccount;close:()=>void}) {
  const bots=useStore(s=>s.bots);
  const [picked,pick]=useState('');
  const bot=bots.find(b=>b.id===picked) ?? (picked ? undefined : bots[0]);
  const id=bot?.id;
  const [status,set]=useState<Status>();
  const [busy,lock]=useState(false);
  const [failed,fail]=useState(false);
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    panel.current?.scrollIntoView?.({block:'nearest'});
  },[]);
  useEffect(()=>{
    let live=true;
    set(undefined); fail(false);
    if(!id) return;
    const {brief,autopilot}=native();
    if(!brief || !autopilot){fail(true);return;}
    void Promise.all([brief(id,'status'),autopilot(id,'status')]).then(([view,pilot])=>{
      if(live) set({id,view,paused:pilot.paused,off:pilot.mode==='off'});
    }).catch(()=>{if(live)fail(true);});
    return ()=>{live=false;};
  },[id]);
  const current=status?.id===id?status:undefined;
  const prefs=current?.view.options;
  const granted=prefs?.mail===account.session;
  const message=failed ? c('Check the current permission in Autopilot.','Tarkista nykyinen lupa Autopilotista.')
    : !bot ? c('Choose an available bot.','Valitse käytettävissä oleva botti.')
    : !current ? c('Checking permissions…','Tarkistetaan lupia…')
    : current.paused ? c('Monitoring is paused for all bots.','Kaikkien bottien seuranta on tauolla.')
    : current.off ? c('Enable Autopilot for this bot first.','Ota ensin Autopilot käyttöön tälle botille.')
    : prefs?.mail && !granted ? c('This bot already monitors another mailbox. You can switch it in Autopilot.',
        'Botti seuraa jo toista postilaatikkoa. Voit vaihtaa sitä Autopilotissa.')
    : current.view.error ? c('Checks are paused. Check access in Autopilot.','Tarkistukset ovat tauolla. Tarkista käyttöoikeudet Autopilotista.')
    : granted ? c('Monitoring allowed for ','Seurantalupa annettu botille ')+bot.name+'.'
    : current.view.busy ? c('A check is running. Try again shortly.','Tarkistus on kesken. Yritä hetken kuluttua.')
    : '';
  async function allow(){
    if(!id || !current || !prefs || message || busy) return;
    lock(true);
    try {
      const view=await native().brief!(id,{allowImap:account.session,model:prefs.model,limit:prefs.limit});
      set({...current,view});
      window.dispatchEvent(new Event('luotsi-brief'));
    } catch {fail(true);}
    finally {lock(false);}
  }
  return <section ref={panel} className="space-y-2 rounded-xl border border-border bg-surface p-3">
    <strong>{c('Allow a bot to monitor this inbox?','Saako botti seurata saapuneita viestejä?')}</strong>
    <p className="break-all">{account.email}</p>
    <p>{c('Every 15 minutes while Luotsi runs, the bot checks inbox counters only. It cannot read subjects or bodies or send mail with this permission.',
      'Botti tarkistaa Saapuneet-kansion laskurit 15 minuutin välein Luotsin ollessa käynnissä. Lupa ei anna oikeutta lukea otsikoita tai sisältöä eikä lähettää viestejä.')}</p>
    <label className="block">{c('Bot','Botti')}
      <select className="mt-1 block w-full rounded-lg border border-border bg-surface p-2" disabled={busy} value={id??''} onChange={e=>pick(e.target.value)}>
        {bots.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </label>
    {!!prefs?.limit && !message && <p>{c('Local summaries will include inbox counts.','Paikalliset koosteet sisältävät myös postilaatikon laskurit.')} Ollama · {prefs.model} · {prefs.limit} / 24 h</p>}
    <p role="status">{busy?c('Checking inbox…','Tarkistetaan saapuneita…'):message}</p>
    <div className="flex flex-wrap gap-2">
      {!message && <button type="button" className={button+' font-semibold'} disabled={busy} onClick={()=>void allow()}>{c('Allow and check','Salli ja tarkista')}</button>}
      {message && <button type="button" className={button} disabled={busy} onClick={()=>ui.openSettings('global','setting-autopilot')}>{c('Open Autopilot','Avaa Autopilot')}</button>}
      <button type="button" className={button} disabled={busy} onClick={close}>{granted?c('Close','Sulje'):c('Not now','Ei nyt')}</button>
    </div>
  </section>;
}
