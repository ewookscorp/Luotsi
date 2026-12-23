import { native } from '../../lib/native';
import { luotsiText as copy } from '../../lib/luotsiText';
import { AddDialog } from '../providers/AddDialog';
import { useRegistry } from '../providers/RegistryCatalog';
import { Button } from '../../components/ui';
/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { useEffect, useRef, useState } from 'react';
import { providerBase, type Provider } from '@appubot/protocol';
import { providerLogin } from '@appubot/chat-core';
import { ChevronDown, RefreshCw } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { machineParams, t, tn, useT } from '../../lib/i18n';
import { byId, getState, setState, upsertBy, useStore } from '../../lib/store';
import { ProviderActions, ProviderMark, refreshProviders } from '../providers/ProviderRow';
import { StepShell } from './StepShell';
import { TaskCheck } from '../../components/rare/TaskCheck';

/** what each agent runs on, in a few words */
const HINTS: Record<string, () => string> = {
  'claude-code': () => t('onboarding.agents.hintClaude'),
  codex: () => t('onboarding.agents.hintCodex'),
  cursor: () => t('onboarding.agents.hintCursor'),
  grok: () => t('onboarding.agents.hintGrok'),
  copilot: () => t('onboarding.agents.hintCopilot'),
  opencode: () => t('onboarding.agents.hintOpencode'),
};
/**
 * always shown; the others once they are on this computer (or behind "More agents"). OpenCode is the optional free-model path; agent installation is on demand
 */
const MAIN = ['opencode', 'copilot', 'claude-code', 'codex'];

/** it can run a bot now: signed in, or installed with a login Luotsi can't check */
const usable = (p: Provider): boolean => {
  const k = providerLogin(p).kind;
  return k === 'logged_in' || k === 'unknown';
};

const order = (p: Provider): number => (MAIN.includes(p.id) ? MAIN.indexOf(p.id) : p.builtin ? 10 : 20);

/**
 * The agent bots run on (`settings.defaultProviderId`): pick one that's signed in, or install / sign in to one here.
 * Continue makes the pick the default and moves the first bot (the one setup made) onto it, switching the agent on if
 * it was off (Cursor, Grok, Copilot and OpenCode start off).
 */
export function AgentsStep({ onNext, onSkip = onNext, onBack }: { onNext: () => void; onSkip?: () => void; onBack: () => void }) {
  const [adding, setAdding] = useState<'mistral' | 'microsoft365' | 'all' | null>(null);
  const registry = useRegistry();
  const t = useT();
  const providers = useStore((s) => s.providers);
  const defaultId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const [picked, setPicked] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const list = providers.filter((p) => !p.profile).sort((a, b) => order(a) - order(b));
  const shown = list.filter((p) => MAIN.includes(p.id) || providerLogin(p).kind !== 'not_installed' || more);
  const hidden = list.length - shown.length;
  // what Continue will use: the one picked, else the default when it can run, else the first that can
  const ready = list.filter(usable);
  const selected = [picked, defaultId].map((id) => ready.find((p) => p.id === id)).find(Boolean) ?? ready[0];

  // back from signing in (Terminal, the browser): look again, at most every few seconds
  const lastCheck = useRef(0);
  useEffect(() => {
    const f = () => {
      if (Date.now() - lastCheck.current < 4000) return;
      lastCheck.current = Date.now();
      void refreshProviders();
    };
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, []);

  const proceed = async () => {
    if (!selected) return onNext();
    setSaving(true);
    try {
      if (!selected.enabled) {
        const res = await call('providers.upsert', {
          id: selected.id, name: selected.name, description: selected.description, command: selected.command, args: selected.args,
          env: selected.env, icon: selected.icon, enabled: true, installHint: selected.installHint,
        }, { errorTitle: t('onboarding.agents.turnOnFailed', { name: selected.name }) });
        if (!res) return;
        setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
      }
      if (selected.id !== defaultId) {
        const s = await call('settings.update', { defaultProviderId: selected.id, defaultModelId: '' }, { errorTitle: t('onboarding.agents.saveFailed') });
        if (!s) return;
        setState({ settings: s });
      }
      // the bot setup made rides along (it hasn't talked yet, so nothing is lost)
      const first = getState().bots[0];
      // the step stays until it has (its error says so), rather than going on with the bot on another agent
      if (first && first.providerId !== selected.id && !(await call('bots.update', { id: first.id, patch: { providerId: selected.id } }, { errorTitle: t('onboarding.agents.moveFailed', { name: first.name }) }))) return;
      onNext();
    } finally {
      setSaving(false);
    }
  };

  return (
    <StepShell
      title={t('onboarding.agents.title')}
      body={copy("Choose a model service or an agent you already use. Use Connect Mistral or Other model services to add a model.","Valitse mallipalvelu tai käyttämäsi agentti. Lisää malli Yhdistä Mistral- tai Muut mallipalvelut -painikkeesta.")}
      onBack={onBack}
      primary={{ title: t('onboarding.continue'), loading: saving, disabled: !selected, onClick: () => void proceed() }}
      secondary={!selected ? { title: t('onboarding.skipForNow'), onClick: onSkip } : undefined}
    >
      <div className="grid grid-cols-1 gap-2.5 min-[760px]:grid-cols-2">
        {shown.map((p) => (
          <AgentCard key={p.id} provider={p} selected={selected?.id === p.id} onPick={() => setPicked(p.id)} />
        ))}
      </div>
      <p className="mt-3 text-center text-note text-muted">{copy("Claude Code and Codex need their command-line agent (CLI). A desktop chat app alone may not provide it. Install adds the required CLI; it does not reinstall the desktop app. You may need to sign in afterwards.","Claude Code ja Codex tarvitsevat komentoriviagentin (CLI). Pelkkä työpöytäsovellus ei välttämättä riitä. Asenna lisää tarvittavan CLI-ohjelman, eikä asenna työpöytäsovellusta uudelleen. Kirjautuminen voi olla tarpeen.")}</p>
      {!list.length ? <div className="py-8 text-center text-copy text-muted">{t('onboarding.agents.looking', { thisMachine: machineParams().thisMachine })}</div> : null}
      <details className="mt-4 rounded-xl border border-border bg-surface p-4 text-note">
        <summary className="cursor-pointer font-medium">{copy('Copilot CLI: GitHub and eligible Microsoft 365 accounts', 'Copilot CLI: GitHub ja tuetut Microsoft 365 -tilit')}</summary>
        <p className="mt-1 text-muted">{copy('Install Copilot CLI from its card and sign in with your own account. For Microsoft 365, open Copilot CLI, run /login and select Your organization (Microsoft Entra), if available. Microsoft 365 access is a limited public preview requiring an eligible license and administrator-enabled Frontier, CLI access and spending settings. Luotsi does not enable these settings.', 'Asenna Copilot CLI sen kortista ja kirjaudu omalla tililläsi. Microsoft 365 -käyttöä varten avaa Copilot CLI, anna /login ja valitse Your organization (Microsoft Entra), jos se on saatavilla. Microsoft 365 -tuki on rajattu esikatselu: tarvitaan sopiva lisenssi sekä ylläpitäjän sallimat Frontier-, CLI- ja kulutusasetukset. Luotsi ei ota näitä asetuksia käyttöön.')}</p>
        <p className="mt-2 text-muted">{copy('After CLI sign-in, return here and check again. Microsoft 365 through Luotsi still needs an end-to-end account test. Your provider’s usage limits and charges apply.', 'Palaa CLI-kirjautumisen jälkeen tähän ja valitse Tarkista uudelleen. Microsoft 365 -käyttö Luotsin kautta tarvitsee vielä testin oikealla tilillä. Palveluntarjoajan käyttörajat ja maksut ovat voimassa.')}</p>
        <Button size="sm" variant="ghost" onClick={() => void native().openExternal('https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli')}>{copy('Copilot CLI sign-in guide', 'Copilot CLI:n kirjautumisohje')}</Button>
      </details>
      <div className="mt-4 flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => setAdding('mistral')}>{copy("Connect Mistral","Yhdistä Mistral")}</Button><Button variant="secondary" onClick={() => setAdding('all')}>{copy("Other model services","Muut mallipalvelut")}</Button></div>
      <p className="mt-3 text-center text-note text-muted">{copy("Mistral is our featured European option. OpenCode free models remain available where offered; availability and data terms depend on the selected model.","Mistral on esillä eurooppalaisena vaihtoehtona. OpenCoden ilmaismallit ovat käytettävissä saatavuuden mukaan. Tarkista valitun mallin käyttö- ja tietojenkäsittelyehdot.")}</p>
      <div className="mt-2 text-center"><Button variant="ghost" onClick={() => setAdding('microsoft365')}>Microsoft 365 Copilot ({copy('preview', 'esikatselu')})</Button></div>
      {adding ? <AddDialog onClose={() => setAdding(null)} registry={registry} initialKey={adding === 'all' ? undefined : adding} /> : null}
      <div className="mt-4 flex items-center justify-center gap-1 text-ui text-muted">
        {hidden > 0 ? (
          <button type="button" onClick={() => setMore(true)} className="ab-pill squircle flex items-center gap-1 rounded-control-sm px-2 py-1 hover:text-fg">
            {tn('onboarding.agents.more', hidden)} <Icon icon={ChevronDown} size={13} />
          </button>
        ) : null}
        {hidden > 0 ? <span aria-hidden>·</span> : null}
        <button
          type="button" disabled={checking}
          onClick={async () => { setChecking(true); await refreshProviders(); setChecking(false); }}
          className="ab-pill squircle flex items-center gap-1 rounded-control-sm px-2 py-1 hover:text-fg disabled:opacity-60"
        >
          <Icon icon={RefreshCw} size={12} className={cn(checking && 'animate-spin')} />
          {checking ? t('onboarding.agents.checking') : t('onboarding.agents.checkAgain')}
        </button>
      </div>
    </StepShell>
  );
}

function AgentCard({ provider: p, selected, onPick }: { provider: Provider; selected: boolean; onPick: () => void }) {
  const t = useT();
  const v = providerLogin(p);
  const ok = usable(p);
  const status = v.kind === 'logged_in' ? [t('onboarding.agents.ready'), p.auth?.plan].filter(Boolean).join(' · ')
    : v.kind === 'unknown' ? t('onboarding.agents.installed')
      : v.kind === 'logged_out' ? t('onboarding.agents.signedOut')
        : v.kind === 'error' ? t('onboarding.agents.cantStart')
          : ['claude-code', 'codex', 'copilot'].includes(providerBase(p.id)) ? copy('CLI not detected', 'CLI-agenttia ei löytynyt') : t('onboarding.agents.notInstalled');
  return (
    <div
      role={ok ? 'radio' : undefined}
      aria-checked={ok ? selected : undefined}
      tabIndex={ok ? 0 : undefined}
      onClick={ok ? onPick : undefined}
      onKeyDown={ok ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } } : undefined}
      className={cn(
        'glass-raised squircle flex min-h-[72px] items-center gap-3.5 rounded-[16px] px-4 py-3 text-start transition-[background-color,box-shadow] duration-150',
        ok && 'cursor-pointer hover:bg-surface-2',
        selected && '!border-transparent !bg-[color-mix(in_srgb,var(--ab-accent)_7%,var(--ab-surface))] shadow-[0_0_0_1.5px_var(--ab-accent)]',
        'focus-visible:outline-none',
      )}
    >
      <ProviderMark provider={p} size={38} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-copy font-medium text-fg">{p.id === 'copilot' ? 'Copilot CLI' : p.name}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-note">
          <span className={cn('size-1.5 shrink-0 rounded-full', ok ? 'bg-success' : v.kind === 'logged_out' ? 'bg-attention' : 'bg-surface-3')} />
          <span className={cn('truncate', ok ? 'text-fg-2' : 'text-muted')} title={p.lastError ?? HINTS[p.id]?.() ?? p.description}>{status}</span>
        </div>
      </div>
      {ok ? (
        <TaskCheck checked={selected} />
      ) : (
        // its own buttons don't pick the card
        <div onClick={(e) => e.stopPropagation()}><ProviderActions provider={p} compact /></div>
      )}
    </div>
  );
}
