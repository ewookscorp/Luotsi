// Luotsi regression: run a real Windows batch file containing an accented path.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { windowsConsoleScript } from './consoleScript';

it.skipIf(process.platform !== 'win32')('launches an executable with UTF-8 paths, spaces and literal percent arguments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'luotsi-console-'));
  try {
    const unicode = join(dir, 'Käyttäjä ää space');
    mkdirSync(unicode);
    const fixture = join(unicode, 'probe.cjs');
    writeFileSync(fixture, 'console.log("LUOTSI_CONSOLE_OK:" + process.argv[2]);');
    const batch = join(dir, 'run.cmd');
    writeFileSync(batch, windowsConsoleScript(`"${process.execPath}" "${fixture}" "100%-%LUOTSI_UNSET_PROBE%"`));
    const output = execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', batch], { input: 'exit\r\n', encoding: 'utf8', windowsHide: true, timeout: 8000 });
    expect(output).toContain('LUOTSI_CONSOLE_OK:100%-%LUOTSI_UNSET_PROBE%');
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
