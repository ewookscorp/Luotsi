import { expect, it, vi } from 'vitest';
import { checkLuotsi, findRelease } from './luotsiUpdates';

const asset = (name: string) => ({ name, state: 'uploaded', size: 123 });
const release = (v: string, preview = true) => ({
  tag_name: 'v' + v, draft: false, prerelease: preview,
  assets: ['SHA256SUMS.txt', 'Luotsi-Setup-' + v + '-x64.exe', 'Luotsi-' + v + '-arm64.dmg',
    'Luotsi-' + v + '-x86_64.AppImage', 'luotsi_' + v + '_amd64.deb'].map(asset),
});
const candidates = [release('0.1.9', false), release('0.1.11'), release('0.1.10'), { ...release('0.1.12'), draft: true }];

it.each([
  ['win32','x64',false,'Luotsi-Setup-0.1.11-x64.exe'],
  ['darwin','arm64',false,'Luotsi-0.1.11-arm64.dmg'],
  ['linux','x64',true,'Luotsi-0.1.11-x86_64.AppImage'],
  ['linux','x64',false,'luotsi_0.1.11_amd64.deb'],
] as const)('picks the newest compatible installer for %s %s AppImage=%s', (os,arch,image,file) => {
  expect(findRelease(candidates,'0.1.8',true,os,arch,image)).toMatchObject({file,preview:true});
});

it('ignores previews on stable and never downgrades', () => {
  expect(findRelease(candidates,'0.1.8',false,'win32','x64',false)).toMatchObject({version:'0.1.9'});
  for (const v of ['0.1.11','0.2.0','1.0.0']) expect(findRelease(candidates,v,true,'win32','x64',false)).toBeNull();
});
it('does not offer missing, renamed, incomplete or wrong architecture packages', () => {
  const x = release('0.1.13');
  expect(findRelease([x],'0.1.12',true,'win32','arm64',false)).toEqual({pending:true});
  x.assets[1]!.state='new';
  expect(findRelease([x],'0.1.12',true,'win32','x64',false)).toEqual({pending:true});
  x.assets.shift();
  expect(findRelease([x],'0.1.12',true,'darwin','arm64',false)).toEqual({pending:true});
  expect(findRelease([{...x,tag_name:'v1.0.0/path'}],'0.1.12',true,'linux','x64',false)).toBeNull();
  expect(()=>findRelease({},'0.1.8',true,'linux','x64',false)).toThrow();
});
it('does not treat rate limits as up to date',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:403}));
  try { await expect(checkLuotsi('0.1.14',true)).rejects.toThrow(); } finally { vi.unstubAllGlobals(); }
});
