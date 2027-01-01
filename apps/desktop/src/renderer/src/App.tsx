// Modified for Luotsi: optional release notifications.
import { UpdateNotice } from './features/settings/LuotsiUpdates';
/* Modified for Luotsi on 2026-12-21: local desktop bootstrap without vendor cloud or account gates. */
import { lazy, Suspense, useEffect } from 'react';
import { MotionConfig } from 'motion/react';
import { ConnectionOverlay, Splash } from './components/layout/Connection';
import { MainLayout } from './components/layout/MainLayout';
import { ModalHost } from './components/layout/ModalHost';
import { ContextMenuHost } from './components/ui/ContextMenu';
import { Toaster } from './features/notifications/Toaster';
import { useGatewayBoot } from './lib/boot';
import { useThemeSync } from './lib/theme';
import { watchThisMac } from './lib/thisMac';
import { watchWindowChrome } from './lib/windowChrome';
import { watchAway } from './lib/away';
import { useQuitPrompt } from './lib/quit';
import { useAppearance } from './lib/appearance';
import { useI18n } from './lib/i18n';
import { getState, isSideView, ui, useStore, type SettingsSection } from './lib/store';
import { openBot } from './lib/actions';
import { native } from './lib/native';
import { openOnComputer } from './features/cloud/openOn';
import { openGroupChat } from './features/groups/groups';
import { endVoice } from './features/voice/useVoiceConversation';
import { openWorkflow } from './features/workflows/madeToast';
import { followHeld, followWhenReady } from './lib/heldLink';

const Onboarding = lazy(() => import('./features/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })));
export default function App() {
  const { error } = useGatewayBoot();
  useThemeSync(); useAppearance(); useI18n(); useQuitPrompt();
  const hydrated = useStore((s) => s.hydrated);
  const onboarded = useStore((s) => s.settings?.onboarded ?? false);
  useEffect(() => native().onEndVoice(() => { if (getState().voiceMode) endVoice(); }), []);
  useEffect(() => native().onNavigate(({ to, id, computer, groupId, step }) => {
    if (computer && computer !== 'local') return;
    if (to === 'chat') { void openOnComputer('local', { threadId: id, groupId }); return; }
    const ready = () => !!getState().settings?.onboarded;
    if (to === 'settings') { if (ready()) ui.openSettings((id as SettingsSection | undefined) ?? 'general'); }
    else if (to === 'workflow') { if (id) followWhenReady(ready, () => openWorkflow(id, step)); }
    else if (to === 'newBot') { if (ready()) ui.openModal({ kind: 'new-bot' }); }
    else if (to === 'group') { if (groupId) { ui.selectGroup(groupId); if (id) void openGroupChat(groupId, id); } }
    else if (to === 'bot') { if (id) openBot(id); }
  }), []);
  useEffect(() => hydrated ? watchThisMac() : undefined, [hydrated]);
  useEffect(() => isSideView() ? undefined : watchWindowChrome(), []);
  useEffect(() => isSideView() ? undefined : watchAway(), []);
  useEffect(() => { if (hydrated && onboarded) followHeld(); }, [hydrated, onboarded]);
  return <MotionConfig reducedMotion="user">
    {!hydrated ? <Splash error={error} /> : onboarded ? <MainLayout /> : <Suspense fallback={<Splash error={error} />}><Onboarding /></Suspense>}
    {hydrated ? <ModalHost /> : null}
    {hydrated && onboarded && !isSideView() && native().checkLuotsi && <UpdateNotice />}
    <Toaster /><ContextMenuHost /><ConnectionOverlay />
  </MotionConfig>;
}
