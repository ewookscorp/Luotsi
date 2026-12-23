// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect,it,vi } from 'vitest';
import { MailPanel } from './MailPanel';

const mailbox=vi.hoisted(()=>vi.fn());
vi.mock('../../../lib/native',()=>({native:()=>({mailbox})}));
vi.mock('../../../lib/luotsiText',()=>({luotsiText:(_:string,fi:string)=>fi}));

it('starts blank and submits only the selected protocol with user-entered settings',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  mailbox.mockResolvedValue({accounts:[]});
  const el=document.createElement('div');
  const root=createRoot(el);
  try {
    await act(async()=>root.render(<MailPanel/>));
    expect(el.textContent).toContain('Botit → Autopilot');
    const form=el.querySelector('form')!;
    const provider=form.querySelector<HTMLSelectElement>('[name=provider]')!;
    expect(provider.value).toBe('');
    await act(async()=>{provider.value='custom';provider.dispatchEvent(new Event('change',{bubbles:true}));});
    const password=form.querySelector<HTMLInputElement>('input[type=password]')!;
    const [imap,smtp]=form.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(imap!.checked || smtp!.checked).toBe(false);
    expect(form.querySelector('button')!.disabled).toBe(true);
    await act(async()=>{smtp!.click();});
    expect(form.querySelector<HTMLSelectElement>('[name=port]')!.value).toBe('');
    expect(form.querySelector<HTMLInputElement>('[name=smtp]')!.value).toBe('');
    await act(async()=>{smtp!.click();imap!.click();});
    const host=form.querySelector<HTMLInputElement>('[name=imap]')!;
    const port=form.querySelector<HTMLInputElement>('[name=imapPort]')!;
    expect([host.value,port.value]).toEqual(['','']);
    host.value='imap.example.org';
    port.value='1993';
    password.value='dummy';
    form.querySelector<HTMLInputElement>('input[type=email]')!.value='me@example.org';
    await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
    expect(mailbox.mock.calls).toEqual([['list'],[{type:'add',email:'me@example.org',password:'dummy',
      imap:'imap.example.org',imapPort:1993,smtp:'',port:null}]]);
    expect(provider.value).toBe('');
    expect(password.value).toBe('');
    expect(el.textContent).toContain('Seuranta on pois päältä');
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});

it('fills only requested services and clears credentials and server fields on switching',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  mailbox.mockReset().mockResolvedValue({accounts:[]});
  const el=document.createElement('div');
  const root=createRoot(el);
  try {
    await act(async()=>root.render(<MailPanel/>));
    const form=el.querySelector('form')!;
    const provider=form.querySelector<HTMLSelectElement>('[name=provider]')!;
    const choose=(value:string)=>act(async()=>{
      provider.value=value;
      provider.dispatchEvent(new Event('change',{bubbles:true}));
    });
    const field=(s:string)=>form.querySelector<HTMLInputElement>(s)!;
    await choose('gmail');
    expect(el.textContent).toContain('Sovellussalasana');
    expect(form.querySelector('[name=smtp]')).toBeNull();
    await act(async()=>{form.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!.click();});
    expect(field('[name=smtp]').value).toBe('smtp.gmail.com');
    field('[type=password]').value='old';
    await choose('custom');
    expect(field('[type=password]').value).toBe('');
    expect(field('[name=smtp]').value).toBe('');
    expect(field('[name=port]').value).toBe('');
    await choose('ovh');
    expect(field('[name=smtp]').value).toBe('smtp.mail.ovh.net');
    expect(mailbox.mock.calls).toEqual([['list']]);
    field('[name=email]').value='me@example.org';
    field('[type=password]').value='new';
    await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
    expect(mailbox).toHaveBeenLastCalledWith({type:'add',email:'me@example.org',password:'new',
      imap:'',imapPort:null,smtp:'smtp.mail.ovh.net',port:587});
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
