import { CursorInWindowIcon, DatabaseIcon, PaintBoardIcon, PlugSocketIcon } from '@hugeicons/core-free-icons';
import { Bell, Bot, Info, Mic, Settings, User, createIcon, type IconComponent } from '../../components/ui/icons';

/*
 * The icon of each Settings page, from the app's own set (Hugeicons, drawn through `createIcon`: a 1.5px line at the
 * nav's 16px). One picture per page, each a different shape, so a page is found by its icon as much as by its name: a
 * gear, a palette, a bell, a person, a bot's head, a microphone, a pointer in a window, a plug meeting its socket, a
 * stack of disks and an "i".
 */
export const SettingsGeneral: IconComponent = Settings;
export const SettingsAppearance = createIcon(PaintBoardIcon, 'SettingsAppearance');
export const SettingsAccount: IconComponent = User;
export const SettingsNotifications: IconComponent = Bell;
export const SettingsBots: IconComponent = Bot;
export const SettingsComputerUse = createIcon(CursorInWindowIcon, 'SettingsComputerUse');
export const SettingsVoice: IconComponent = Mic;
export const SettingsConnections = createIcon(PlugSocketIcon, 'SettingsConnections');
export const SettingsData = createIcon(DatabaseIcon, 'SettingsData');
export const SettingsAbout: IconComponent = Info;
