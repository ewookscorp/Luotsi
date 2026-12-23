import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { CloudAccountView, CloudInterval } from '@appubot/protocol';
import { computerDisplayName, computerSlot, peopleText, serverPlaces } from '@appubot/chat-core';
import { X } from '../../components/ui/icons';
import { Button, Dialog, useModalPresence } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { t as tr, useT } from '../../lib/i18n';
import { getState, ui, useStore, type PlansTarget } from '../../lib/store';
import { buyCloud, changePlan, previewPlanChange, useCloud } from '../cloud/cloudAccount';
import { PlanCards, usePlanChoice, type CurrentPlan } from '../cloud/Paywall';
import { cloudPhase, extraComputers, hasPersonalPlan, ownComputerName, planCard, planMove, planMoveLabel, teamAsView, teamCard, type PaywallCard } from '../cloud/cloudView';
import { useCloudRefresh } from '../cloud/useCloudRefresh';
import { BILLING_PLANS_TITLE, settingAnchorId } from '../settings/nav';
import { SectionLoading, SettingsEmptyState } from '../settings/sections/shared';
import { BillingDialog, changeWords, type Pending } from './Billing';

/*
 * The Plans screen: choosing a plan takes the whole window (the window's own buttons stay usable), over Billing or
 * whatever is on screen, and closes (its ×, Esc) back to it. A title and one line, Monthly | Yearly, the plan cards
 * centred and the "more people" pill under them. Every way to buy or change a plan opens it (`ui.openPlans`); Billing
 * keeps the plans one has, payments and invoices, and opens straight here when there is nothing else in it.
 */

/** what the Plans screen shows: a first plan to buy, a plan to change (the person's own, one more computer's of theirs, a team's), or the account still loading */
export type PlansShown = { kind: 'buy' } | { kind: 'own' } | { kind: 'computer'; id: string } | { kind: 'team'; team: string } | { kind: 'loading' };

const live = (view: CloudAccountView): boolean => {
  const phase = cloudPhase(view);
  return view.signedIn && hasPersonalPlan(view) && !!view.account?.subscription && phase !== 'export-only' && phase !== 'suspended';
};

/** the person's own plan can change now (no payment to fix, not ending) */
function ownChangeable(view: CloudAccountView, now: number): boolean {
  if (!live(view)) return false;
  const phase = cloudPhase(view);
  const own = planCard(view, phase, now);
  return !!own && !own.attention && phase !== 'ending';
}

/** a team this person runs whose plan can change now */
function changeableTeam(view: CloudAccountView, now: number): string | null {
  for (const entry of view.signedIn ? (view.teams ?? []) : []) {
    if (!entry.team.canManage || !entry.team.plan) continue;
    const phase = cloudPhase(teamAsView(view, entry));
    if (!teamCard(view, entry, now).attention && phase !== 'ending') return entry.team.id;
  }
  return null;
}

/** Billing holds nothing but plans to pick: signed out, or no plan of one's own, team, invite, other computer or server. */
export function onlyPlans(view: CloudAccountView): boolean {
  if (!view.signedIn) return true;
  return !hasPersonalPlan(view) && !(view.teams ?? []).length && !(view.account?.invites ?? []).length && !extraComputers(view).length && !serverPlaces(view).show;
}

/** Which plans `target` shows on `view`; null where none can be picked now (a payment to fix: Billing shows the fix). */
export function plansFor(view: CloudAccountView | null, target: PlansTarget, now = Date.now()): PlansShown | null {
  if (target.kind !== 'auto') return target;
  if (!view) return { kind: 'loading' };
  if (live(view)) return ownChangeable(view, now) ? { kind: 'own' } : null;
  const team = target.prefer === 'team' && !hasPersonalPlan(view) ? changeableTeam(view, now) : null;
  return team ? { kind: 'team', team } : { kind: 'buy' };
}

/**
 * What is up of Billing and Plans: Billing opened at its plan cards (Settings' search) or with nothing but plans in it
 * opens Plans instead, and Plans asked for when none can be picked (a payment to fix) opens Billing at the fix.
 */
export function billingRoute(view: CloudAccountView | null, s: { billingOpen: boolean; billingTarget: string | null; plans: PlansTarget | null }, now = Date.now()): { dialog: boolean; plans: PlansShown | null } {
  if (s.plans) {
    const shown = plansFor(view, s.plans, now);
    return shown ? { dialog: s.billingOpen, plans: shown } : { dialog: true, plans: null };
  }
  if (!s.billingOpen) return { dialog: false, plans: null };
  if (s.billingTarget && s.billingTarget === settingAnchorId(BILLING_PLANS_TITLE)) {
    const shown = plansFor(view, { kind: 'auto' }, now);
    if (shown) return { dialog: false, plans: shown };
  }
  if (view && onlyPlans(view)) return { dialog: false, plans: { kind: 'buy' } };
  return { dialog: true, plans: null };
}

/** Closing Plans goes back to what was under it: Billing, unless Billing itself was only these plans. */
function closePlansScreen(): void {
  const s = getState();
  ui.closePlans();
  if (s.billingOpen && billingRoute(useCloud.getState().view, { ...s, plans: null }).plans) ui.closeBilling();
}

/** Closing Billing opened in place of plans that couldn't be picked closes that ask too. */
function closeBillingDialog(): void {
  const asked = !!getState().plans;
  ui.closeBilling();
  if (asked) ui.closePlans();
}

/** Billing and the Plans screen, as the store asks for them (ModalHost). */
export function BillingHost() {
  const billingOpen = useStore((s) => s.billingOpen);
  const billingTarget = useStore((s) => s.billingTarget);
  const plans = useStore((s) => s.plans);
  const view = useCloud((s) => s.view);
  const now = useNow();
  const route = billingRoute(view, { billingOpen, billingTarget, plans }, now);
  // the last plans shown stay while the screen fades out
  const last = useRef<PlansShown | null>(null);
  if (route.plans) last.current = route.plans;
  return (
    <>
      <BillingDialog open={route.dialog} onClose={closeBillingDialog} />
      <PlansScreen shown={route.plans ?? last.current} open={!!route.plans} onClose={closePlansScreen} />
    </>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The plans, full-window: fades and grows in, the same out; Reduce motion keeps only the fade (App's MotionConfig). */
export function PlansScreen({ shown, open, onClose }: { shown: PlansShown | null; open: boolean; onClose: () => void }) {
  const t = useT();
  const isTop = useModalPresence(open);
  const root = useRef<HTMLDivElement>(null);
  const keys = useRef({ isTop, onClose });
  keys.current = { isTop, onClose };
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => { if (!root.current?.contains(document.activeElement)) root.current?.focus(); });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !keys.current.isTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); keys.current.onClose(); return; }
      // Tab stays on the screen: what's under it is covered
      const el = root.current;
      if (e.key !== 'Tab' || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.offsetParent !== null && x.tabIndex >= 0);
      if (!items.length) return;
      const first = items[0]!;
      const lastEl = items[items.length - 1]!;
      const inside = el.contains(document.activeElement) && document.activeElement !== el;
      if (e.shiftKey && (!inside || document.activeElement === first)) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && (!inside || document.activeElement === lastEl)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [open]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && shown ? (
        <motion.div
          key="plans"
          ref={root}
          role="dialog"
          aria-modal="true"
          aria-labelledby="plans-title"
          tabIndex={-1}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-content text-fg outline-none"
          initial={{ opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }}
          exit={{ opacity: 0, scale: 0.985, transition: { duration: 0.16, ease: [0.23, 1, 0.32, 1] } }}
        >
          {/* the window's own buttons stay clear: macOS's at the left, Windows' and Linux's at the right (--wco-right) */}
          <div className="drag relative h-14 shrink-0">
            <div className="absolute top-3 right-[calc(14px+var(--wco-right))]">
              <Button variant="ghost" size="icon" icon={X} className="no-drag" aria-label={t('common.close')} onClick={onClose} />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 sm:px-10">
            <PlansBody shown={shown} onDone={onClose} />
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Heading({ title, line }: { title: string; line?: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <h1 id="plans-title" className="font-display text-[32px] leading-[1.12] font-medium tracking-display text-balance text-fg [@media(max-height:720px)]:text-[26px]">{title}</h1>
      {line ? <p className="mt-2 max-w-[520px] text-copy leading-relaxed text-balance text-muted">{line}</p> : null}
    </div>
  );
}

export function PlansBody({ shown, onDone }: { shown: PlansShown; onDone: () => void }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  useCloudRefresh();
  let inner;
  if (supported === false) inner = <><Heading title={t('billing.choosePlan')} /><SettingsEmptyState className="mt-8">{t('billing.updateApp')}</SettingsEmptyState></>;
  else if (!view || shown.kind === 'loading') inner = <><Heading title={t('billing.choosePlan')} /><div className="mt-8"><SectionLoading /></div></>;
  else if (shown.kind === 'buy') inner = <BuyPlans view={view} />;
  else inner = <ChangePlans view={view} shown={shown} onDone={onDone} />;
  return <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-7 pt-1 pb-12 [@media(max-height:720px)]:gap-5">{inner}</div>;
}

/** A first plan: the trial on each card, its checkout in the browser (signing in first where needed). */
function BuyPlans({ view }: { view: CloudAccountView }) {
  const t = useT();
  const busy = useCloud((s) => s.busy);
  const choice = usePlanChoice();
  const [buying, setBuying] = useState<string | null>(null);
  const phase = cloudPhase(view);
  // a plan that ended starts again; else a first plan
  const again = view.signedIn && hasPersonalPlan(view) && !!view.account?.subscription;
  const buy = async (c: PaywallCard, interval: CloudInterval, members: number) => {
    setBuying(c.id);
    await buyCloud(c.id, interval, choice.kind === 'work' ? members : undefined);
    setBuying(null);
  };
  return (
    <>
      <Heading title={again ? t('billing.startAgain') : t('billing.choosePlan')} line={t('billing.ownComputer.desc')} />
      {view.catalog ? (
        <PlanCards view={view} choice={choice} layout="site" centered mode="buy" soldOut={phase === 'sold-out'} loadingId={busy.checkout ? buying : null} onPick={(c, i, m) => void buy(c, i, m)} />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
    </>
  );
}

/** A plan to change (the person's own, one more computer's, a team's): the current one marked; a pick previews the change, then makes it. */
function ChangePlans({ view, shown, onDone }: { view: CloudAccountView; shown: Exclude<PlansShown, { kind: 'buy' | 'loading' }>; onDone: () => void }) {
  const t = useT();
  const now = useNow();
  const busy = useCloud((s) => s.busy);
  const sub = view.account?.subscription;
  const entry = shown.kind === 'team' ? (view.teams ?? []).find((x) => x.team.id === shown.team) : undefined;
  const seats = entry?.team.seats ?? entry?.team.used;
  const extra = shown.kind === 'computer' ? extraComputers(view).find((x) => x.id === shown.id) : undefined;
  const personal = shown.kind === 'own' || shown.kind === 'computer';
  const current: CurrentPlan | undefined = shown.kind === 'own' && sub ? { plan: sub.plan, interval: sub.interval }
    : extra?.subscription ? { plan: extra.subscription.plan, interval: extra.subscription.interval }
    : entry?.team.plan ? { plan: entry.team.plan, interval: entry.team.interval ?? 'monthly', ...(seats ? { seats } : {}) } : undefined;
  const choice = usePlanChoice({ kind: personal ? 'personal' : 'work', ...(current ? { interval: current.interval } : {}), ...(seats ? { members: seats } : {}) });
  const [asking, setAsking] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const title = shown.kind === 'own' ? t('billing.chooser.own') : extra ? t('billing.chooser.team', { team: extra.name }) : entry ? t('billing.chooser.team', { team: entry.team.name }) : t('billing.chooser.theTeam');
  const line = shown.kind === 'own' ? ownComputerName(view) : extra ? extra.name : entry ? computerDisplayName({ team: entry.team.name }) : undefined;
  const used = entry?.team.used ?? 0;
  const blocked = entry && choice.members < used ? t('billing.chooser.blocked', { people: peopleText(used), team: entry.team.name }) : undefined;

  const pick = async (c: PaywallCard, interval: CloudInterval, members: number) => {
    if (!current) { setAsking(c.id); await buyCloud(c.id, interval, members); setAsking(null); return; }
    const team = entry?.team.id;
    // whose plan changes: a team's, one more computer's of the person's own (its slot), or their first's
    const on = team ?? (extra ? computerSlot(extra.id) : undefined);
    const order = (team ? view.catalog?.work?.plans : view.catalog?.plans)?.map((p) => p.id) ?? [];
    const move = planMove(order, current, { plan: c.id, interval, ...(team ? { seats: members } : {}) });
    setAsking(c.id);
    const preview = await previewPlanChange(c.id, interval, on, team ? members : undefined);
    setAsking(null);
    if (!preview) return;
    const label = move === 'seats' ? t('billing.changeTo', { people: peopleText(members) }) : planMoveLabel(move, c.name, interval);
    setPending({ title: t('billing.confirmTitle', { action: label }), confirm: label, preview, run: () => changePlan(c.id, interval, on, team ? members : undefined) });
  };
  // a plan change on its way: the dialog stays until it answers, and it is sent once
  const changing = Object.keys(busy).some((k) => k.startsWith('changePlan'));
  const confirm = async () => {
    if (!pending || changing) return;
    if (await pending.run()) { setPending(null); onDone(); }
  };

  return (
    <>
      <Heading title={title} {...(line ? { line } : {})} />
      {view.catalog ? (
        <PlanCards
          view={view}
          choice={choice}
          layout="site"
          centered
          mode={personal ? 'personal' : shown.kind === 'team' ? 'team' : 'buy'}
          current={current}
          blocked={blocked}
          loadingId={asking}
          onPick={(c, i, m) => void pick(c, i, m)}
        />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
      <Dialog
        open={!!pending}
        onClose={() => { if (!changing) setPending(null); }}
        size="md"
        title={pending?.title ?? ''}
        description={pending ? changeWords(pending.preview, now) : ''}
        footer={(
          <>
            <Button variant="ghost" disabled={changing} onClick={() => setPending(null)}>{tr('common.cancel')}</Button>
            <Button variant="primary" loading={changing} onClick={() => void confirm()}>{pending?.confirm ?? tr('billing.confirm')}</Button>
          </>
        )}
      />
    </>
  );
}
