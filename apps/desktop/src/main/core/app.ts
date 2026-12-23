/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/** createCore(deps): wires store, event bus, auth, services, runtime and the gateway. Electron-free. */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Auth } from './auth';
import type { CoreCtx, CoreDeps, Services } from './context';
import { systemDirOf } from './context';
import { EventBus } from './events';
import { Gateway } from './gateway';
import { relayReached } from './mode';
import { AcpRegistryService } from './services/acpRegistry';
import { AgentBridgeService } from './services/agentBridge';
import { AgentSetupService } from './services/agentSetup';
import { AnalyticsService } from './services/analytics';
import { AppUpdateService } from './services/appUpdate';
import { BackupService, applyPendingRestore } from './services/backup';
import { BotBundleService } from './services/botBundle';
import { BotsService } from './services/bots';
import { BotScreens } from './services/botScreens';
import { BotBrowsers } from './services/browser/botBrowser';
import { ChannelsService } from './services/channels';
import { CharactersService } from './services/characters';
import { ChatService } from './services/chat';
import { CloudAccountService } from './services/cloudAccount';
import { CloudExportService } from './services/cloudExport';
import { ComposioService } from './services/composio';
import { ComputerService } from './services/computer';
import { ConnectService } from './services/connect';
import { ConnectorsService } from './services/connectors';
import { CreditService } from './services/credit';
import { DashboardService } from './services/dashboard';
import { DesktopControlService } from './services/desktopControl';
import { DeviceLoginService } from './services/deviceLogin';
import { DevicesService } from './services/devices';
import { DocumentsService } from './services/documents';
import { FilesService } from './services/files';
import { FreeAgentService } from './services/freeAgent';
import { GitHubService } from './services/github';
import { GoalsService } from './services/goals';
import { GroupsService } from './services/groups';
import { HandoffService } from './services/handoffs';
import { runHeyAppu } from './services/heyAppu';
import { heyAppuModelsFor } from './services/heyAppu/models/fromCore';
import { heyAppuRecordsFor } from './services/heyAppu/records';
import { LibraryFoldersService } from './services/libraryFolders';
import { LibraryTools } from './services/libraryTools';
import { LimitsService } from './services/limits';
import { LiveCallService } from './services/liveCall';
import { LiveViewService } from './services/liveView';
import { LoginsService } from './services/logins';
import { MacFilesService } from './services/macFiles';
import { MachineAlertsService } from './services/machineAlerts';
import { MachineLoad } from './services/machineLoad';
import { MacLinkService } from './services/macLink';
import { MemorySearchService } from './services/memorySearch';
import { MessageSearchService } from './services/messageSearch';
import { MessengersService } from './services/messengers';
import { ModelEndpointsService } from './services/modelEndpoints';
import { createHelperTransport } from './services/nativeHelper';
import { NotificationsService } from './services/notifications';
import { OutsideApiService } from './services/outsideApi';
import { PasswordManagersService } from './services/passwordManagers';
import { PowerService } from './services/power';
import { PromoService } from './services/promo';
import { ProvidersService } from './services/providers';
import { ProviderUpdatesService } from './services/providerUpdates';
import { PushService } from './services/push';
import { RoutinesService } from './services/routines';
import { SettingsService } from './services/settings';
import { SkillsService } from './services/skills';
import { StorageService } from './services/storage';
import { SystemService } from './services/system';
import { TailscaleService } from './services/tailscale';
import { TeachService } from './services/teach';
import { ThreadsService } from './services/threads';
import { TodayDigestService } from './services/todayDigest';
import { UsageService } from './services/usage';
import { VaultService } from './services/vault';
import { VoiceService } from './services/voice';
import { WorkflowChatService } from './services/workflowChat';
import { WorkflowsService } from './services/workflows';
import { WorkflowTools } from './services/workflowTools';
import { traceMark } from './startupTrace';
import { JsonFile,Store,type StoredApps } from './store';
import { consoleLogger, errMsg } from './util';

export interface Core {
  ctx: CoreCtx;
  gateway: Gateway;
  services: Services;
  /** owner token for the local renderer */
  ownerToken: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createCore(deps: CoreDeps): Core {
  const log = deps.log ?? consoleLogger;
  const paths = deps.paths;
  for (const d of [paths.dataDir, paths.botsRoot, paths.filesDir, paths.logsDir]) mkdirSync(d, { recursive: true });
  // a restored backup goes in place before anything reads the data
  applyPendingRestore(paths, log);
  // side threads' outbox, from before they were removed
  rmSync(join(paths.dataDir, 'tasks.json'), { force: true });
  const store = new Store(paths.dataDir, log, systemDirOf(paths));
  const bus = new EventBus({ validate: deps.validate, log });
  const auth = new Auth(store);
  const depsWithHelper: CoreDeps = { ...deps, helperTransport: deps.helperTransport ?? (() => createHelperTransport(paths.helperPath, log)) };

  const ctx = {
    deps: depsWithHelper, paths, store, bus, auth, log,
    runtime: undefined as unknown as CoreCtx['runtime'],
    s: {} as Services,
    gateway: { port: 0, disconnectDevice: () => undefined, reconnectDevice: () => undefined, onlineDevices: () => new Set<string>(), inFront: () => false, atDesk: () => false },
    startedAt: Date.now(),
  } as CoreCtx;

  // construction order matters: services subscribing to others in their constructors come later
  const s = ctx.s;
  s.settings = new SettingsService(ctx);
  s.notifications = new NotificationsService(ctx);
  s.tailscale = deps.tailscale ?? new TailscaleService();
  s.system = new SystemService(ctx);
  s.power = new PowerService(ctx);
  s.appUpdate = new AppUpdateService(ctx);
  s.analytics = new AnalyticsService(ctx);
  s.bots = new BotsService(ctx);
  s.threads = new ThreadsService(ctx);
  s.files = new FilesService(ctx);
  s.voice = new VoiceService(ctx);
  s.liveCall = new LiveCallService(ctx);
  s.memory = new MemorySearchService(ctx);
  s.search = new MessageSearchService(ctx);
  s.libraryFolders = new LibraryFoldersService(ctx);
  s.usage = new UsageService(ctx);
  s.limits = new LimitsService(ctx);
  s.storage = new StorageService(ctx);
  s.machineLoad = new MachineLoad(ctx.paths.dataDir);
  s.machineAlerts = new MachineAlertsService(ctx);
  s.characters = new CharactersService(ctx);
  s.skills = new SkillsService(ctx);
  s.providers = new ProvidersService(ctx);
  s.endpoints = new ModelEndpointsService(ctx);
  s.vault = new VaultService(ctx);
  s.passwordManagers = new PasswordManagersService(ctx);
  s.connectors = new ConnectorsService(ctx);
  s.acpRegistry = new AcpRegistryService(ctx);
  s.providerUpdates = new ProviderUpdatesService(ctx);
  s.computer = new ComputerService(ctx);
  s.screens = new BotScreens(ctx);
  s.liveView = new LiveViewService(ctx);
  s.browsers = new BotBrowsers(ctx);
  s.devices = new DevicesService(ctx);
  s.connect = new ConnectService(ctx);
  s.push = new PushService(ctx);
  s.logins = new LoginsService(ctx);
  s.credit = new CreditService(ctx);
  s.agentSetup = new AgentSetupService(ctx);
  s.promo = new PromoService(ctx);
  s.freeAgent = new FreeAgentService(ctx);
  s.composio = new ComposioService(ctx);
  // a team member's connected apps live in their own file (`LoginsService`); made on first use, flushed with the rest
  const composios = new Map<string, ComposioService>();
  s.composioFor = (scope) => {
    if (!scope) return s.composio;
    let c = composios.get(scope);
    if (!c) {
      const file = new JsonFile<StoredApps>(s.logins.fileOf(scope, 'apps.json'), () => ({}), 150, ctx.log, undefined, 0o600);
      c = new ComposioService(ctx, file);
      composios.set(scope, c);
    }
    return c;
  };
  s.chat = new ChatService(ctx);
  s.agentBridge = new AgentBridgeService(ctx);
  s.documents = new DocumentsService(ctx);
  s.dashboard = new DashboardService(ctx);
  s.workflows = new WorkflowsService(ctx);
  s.workflowTools = new WorkflowTools(ctx);
  s.workflowChat = new WorkflowChatService(ctx);
  s.libraryTools = new LibraryTools(ctx);
  s.teach = new TeachService(ctx);
  s.routines = new RoutinesService(ctx);
  s.groups = new GroupsService(ctx);
  s.handoffs = new HandoffService(ctx);
  s.goals = new GoalsService(ctx);
  s.channels = new ChannelsService(ctx);
  s.messengers = new MessengersService(ctx);
  s.cloudExport = new CloudExportService(ctx);
  s.botBundle = new BotBundleService(ctx);
  s.backup = new BackupService(ctx);
  s.github = new GitHubService(ctx);
  s.macLink = new MacLinkService(ctx);
  s.api = new OutsideApiService(ctx);
  s.macFiles = new MacFilesService(ctx);
  s.desktopControl = new DesktopControlService(ctx);
  s.cloudAccount = new CloudAccountService(ctx);
  s.deviceLogin = new DeviceLoginService(ctx);
  s.digest = new TodayDigestService(ctx);

  ctx.runtime = deps.runtime(s.chat.hooks);
  const gateway = new Gateway(ctx);
  ctx.gateway = { get port() { return gateway.port; }, disconnectDevice: (id) => gateway.disconnectDevice(id), reconnectDevice: (id, reason) => gateway.reconnectDevice(id, reason), onlineDevices: () => gateway.onlineDevices(), inFront: (id) => gateway.inFront(id), atDesk: (member) => gateway.atDesk(member) };

  let started = false;
  let offWake: (() => void) | null = null;
  let offHeyAppu: (() => void) | null = null;
  const core: Core = {
    ctx, gateway, services: s, ownerToken: auth.ownerToken,

    async start() {
      if (started) return;
      started = true;
      s.providers.applyCustom();
      s.providers.migrateRetired();
      s.bots.ensureDefault();
      // where each person is an OS user of their own: their files and their bots' folders moved to them, now and
      // whenever the team's computer starts or stops sorting logins by person
      s.logins.adopt();
      s.bots.placeAll();
      s.providers.openTools();
      if (ctx.deps.memberUsers) s.system.onCloudState((info, prev) => { if (info.logins !== prev?.logins) s.bots.placeAll(); });
      // a team's computer: its bots from before Personal and Shared, settled once
      s.bots.settleSharing();
      traceMark('core:stores');
      // threads that were mid-turn when the app quit
      for (const t of s.threads.list({ limit: 100_000 })) if (t.status !== 'idle') store.threads.put({ ...t, status: 'idle' });
      // every bot has its main thread (bots from before main threads get theirs now; their chats stay as they are)
      for (const b of s.bots.list()) s.threads.mainFor(b.id);
      const retitled = s.threads.resetMemoryTitles();
      if (retitled) log.info(`threads: ${retitled} title(s) taken from memory turns reset`);
      // before anything that can fail: it also undoes lid mode a crashed run left on
      await s.power.start().catch((e) => log.error('power start failed', errMsg(e)));
      traceMark('core:power');

      const settings = s.settings.get();
      const port = await gateway.listen(deps.port ?? settings.gateway.port, { host: deps.host });
      if (deps.port === undefined && port !== settings.gateway.port) s.settings.update({ gateway: { ...settings.gateway, port } });
      log.info(`gateway listening on port ${port}`);
      s.api.start();
      traceMark('core:gateway');

      // computer use starts beside the window rather than before it (Cua's driver and permission check take ~0.2s,
      // ~70ms of it on this thread): once the window's page is loading (CoreDeps.computerStartAfter), else on the next
      // turn of the event loop. The gateway's hello waits for it, so the first snapshot still says what it can do
      void s.computer.init({ after: deps.computerStartAfter ?? new Promise<void>((r) => setImmediate(r)) }).catch((e) => log.error('computer init failed', errMsg(e))).then(() => traceMark('core:computer'));
      s.screens.start();
      s.browsers.start();
      try { s.voice.start(); } catch (e) { log.error('voice start failed', errMsg(e)); }
      s.system.startLoginItem();
      s.routines.start();
      s.dashboard.start();
      s.workflows.start();
      s.chat.restoreHolds();
      s.workflowChat.start();
      // Hey Appu: only on a Mac with the helper, while it's on in Settings
      offHeyAppu = runHeyAppu(ctx, () => heyAppuModelsFor(ctx), () => heyAppuRecordsFor(ctx));
      traceMark('core:voice-routines');
      // Luotsi Connect runs only while a phone is paired (a no-op otherwise)
      if (!deps.localOnly) void s.connect.start('launch');
      // after a sleep its relay socket may look open and be long dead: checked at once
      offWake = deps.onWake?.((why) => { if (!deps.localOnly) s.connect.nudge(why); void s.channels.afterWake(why); }) ?? null;
      if (!deps.quiet) {
        // the user's own computer: their Luotsi Cloud account's notices while the window is hidden (nothing without one)
        if (!deps.localOnly && !deps.cloud) s.cloudAccount.startPolling();
        void s.tailscale.status(true).then(() => bus.emit('system.updated', s.system.info())).catch(() => undefined);
        s.system.watchNetwork();
        // profile folders already on this computer (`~/.claude-*`, `~/.codex-*`…) become agents, checked with the rest
        try { s.providers.adoptFound(false); } catch (e) { log.warn('providers: looking for profiles failed', errMsg(e)); }
        const signIns = s.providers.refreshQuiet();
        // a person's own computer: the free Claude day, when one is on (services/promo.ts)
        if (!deps.localOnly) s.promo.start();
        startAgentUpkeep(s, deps);
        s.appUpdate.start();
        if (!deps.localOnly) s.analytics.start();
        s.storage.start();
        s.machineAlerts.start();
        s.backup.start();
        s.limits.start();
        // the plan limits of the agents signed in, once their sign-ins are known (the rail's rings show at launch)
        void signIns.then(() => s.limits.readSignedIn());
        void s.channels.start().catch((e) => log.error('channels start failed', errMsg(e)));
        // check (or make) the bots' Composio sessions before their first turns need them
        if (!deps.localOnly) void s.composio.warm();
        // the person's own MCP servers, so their status is known and their tools are fresh
        s.connectors.start();
        // the work a restart for an update stopped
        s.appUpdate.scheduleResume();
        // every chat's messages into the search index, in the background
        s.search.start();
        s.digest.start();
      }
    },

    async stop() {
      const step = async (name: string, fn: () => unknown) => {
        try { await fn(); } catch (e) { log.warn(`shutdown: ${name} failed`, errMsg(e)); }
      };
      // first: index.ts gives stop() only 8s, and sleep must come back on
      await step('power', () => s.power.stop());
      offWake?.();
      offWake = null;
      offHeyAppu?.();
      offHeyAppu = null;
      await step('connect', () => s.connect.stop('shutdown'));
      s.push.stop();
      s.cloudAccount.shutdown();
      s.deviceLogin.stopAll();
      s.system.stopWatching();
      s.providers.shutdown();
      s.providerUpdates.stop();
      s.agentSetup.stop();
      s.promo.stop();
      s.freeAgent.stop();
      s.appUpdate.stop();
      s.storage.stop();
      s.machineAlerts.stop();
      s.backup.stop();
      s.characters.shutdown();
      await step('analytics', () => s.analytics.stop());
      s.providers.stopWarm();
      s.limits.stop();
      await step('teach', () => s.teach.shutdown());
      await step('routines', () => s.routines.stop());
      await step('dashboard', () => s.dashboard.stop());
      await step('workflows', () => s.workflows.stop());
      s.workflowChat.stop();
      s.groups.shutdown();
      s.desktopControl.shutdown();
      s.handoffs.shutdown();
      s.goals.shutdown();
      await step('channels', () => s.channels.stop(false));
      await step('apps', () => s.composio.shutdown());
      await step('connectors', () => s.connectors.shutdown());
      await step('agent bridge', () => s.agentBridge.shutdown());
      await step('chat', () => s.chat.shutdown());
      await step('runtime', () => Promise.race([ctx.runtime.shutdown(), new Promise((r) => setTimeout(r, 4000))]));
      s.liveView.shutdown();
      await step('bot screens', () => s.screens.shutdown());
      await step('bot browsers', () => s.browsers.shutdown());
      await step('computer', () => s.computer.shutdown());
      s.liveCall.shutdown();
      await step('voice', () => s.voice.shutdown());
      await step('memory', () => s.memory.shutdown());
      await step('search', () => s.search.shutdown());
      s.digest.stop();
      await step('gateway', () => gateway.close());
      bus.dispose();
      s.api.flush();
      await step('store', () => store.flush());
      started = false;
    },
  };
  return core;
}

/**
 * The agents' upkeep at start. On a Mac and an Luotsi Cloud computer: Claude Code installs itself where it is missing
 * (an Luotsi Cloud computer: the launch bonus runs on it), OpenCode, the agent that needs no account, installs where
 * missing and becomes the default where it should be, the agents' updates are checked shortly after launch and every
 * hour, and their model lists are read in the background. A person's own server (`relayReached`) installs and updates
 * no agent by itself and reads nothing at start: OpenCode is still made the default where it is there (the server image
 * carries it), an agent installs when the person picks it (Install, or a turn on it), updates when they ask
 * (`providers.checkUpdates`, `providers.update`), and its models are read when an app asks for them.
 */
export function startAgentUpkeep(s: Pick<Services, 'agentSetup' | 'freeAgent' | 'providerUpdates' | 'providers'>, deps: Pick<CoreDeps, 'cloud' | 'localOnly'>): void {
  if (deps.localOnly) {
    // Download/install agents only after an explicit selection. Never adopt a free hosted model over the user's choice.
    s.providerUpdates.start();
    s.providers.warmChoices();
    return;
  }
  const ownServer = relayReached(deps);
  if (!ownServer) s.agentSetup.start();
  s.freeAgent.start();
  if (ownServer) return;
  s.providerUpdates.start();
  s.providers.warmChoices();
}
