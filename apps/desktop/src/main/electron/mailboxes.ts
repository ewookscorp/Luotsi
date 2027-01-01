// Luotsi · local mail connections. Only INBOX counters are exposed to Briefs.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import { writeFileAtomic } from '../core/store';
import type { MailView } from '../../preload/api';

const address=z.string().max(254).email().regex(/^[^\s<>,;:\r\n]+$/);
const host=z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^$/i);
const account=z.object({
  email:address, imap:host, smtp:host, imapPort:z.number().int().min(1).max(65535).nullable(),
  port:z.union([z.literal(465),z.literal(587)]).nullable(),
  password:z.string().min(1).max(2048).regex(/^[^\r\n\0]+$/),
});
const record=account.extend({session:z.string().startsWith('imap:'),smtpPassword:account.shape.password.optional()});
type Account=z.infer<typeof account>;
const send=z.object({type:z.literal('send'),session:z.string(),to:address,
  subject:z.string().trim().min(1).max(200).regex(/^[^\r\n\0]+$/),
  text:z.string().trim().min(1).max(4000).regex(/^[^\0]+$/)}).strict();
const action=z.discriminatedUnion('type',[send,account.extend({type:z.literal('add')}).strict(),
  z.object({type:z.literal('verifySmtp'),session:z.string()}).strict(),
  z.object({type:z.literal('setSmtp'),session:z.string(),smtp:host.min(1),port:account.shape.port.unwrap(),password:account.shape.password}).strict(),
  z.object({type:z.literal('remove'),session:z.string()}).strict()]);
type Box={encrypt(s:string):string;decrypt(s:string):string};
const tls={rejectUnauthorized:true,minVersion:'TLSv1.2' as const};

async function status(a:Account,signal:AbortSignal) {
  signal.throwIfAborted();
  if (!a.imapPort) throw Error('Missing IMAP port');
  const client=new ImapFlow({host:a.imap,port:a.imapPort,secure:true,tls,logger:false,disableAutoIdle:true,
    auth:{user:a.email,pass:a.password},connectionTimeout:12000,greetingTimeout:12000,socketTimeout:20000});
  client.on('error',()=>client.close());
  const close=()=>client.close();
  signal.addEventListener('abort',close,{once:true});
  try {
    await client.connect();
    signal.throwIfAborted();
    const s=await client.status('INBOX',{unseen:true,uidNext:true,uidValidity:true});
    signal.throwIfAborted();
    if (!s || s.unseen===undefined || !Number.isSafeInteger(s.unseen) || s.unseen<0) throw Error('Invalid status');
    return {unread:s.unseen,revision:String(s.uidValidity)+'/'+String(s.uidNext)};
  } finally { signal.removeEventListener('abort',close); close(); }
}
function transport(a:Account & {smtpPassword?:string|undefined}) {
  if (!a.port) throw Error('Missing SMTP port');
  return createTransport({host:a.smtp,port:a.port,secure:a.port===465,requireTLS:a.port===587,tls,
    auth:{user:a.email,pass:a.smtpPassword??a.password},connectionTimeout:12000,greetingTimeout:12000,socketTimeout:20000,
    disableFileAccess:true,disableUrlAccess:true});
}

// Keep server responses, addresses and credentials out of the renderer.
function mailError(err:unknown,stage:NonNullable<MailView['error']>) {
  if ((stage!=='smtp' && stage!=='send') || !err || typeof err!=='object') return stage;
  const {code,responseCode}=err as {code?:string;responseCode?:number};
  if (code==='EAUTH' || responseCode===535) return 'smtpAuth';
  if (code==='ETLS' || /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_SSL/.test(code??'')) return 'smtpTls';
  if (stage==='smtp' && ['EDNS','ENOTFOUND','ECONNECTION','ETIMEDOUT','ECONNREFUSED','ESOCKET'].includes(code??'')) return 'smtpNetwork';
  if (stage==='send' && responseCode && responseCode>=400 && responseCode<600) return 'smtpRejected';
  return stage;
}

export class Mailboxes {
  private rows:z.infer<typeof record>[]=[];
  private busy=false;
  constructor(private file:string,private box:Box|undefined) {
    if (box && existsSync(file)) {
      try {
        const stored=JSON.parse(box.decrypt(readFileSync(file,'utf8')));
        // Preserve the fixed TLS endpoint used by existing connections in the first preview.
        this.rows=record.array().parse(stored.map((row:Record<string,unknown>)=>
          'imapPort' in row ? row : {...row,imapPort:row.imap?993:null,port:row.smtp?row.port:null}));
      }
      catch { this.box=undefined; }
    }
  }
  private save(rows:typeof this.rows) {
    if (!this.box) throw Error('Locked');
    writeFileAtomic(this.file,this.box.encrypt(JSON.stringify(rows)),0o600);
    this.rows=rows;
  }
  sources() {
    return this.rows.filter(a=>a.imap).map(a=>({id:a.session,session:a.session,kind:'mail' as const,label:'IMAP · '+a.email}));
  }
  async check(session:string,signal:AbortSignal) {
    const a=this.rows.find(r=>r.session===session && r.imap);
    if (!a) throw Error('Disconnected');
    return status(a,AbortSignal.any([signal,AbortSignal.timeout(30000)]));
  }
  async run(raw:unknown,confirm:(detail:string)=>Promise<boolean>,revoke:(session:string)=>void):Promise<MailView> {
    const view=():MailView=>({accounts:this.rows.map(({email,imap,imapPort,smtp,port,session})=>({email,imap,imapPort,smtp,port,session}))});
    if (!this.box) return {accounts:[],error:'locked'};
    if (raw==='list') return view();
    const parsed=action.safeParse(raw);
    if (!parsed.success || this.busy) return {...view(),error:'invalid'};
    this.busy=true;
    let error:NonNullable<MailView['error']>='invalid';
    try {
      const p=parsed.data;
      if (p.type==='add') {
        if (!!p.imap!==!!p.imapPort || !!p.smtp!==!!p.port || (!p.imap && !p.smtp) || this.rows.some(r=>r.email.toLowerCase()===p.email.toLowerCase())) return {...view(),error};
        if (p.imap) { error='imap'; await status(p,AbortSignal.timeout(30000)); }
        if (p.smtp) { error='smtp'; await transport(p).verify(); }
        error='locked';
        this.save([...this.rows,record.parse({...p,session:'imap:'+randomUUID()})]);
      } else {
        const a=this.rows.find(r=>r.session===p.session);
        if (!a) return {...view(),error};
        if (p.type==='verifySmtp') {
          if (!a.smtp || !a.port) return {...view(),error};
          error='smtp';
          await transport(a).verify();
        } else if (p.type==='setSmtp') {
          // A new server only receives credentials entered for this change.
          const next={...a,smtp:p.smtp,port:p.port,smtpPassword:p.password};
          error='smtp';
          await transport(next).verify();
          error='locked';
          this.save(this.rows.map(row=>row===a?next:row));
        } else if (p.type==='remove') {
          this.save(this.rows.filter(r=>r!==a));
          revoke(a.session);
        } else {
          if (!a.smtp) return {...view(),error};
          if (!await confirm(a.email+' → '+p.to+'\n\n'+p.subject+'\n\n'+p.text)) return {...view(),error:'cancel'};
          error='send';
          await transport(a).sendMail({from:a.email,to:p.to,subject:p.subject,text:p.text});
        }
      }
      return view();
    } catch (err) { return {...view(),error:mailError(err,error)}; }
    finally { this.busy=false; }
  }
}
