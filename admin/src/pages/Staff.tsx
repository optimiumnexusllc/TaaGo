import QRCode from 'qrcode';
import { useState } from 'react';
import { session } from '../api';
import { api, dt } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

export default function Staff() {
  const { tenantId, isSuper, user } = useApp();
  const staff = useLoad(async () => {
    const roles = ['admin', 'support', 'fleet_manager', ...(isSuper ? ['superadmin'] : [])];
    const lists = await Promise.all(roles.map((role) => api('/admin/users', { query: { tenantId: role === 'superadmin' ? undefined : tenantId, role } })));
    return lists.flatMap((l: any) => l.items);
  }, [tenantId]);
  const audit = useLoad(() => api('/admin/audit', { query: { tenantId } }), [tenantId]);
  const fleets = useLoad(() => api('/admin/fleets', { query: { tenantId } }), [tenantId]);
  const [form, setForm] = useState<any>(null);
  const [fleet, setFleet] = useState<any>(null);
  const [err, setErr] = useState('');

  return (
    <Page title="Équipe, parcs & audit" actions={<><button onClick={() => setFleet({ name: '', phone: '', shareBps: 0 })}>+ Parc</button><button className="primary" onClick={() => setForm({ email: '', password: '', firstName: '', lastName: '', role: 'support' })}>+ Membre</button></>}>
      <div className="grid two">
        <div className="card">
          <h2>Équipe du back-office</h2>
          <table><tbody>{staff.data?.map((u: any) => (
            <tr key={u.id}><td>{u.firstName} {u.lastName}</td><td>{u.email}</td><td><span className="badge info">{u.role}</span></td></tr>
          ))}</tbody></table>
          <p className="muted">admin : tout gérer sur sa marque · support : lecture + SOS · superadmin : toutes les marques</p>
        </div>
        <div className="card">
          <h2>Parcs partenaires (flottes)</h2>
          <table><tbody>{fleets.data?.map((f: any) => (
            <tr key={f.id}><td>{f.name}</td><td>{f.phone}</td><td>{f.shareBps / 100} % du gain chauffeur</td><td title="Code à saisir par les chauffeurs dans l’app (Mon parc)"><code>{f.inviteCode ?? '—'}</code></td><td><div className="row"><button onClick={() => setFleet({ ...f })}>Modifier</button>{user?.role !== 'support' && <button onClick={async () => { if (!confirm(`Nouveau code pour « ${f.name} » ? L’ancien ne marchera plus.`)) return; try { await api(`/admin/fleets/${f.id}/invite-code`, { method: 'POST' }); fleets.reload(); } catch (e: any) { alert(e.message); } }}>Nouveau code</button>}</div></td></tr>
          ))}</tbody></table>
          {fleets.data && !fleets.data.length && <p className="muted">Aucun parc. Un parc possède plusieurs véhicules et touche une part des gains de ses chauffeurs.</p>}
        </div>
      </div>
      <TwoFactor />
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Journal d’audit</h2>
        <table><tbody>{audit.data?.map((a: any) => (
          <tr key={a.id}><td>{dt(a.createdAt)}</td><td>{a.action}</td><td className="muted">{a.entity} {a.entityId?.slice(0, 8)}</td><td className="muted" style={{ maxWidth: 400, overflow: 'hidden', textOverflow: 'ellipsis' }}>{JSON.stringify(a.data)}</td></tr>
        ))}</tbody></table>
      </div>

      {form && (
        <Modal title="Nouveau membre" onClose={() => setForm(null)}>
          <div className="form">
            <Field label="Prénom"><input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></Field>
            <Field label="Nom"><input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></Field>
            <Field label="E-mail"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Mot de passe (10 car. min.)"><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <Field label="Rôle"><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="support">Support</option><option value="admin">Administrateur</option><option value="fleet_manager">Gestionnaire de parc</option>
              {isSuper && <option value="superadmin">Superadmin (toutes marques)</option>}
            </select></Field>
          </div>
          {err && <p className="err">{err}</p>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={async () => {
              setErr('');
              try { await api('/admin/staff', { method: 'POST', body: { ...form, tenantId } }); setForm(null); staff.reload(); } catch (e: any) { setErr(e.message); }
            }}>Créer</button>
          </div>
        </Modal>
      )}
      {fleet && (
        <Modal title={fleet.id ? fleet.name : 'Nouveau parc'} onClose={() => setFleet(null)}>
          <div className="form">
            <Field label="Nom"><input value={fleet.name} onChange={(e) => setFleet({ ...fleet, name: e.target.value })} /></Field>
            <Field label="Téléphone"><input value={fleet.phone ?? ''} onChange={(e) => setFleet({ ...fleet, phone: e.target.value })} /></Field>
            <Field label="Part du parc (% du gain chauffeur)"><input type="number" value={fleet.shareBps / 100} onChange={(e) => setFleet({ ...fleet, shareBps: Math.round(Number(e.target.value) * 100) })} /></Field>
            <Field label="E-mail du gestionnaire (compte « Gestionnaire de parc » créé ci-dessus)"><input value={fleet.managerEmail ?? ''} onChange={(e) => setFleet({ ...fleet, managerEmail: e.target.value })} /></Field>
            {fleet.id && <p className="muted">Part disponible : {fleet.walletBalance ?? 0}. <button className="ghost" onClick={async () => {
              const amount = Number(prompt('Montant reversé au parc ?'));
              const reference = prompt('Référence de l’envoi (mobile money, virement) ?');
              if (!Number.isInteger(amount) || amount <= 0) { alert('Montant : un nombre entier positif.'); return; }
              if (!reference?.trim()) { alert('La référence de l’envoi est obligatoire.'); return; }
              try { await api(`/admin/fleets/${fleet.id}/payout`, { method: 'POST', body: { amount, reference } }); setFleet(null); fleets.reload(); } catch (e: any) { alert(e.message); }
            }}>Reverser au parc</button></p>}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={async () => {
              const { id, name, phone, shareBps, managerEmail } = fleet;
              try {
                if (id) await api(`/admin/fleets/${id}`, { method: 'PATCH', body: { name, phone, shareBps, managerEmail: managerEmail || undefined } });
                else await api('/admin/fleets', { method: 'POST', body: { name, phone, shareBps, tenantId, managerEmail: managerEmail || undefined } });
                setFleet(null); fleets.reload();
              } catch (e: any) { alert(e.message); }
            }}>Enregistrer</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}

/** Activation de la double authentification (application d'authentification, TOTP) */
export function TwoFactor({ onDone }: { onDone?: () => void } = {}) {
  const me = session()?.user;
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState<boolean>(!!me?.totpEnabled);
  const start = async () => {
    setMsg('');
    try {
      const r = await api('/auth/admin/2fa/setup', { method: 'POST' });
      setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 200 }) });
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const enable = async () => {
    try {
      await api('/auth/admin/2fa/enable', { method: 'POST', body: { code } });
      setDone(true);
      setSetup(null);
      setMsg('Double authentification activée. Vos autres sessions ont été déconnectées.');
      onDone?.();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Double authentification</h2>
        {done ? <span className="badge ok">Activée</span> : <span className="badge warn">Recommandée</span>}
      </div>
      <p className="muted">Le back-office contrôle l’argent et les données des clients : protégez votre compte avec un code à 6 chiffres généré par une application (Google Authenticator, Microsoft Authenticator, Aegis…).</p>
      {!done && !setup && <button className="primary" onClick={start}>Activer</button>}
      {setup && (
        <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
          <img src={setup.qr} alt="QR code à scanner" style={{ borderRadius: 12, background: '#fff', padding: 8 }} />
          <div style={{ display: 'grid', gap: 10, maxWidth: 320 }}>
            <span>1. Scannez ce code avec votre application.</span>
            <span className="muted">Ou saisissez la clé : <code style={{ wordBreak: 'break-all' }}>{setup.secret}</code></span>
            <span>2. Entrez le code affiché :</span>
            <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ letterSpacing: 8, fontSize: 20, textAlign: 'center' }} />
            <button className="primary" disabled={code.length !== 6} onClick={enable}>Confirmer</button>
          </div>
        </div>
      )}
      {msg && <p className={msg.includes('activée') ? 'muted' : 'err'}>{msg}</p>}
    </div>
  );
}
