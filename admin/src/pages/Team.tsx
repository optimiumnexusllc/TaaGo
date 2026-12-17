import { useMemo, useState } from 'react';
import { api, dt, session } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

/** Permission du catalogue, telle que renvoyée par l'API */
interface PermissionItem {
  readonly code: string;
  readonly label: string;
  readonly level: 'read' | 'write' | 'sensitive';
}
interface PermissionGroup {
  readonly group: string;
  readonly items: PermissionItem[];
}
interface Role {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  readonly permissions: string[];
  readonly system: boolean;
  readonly usersCount: number;
}
interface Member {
  readonly id: string;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly access: string;
  readonly accessName: string;
  readonly totpEnabled: boolean;
  readonly blocked: boolean;
  readonly createdAt: string;
}
interface MemberForm {
  readonly id?: string;
  readonly email: string;
  readonly password: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly access: string;
}
interface RoleForm {
  readonly id?: string;
  readonly name: string;
  readonly description: string;
  readonly permissions: string[];
  readonly readOnly: boolean;
  readonly usersCount: number;
}

const PASSWORD_MIN = 10;
const LEVEL_LABEL: Record<PermissionItem['level'], string> = { read: 'Lecture', write: 'Modification', sensitive: 'Sensible' };
const EMPTY_MEMBER: MemberForm = { email: '', password: '', firstName: '', lastName: '', access: 'support' };
const EMPTY_ROLE: RoleForm = { name: '', description: '', permissions: [], readOnly: false, usersCount: 0 };

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Équipe du back-office : membres, rôles personnalisés et matrice des permissions */
export default function Team() {
  const { tenantId, can, perms, isSuper } = useApp();
  const meId = session()?.user?.id;
  // onglet choisi ; par défaut « Membres » dès que les droits sont connus
  const [chosen, setTab] = useState<'members' | 'roles' | null>(null);
  const tab = chosen ?? (can('team.read') || !can('roles.read') ? 'members' : 'roles');
  const [member, setMember] = useState<MemberForm | null>(null);
  const [role, setRole] = useState<RoleForm | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');

  const team = useLoad<Member[]>(async () => (can('team.read') ? api('/admin/team', { query: { tenantId, q } }) : []), [tenantId, q, can('team.read')]);
  const roles = useLoad<Role[]>(async () => (can('roles.read') ? api('/admin/roles', { query: { tenantId } }) : []), [tenantId, can('roles.read')]);
  const catalog = useLoad<PermissionGroup[]>(async () => (can('roles.read') ? api('/admin/permissions') : []), [can('roles.read')]);

  const manageTeam = can('team.manage');
  const manageRoles = can('roles.manage');
  const accessChoices = useMemo(() => {
    const list = roles.data ?? [];
    const builtIn = list.length ? list : [{ id: 'admin', name: 'Administrateur' }, { id: 'support', name: 'Support' }];
    return [...builtIn.map((r) => ({ id: r.id, name: r.name })), ...(isSuper ? [{ id: 'superadmin', name: 'Super-administrateur (toutes marques)' }] : [])];
  }, [roles.data, isSuper]);

  const run = async (action: () => Promise<unknown>, after: () => void) => {
    setErr('');
    try {
      await action();
      after();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const saveMember = (f: MemberForm) =>
    run(
      () => (f.id
        ? api(`/admin/team/${f.id}`, { method: 'PATCH', body: { firstName: f.firstName, lastName: f.lastName, access: f.access } })
        : api('/admin/team', { method: 'POST', body: { ...f, tenantId: f.access === 'superadmin' ? undefined : tenantId } })),
      () => { setMember(null); team.reload(); roles.reload(); },
    );

  const memberAction = (m: Member, label: string, path: string, body?: unknown) => {
    if (!confirm(`${label} : ${m.email} ?`)) return;
    run(() => api(`/admin/team/${m.id}/${path}`, { method: 'POST', body }), () => team.reload());
  };

  const newPassword = (m: Member) => {
    const password = prompt(`Nouveau mot de passe pour ${m.email} (${PASSWORD_MIN} caractères minimum). Ses sessions seront coupées.`);
    if (!password) return;
    run(() => api(`/admin/team/${m.id}/password`, { method: 'POST', body: { password } }), () => alert('Mot de passe changé. Communiquez-le au membre par un canal sûr.'));
  };

  const saveRole = (f: RoleForm) =>
    run(
      () => (f.id
        ? api(`/admin/roles/${f.id}`, { method: 'PATCH', body: { name: f.name, description: f.description, permissions: f.permissions } })
        : api('/admin/roles', { method: 'POST', body: { name: f.name, description: f.description, permissions: f.permissions, tenantId } })),
      () => { setRole(null); roles.reload(); },
    );

  const deleteRole = (f: RoleForm) => {
    if (!f.id || !confirm(`Supprimer le rôle « ${f.name} » ?`)) return;
    run(() => api(`/admin/roles/${f.id}`, { method: 'DELETE' }), () => { setRole(null); roles.reload(); });
  };

  const openRole = (r: Role) => setRole({ id: r.system ? undefined : r.id, name: r.name, description: r.description ?? '', permissions: r.permissions, readOnly: r.system || !manageRoles, usersCount: r.usersCount });
  const duplicate = (f: RoleForm) => setRole({ ...EMPTY_ROLE, name: `${f.name} (copie)`, description: f.description, permissions: f.permissions.filter((p) => isSuper || perms.has(p)) });

  const actions = (
    <>
      {tab === 'members' && manageTeam && <button className="primary" onClick={() => setMember({ ...EMPTY_MEMBER })}>+ Membre</button>}
      {tab === 'roles' && manageRoles && <button className="primary" onClick={() => setRole({ ...EMPTY_ROLE })}>+ Rôle</button>}
    </>
  );

  return (
    <Page title="Équipe, rôles & accès" sub="Qui accède au back-office, et pour faire quoi. Personne ne peut donner plus de droits qu’il n’en a." actions={actions}>
      <div className="tabs" role="tablist">
        {can('team.read') && <button role="tab" aria-selected={tab === 'members'} className={tab === 'members' ? 'tab active' : 'tab'} onClick={() => setTab('members')}>Membres</button>}
        {can('roles.read') && <button role="tab" aria-selected={tab === 'roles'} className={tab === 'roles' ? 'tab active' : 'tab'} onClick={() => setTab('roles')}>Rôles et permissions</button>}
      </div>
      {err && <p className="err">{err}</p>}

      {tab === 'members' && (
        <div className="card">
          <div className="row team-toolbar">
            <input placeholder="Rechercher un nom ou un e-mail" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="muted">{team.data?.length ?? 0} membre(s)</span>
          </div>
          <table>
            <thead><tr><th>Membre</th><th>Rôle</th><th>Sécurité</th><th>Depuis</th><th /></tr></thead>
            <tbody>
              {team.data?.map((m) => (
                <tr key={m.id} className={m.blocked ? 'dim' : undefined}>
                  <td><b>{m.firstName} {m.lastName}</b><div className="muted">{m.email}</div></td>
                  <td><span className={m.access === 'superadmin' ? 'badge warn' : 'badge info'}>{m.accessName}</span></td>
                  <td>
                    {m.totpEnabled ? <span className="badge ok">2FA active</span> : <span className="badge warn">2FA à activer</span>}
                    {m.blocked && <span className="badge err">Bloqué</span>}
                  </td>
                  <td className="muted">{dt(m.createdAt)}</td>
                  <td>
                    {manageTeam && m.id !== meId && (
                      <div className="row">
                        <button onClick={() => setMember({ id: m.id, email: m.email, password: '', firstName: m.firstName, lastName: m.lastName, access: m.access })}>Modifier</button>
                        <button onClick={() => memberAction(m, m.blocked ? 'Débloquer' : 'Bloquer (sessions coupées)', 'block', { blocked: !m.blocked })}>{m.blocked ? 'Débloquer' : 'Bloquer'}</button>
                        <button onClick={() => newPassword(m)}>Mot de passe</button>
                        {m.totpEnabled && <button onClick={() => memberAction(m, 'Réinitialiser la double authentification', 'reset-mfa')}>Réinit. 2FA</button>}
                      </div>
                    )}
                    {m.id === meId && <span className="muted">Vous</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {team.error && <p className="err">{team.error}</p>}
        </div>
      )}

      {tab === 'roles' && (
        <div className="role-grid">
          {roles.data?.map((r) => (
            <button key={r.id} className="card role-card" onClick={() => openRole(r)}>
              <div className="row role-head">
                <h3>{r.name}</h3>
                {r.system && <span className="badge info">Intégré</span>}
              </div>
              <p className="muted">{r.description || 'Rôle personnalisé'}</p>
              <div className="row role-foot">
                <span className="badge ok">{r.permissions.length} permission(s)</span>
                <span className="muted">{r.usersCount} membre(s)</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {member && (
        <Modal title={member.id ? `Modifier ${member.email}` : 'Nouveau membre'} onClose={() => setMember(null)}>
          <div className="form">
            <Field label="Prénom"><input value={member.firstName} onChange={(e) => setMember({ ...member, firstName: e.target.value })} /></Field>
            <Field label="Nom"><input value={member.lastName} onChange={(e) => setMember({ ...member, lastName: e.target.value })} /></Field>
            {!member.id && <Field label="E-mail"><input type="email" value={member.email} onChange={(e) => setMember({ ...member, email: e.target.value })} /></Field>}
            {!member.id && <Field label={`Mot de passe (${PASSWORD_MIN} caractères minimum)`}><input type="password" value={member.password} onChange={(e) => setMember({ ...member, password: e.target.value })} /></Field>}
            {member.access !== 'superadmin' && (
              <Field label="Rôle">
                <select value={member.access} onChange={(e) => setMember({ ...member, access: e.target.value })}>
                  {accessChoices.filter((c) => !member.id || c.id !== 'superadmin').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            )}
          </div>
          <p className="muted">Changer le rôle d’un membre coupe ses sessions : il se reconnecte avec ses nouveaux droits.</p>
          {err && <p className="err">{err}</p>}
          <div className="row modal-actions">
            <button className="primary" onClick={() => saveMember(member)}>{member.id ? 'Enregistrer' : 'Créer'}</button>
          </div>
        </Modal>
      )}

      {role && (
        <Modal title={role.id || role.readOnly ? role.name : 'Nouveau rôle'} onClose={() => setRole(null)}>
          <div className="form">
            <Field label="Nom"><input value={role.name} disabled={role.readOnly} onChange={(e) => setRole({ ...role, name: e.target.value })} /></Field>
            <Field label="Description"><input value={role.description} disabled={role.readOnly} onChange={(e) => setRole({ ...role, description: e.target.value })} /></Field>
          </div>
          <PermissionMatrix groups={catalog.data ?? []} value={role.permissions} readOnly={role.readOnly} grantable={(code) => isSuper || perms.has(code)} onChange={(permissions) => setRole({ ...role, permissions })} />
          {err && <p className="err">{err}</p>}
          <div className="row modal-actions">
            {manageRoles && <button onClick={() => duplicate(role)}>Dupliquer</button>}
            {role.id && manageRoles && <button disabled={role.usersCount > 0} title={role.usersCount > 0 ? 'Rôle attribué : changez d’abord le rôle de ses membres' : undefined} onClick={() => deleteRole(role)}>Supprimer</button>}
            {!role.readOnly && <button className="primary" onClick={() => saveRole(role)}>Enregistrer</button>}
          </div>
        </Modal>
      )}
    </Page>
  );
}

/** Matrice des permissions, par groupe : cocher ce que le rôle peut faire */
function PermissionMatrix({ groups, value, readOnly, grantable, onChange }: {
  readonly groups: PermissionGroup[];
  readonly value: string[];
  readonly readOnly: boolean;
  readonly grantable: (code: string) => boolean;
  readonly onChange: (next: string[]) => void;
}) {
  const selected = new Set(value);
  const toggle = (code: string) => onChange(selected.has(code) ? value.filter((c) => c !== code) : [...value, code]);
  const toggleGroup = (g: PermissionGroup) => {
    const codes = g.items.map((i) => i.code).filter(grantable);
    const all = codes.every((c) => selected.has(c));
    onChange(all ? value.filter((c) => !codes.includes(c)) : [...new Set([...value, ...codes])]);
  };
  return (
    <div className="perm-matrix">
      {groups.map((g) => (
        <fieldset key={g.group} className="perm-group">
          <legend>
            {g.group}
            {!readOnly && <button type="button" className="ghost" onClick={() => toggleGroup(g)}>Tout / rien</button>}
          </legend>
          {g.items.map((p) => (
            <label key={p.code} className={grantable(p.code) ? 'perm-item' : 'perm-item locked'} title={grantable(p.code) ? p.code : 'Vous ne pouvez pas donner une permission que vous n’avez pas'}>
              <input type="checkbox" checked={selected.has(p.code)} disabled={readOnly || !grantable(p.code)} onChange={() => toggle(p.code)} />
              <span>{p.label}</span>
              <span className={`perm-level ${p.level}`}>{LEVEL_LABEL[p.level]}</span>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
