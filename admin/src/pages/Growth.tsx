import { useState } from 'react';
import { api, money } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

const toLocal = (d?: string) => (d ? new Date(d).toISOString().slice(0, 16) : '');

/** Leviers de croissance : forfaits chauffeur, objectifs/primes, parrainage */
export default function Growth() {
  const { tenantId, currency } = useApp();
  const plans = useLoad(() => api('/admin/subscription-plans', { query: { tenantId } }), [tenantId]);
  const programs = useLoad(() => api('/admin/incentives', { query: { tenantId } }), [tenantId]);
  const tenant = useLoad(async () => (await api('/admin/tenants')).find((t: any) => t.id === tenantId), [tenantId]);
  const [plan, setPlan] = useState<any>(null);
  const [prog, setProg] = useState<any>(null);
  const [msg, setMsg] = useState('');

  const run = async (fn: () => Promise<unknown>, done: () => void) => {
    setMsg('');
    try {
      await fn();
      done();
      plans.reload();
      programs.reload();
      tenant.reload();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const t = tenant.data;

  return (
    <Page title="Croissance" sub="Attirer et fidéliser chauffeurs et passagers">
      {msg && <p className="err">{msg}</p>}
      <div className="grid two">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Forfaits chauffeur sans commission</h2>
            <button onClick={() => setPlan({ name: '', durationHours: 24, price: 2000, active: true, sortOrder: 9 })}>+ Forfait</button>
          </div>
          <p className="muted">Le chauffeur paie un forfait depuis son portefeuille et garde 100 % de ses courses pendant la durée. Les chauffeurs sans forfait restent à la commission.</p>
          <table><tbody>{plans.data?.plans.map((p: any) => (
            <tr key={p.id}>
              <td><b>{p.name}</b> {!p.active && <span className="badge">inactif</span>}</td>
              <td>{p.durationHours >= 24 ? `${Math.round(p.durationHours / 24)} j` : `${p.durationHours} h`}</td>
              <td>{money(p.price, currency)}</td>
              <td><button onClick={() => setPlan({ ...p })}>Modifier</button></td>
            </tr>
          ))}</tbody></table>
          <p><b>{plans.data?.activeSubscribers ?? 0}</b> chauffeur(s) sous forfait actuellement</p>
        </div>

        <div className="card">
          <h2>Parrainage</h2>
          {t && (
            <>
              <div className="form">
                <Field label={`Passager : crédit au parrain (${currency})`}><input type="number" value={t.referralRewardPassenger} onChange={(e) => tenant.setData({ ...t, referralRewardPassenger: Number(e.target.value) })} /></Field>
                <Field label={`Chauffeur : prime au parrain (${currency})`}><input type="number" value={t.referralRewardDriver} onChange={(e) => tenant.setData({ ...t, referralRewardDriver: Number(e.target.value) })} /></Field>
                <Field label="Courses du filleul chauffeur"><input type="number" value={t.referralDriverRides} onChange={(e) => tenant.setData({ ...t, referralDriverRides: Number(e.target.value) })} /></Field>
              </div>
              <p className="muted">Passager : crédit versé quand le filleul termine sa 1re course, puis déduit automatiquement de la course suivante du parrain. Chauffeur : prime versée sur le portefeuille.</p>
              <button className="primary" onClick={() => run(() => api(`/admin/tenants/${t.id}`, { method: 'PATCH', body: { referralRewardPassenger: t.referralRewardPassenger, referralRewardDriver: t.referralRewardDriver, referralDriverRides: t.referralDriverRides } }), () => setMsg(''))}>Enregistrer</button>
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Objectifs chauffeurs (primes)</h2>
          <button className="primary" onClick={() => setProg({ name: '', description: '', ridesTarget: 30, bonus: 5000, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 7 * 86400_000).toISOString(), active: true })}>+ Objectif</button>
        </div>
        <table>
          <thead><tr><th>Objectif</th><th>Règle</th><th>Période</th><th>Gagnants</th><th>Versé</th><th /></tr></thead>
          <tbody>{programs.data?.map((p: any) => (
            <tr key={p.id}>
              <td><b>{p.name}</b>{p.description && <div className="muted">{p.description}</div>} {!p.active && <span className="badge">inactif</span>}</td>
              <td>{p.ridesTarget} courses → {money(p.bonus, currency)}</td>
              <td>{new Date(p.startsAt).toLocaleDateString('fr-FR')} → {new Date(p.endsAt).toLocaleDateString('fr-FR')}</td>
              <td>{p.winners}</td><td>{money(p.paid, currency)}</td>
              <td><button onClick={() => setProg({ ...p })}>Modifier</button></td>
            </tr>
          ))}</tbody>
        </table>
        {programs.data && !programs.data.length && <p className="muted">Aucun objectif. Un défi hebdomadaire motive les chauffeurs à rester en ligne aux heures de pointe.</p>}
      </div>

      {plan && (
        <Modal title={plan.id ? plan.name : 'Nouveau forfait'} onClose={() => setPlan(null)}>
          <div className="form">
            <Field label="Nom"><input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></Field>
            <Field label="Durée (heures)"><input type="number" value={plan.durationHours} onChange={(e) => setPlan({ ...plan, durationHours: Number(e.target.value) })} /></Field>
            <Field label={`Prix (${currency})`}><input type="number" value={plan.price} onChange={(e) => setPlan({ ...plan, price: Number(e.target.value) })} /></Field>
            <Field label="Actif"><select value={String(plan.active)} onChange={(e) => setPlan({ ...plan, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={() => run(() => {
              const { id, tenantId: _t, ...body } = plan;
              return id ? api(`/admin/subscription-plans/${id}`, { method: 'PATCH', body }) : api('/admin/subscription-plans', { method: 'POST', body: { ...body, tenantId } });
            }, () => setPlan(null))}>Enregistrer</button>
          </div>
        </Modal>
      )}

      {prog && (
        <Modal title={prog.id ? prog.name : 'Nouvel objectif'} onClose={() => setProg(null)}>
          <div className="form">
            <Field label="Nom"><input value={prog.name} onChange={(e) => setProg({ ...prog, name: e.target.value })} /></Field>
            <Field label="Description (vue par les chauffeurs)"><input value={prog.description ?? ''} onChange={(e) => setProg({ ...prog, description: e.target.value })} /></Field>
            <Field label="Courses à réaliser"><input type="number" value={prog.ridesTarget} onChange={(e) => setProg({ ...prog, ridesTarget: Number(e.target.value) })} /></Field>
            <Field label={`Prime (${currency})`}><input type="number" value={prog.bonus} onChange={(e) => setProg({ ...prog, bonus: Number(e.target.value) })} /></Field>
            <Field label="Début"><input type="datetime-local" value={toLocal(prog.startsAt)} onChange={(e) => setProg({ ...prog, startsAt: new Date(e.target.value).toISOString() })} /></Field>
            <Field label="Fin"><input type="datetime-local" value={toLocal(prog.endsAt)} onChange={(e) => setProg({ ...prog, endsAt: new Date(e.target.value).toISOString() })} /></Field>
            <Field label="Actif"><select value={String(prog.active)} onChange={(e) => setProg({ ...prog, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={() => run(() => {
              const { id, tenantId: _t, winners: _w, paid: _p, ...body } = prog;
              return id ? api(`/admin/incentives/${id}`, { method: 'PATCH', body }) : api('/admin/incentives', { method: 'POST', body: { ...body, tenantId } });
            }, () => setProg(null))}>Enregistrer</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
