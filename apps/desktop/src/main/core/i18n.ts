/**
 * Main's strings: chat-core's `t`/`tn` in the language the window last applied (electron/language.ts tells chat-core;
 * the computer image's headless core is never told, so it stays English).
 */
import { t } from '@appubot/chat-core';

export { t, tn } from '@appubot/chat-core';

/** This computer in words, for `{machine}` / `{thisMachine}` / `{yourMachine}` in strings. */
export function machineParams(platform: string = process.platform): { machine: string; thisMachine: string; yourMachine: string } {
  if (platform === 'darwin') return { machine: t('machine.mac'), thisMachine: t('machine.thisMac'), yourMachine: t('machine.yourMac') };
  if (platform === 'win32') return { machine: t('machine.pc'), thisMachine: t('machine.thisPc'), yourMachine: t('machine.yourPc') };
  return { machine: t('machine.computer'), thisMachine: t('machine.thisComputer'), yourMachine: t('machine.yourComputer') };
}
