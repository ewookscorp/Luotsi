// Luotsi · no external mailbox or message delivery.
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Mailboxes } from './mailboxes';
import { Briefs } from './briefs';

const fake=vi.hoisted(()=>({
  status:vi.fn(async()=>({unseen:2,uidNext:4,uidValidity:1n})),
  connect:vi.fn(),close:vi.fn(),verify:vi.fn(),sendMail:vi.fn(),options:vi.fn(),
}));
vi.mock('imapflow',()=>({ImapFlow:class {
  on=vi.fn(); status=fake.status; connect=fake.connect; close=fake.close;
}}));
vi.mock('nodemailer',()=>({createTransport:(opts:unknown)=>{fake.options(opts);return fake;}}));
const add={type:'add',email:'mail@example.org',imap:'imap.example.org',smtp:'smtp.example.org',imapPort:993,port:587,password:'dummy-secret'};
const box={encrypt:(s:string)=>Buffer.from(s).toString('base64'),decrypt:(s:string)=>Buffer.from(s,'base64').toString()};
const cancel=async()=>false;
let dir:string,file:string,mail:Mailboxes;
beforeEach(()=>{
  vi.clearAllMocks();
  dir=mkdtempSync(join(tmpdir(),'luotsi-mail-'));
  file=join(dir,'mailboxes.enc');
  mail=new Mailboxes(file,box);
});
afterEach(()=>{vi.useRealTimers();rmSync(dir,{recursive:true,force:true});});
const run=(a:unknown)=>mail.run(a,cancel,vi.fn());
it('adds and retests SMTP without sending, exposing secrets or replacing IMAP',async()=>{
  const {session}=(await run({...add,smtp:'',port:null})).accounts[0]!;
  const test={type:'verifySmtp',session};
  expect((await run(test)).error).toBe('invalid');
  const edit={type:'setSmtp',session,smtp:add.smtp,port:465,password:'smtp-secret'};
  const result=await run(edit);
  expect(result.error).toBeUndefined();
  expect(result.accounts[0]).toMatchObject({imap:add.imap,session,smtp:add.smtp,port:465});
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(mail.sources()[0]?.session).toBe(session);
  mail=new Mailboxes(file,box);
  const confirm=vi.fn(), revoke=vi.fn();
  expect(await mail.run(test,confirm,revoke)).toEqual(result);
  expect(fake.options).toHaveBeenLastCalledWith(expect.objectContaining({secure:true,port:465,auth:{user:add.email,pass:edit.password}}));
  expect(fake.verify).toHaveBeenCalledTimes(2);
  expect(confirm).not.toHaveBeenCalled();
  expect(revoke).not.toHaveBeenCalled();
  expect(fake.sendMail).not.toHaveBeenCalled();
  expect((await run({...test,smtp:'other.example.org'})).error).toBe('invalid');
  expect((await run({...test,session:'imap:missing'})).error).toBe('invalid');
  expect(fake.verify).toHaveBeenCalledTimes(2);
});
it('reports SMTP failure categories without changing working settings or returning server text',async()=>{
  const result=await run(add);
  const session=result.accounts[0]!.session;
  for(const [code,error] of [['EAUTH','smtpAuth'],['ETLS','smtpTls'],['ETIMEDOUT','smtpNetwork']]){
    fake.verify.mockRejectedValueOnce(Object.assign(Error(add.password),{code}));
    expect(await run({type:'setSmtp',session,smtp:'new.example.org',port:465,password:'new'})).toEqual({...result,error});
  }
  expect(await run({type:'verifySmtp',session})).toEqual(result);
  expect(fake.options).toHaveBeenLastCalledWith(expect.objectContaining({host:add.smtp,port:587,auth:{user:add.email,pass:add.password}}));
  expect(fake.sendMail).not.toHaveBeenCalled();
});
it('checks only counters, verifies TLS SMTP without sending and restores sealed settings',async()=>{
  const result=await run(add);
  expect(result.error).toBeUndefined();
  expect(fake.status).toHaveBeenCalledWith('INBOX',{unseen:true,uidNext:true,uidValidity:true});
  expect(fake.options).toHaveBeenCalledWith(expect.objectContaining({port:587,requireTLS:true,secure:false}));
  expect(fake.verify).toHaveBeenCalledOnce();
  expect(fake.sendMail).not.toHaveBeenCalled();
  expect(JSON.stringify(result)+readFileSync(file,'utf8')).not.toContain(add.password);
  expect(await new Mailboxes(file,box).run('list',cancel,vi.fn())).toEqual(result);
});
it('requires explicit ports before making a connection',async()=>{
  expect((await run({...add,imapPort:null})).error).toBe('invalid');
  expect((await run({...add,port:null})).error).toBe('invalid');
  expect(fake.connect).not.toHaveBeenCalled();
  expect(fake.verify).not.toHaveBeenCalled();
});
it('fails closed without keychain or when authentication fails',async()=>{
  expect((await new Mailboxes(file,undefined).run(add,cancel,vi.fn())).error).toBe('locked');
  expect(fake.connect).not.toHaveBeenCalled();
  fake.connect.mockRejectedValueOnce(Error(add.password));
  expect(await run(add)).toEqual({error:'imap',accounts:[]});
  expect(fake.close).toHaveBeenCalled();
  expect(fake.verify).not.toHaveBeenCalled();
});
it('requires confirmation of one exact message even for SMTP-only mailboxes',async()=>{
  const session=(await run({...add,imap:'',imapPort:null})).accounts[0]!.session;
  expect(mail.sources()).toEqual([]);
  const draft={type:'send',session,to:'user@example.org',subject:'Hello',text:'Hi'};
  expect((await run(draft)).error).toBe('cancel');
  expect((await run({...draft,subject:'Hello\r\nBcc: other@example.org'})).error).toBe('invalid');
  expect(fake.sendMail).not.toHaveBeenCalled();
  await mail.run(draft,async detail=>detail.includes('user@example.org\n\nHello\n\nHi'),vi.fn());
  expect(fake.sendMail).toHaveBeenCalledOnce();
});
it('adds only IMAP and protects existing grants, pause and summary settings',async()=>{
  const session=(await run(add)).accounts[0]!.session;
  const sources={briefSources:()=>[{id:'c',kind:'calendar' as const,session:'cal',label:'Calendar'}],briefToken:vi.fn()};
  let active=false;
  const briefs=new Briefs(join(dir,'briefs.json'),sources,()=>active,()=>false,mail);
  const options={calendar:'cal',mail:'',model:'local',limit:2};
  briefs.configure('one',options);
  const grant=()=>briefs.allowImap('one',session,'local',2);
  expect(grant).toThrow();
  active=true;
  expect(()=>briefs.allowImap('one',session,'',0)).toThrow();
  expect(()=>briefs.allowImap('one','imap:missing','local',2)).toThrow();
  grant();
  expect(briefs.view('one').options).toEqual({...options,mail:session});
  const other=(await run({...add,email:'other@example.org'})).accounts[1]!.session;
  expect(()=>briefs.allowImap('one',other,'local',2)).toThrow();
  expect(briefs.view('one').options.mail).toBe(session);
});
it('monitors only after grant, respects pause and interval, and invalidates old grants on removal',async()=>{
  vi.useFakeTimers();
  const a={...add,smtp:'',port:null};
  const session=(await run(a)).accounts[0]!.session;
  const google={briefSources:()=>[],briefToken:vi.fn()};
  let active=true;
  const briefs=new Briefs(join(dir,'briefs.json'),google,()=>active,()=>false,mail);
  const tick=()=>briefs.tick(['one','two']);
  fake.status.mockClear();
  await tick();
  expect(fake.status).not.toHaveBeenCalled();
  briefs.configure('one',{mail:session,calendar:'',limit:0,model:''});
  expect(await tick()).toBe(true);
  expect(briefs.view('one').data).toEqual({unread:2});
  expect(briefs.view('two').data).toBeUndefined();
  await tick();
  active=false;
  vi.advanceTimersByTime(900000);
  await tick();
  expect(fake.status).toHaveBeenCalledOnce();
  active=true;
  fake.status.mockResolvedValueOnce({unseen:2,uidNext:5,uidValidity:1n});
  expect(await tick()).toBe(true);
  expect(google.briefToken).not.toHaveBeenCalled();
  await mail.run({type:'remove',session},cancel,s=>briefs.revokeMail(s));
  expect(briefs.view('one').options.mail).toBe('');
  expect((await run(a)).accounts[0]!.session).not.toBe(session);
  fake.status.mockClear();
  vi.advanceTimersByTime(900000);
  await tick();
  expect(fake.status).not.toHaveBeenCalled();
});
