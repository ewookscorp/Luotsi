// Luotsi · offline provider and quota checks.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Briefs, agenda } from './briefs';

const prefs={mail:'s1',calendar:'s2',limit:1,model:'example'};
let dir:string, file:string, jobs:Briefs, enabled:boolean, signedIn:boolean, revision:number;
const source = {
  briefSources:(id:string) => signedIn && id==='bot' ? [
    {id:'one',session:'s1',kind:'mail' as const,label:'mail'},
    {id:'two',session:'s2',kind:'calendar' as const,label:'calendar'},
  ] : [],
  briefToken:async ()=>'fake-secret',
};
const open=()=>new Briefs(file,source,()=>enabled,()=>false);
const request=vi.fn(async (url:string, init:RequestInit) => {
  if (url.startsWith('http://127.0.0.1:11434/')) {
    expect(init.headers ?? {}).not.toHaveProperty('Authorization');
    if(url.endsWith('/tags')) return Response.json({models:[{name:'example:latest',size:5000000}]});
    expect(String(init.body)).not.toMatch(/sensitive|secret|message-id/);
    return Response.json({done:true,response:'Plan'});
  }
  expect(init.method ?? 'GET').toBe('GET');
  expect(init.headers).toEqual({Authorization:'Bearer fake-secret'});
  if(url.includes('gmail.googleapis.com')) return Response.json({messages:[{id:'message-id-'+revision,subject:'sensitive'}]});
  return Response.json({items:[]});
});
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'luotsi-brief-')); file=join(dir,'brief.json');
  enabled=true; signedIn=true; revision=0;
  request.mockClear(); vi.stubGlobal('fetch',request);
  jobs=open();
});
afterEach(()=>{ vi.unstubAllGlobals(); vi.useRealTimers(); rmSync(dir,{recursive:true,force:true}); });

it('plans a weekday block after meetings and avoids incomplete calendars',()=>{
  const now=new Date(2026,1,2,8,55).getTime();
  const items=[{start:{dateTime:new Date(2026,1,2,9).toISOString()},end:{dateTime:new Date(2026,1,2,10).toISOString()}}];
  expect(agenda({items},now).focus).toBe(new Date(2026,1,2,10).getTime());
  expect(agenda({items,nextPageToken:'more'},now).focus).toBeUndefined();
});

it('detects conflicts without counting back-to-back, cancelled or free events',()=>{
  const now=Date.now();
  const event=(a:number,b:number)=>({start:{dateTime:new Date(now+a*60000).toISOString()},end:{dateTime:new Date(now+b*60000).toISOString()}});
  const result=agenda({items:[event(5,15),event(15,35),event(20,25),{...event(7,11),status:'cancelled'},
    {...event(8,12),transparency:'transparent'},{start:{date:'2026-01-01'},end:{date:'2026-01-02'}}]},now);
  expect(result).toMatchObject({meetings:3,conflicts:1,next:now+5*60000,allDay:1});
});
it('prepares a private summary, deduplicates, and enforces a rolling limit even after clearing',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  jobs.configure('bot',prefs);
  await jobs.tick(['bot']);
  expect(jobs.view('bot')).toMatchObject({data:{unread:1,important:1},used:1,pending:true,summary:'Plan'});
  expect(request.mock.calls.filter(([url])=>url.endsWith('generate'))).toHaveLength(1);
  jobs.dismiss('bot');
  await jobs.check('bot',true);
  expect(jobs.view('bot').pending).toBe(false);
  revision++;
  jobs.clear('bot'); jobs=open(); jobs.configure('bot',prefs);
  await jobs.check('bot',true);
  expect(request.mock.calls.filter(([url])=>url.endsWith('generate'))).toHaveLength(1);
  expect(readFileSync(file,'utf8')).not.toMatch(/secret|sensitive|message-id/);
  vi.setSystemTime(Date.now()+86400001);
  revision++;
  await jobs.tick(['bot']);
  expect(request.mock.calls.filter(([url])=>url.endsWith('generate'))).toHaveLength(2);
});
it('rejects wrong identities, remote model names and invalid budgets',()=>{
  for (const value of [{mail:'s2'},{limit:25},{limit:-1},{model:'model:cloud'},{model:'https://remote'}])
    expect(()=>jobs.configure('bot',{...prefs,...value})).toThrow();
  expect(()=>jobs.configure('other',prefs)).toThrow();
  expect(request).not.toHaveBeenCalled();
});
it('never makes model requests at zero, checks only authorized sources and pauses on revocation',async()=>{
  jobs.configure('bot',{...prefs,calendar:'',limit:0});
  enabled=false; await jobs.tick(['bot']); expect(request).not.toHaveBeenCalled();
  enabled=true; await jobs.tick(['bot']); await jobs.tick(['bot']);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([u])=>u.startsWith('https://gmail.googleapis.com/'))).toBe(true);
  signedIn=false; await jobs.check('bot',true);
  expect(jobs.view('bot').error).toBe('access');
  expect(jobs.view('bot').data).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
});
it('drops in-flight results after cancellation and never launches inference',async()=>{
  jobs.configure('bot',prefs);
  const pending=jobs.check('bot',true);
  jobs.stop('bot');
  await pending;
  expect(jobs.view('bot')).toMatchObject({at:0,used:0,busy:false});
  expect(request.mock.calls.every(([u])=>!u.includes('127.0.0.1'))).toBe(true);
});
it('fails closed on a hosted Ollama tag and reserves failed attempts',async()=>{
  jobs.configure('bot',{...prefs,mail:''});
  request.mockResolvedValueOnce(Response.json({items:[]}))
    .mockResolvedValueOnce(Response.json({models:[{name:'example',size:3000000,remote_host:'cloud'}]}));
  await jobs.tick(['bot']);
  expect(jobs.view('bot')).toMatchObject({modelError:true,used:1});
  expect(request).toHaveBeenCalledTimes(2);
});
