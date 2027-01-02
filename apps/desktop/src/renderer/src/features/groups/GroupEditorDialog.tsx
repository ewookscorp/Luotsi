// Modified for Luotsi on 2027-01-01: project brief, templates, team setup and shared knowledge.
// New / edit group (features/groups): its name, which bots are in it (a checklist with their avatars; chiefs marked)
// and who leads it: a chief member (the user's messages go to the lead, who hands work out with @Name), or nobody
// (every member answers the user). Settings' cards: the name, a switch per bot, the lead as a row with its menu.
import { useEffect, useState, type FormEvent } from 'react';
import { CHIEF_BADGE } from '@appubot/chat-core';
import { ChevronDown, Star } from '../../components/ui/icons';
import { BotAvatar, Button, CardRow, CardSection, Dialog, FIELD_HINT, Icon, Menu, SettingsCard, Switch, cn } from '../../components/ui';
import { ui, useStore } from '../../lib/store';
import { createGroup, updateGroup } from './groups';
import { useT } from '../../lib/i18n';
import { rpc } from '../../lib/gateway';
import { luotsiText as c } from '../../lib/luotsiText';
import { createBot } from '../../lib/actions';
import { projectTemplateInstructionsFi, projectTemplates, suggestProjectName, suggestProjectTemplate, type ProjectRole, type ProjectTemplateId } from './projectTemplates';

function GroupKnowledge({ id }: { id: string }) {
  const [notes,setNotes] = useState<Record<string,string>>({});
  const [key,setKey] = useState('');
  const [value,setValue] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    let active = true;
    void rpc('groups.knowledge',{id}).then((data) => { if (active) setNotes(data); }).catch(() => { if (active) setError(c('Could not load notes.','Muistiinpanoja ei voitu ladata.')); });
    return () => { active = false; };
  },[id]);
  const save = async (name:string,content:string) => {
    try { setNotes(await rpc('groups.knowledgePut',{id,key:name,value:content})); setKey(''); setValue(''); setError(''); }
    catch { setError(c('Could not save note.','Tallennus epäonnistui.')); }
  };
  return <section className="space-y-2 border-t border-border pt-3">
    <h3 className="font-semibold">{c('Shared group knowledge','Ryhmän yhteinen muisti')}</h3>
    <p className="text-note text-muted">{c('Every member bot can read and update these notes.','Kaikki ryhmän botit voivat lukea ja päivittää näitä tietoja.')}</p>
    {Object.entries(notes).map(([name,content])=><div key={name} className="rounded-lg border border-border p-2">
      <strong>{name}</strong><p className="whitespace-pre-wrap">{content}</p>
      <Button size="sm" variant="ghost" onClick={()=>void save(name,'')}>{c('Remove','Poista')}</Button>
    </div>)}
    <label className="block">{c('Topic','Aihe')}<input className="w-full rounded-lg border border-border bg-surface p-2" value={key} maxLength={80} onChange={e=>setKey(e.target.value)}/></label>
    <label className="block">{c('Note','Tieto')}<textarea className="w-full rounded-lg border border-border bg-surface p-2" value={value} maxLength={8000} onChange={e=>setValue(e.target.value)}/></label>
    <Button size="sm" disabled={!key.trim()||!value} onClick={()=>void save(key.trim(),value)}>{c('Save note','Tallenna tieto')}</Button>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function GroupEditorDialog({ open, onClose, groupId, withBotId }: { open: boolean; onClose: () => void; groupId?: string; withBotId?: string }) {
  const t = useT();
  const group = useStore((s) => (groupId ? s.groups.find((g) => g.id === groupId) : undefined));
  const bots = useStore((s) => s.bots);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [botIds, setBotIds] = useState<string[]>([]);
  const [leadId, setLeadId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [goal, setGoal] = useState('');
  const [saving, setSaving] = useState(false);
  const [templateId, setTemplateId] = useState<ProjectTemplateId>('custom');
  const [templateTouched, setTemplateTouched] = useState(false);
  const [makeNewBots, setMakeNewBots] = useState(true);
  const [sourceBotId, setSourceBotId] = useState('');
  const [roles, setRoles] = useState<{ name: string; job: string; instructions: string }[]>([]);
  const [error, setError] = useState('');
  const applyTemplate = (id: ProjectTemplateId) => {
    setTemplateId(id);
    const template = projectTemplates.find((item) => item.id === id)!;
    setRoles(template.roles.map((role: ProjectRole, index) => ({ name: c(role.name, role.fiName), job: c(role.job, role.fiJob), instructions: c(role.instructions, projectTemplateInstructionsFi[id][index] ?? role.instructions) })));
  };
  const updateRole = (index: number, patch: Partial<{ name: string; job: string; instructions: string }>) => {
    setTemplateTouched(true);
    setRoles((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  };
  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? '');
    setNameTouched(false);
    // made from a bot's menu: that bot to start with, the others picked here
    setBotIds(group?.botIds ?? (withBotId && bots.some((b) => b.id === withBotId) ? [withBotId] : bots.slice(0, Math.min(3, bots.length)).map((b) => b.id)));
    setLeadId(group?.leadId ?? '');
    setPurpose(group?.project?.purpose ?? '');
    setGoal(group?.project?.goal ?? '');
    setTemplateTouched(false);
    setMakeNewBots(!withBotId);
    setSourceBotId(withBotId && bots.some((b) => b.id === withBotId) ? withBotId : bots[0]?.id ?? '');
    setError('');
    applyTemplate('custom');
  }, [open, group?.id, withBotId]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setBotIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const members = botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b);
  const firstChief = members.find((b) => b.chief);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || (makeNewBots && !group ? !roles.length || roles.some((role) => !role.name.trim()) || !sourceBotId : !botIds.length)) return;
    setSaving(true);
    setError('');
    const createdIds: string[] = [];
    try {
      let membersToSave = botIds;
      let lead = leadId && botIds.includes(leadId) ? leadId : '';
      if (!group && makeNewBots) {
        const source = bots.find((bot) => bot.id === sourceBotId);
        if (!source) throw new Error(c('Choose a model source.', 'Valitse mallin lähde.'));
        membersToSave = [];
        for (const [index, role] of roles.entries()) {
          const made = await createBot({ name: role.name.trim(), job: role.job.trim(), instructions: role.instructions.trim(), providerId: source.providerId, ...(source.modelId ? { modelId: source.modelId } : {}), chief: index === 0, greet: false });
          if (!made) throw new Error(c('Creating a bot failed. Bots already created remain available.', 'Botin luonti epäonnistui. Jo luodut botit jäävät käyttöön.'));
          membersToSave.push(made.id);
          createdIds.push(made.id);
        }
        lead = membersToSave[0] ?? '';
      }
      if (!group && !lead) lead = bots.find((bot) => membersToSave.includes(bot.id) && bot.chief)?.id ?? membersToSave[0] ?? '';
      const project = { purpose: purpose.trim(), goal: goal.trim() };
      const r = group ? await updateGroup(group.id, { name: name.trim(), botIds: membersToSave, leadId: lead, project }) : await createGroup({ name: name.trim(), botIds: membersToSave, project, ...(lead ? { leadId: lead } : {}) });
      if (r) onClose();
      else if (!group && makeNewBots) setError(c('The team could not be saved. The created bots are selected below so you can retry.', 'Tiimin tallennus epäonnistui. Luodut botit on valittu alla, jotta voit yrittää uudelleen.'));
      if (!r && createdIds.length) { setBotIds(createdIds); setLeadId(createdIds[0] ?? ''); setMakeNewBots(false); }
    } catch (e) {
      if (createdIds.length) { setBotIds(createdIds); setLeadId(createdIds[0] ?? ''); setMakeNewBots(false); }
      setError(e instanceof Error ? e.message : c('Could not create the team.', 'Tiimin luonti epäonnistui.'));
    }
    finally { setSaving(false); }
  };
  const leadBot = members.find((b) => b.id === leadId);
  const leadLabel = leadBot ? leadBot.name : firstChief ? firstChief.name : t('groups.editor.nobody');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={group ? t('nav.group.edit') : c('Create a project and team', 'Luo projekti ja tiimi')}
      description={group ? t('groups.editor.desc') : c('Describe your goal, choose a starting point and review the team before creating it.', 'Kuvaa tavoitteesi, valitse pohja ja tarkista tiimi ennen luontia.')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="group-editor" loading={saving} disabled={!name.trim() || (!group && makeNewBots ? !sourceBotId || !roles.length || roles.some((role) => !role.name.trim()) : !botIds.length)}>{group ? t('groups.editor.save') : c('Create project and team', 'Luo projekti ja tiimi')}</Button>
        </>
      }
    >
      <form id="group-editor" onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
        <CardSection title={c('Project brief', 'Projektin kuvaus')}>
          <div className="space-y-3 px-4 py-3">
            <p className={FIELD_HINT}>{c('Give this team a shared purpose and goal. All members see them when they work in the group.', 'Anna tiimille yhteinen tarkoitus ja tavoite. Kaikki jäsenet näkevät ne työskennellessään ryhmässä.')}</p>
            <label className="block text-copy font-medium">{c('Purpose', 'Tarkoitus')}
              <textarea value={purpose} onChange={(e) => { const value = e.target.value; setPurpose(value); if (!group && !nameTouched) setName(suggestProjectName(value)); if (!group && !templateTouched) applyTemplate(suggestProjectTemplate(value)); }} maxLength={4000} rows={3} autoFocus={!group} data-autofocus={!group || undefined} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-copy text-fg" placeholder={c('What is this project for?', 'Mitä varten projekti on?')} />
            </label>
            <label className="block text-copy font-medium">{c('Goal', 'Tavoite')}
              <textarea value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={2000} rows={2} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-copy text-fg" placeholder={c('What outcome should the team pursue?', 'Mitä tulosta tiimi tavoittelee?')} />
            </label>
          </div>
        </CardSection>
        <CardSection title={group ? t('groups.editor.name') : c('Project name', 'Projektin nimi')}>
          <input
            value={name}
            onChange={(e) => { setNameTouched(true); setName(e.target.value); }}
            placeholder={group ? t('groups.editor.namePlaceholder') : c('For example: Customer research', 'Esimerkiksi: Asiakastutkimus')}
            aria-label={group ? t('groups.editor.name') : c('Project name', 'Projektin nimi')}
            autoFocus={!!group}
            data-autofocus={group ? true : undefined}
            maxLength={80}
            className="block w-full bg-transparent px-4 py-3 text-copy text-fg outline-none placeholder:text-muted/60"
          />
        </CardSection>
        {!group && <CardSection title={c('Choose how to build the team', 'Valitse, miten tiimi luodaan')}>
          <div className="space-y-4 px-4 py-3">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant={makeNewBots ? 'primary' : 'ghost'} onClick={() => setMakeNewBots(true)}>{c('Create new bots', 'Luo uudet botit')}</Button>
              <Button type="button" variant={!makeNewBots ? 'primary' : 'ghost'} onClick={() => setMakeNewBots(false)}>{c('Use existing bots', 'Käytä olemassa olevia botteja')}</Button>
            </div>
            {makeNewBots && <>
              <p className={FIELD_HINT}>{c('The description suggests a starting template locally. You can choose any template and edit every role. No model is called to make the suggestion.', 'Kuvaus ehdottaa pohjaa paikallisesti. Voit valita minkä tahansa pohjan ja muokata kaikkia rooleja. Ehdotus ei käytä tekoälymallia.')}</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label={c('Team template', 'Tiimin pohja')}>
                {projectTemplates.map((template) => <Button key={template.id} type="button" variant={templateId === template.id ? 'primary' : 'ghost'} onClick={() => { setTemplateTouched(true); applyTemplate(template.id); }}>{c(template.en, template.fi)}</Button>)}
              </div>
              <label className="block text-copy font-medium">{c('Use the model settings from', 'Käytä malliasetuksia botilta')}
                <select value={sourceBotId} onChange={(e) => setSourceBotId(e.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-copy text-fg">
                  {!sourceBotId && <option value="">{c('Choose a bot', 'Valitse botti')}</option>}
                  {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
                </select>
              </label>
              {!bots.length && <div className="space-y-2"><p className={FIELD_HINT}>{c('Create your first bot and connect a model service before making a team.', 'Luo ensin botti ja liitä mallipalvelu ennen tiimin luontia.')}</p><Button type="button" variant="ghost" onClick={() => { onClose(); ui.openModal({ kind: 'new-bot' }); }}>{c('Create first bot', 'Luo ensimmäinen botti')}</Button></div>}
              <p className={FIELD_HINT}>{c('New bots use this model at first. You can change each bot’s model later. Creating the team does not send a model request.', 'Uudet botit käyttävät aluksi tätä mallia. Voit vaihtaa kunkin botin mallia myöhemmin. Tiimin luonti ei lähetä mallipyyntöä.')}</p>
              <h3 className="font-semibold">{c('Review and edit roles', 'Tarkista ja muokkaa roolit')}</h3>
              {roles.map((role, index) => <div key={index} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2"><strong>{index === 0 ? c('Team lead', 'Tiimin vetäjä') : c('Team member', 'Tiimin jäsen')} {index + 1}</strong><Button type="button" size="sm" variant="ghost" disabled={roles.length <= 1} onClick={() => { setTemplateTouched(true); setRoles((current) => current.filter((_, i) => i !== index)); }}>{c('Remove', 'Poista')}</Button></div>
                <label className="block text-copy">{c('Name', 'Nimi')}<input value={role.name} maxLength={80} onChange={(e) => updateRole(index, { name: e.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-fg" /></label>
                <label className="block text-copy">{c('Role', 'Tehtävä')}<input value={role.job} onChange={(e) => updateRole(index, { job: e.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-fg" /></label>
                <label className="block text-copy">{c('Instructions', 'Ohjeet')}<textarea value={role.instructions} rows={2} onChange={(e) => updateRole(index, { instructions: e.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-surface p-2 text-fg" /></label>
              </div>)}
              <Button type="button" variant="ghost" disabled={roles.length >= 20} onClick={() => { setTemplateTouched(true); setRoles((current) => [...current, { name: '', job: '', instructions: '' }]); }}>{c('Add a role', 'Lisää rooli')}</Button>
            </>}
          </div>
        </CardSection>}
        {(group || !makeNewBots) && <CardSection title={t('groups.editor.bots')} action={bots.length ? <span className="text-note text-muted tabular-nums">{t('groups.editor.count', { picked: botIds.length, total: bots.length })}</span> : null}>
          {bots.length ? bots.map((b) => {
            const on = botIds.includes(b.id);
            return (
              <div key={b.id} onClick={() => toggle(b.id)} className="flex cursor-default items-center gap-3 px-4 py-2.5 hover:bg-fg/[.025]">
                <BotAvatar bot={b} size={26} still />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 text-copy font-medium text-fg">
                    {b.name}
                    {b.chief ? <span className="inline-flex items-center gap-0.5 text-[11px] font-normal text-muted"><span className="inline-flex" style={{ color: CHIEF_BADGE.gold }}><Icon icon={Star} size={11} /></span>{t('bots.panel.chief')}</span> : null}
                  </span>
                  {b.job ? <span className="truncate text-note text-muted">{b.job}</span> : null}
                </span>
                <span onClick={(e) => e.stopPropagation()}><Switch checked={on} onChange={() => toggle(b.id)} label={t('groups.editor.inGroup', { name: b.name })} /></span>
              </div>
            );
          }) : <div className={cn('px-4 py-3', FIELD_HINT)}>{t('groups.editor.noBots')}</div>}
        </CardSection>}
        {(group || !makeNewBots) && <SettingsCard>
          <CardRow title={t('groups.editor.lead')}>
            <Menu
              align="end"
              trigger={(p) => (
                <button {...p} type="button" aria-label={t('groups.editor.leadAria', { name: leadLabel })} className="flex h-8 items-center gap-1.5 ab-pill squircle rounded-control px-2 text-copy text-fg hover:bg-fg/5 aria-expanded:bg-fg/5">
                  {leadBot ?? firstChief ? <BotAvatar bot={(leadBot ?? firstChief)!} size={18} still /> : null}
                  <span className="max-w-[12rem] truncate">{leadLabel}</span>
                  <Icon icon={ChevronDown} size={13} className="text-muted" />
                </button>
              )}
              items={[
                { label: firstChief ? t('groups.editor.firstChief', { name: firstChief.name }) : t('groups.editor.nobody'), current: !leadBot, hint: !leadBot ? '✓' : undefined, onSelect: () => setLeadId('') },
                ...members.map((b) => ({ label: b.name, leading: <BotAvatar bot={b} size={16} still />, current: leadBot?.id === b.id, hint: leadBot?.id === b.id ? '✓' : undefined, onSelect: () => setLeadId(b.id) })),
              ]}
            />
          </CardRow>
        </SettingsCard>}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </form>
      {group && <GroupKnowledge id={group.id}/>}
    </Dialog>
  );
}
