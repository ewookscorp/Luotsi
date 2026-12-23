/* Modified for Luotsi on 2026-12-21: independent identity and local desktop operation. */
/**
 * The application menu. macOS: the standard app menu (Edit roles keep copy/paste working in the renderer), with Quit
 * on Cmd+Q like any app (it asks only while a bot is working: electron/quit.ts). Windows and Linux: the window has no
 * menu bar (its title bar is the page's own), but the menu's shortcuts still work there; Ctrl+Q quits like the tray's
 * Quit, and closing the window hides it to the tray.
 */
import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron';
import { PROJECT_URL } from '@appubot/protocol';
import { t } from '@appubot/chat-core';
import { resetZoom, showMainWindow } from './window';

/**
 * No Reload in the app: Cmd/Ctrl+R reloaded the window like a web page (the chat blinked away and came back), which no
 * app does. A dev build keeps one for working on the window, on a shortcut nobody presses by habit.
 */
const viewMenu = (): MenuItemConstructorOptions => ({
  label: t('menu.view'),
  submenu: [
    ...(app.isPackaged ? [] : [{ role: 'reload', label: 'Reload (dev)', accelerator: 'CommandOrControl+Alt+Shift+R' } satisfies MenuItemConstructorOptions]),
    { role: 'toggleDevTools' },
    { type: 'separator' },
    { label: t('menu.actualSize'), accelerator: 'CommandOrControl+0', click: resetZoom },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ],
});

const helpMenu = (): MenuItemConstructorOptions => ({
  role: 'help',
  submenu: [
    { label: 'Luotsi on GitHub', click: () => void shell.openExternal(PROJECT_URL) },
    { label: 'Report an issue', click: () => void shell.openExternal(PROJECT_URL + '/issues') },
  ],
});

export function installAppMenu(quit: () => void): void {
  const template: MenuItemConstructorOptions[] = process.platform === 'darwin' ? [
    {
      label: app.getName(),
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        // not the `quit` role: that goes around the "a bot is working" question in a dev build
        { label: t('menu.quit', { app: app.getName() }), accelerator: 'Command+Q', click: quit },
      ],
    },
    { role: 'editMenu' },
    viewMenu(),
    {
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { label: t('menu.show'), accelerator: 'Command+0', click: () => showMainWindow() },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    helpMenu(),
  ] : [
    { label: t('menu.file'), submenu: [{ label: t('menu.quit', { app: app.getName() }), accelerator: 'Ctrl+Q', click: quit }] },
    { role: 'editMenu' },
    viewMenu(),
    { role: 'windowMenu' },
    helpMenu(),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
