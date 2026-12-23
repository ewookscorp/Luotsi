/**
 * Settings › Hey Appu's parts about apps and what Hey Appu keeps: Private mode's one app, notes per app, the history and
 * saved routines. The apps come from `heyAppu.apps` (the apps open now with a window).
 */
import { useCallback, useEffect, useState } from 'react';
import { HEY_APPU_LIMITS, type HeyAppuAppNotes, type HeyAppuRoutine, type HeyAppuSettings } from '@appubot/protocol';
import { Button, Dialog, Input, Select } from '../../../components/ui';
import { call } from '../../../lib/actions';
import { rpc } from '../../../lib/gateway';
import { useT } from '../../../lib/i18n';
import { HeyAppuHistory } from '../../heyAppu/History';
import { SettingRow, SettingsGroup } from './shared';

type App = { name: string; bundleId?: string; path?: string };

/** what Settings saves for an app: its bundle id, else its path */
const appId = (a: App): string => a.bundleId ?? a.path ?? a.name;

/** A saved app's name: its own name, else its path's last part, else its bundle id's last part. */
export function savedAppName(id: string, name?: string): string {
  if (name?.trim()) return name.trim();
  if (id.includes('/')) return (id.replace(/\/+$/, '').split('/').pop() ?? id).replace(/\.app$/i, '');
  return id.split('.').pop() || id;
}

/** The apps open now (none off the Mac, or while Hey Appu isn't running). */
export function useOpenApps(on: boolean): App[] {
  const [apps, setApps] = useState<App[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void rpc('heyAppu.apps', {}).then((r) => { if (live) setApps(r.apps); }).catch(() => undefined);
    return () => { live = false; };
  }, [on]);
  return apps;
}

export function PrivateAppRow({ h, apps, update }: { h: HeyAppuSettings; apps: App[]; update: (p: Partial<HeyAppuSettings>) => void }) {
  const t = useT();
  const saved = h.privateApp;
  const listed = saved && !apps.some((a) => appId(a) === saved) ? [{ name: savedAppName(saved), bundleId: saved }, ...apps] : apps;
  return (
    <SettingRow title={t('heyAppu.settings.privateApp')}>
      <Select fit aria-label={t('heyAppu.settings.privateApp')} value={saved ?? ''} disabled={!h.enabled} onChange={(e) => update({ privateApp: e.target.value || undefined })}>
        <option value="">{t('heyAppu.settings.off')}</option>
        {listed.map((a) => <option key={appId(a)} value={appId(a)}>{a.name}</option>)}
      </Select>
    </SettingRow>
  );
}

/** One app's notes, edited in a dialog: up to five lines of up to 200 characters. */
function NotesDialog({ entry, onSave, onRemove, onClose }: { entry: HeyAppuAppNotes; onSave: (notes: string[]) => void; onRemove: () => void; onClose: () => void }) {
  const t = useT();
  const [notes, setNotes] = useState(() => Array.from({ length: HEY_APPU_LIMITS.notesPerApp }, (_, i) => entry.notes[i] ?? ''));
  const save = () => onSave(notes.map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean));
  return (
    <Dialog
      open onClose={onClose} size="sm" title={t('heyAppu.notes.title', { app: savedAppName(entry.app, entry.name) })}
      footer={(
        <>
          <Button variant="ghost" className="me-auto text-danger" onClick={onRemove}>{t('heyAppu.notes.remove')}</Button>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save}>{t('prefs.common.save')}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {notes.map((n, i) => (
          <Input
            key={i} value={n} maxLength={HEY_APPU_LIMITS.noteChars} autoFocus={i === 0} aria-label={t('heyAppu.notes.placeholder')}
            placeholder={i === 0 ? t('heyAppu.notes.placeholder') : undefined}
            onChange={(e) => setNotes((all) => all.map((x, j) => (j === i ? e.target.value : x)))}
          />
        ))}
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

export function NotesGroup({ h, apps, update }: { h: HeyAppuSettings; apps: App[]; update: (p: Partial<HeyAppuSettings>) => void }) {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const list = h.appNotes;
  const set = (next: HeyAppuAppNotes[]) => update({ appNotes: next.slice(0, HEY_APPU_LIMITS.noteApps) });
  const addable = apps.filter((a) => !list.some((e) => e.app === appId(a)));
  const entry = list.find((e) => e.app === editing);
  return (
    <SettingsGroup title={t('heyAppu.settings.notes')}>
      {list.map((e) => (
        <SettingRow key={e.app} title={savedAppName(e.app, e.name)} description={e.notes.length ? e.notes.join(' · ') : undefined}>
          <Button size="sm" variant="secondary" disabled={!h.enabled} onClick={() => setEditing(e.app)}>{t('heyAppu.settings.edit')}</Button>
        </SettingRow>
      ))}
      {list.length < HEY_APPU_LIMITS.noteApps ? (
        <SettingRow title={t('heyAppu.settings.addApp')}>
          <Select
            fit aria-label={t('heyAppu.settings.addApp')} value="" disabled={!h.enabled || !addable.length}
            onChange={(ev) => {
              const a = addable.find((x) => appId(x) === ev.target.value);
              if (!a) return;
              set([...list, { app: appId(a), name: a.name, notes: [] }]);
              setEditing(appId(a));
            }}
          >
            <option value="" disabled>{t('heyAppu.notes.pick')}</option>
            {addable.map((a) => <option key={appId(a)} value={appId(a)}>{a.name}</option>)}
          </Select>
        </SettingRow>
      ) : null}
      {entry ? (
        <NotesDialog
          entry={entry}
          onSave={(notes) => { set(notes.length ? list.map((x) => (x.app === entry.app ? { ...x, notes } : x)) : list.filter((x) => x.app !== entry.app)); setEditing(null); }}
          onRemove={() => { set(list.filter((x) => x.app !== entry.app)); setEditing(null); }}
          onClose={() => { if (!entry.notes.length) set(list.filter((x) => x.app !== entry.app)); setEditing(null); }}
        />
      ) : null}
    </SettingsGroup>
  );
}

/** The history, and saved routines (said as "run <name>"). */
export function KeptGroup({ h }: { h: HeyAppuSettings }) {
  const t = useT();
  const [routines, setRoutines] = useState<HeyAppuRoutine[]>([]);
  const [history, setHistory] = useState(false);
  const load = useCallback(() => { void rpc('heyAppu.routines', {}).then((r) => setRoutines(r.routines)).catch(() => undefined); }, []);
  useEffect(load, [load]);
  return (
    <>
      <SettingsGroup>
        <SettingRow title={t('heyAppu.settings.history')}>
          <Button size="sm" variant="secondary" disabled={!h.enabled} onClick={() => setHistory(true)}>{t('heyAppu.settings.open')}</Button>
        </SettingRow>
      </SettingsGroup>
      {routines.length ? (
        <SettingsGroup title={t('heyAppu.settings.routines')}>
          {routines.map((r) => (
            <SettingRow key={r.name} title={r.name} description={r.request}>
              <Button size="sm" variant="secondary" onClick={() => void call('heyAppu.routineDelete', { name: r.name }).then(load)}>{t('common.delete')}</Button>
            </SettingRow>
          ))}
        </SettingsGroup>
      ) : null}
      <HeyAppuHistory open={history} onClose={() => { setHistory(false); load(); }} />
    </>
  );
}
