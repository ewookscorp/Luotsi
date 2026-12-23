// Luotsi: Windows console scripts are UTF-8, including paths in non-ASCII user homes.
export function windowsConsoleScript(command: string): string {
  // Change the code page on its own ASCII line before cmd reads the UTF-8 command.
  // Literal percent signs must remain literal inside the generated batch file.
  return `@echo off\r\nchcp 65001 >nul\r\n${command.replace(/%/g, '%%')}\r\ncmd /d /k\r\n`;
}
