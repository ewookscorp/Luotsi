// Luotsi release check. Run the unpacked executable with an isolated user profile.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const binary = resolve(process.argv[2]);
assert(existsSync(binary), 'Missing packaged executable');
const expected = JSON.parse(readFileSync(new URL('../apps/desktop/package.json',import.meta.url),'utf8')).version;
const profile = mkdtempSync(join(tmpdir(),'luotsi-package-'));
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
listener.close();
await once(listener,'close');
const app = spawn(binary, process.platform === 'linux' ? ['--no-sandbox'] : [], {
  env:{...process.env, LUOTSI_PACKAGE_TEST:'1', APPUBOT_DATA_DIR:profile, APPUBOT_BOTS_ROOT:join(profile,'bots'), APPUBOT_PORT:String(port)},
  cwd:profile, stdio:'inherit', detached:process.platform!=='win32',windowsHide:true,
});
try {
  const deadline=Date.now()+60000;
  for (;;) {
    if (app.exitCode!==null || app.signalCode || Date.now()>deadline) throw Error('Package failed to start');
    let data;
    try {
      const res=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(2000),redirect:'error'});
      if (res.ok) data=await res.json();
    } catch { /* Startup in progress. */ }
    if (data?.ok) {
      assert.equal(data.version,expected);
      await sleep(2500);
      assert.equal(app.exitCode,null);
      assert.equal(app.signalCode,null);
      console.log('PACKAGE SMOKE OK',process.platform,process.arch,expected);
      break;
    }
    await sleep(400);
  }
} finally {
  if (app.pid && app.exitCode===null && !app.signalCode) {
    if (process.platform==='win32') spawnSync('taskkill',['/pid',String(app.pid),'/T','/F'],{windowsHide:true});
    else {
      app.kill('SIGTERM');
      await Promise.race([once(app,'exit'),sleep(3000)]);
      if (app.exitCode===null && !app.signalCode) app.kill('SIGKILL');
    }
  }
}
