/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { AlarmClock, Blocks, Brain, ChevronRight, Folder, Globe, Maximize2, Monitor, SlidersHorizontal, X, type IconComponent } from '../ui/icons';
import './panelClose.css';
import './panelBoxes.css';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, Tooltip } from '../ui';
import { RAIL_WIDTH, selectSelectedBot, selectSelectedThread, setState, ui, useStore, type RightTab } from '../../lib/store';
import { BotHero } from '../../features/bots/BotHero';
import { BotPanel } from '../../features/bots/BotPanel';
import { SkillsPanel } from '../../features/skills/SkillsPanel';
import { MemoryPanel } from '../../features/memory/MemoryPanel';
import { RoutinesPanel } from '../../features/routines/RoutinesPanel';
import { FilesPanel } from '../../features/files/FilesPanel';
import { ComputerPanel } from '../../features/cloud/ComputerPanel';
import { BrowserPanel } from '../../features/browser/BrowserPanel';
import { useCloudLink } from '../../features/cloud/cloudClient';
import { openCloudDesktop } from '../../features/cloud/DesktopView';
import { useServerLacks } from '../../features/cloud/useCloudLacks';
import { ResizeHandle } from './ResizeHandle';
import { closeRightPanel } from './closeRightPanel';
import { FOLDED_WIDTH, useSidebarFold } from './sidebarFold';
import { isRailPage } from './railPages';
import { commandLabel } from '../../lib/keys';
import { useT } from '../../lib/i18n';
import { useThisMacLabel } from '../../lib/macName';

/** dev: `?screen=<state>` shows the Computer tab in the browser mock (no remote computer there) */
const MOCK_SCREEN = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('screen');

/** the chat beside the panel keeps at least this much room (a readable column) */
const CHAT_MIN = 440;
const PANEL_MIN = 280;
const PANEL_MAX = 720;

/** How wide the panel can be in a window this wide: what was dragged, less what the chat needs (never under PANEL_MIN). */
function panelWidth(wanted: number, windowWidth: number, sidebarWidth: number): number {
  const room = Math.max(PANEL_MIN, windowWidth - sidebarWidth - CHAT_MIN);
  return Math.min(wanted, room, PANEL_MAX);
}

function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return w;
}

function Body({ tab, remote }: { tab: RightTab; remote: boolean }) {
  switch (tab) {
    case 'overview': return null;
    case 'bot': return <BotPanel />;
    case 'skills': return <SkillsPanel />;
    case 'memory': return <MemoryPanel />;
    case 'routines': return <RoutinesPanel />;
    case 'files': return <FilesPanel />;
    case 'computer': return <ComputerPanel />;
    case 'browser': return <BrowserPanel />;
  }
}

/** how long a box takes to open or fold shut (panelBoxes.css .panel-box-fold) */
const FOLD_MS = 260;

/**
 * Brings a box that was just opened up to the panel's top (under the room the × keeps), following it while the box
 * above it folds shut and it moves: the panel's scroll eases toward where the box is in each frame. A wheel or a press
 * on the panel lets go. Returns its stop.
 */
function glideTo(el: HTMLElement): () => void {
  const scroller = el.closest<HTMLElement>('.panel-boxes');
  if (!scroller) return () => {};
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const from = scroller.scrollTop;
  const start = performance.now();
  const span = FOLD_MS + 80;
  let raf = 0;
  const stop = () => { cancelAnimationFrame(raf); scroller.removeEventListener('wheel', stop); scroller.removeEventListener('pointerdown', stop); };
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / span);
    const eased = 1 - (1 - p) ** 3;
    const target = scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
    scroller.scrollTop = from + (target - from) * eased;
    if (p < 1) raf = requestAnimationFrame(step); else stop();
  };
  raf = requestAnimationFrame(step);
  scroller.addEventListener('wheel', stop, { passive: true });
  scroller.addEventListener('pointerdown', stop);
  return stop;
}

/**
 * One of the panel's boxes under the bot, under its section's name: its title and a muted line under it, and a click
 * opens it in place under its head, what it holds at its own height (the panel scrolls); `action`: the head does that
 * instead, with its mark in the tile at the end. One open at a time.
 */
function PanelBox({ section, icon, tone, label, sub, open, onToggle, action, children }: {
  section: string; icon: IconComponent; tone: string; label: string; sub?: string; open: boolean; onToggle: (from: DOMRect | undefined) => void; action?: IconComponent; children?: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const group = useRef<HTMLElement | null>(null);
  // what it holds stays while it folds shut, and goes once the fold ends (panelBoxes.css .panel-box-fold)
  const [held, setHeld] = useState(open);
  useEffect(() => {
    if (open) { setHeld(true); return; }
    const id = window.setTimeout(() => setHeld(false), FOLD_MS + 60);
    return () => window.clearTimeout(id);
  }, [open]);
  // a box opened by a click comes up to the top of the panel, so what it holds is in view (never the one the panel opens on)
  const clicked = useRef(false);
  useEffect(() => {
    if (!open || action || !clicked.current) return;
    clicked.current = false;
    const el = group.current;
    if (!el) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const id = requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
      return () => cancelAnimationFrame(id);
    }
    return glideTo(el);
  }, [open, action]);
  return (
    <section ref={group} className="panel-box-group">
      <h3 className="panel-box-section">{section}</h3>
      <div className="panel-box" data-open={open || undefined} style={{ '--box-tone': tone } as CSSProperties}>
        <button ref={ref} type="button" className="panel-box-head" aria-expanded={action ? undefined : open} onClick={() => { clicked.current = !open; onToggle(ref.current?.getBoundingClientRect()); }}>
          <span className="min-w-0 flex-1 text-start">
            <span className="panel-box-title">{label}</span>
            {sub ? <span className="panel-box-sub">{sub}</span> : null}
          </span>
          {/* the box's picture at rest; under the pointer (and open) the way it opens: a chevron pointing on, or the full-screen mark */}
          <span className="panel-box-end" data-action={action ? '' : undefined}>
            <span className="panel-box-glyph"><Icon icon={icon} size={18} /></span>
            <span className="panel-box-arrow" data-rtl-mirror={(action ?? ChevronRight) === ChevronRight ? '' : undefined}><Icon icon={action ?? ChevronRight} size={18} /></span>
          </span>
        </button>
        {(open || held) && !action ? (
          <div className="panel-box-fold" data-open={open || undefined} inert={!open || undefined}>
            <div className="panel-box-clip"><div className="panel-box-body">{children}</div></div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The bot's panel beside its chat, opened by the bot in the chat's header (⌥⌘B) and closed by the round × in its top
 * corner, and the one place a bot is set up (there is no editor dialog). No bar: the bot's avatar, name and job, each
 * changed where it stands (features/bots/BotHero.tsx), then its boxes (PanelBox): Computer (on a remote computer its
 * screen full screen; on This Mac it opens Billing), Browser while it browses, Configuration (everything
 * it runs on and its instructions), Skills, Memory, Routines and Files. A group's room has no bot of its own, so only the computer's screen (a remote computer) shows beside it, bare,
 * and the × hides it.
 */
export function RightPanel() {
  const t = useT();
  const thisComputer = useThisMacLabel();
  const wantOpen = useStore((s) => s.rightOpen);
  const remote = useCloudLink((s) => s.computer === 'cloud') || MOCK_SCREEN;
  const chosen = useStore((s) => s.rightTab);
  const inGroup = useStore((s) => s.selectedGroupId !== null);
  const bot = useStore(selectSelectedBot);
  const working = useStore((s) => { const t = selectSelectedThread(s); return !!t && t.botId === s.selectedBotId && t.status === 'running'; });
  // the bot's own browser has a tab only while it shows a page
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === s.selectedBotId));
  // one of the person's servers has no screen to show here
  const noScreen = useServerLacks().desktop;
  const tab: RightTab = (chosen === 'browser' && !browsing) || (chosen === 'computer' && (noScreen || !remote)) ? 'overview' : chosen;
  // the box open under the bot: the tab the panel was opened on (the chat's header opens none), until a click closes it
  const [box, setBox] = useState<RightTab | null>(tab === 'computer' && remote ? null : tab);
  useEffect(() => { setBox(chosen === 'computer' && remote ? null : chosen); }, [chosen, remote]);
  const connected = useCloudLink((s) => s.conn === 'connected');
  const cloudTeam = useCloudLink((s) => s.team);
  const ownScreen = useStore((s) => (s.computer?.screens ? s.selectedBotId ?? undefined : undefined));
  const toggle = (id: RightTab) => { if (box === id) setBox(null); else { setBox(id); ui.openRight(id); } };
  // a group's room has no bot of its own: only a remote computer's screen shows beside it
  const open = wantOpen && (!inGroup || (tab === 'computer' && remote));
  const wanted = useStore((s) => s.rightWidth);
  const folded = useSidebarFold((s) => s.folded);
  const sidebar = useStore((s) => (isRailPage(s.mainPage) ? 0 : folded ? FOLDED_WIDTH : s.sidebarWidth)) + RAIL_WIDTH;
  // a narrow window: the panel gives way so the chat stays usable (the dragged width comes back as the window grows)
  const windowWidth = useWindowWidth();
  const width = panelWidth(wanted, windowWidth, sidebar);
  const maxWidth = panelWidth(PANEL_MAX, windowWidth, sidebar);

  // opens and closes at once, with no slide
  if (!open) return null;
  const hideLabel = inGroup ? t('groups.view.hideScreen') : t('chat.header.hideDetails');
  return (
    // the chat's frame carried on (chatFrame) with no top bar: the panel's own rounded panel runs to the top, and a round
    // close button sits in its top corner (below Windows' and Linux's window buttons, panelClose.css)
    <aside style={{ width }} className="app-panel page-frame chat-frame chat-frame-edge relative flex h-full shrink-0 flex-col text-fg">
      <div className="page-panel relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <Tooltip label={hideLabel} keys={inGroup ? undefined : commandLabel('panel')} side="bottom">
          <button type="button" aria-label={hideLabel} aria-expanded data-panel-toggle="" onClick={closeRightPanel} className="panel-close no-drag">
            <Icon icon={X} size={15} />
          </button>
        </Tooltip>
        {bot && !inGroup ? (
          <div className="panel-boxes min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            <div className="flex flex-col items-center px-1 pt-11 pb-4"><BotHero bot={bot} working={working} /></div>
            <div className="flex flex-col">
              {!noScreen ? (
                // on an Luotsi computer the screen opens full screen at once; on This Mac, Billing
                <PanelBox
                  section={t('nav.panel.computer')} icon={Monitor} tone="#4f8cff"
                  label={remote ? t('nav.panel.box.computer', { name: bot.name }) : thisComputer}
                  sub={remote ? t(connected ? 'shared.server.online' : 'shared.server.offline') : undefined}
                  open={false}
                  action={remote ? Maximize2 : ChevronRight}
                  onToggle={(from) => (remote ? openCloudDesktop(cloudTeam, { screen: ownScreen, from }) : ui.openSettings('computer'))}
                />
              ) : null}
              {browsing ? <PanelBox section={t('nav.panel.browser')} icon={Globe} tone="#14b8a6" label={t('nav.panel.box.browser')} sub={t('nav.panel.box.browserSub')} open={box === 'browser'} onToggle={() => toggle('browser')}><BrowserPanel /></PanelBox> : null}
              <PanelBox section={t('nav.panel.configuration')} icon={SlidersHorizontal} tone="#8b7cf6" label={t('nav.panel.box.config')} sub={t('nav.panel.box.configSub')} open={box === 'bot'} onToggle={() => toggle('bot')}><BotPanel /></PanelBox>
              <PanelBox section={t('nav.panel.skills')} icon={Blocks} tone="#f5a524" label={t('nav.panel.box.skills')} sub={t('nav.panel.box.skillsSub')} open={box === 'skills'} onToggle={() => toggle('skills')}><SkillsPanel /></PanelBox>
              <PanelBox section={t('nav.panel.memory')} icon={Brain} tone="#ec4899" label={t('nav.panel.box.memory')} sub={t('nav.panel.box.memorySub')} open={box === 'memory'} onToggle={() => toggle('memory')}><MemoryPanel /></PanelBox>
              <PanelBox section={t('nav.panel.routines')} icon={AlarmClock} tone="#22c55e" label={t('nav.panel.box.routines')} sub={t('nav.panel.box.routinesSub')} open={box === 'routines'} onToggle={() => toggle('routines')}><RoutinesPanel /></PanelBox>
              <PanelBox section={t('nav.panel.files')} icon={Folder} tone="#fb8c3c" label={t('nav.panel.box.files')} sub={t('nav.panel.box.filesSub')} open={box === 'files'} onToggle={() => toggle('files')}><FilesPanel /></PanelBox>
            </div>
          </div>
        ) : <div className="min-h-0 flex-1"><Body tab={tab} remote={remote} /></div>}
      </div>
      <ResizeHandle side="left" label={t('nav.panel.resize')} width={width} min={Math.min(320, maxWidth)} max={maxWidth} onWidth={(w) => setState({ rightWidth: w })} onReset={() => setState({ rightWidth: 380 })} />
    </aside>
  );
}
