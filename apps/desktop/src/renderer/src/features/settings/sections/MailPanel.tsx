// Luotsi · manual SMTP and local, opt-in IMAP checks.
import { MailMonitoring } from './MailMonitoring';
import { useState, useEffect } from 'react';
import { native } from '../../../lib/native';
import { luotsiText as c } from '../../../lib/luotsiText';
import type { MailView, MailAction } from '../../../../../preload/api';

// Applied only on explicit selection. Never infer a provider from an address.
const providers=[
  {id:'ovh',name:'OVHcloud MX Plan (EU)',imap:'imap.mail.ovh.net',smtp:'smtp.mail.ovh.net',port:587,app:false},
  {id:'ionos',name:'IONOS Mail (.com)',imap:'imap.ionos.com',smtp:'smtp.ionos.com',port:465,app:false},
  {id:'gmail',name:'Gmail',imap:'imap.gmail.com',smtp:'smtp.gmail.com',port:587,app:true},
  {id:'yahoo',name:'Yahoo Mail',imap:'imap.mail.yahoo.com',smtp:'smtp.mail.yahoo.com',port:465,app:true},
  {id:'fastmail',name:'Fastmail',imap:'imap.fastmail.com',smtp:'smtp.fastmail.com',port:465,app:true},
] as const;
const input='block w-full rounded-lg border border-border bg-surface p-2';
const button='rounded-full border border-border px-3 py-1.5 hover:bg-surface disabled:opacity-50';
export function MailPanel() {
  const api=native().mailbox;
  const [view,set]=useState<MailView>();
  const [provider,choose]=useState('');
  const preset=providers.find(p=>p.id===provider);
  const [imap,read]=useState(false);
  const [smtp,send]=useState(false);
  const [busy,lock]=useState(false);
  const [notice,show]=useState('');
  const [feedback,report]=useState('');
  const [prompt,offer]=useState('');
  useEffect(()=>{
    if (api) void api('list').then(set).catch(()=>set({accounts:[],error:'locked'}));
  },[api]);
  if (!api || !view) return null;
  const errors={
    locked:c('Secure storage unavailable. Check your system keychain.','Suojattu tallennus ei onnistu. Tarkista järjestelmän avainnippu.'),
    invalid:c('Check the fields and make sure this address is new.','Tarkista tiedot ja varmista, ettei osoitetta ole jo lisätty.'),
    imap:c('IMAP failed. Check the mailbox password and server.','IMAP-yhteys epäonnistui. Tarkista postilaatikon salasana ja palvelin.'),
    smtp:c('SMTP failed. Check the password, server and port.','SMTP-yhteys epäonnistui. Tarkista salasana, palvelin ja portti.'),
    smtpAuth:c('SMTP sign-in failed. Check the mailbox or app password and SMTP access.','SMTP-kirjautuminen epäonnistui. Tarkista posti- tai sovellussalasana ja tilin SMTP-käyttöoikeus.'),
    smtpTls:c('SMTP encryption failed. Check the server name, certificate and port.','SMTP-yhteyden salaus epäonnistui. Tarkista palvelimen nimi, varmenne ja portti.'),
    smtpNetwork:c('Cannot reach the SMTP server. Check the network, server and port.','SMTP-palvelimeen ei saada yhteyttä. Tarkista verkko, palvelin ja portti.'),
    smtpRejected:c('The SMTP server rejected the message. Check the recipient and sending limits.','SMTP-palvelin hylkäsi viestin. Tarkista vastaanottaja ja lähetysrajat.'),
    cancel:c('Cancelled. Nothing sent.','Peruutettu. Viestiä ei lähetetty.'),
    send:c('Delivery uncertain. Check before retrying.','Lähetyksen tila on epäselvä. Tarkista ennen uutta yritystä.'),
  };
  async function run(action:MailAction,form?:HTMLFormElement) {
    lock(true); show('');
    report(action!=='list' && 'session' in action && action.type!=='remove'?action.session:'');
    set({accounts:view!.accounts});
    try {
      const result=await api!(action);
      set(result);
      if (result.error) return;
      if(action!=='list' && (action.type==='verifySmtp' || action.type==='setSmtp')){
        show((action.type==='setSmtp'?c('Settings saved. ','Asetukset tallennettu. '):'')+
          c('SMTP connection and sign-in succeeded. No email was sent.','SMTP-yhteys ja kirjautuminen onnistuivat. Viestiä ei lähetetty.'));
        return;
      }
      form?.reset();
      if (action!=='list' && action.type==='add') {
        choose(''); read(false); send(false);
        const added=result.accounts.find(a=>a.email===action.email && a.imap);
        offer(added?.session ?? '');
      }
      window.dispatchEvent(new Event('luotsi-brief'));
      show(action!=='list' && action.type==='send'?c('Accepted by SMTP server.','SMTP-palvelin vastaanotti viestin.'):
        action!=='list' && action.type==='remove'?c('Disconnected.','Yhteys poistettu.'):c('Connected.','Yhdistetty.'));
    } catch { show(c('Operation failed. Check status before retrying.','Toiminto epäonnistui. Tarkista tilanne ennen uutta yritystä.')); }
    finally {lock(false);}
  }
  const status=<p role="status" className="mt-2">{busy?c('Please wait…','Odota hetki…'):view.error?errors[view.error]:notice}</p>;
  return <details className="my-3 rounded-xl border border-border p-3 text-note">
    <summary className="cursor-pointer font-semibold">{c('Email','Sähköposti')} (IMAP / SMTP) · {view.accounts.length}</summary>
    <p className="my-3 text-muted">{c('For automatic checks, go to Bots → Autopilot, select a bot and mailbox, then Allow and check. Revoke there at any time.',
      'Ota seuranta käyttöön kohdassa Botit → Autopilot. Valitse botti ja postilaatikko ja paina Salli ja tarkista. Voit perua luvan samasta paikasta.')}</p>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
    {view.accounts.map(a=><div key={a.session} className="space-y-2 border-t border-border pt-3">
      <strong className="break-all">{a.email}</strong>
      {a.imap && (prompt===a.session
        ? <MailMonitoring account={a} close={()=>offer('')}/>
        : <button type="button" className={button+' ml-2'} onClick={()=>offer(a.session)}>
            {c('Bot monitoring','Botin seurantalupa')}
          </button>)}
      <p>{[a.imap && 'IMAP · '+a.imap+':'+a.imapPort,a.smtp && 'SMTP · '+a.smtp+':'+a.port].filter(Boolean).join(' / ')}</p>
      {a.smtp && <button className={button} type="button" onClick={()=>void run({type:'verifySmtp',session:a.session})}>
        {c('Check SMTP connection','Tarkista SMTP-yhteys')}
      </button>}
      <details>
        <summary className="cursor-pointer">{a.smtp?c('Edit SMTP settings','Muokkaa SMTP-asetuksia'):c('Add SMTP sending','Lisää SMTP-lähetys')}</summary>
        <form className="space-y-2" autoComplete="off" onSubmit={e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const f=new FormData(form);
          const port=Number(f.get('port'));
          if(port!==465 && port!==587) return;
          const password=form.querySelector<HTMLInputElement>('input[type=password]')!;
          void run({type:'setSmtp',session:a.session,smtp:String(f.get('smtp')).trim(),port,password:password.value});
          password.value='';
        }}>
          <p>{c('Use the password for this SMTP server. IMAP and monitoring stay unchanged.',
            'Käytä tämän SMTP-palvelimen salasanaa. IMAP-asetukset ja seurantaluvat säilyvät.')}</p>
          <label className="block">{c('SMTP server','SMTP-palvelin')}<input className={input} name="smtp" defaultValue={a.smtp} required/></label>
          <label className="block">{c('Port and encryption','Portti ja salaus')}
            <select className={input} name="port" defaultValue={a.port??''} required>
              <option value="" disabled>{c('Choose','Valitse')}</option><option value="587">587 STARTTLS</option><option value="465">465 TLS</option>
            </select></label>
          <label className="block">{c('SMTP password','SMTP-salasana')}<input className={input} type="password" autoComplete="off" required/></label>
          <button className={button}>{c('Test and save','Testaa ja tallenna')}</button>
        </form>
      </details>
      {a.smtp && <details><summary className="cursor-pointer">{c('Write email','Kirjoita sähköposti')}</summary>
        <form className="space-y-2" onSubmit={e=>{
          e.preventDefault();
          const f=new FormData(e.currentTarget);
          void run({type:'send',session:a.session,to:String(f.get('to')),subject:String(f.get('subject')),text:String(f.get('text'))},e.currentTarget);
        }}>
          <label className="block">{c('To','Vastaanottaja')}<input className={input} name="to" type="email" required /></label>
          <label className="block">{c('Subject','Aihe')}<input className={input} name="subject" required maxLength={200}/></label>
          <textarea className={input} aria-label={c('Message','Viesti')} name="text" rows={5} maxLength={4000} required/>
          <button className={button}>{c('Review before sending','Tarkista ennen lähetystä')}</button>
        </form></details>}
      {feedback===a.session && status}
      <button className={button} type="button" onClick={()=>void run({type:'remove',session:a.session})}>{c('Disconnect and stop checks','Poista yhteys ja lopeta seuranta')}</button>
    </div>)}
    {view.error!=='locked' && <form className="space-y-2 border-t border-border pt-3" autoComplete="off" onSubmit={e=>{
      e.preventDefault();
      const f=e.currentTarget;
      const values=new FormData(f);
      const get=(name:string)=>String(values.get(name)??'').trim();
      const password=f.querySelector<HTMLInputElement>('input[type=password]')!;
      const port=Number(get('port'));
      if (!provider || (!imap && !smtp) || (imap && (!get('imap') || !get('imapPort'))) ||
          (smtp && (!get('smtp') || (port!==465 && port!==587)))) return;
      void run({type:'add',email:get('email'),password:password.value,imap:get('imap'),smtp:get('smtp'),
        imapPort:imap?Number(get('imapPort')):null,port:port===465||port===587?port:null},f);
      password.value='';
    }}>
      <strong>{c('Add a mailbox','Lisää postilaatikko')}</strong>
      <label className="block">{c('Email provider','Sähköpostipalvelu')}
        <select className={input} name="provider" required value={provider} onChange={e=>{choose(e.target.value);show('');}}>
          <option value="" disabled>{c('Choose a provider','Valitse palvelu')}</option>
          {providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom">{c('Other · manual settings','Muu · omat asetukset')}</option>
        </select>
      </label>
      <p className="text-muted">{c('Choose a provider to fill in server details or select Other to enter your own. Credentials are encrypted on this device.',
        'Valitse palvelu, niin Luotsi täyttää palvelintiedot. Valitse Muu, jos haluat syöttää tiedot itse. Tunnukset tallennetaan salattuina tälle laitteelle.')}</p>
      {preset?.app && <p>{provider==='gmail'
        ? c('Use a Google app password. This requires two-step verification and an account that allows app passwords.',
            'Käytä Googlen sovellussalasanaa. Tilillä pitää olla kaksivaiheinen vahvistus ja lupa käyttää sovellussalasanoja.')
        : c('Create an app password in your email account settings.','Luo sovellussalasana sähköpostitilisi asetuksissa.')}</p>}
      <label className="block">{c('Email address','Sähköpostiosoite')}<input className={input} type="email" name="email" required/></label>
      <fieldset key={provider} disabled={!provider} className="min-w-0 space-y-2">
      <label className="block">{preset?.app?c('App password','Sovellussalasana'):c('Mailbox password','Postilaatikon salasana')}<input className={input} type="password" autoComplete="off" required/></label>
      <label className="block"><input type="checkbox" checked={imap} onChange={e=>read(e.target.checked)}/> IMAP · {c('Inbox counters','Saapuneiden laskurit')}</label>
      {imap && <>
        <label className="block">{c('IMAP server','IMAP-palvelin')}<input className={input} name="imap" defaultValue={preset?.imap ?? ''} readOnly={!!preset} required/></label>
        <label className="block">{c('IMAP port (TLS)','IMAP-portti (TLS)')}<input type="number" min="1" max="65535" className={input} name="imapPort" defaultValue={preset?993:''} readOnly={!!preset} required/></label>
      </>}
      <label className="block"><input type="checkbox" checked={smtp} onChange={e=>send(e.target.checked)}/> SMTP · {c('Send with confirmation','Lähetys vahvistuksella')}</label>
      {smtp && <>
        <label className="block">{c('SMTP server','SMTP-palvelin')}<input className={input} name="smtp" defaultValue={preset?.smtp ?? ''} readOnly={!!preset} required/></label>
        <label className="block">{c('SMTP port and encryption','SMTP-portti ja salaus')}
        {preset?<><input className={input} readOnly value={preset.port===465?'465 TLS':'587 STARTTLS'}/><input type="hidden" name="port" value={preset.port}/></>:<select className={input} name="port" required defaultValue=""><option value="" disabled>{c('Choose','Valitse')}</option><option value="587">587 STARTTLS</option><option value="465">465 TLS</option></select>}</label></>}
      </fieldset>
      <button disabled={!provider||(!imap&&!smtp)} className={button}>{c('Test and connect','Testaa ja yhdistä')}</button>
    </form>}
    </fieldset>
    {!feedback && status}
  </details>;
}
