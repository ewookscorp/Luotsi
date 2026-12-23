import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from '../../components/ui/icons';
import { Badge, Button, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { native } from '../../lib/native';
import { machineParams, t, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { setState, useStore } from '../../lib/store';
import { TailscaleMark } from './brandLogos';
import { settingAnchorId } from './nav';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE } from './sections/shared';

export async function loadSystemInfo(): Promise<void> {
  const info = await call('system.info', {}, { errorTitle: t('prefs.tailscale.loadFailed') });
  if (info) setState({ system: info });
}

/** Settings row for Tailscale, how the phone reaches this computer: installed / running, and its name on the tailnet. */
export function TailscaleSettingRow() {
  const t = useT();
  const ts = useStore((s) => s.system?.tailscale);
  const loaded = useStore((s) => !!s.system);
  const [loading, setLoading] = useState(false);
  useEffect(() => { if (!loaded) void loadSystemInfo(); }, [loaded]);

  const address = ts?.dnsName?.replace(/\.$/, '') || ts?.ips[0];
  const meta = [ts?.tailnet, ts?.loginName && t('prefs.tailscale.signedInAs', { login: ts.loginName })].filter(Boolean).join(' · ');

  return (
    <div id={settingAnchorId('Tailscale')} className={cn(SETTINGS_ROW, 'flex scroll-mt-24 items-center gap-3')}>
      <TailscaleMark />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={SETTINGS_ROW_TITLE}>Tailscale</h3>
          {!ts ? null : !ts.installed ? <Badge tone="neutral">{t('prefs.tailscale.notInstalled')}</Badge> : ts.running ? <Badge tone="success">{t('prefs.tailscale.running')}</Badge> : <Badge tone="warning">{t('prefs.tailscale.stopped')}</Badge>}
        </div>
        <p className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>
          {ts?.installed && ts.running && address
            ? <Trans k={meta ? 'prefs.tailscale.reachesAtMeta' : 'prefs.tailscale.reachesAt'} params={{ ...machineParams(), address: <span className="selectable font-mono text-fg-2">{address}</span>, meta }} />
            : ts?.installed
              ? t('prefs.tailscale.turnOn', machineParams())
              : t('prefs.tailscale.lets', machineParams())}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="icon-sm" variant="ghost" icon={RefreshCw} loading={loading} aria-label={t('prefs.common.refresh')}
          onClick={async () => { setLoading(true); await loadSystemInfo(); setLoading(false); }}
        />
        {ts && !ts.installed ? (
          <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => void native().openExternal('https://tailscale.com/download')}>{t('prefs.tailscale.get')}</Button>
        ) : null}
      </div>
    </div>
  );
}
