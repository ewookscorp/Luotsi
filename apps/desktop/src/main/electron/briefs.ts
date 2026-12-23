// Luotsi desktop. Read-only sources, no agent tools and no hosted inference.
import type { Mailboxes } from './mailboxes';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { writeFileAtomic } from '../core/store';
import type { BriefData, BriefOptions, BriefView } from '../../preload/api';
import type { ConnectorsService } from '../core/services/connectors';

const options = z.object({
  mail:z.string().max(128), calendar:z.string().max(128),
  model:z.string().trim().max(100).refine(v => !v || (/^[a-z0-9][a-z0-9_.:/-]*$/i.test(v) && !/cloud|remote/i.test(v))),
  limit:z.number().int().min(0).max(24),
}).strict();
const data = z.object({
  focus:z.number().optional(),
  unread:z.number().optional(), important:z.number().optional(), meetings:z.number().optional(),
  next:z.number().optional(), conflicts:z.number().optional(), allDay:z.number().optional(), more:z.boolean().optional(),
});
const entry = z.object({
  prefs:options, at:z.number(), last:z.number(), pending:z.boolean(), digest:z.string(),
  result:data.optional(), summary:z.string().optional(), modelError:z.boolean(), error:z.string(),
});
const schema = z.object({
  entries:z.record(z.string(),entry),
  usage:z.record(z.string(),z.array(z.number()).max(24)),
});
type Sources = Pick<ConnectorsService,'briefSources'|'briefToken'>;
const blank = { mail:'',calendar:'',model:'',limit:0 };
const day = 86400000;
const tags = 'http://127.0.0.1:11434/api/';
const mail = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
const calendar = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const list = z.object({ messages:z.array(z.object({id:z.string()})).max(50).optional(), nextPageToken:z.string().optional() });
const events = z.object({ items:z.array(z.object({
  start:z.object({dateTime:z.string().optional(),date:z.string().optional()}),
  end:z.object({dateTime:z.string().optional(),date:z.string().optional()}),
  status:z.string().optional(), transparency:z.string().optional(),
})).max(100), nextPageToken:z.string().optional() });

async function json(url:string, signal:AbortSignal, init:RequestInit={}) {
  const response = await fetch(url,{...init,signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),redirect:'error'});
  if (!response.ok) throw Error('Request failed');
  const body = await response.text();
  if (body.length > 1000000) throw Error('Response too large');
  return JSON.parse(body) as unknown;
}
export function agenda(raw:unknown, now:number):BriefData {
  const parsed = events.parse(raw);
  const timed = parsed.items.filter(x => x.status !== 'cancelled' && x.transparency !== 'transparent');
  const ranges = timed.filter(x => x.start.dateTime).map(x => ({
    start:Date.parse(x.start.dateTime!),end:Date.parse(x.end.dateTime ?? ''),
  })).filter(x => x.end > now && x.start < now + day && x.end > x.start).sort((a,b) => a.start-b.start);
  let conflicts = 0, end = 0;
  for (const r of ranges) {
    if (r.start < end) conflicts++;
    end = Math.max(end,r.end);
  }
  const allDay=timed.filter(x => x.start.date).length;
  // Only suggest a 30-minute block if the primary calendar response covers it.
  let focus:number|undefined;
  if (!parsed.nextPageToken && !allDay && ranges.length===timed.length) {
    const half=1800000;
    for (let start=Math.ceil((now+300000)/half)*half; start+half<=now+day; start+=half) {
      const local=new Date(start);
      if (local.getHours()<8 || local.getHours()>=17 || local.getDay()===0 || local.getDay()===6) continue;
      if (!ranges.some(r=>r.start<start+half && r.end>start)) { focus=start; break; }
    }
  }
  return { meetings:ranges.length, conflicts, next:ranges.find(x => x.start >= now)?.start,
    allDay, focus, more:!!parsed.nextPageToken };
}
async function localPlan(model:string, result:BriefData, fi:boolean, signal:AbortSignal) {
  const catalog = z.object({models:z.array(z.object({name:z.string(),remote_model:z.string().optional(),remote_host:z.string().optional(),size:z.number()}))})
    .parse(await json(tags+'tags',signal));
  const local = catalog.models.find(m => m.name === model || m.name === model+':latest');
  if (!local || local.remote_model || local.remote_host || local.size < 1000000) throw Error('Local model required');
  const prompt = (fi ? 'Ehdota suomeksi kaksi konkreettista seuraavaa askelta. Älä keksi tietoja. ' :
    'Suggest two concrete next steps in English. Never invent details. ') + JSON.stringify(result);
  return z.object({response:z.string().trim().min(1).max(4000),done:z.literal(true)}).parse(
    await json(tags+'generate',signal,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:local.name,prompt,stream:false,think:false,options:{num_predict:160,num_ctx:2048}})})).response;
}

export class Briefs {
  private state:z.infer<typeof schema> = {entries:{},usage:{}};
  private running = new Map<string,AbortController>();
  constructor(private file:string,private sources:Sources,private active:(id:string)=>boolean,private fi:()=>boolean,
    private boxes?:Pick<Mailboxes,'sources'|'check'>) {
    if (existsSync(file)) {
      try { this.state = schema.parse(JSON.parse(readFileSync(file,'utf8'))); }
      catch { /* Invalid state cannot authorize reads. */ }
    }
  }
  private save() { writeFileAtomic(this.file,JSON.stringify(this.state),0o600); }
  private usage(id:string) { return (this.state.usage[id] ?? []).filter(t => t > Date.now()-day); }
  revokeMail(session:string) {
    for (const [id,e] of Object.entries(this.state.entries)) {
      if (e.prefs.mail!==session) continue;
      if (e.prefs.calendar && this.valid(id,{...e.prefs,mail:''})) this.configure(id,{...e.prefs,mail:''});
      else this.clear(id);
    }
  }
  private choices(id:string) { return [...this.sources.briefSources(id),...this.boxes?.sources() ?? []]; }
  private valid(id:string,p:BriefOptions) {
    const choices = this.choices(id);
    return (['mail','calendar'] as const).every(k => !p[k] || choices.some(s => s.kind===k && s.session===p[k]));
  }
  view(id:string):BriefView {
    const e = this.state.entries[id];
    const valid = !e || this.valid(id,e.prefs);
    return {options:e?.prefs ?? blank, sources:this.choices(id), used:this.usage(id).length,
      at:e?.at ?? 0,busy:this.running.has(id),error:valid ? e?.error ?? '' : 'access',
      data:valid ? e?.result : undefined,summary:valid ? e?.summary : undefined,
      pending:valid && !!e?.pending, modelError:!!e?.modelError};
  }
  stop(id?:string) {
    for (const [key,ctrl] of this.running) if (!id || key===id) { ctrl.abort(); this.running.delete(key); }
  }
  clear(id:string) {
    this.stop(id);
    delete this.state.entries[id];
    this.save();
  }
  dismiss(id:string) {
    const e = this.state.entries[id];
    if (e) { e.pending=false; this.save(); }
  }
  // The connection prompt can add one mailbox, never replace another grant or change model settings.
  allowImap(id:string,session:string,model:string,limit:number) {
    const prefs=this.state.entries[id]?.prefs ?? blank;
    if (!this.active(id) || this.running.has(id) || prefs.mail || prefs.model!==model ||
        prefs.limit!==limit || !this.boxes?.sources().some(s=>s.session===session)) throw Error('Check settings');
    this.configure(id,{...prefs,mail:session});
  }
  configure(id:string, raw:unknown) {
    const prefs=options.parse(raw);
    if (!this.valid(id,prefs) || (!prefs.mail && !prefs.calendar) || (prefs.limit && !prefs.model)) throw Error('Check settings');
    this.stop(id);
    this.state.entries[id]={prefs,last:0,at:0,pending:false,digest:'',error:'',modelError:false};
    this.save();
  }
  async check(id:string, force=false) {
    const e=this.state.entries[id];
    if (!e || !this.active(id) || this.running.has(id) || (!force && (e.error || Date.now()-e.last < 900000))) return false;
    const ctrl=new AbortController();
    const {signal}=ctrl;
    this.running.set(id,ctrl);
    const p=e.prefs;
    const current=()=> !signal.aborted && this.state.entries[id]===e && this.active(id);
    const guard=()=> { if (!current() || !this.valid(id,p)) throw Error('Stopped'); };
    const read=async (kind:'mail'|'calendar',url:string) => {
      guard();
      const token=await this.sources.briefToken(id,p[kind],kind);
      guard();
      return json(url,signal,{headers:{Authorization:'Bearer '+token}});
    };
    try {
      e.last=Date.now();
      const now=e.last;
      const result:BriefData={};
      const fingerprint:string[]=[];
      if (p.mail.startsWith('imap:')) {
        guard();
        if (!this.boxes) throw Error('Unavailable');
        const status=await this.boxes.check(p.mail,signal);
        guard();
        result.unread=status.unread;
        fingerprint.push(status.revision);
      } else if (p.mail) {
        const base=mail+'?labelIds=INBOX&labelIds=UNREAD&maxResults=50&fields=messages(id),nextPageToken';
        const inbox=list.parse(await read('mail',base));
        const priority=list.parse(await read('mail',base+'&labelIds=IMPORTANT'));
        result.unread=inbox.messages?.length ?? 0;
        result.important=priority.messages?.length ?? 0;
        result.more=!!inbox.nextPageToken || !!priority.nextPageToken;
        fingerprint.push(...(inbox.messages ?? []).map(m=>m.id).sort());
      }
      if (p.calendar) {
        const query=new URLSearchParams({timeMin:new Date(now).toISOString(),timeMax:new Date(now+day).toISOString(),
          singleEvents:'true',orderBy:'startTime',maxResults:'100',fields:'items(start,end,status,transparency),nextPageToken'});
        const a=agenda(await read('calendar',calendar+'?'+query.toString()),now);
        Object.assign(result,a,{more:!!result.more || !!a.more});
      }
      guard();
      const digest=createHash('sha256').update(JSON.stringify([{...result,focus:undefined},fingerprint])).digest('hex');
      const changed=e.digest!==digest;
      if (changed) {
        e.summary=undefined;
        e.modelError=false;
        const used=this.usage(id);
        if (p.limit && used.length < p.limit) {
          this.state.usage[id]=[...used,Date.now()];
          this.save(); // Reserve before inference. Cancellation and errors cannot refund a call.
          try { const summary=await localPlan(p.model,{...result,focus:undefined},this.fi(),signal); guard(); e.summary=summary; }
          catch { guard(); e.modelError=true; }
        }
      }
      guard();
      Object.assign(e,{at:now,result,digest,error:'',pending:e.pending || changed});
      this.save();
      return changed;
    } catch {
      if (current()) {
        e.error=this.valid(id,p) ? 'read' : 'access';
        e.summary=undefined; e.result=undefined; e.pending=false; e.digest='';
        this.save();
      }
      return false;
    } finally { if (this.running.get(id)===ctrl) this.running.delete(id); }
  }
  async tick(ids:string[]) {
    let updated=false;
    for (const id of Object.keys(this.state.entries)) {
      if (!ids.includes(id)) { this.clear(id); continue; }
      if (await this.check(id)) updated=true;
    }
    return updated;
  }
}
