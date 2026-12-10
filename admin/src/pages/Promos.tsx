import { useState } from 'react';
import { api, money } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

export default function Promos() {
  const { tenantId, currency } = useApp();
  const { data, error, reload } = useLoad(() => api('/admin/promos', { query: { tenantId } }), [tenantId]);
  const [p, setP] = useState<any>(null);
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try {
      const { id, tenantId: _t, usedCount: _u, ...body } = p;
      if (body.validUntil === '') body.validUntil = null;
      if (id) await api(`/admin/promos/${id}`, { method: 'PATCH', body });
      else await api('/admin/promos', { method: 'POST', body: { ...body, tenantId } });
      setP(null);
      reload();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Page title="Codes promo" actions={<button className="primary" onClick={() => setP({ code: '', percentOff: 20, amountOff: 0, maxDiscount: 1000, maxUses: 500, maxUsesPerUser: 1, active: true, validUntil: '' })}>+ Code promo</button>}>
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Code</th><th>Remise</th><th>Plafond</th><th>Utilisations</th><th>Validité</th><th>Statut</th><th /></tr></thead>
          <tbody>{data?.map((x: any) => (
            <tr key={x.id}>
              <td><b>{x.code}</b></td>
              <td>{x.percentOff ? `${x.percentOff} %` : ''} {x.amountOff ? money(x.amountOff, currency) : ''}</td>
              <td>{x.maxDiscount != null ? money(x.maxDiscount, currency) : '—'}</td>
              <td>{x.usedCount}{x.maxUses != null && ` / ${x.maxUses}`} <span className="muted">({x.maxUsesPerUser}/pers.)</span></td>
              <td>{x.validUntil ? new Date(x.validUntil).toLocaleDateString('fr-FR') : 'Illimitée'}</td>
              <td>{x.active ? <span className="badge ok">actif</span> : <span className="badge">inactif</span>}</td>
              <td><button onClick={() => setP({ ...x, validUntil: x.validUntil?.slice(0, 10) ?? '' })}>Modifier</button></td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.length && <p className="muted">Aucun code promo. Astuce : un code « BIENVENUE » pour la première course accélère le lancement.</p>}
      </div>
      {p && (
        <Modal title={p.id ? p.code : 'Nouveau code promo'} onClose={() => setP(null)}>
          <div className="form">
            <Field label="Code"><input value={p.code} disabled={!!p.id} onChange={(e) => setP({ ...p, code: e.target.value.toUpperCase().replace(/\s/g, '') })} /></Field>
            <Field label="Remise %"><input type="number" value={p.percentOff} onChange={(e) => setP({ ...p, percentOff: Number(e.target.value) })} /></Field>
            <Field label={`Remise fixe (${currency})`}><input type="number" value={p.amountOff} onChange={(e) => setP({ ...p, amountOff: Number(e.target.value) })} /></Field>
            <Field label={`Plafond (${currency})`}><input type="number" value={p.maxDiscount ?? ''} onChange={(e) => setP({ ...p, maxDiscount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Utilisations max (total)"><input type="number" value={p.maxUses ?? ''} onChange={(e) => setP({ ...p, maxUses: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Par personne"><input type="number" value={p.maxUsesPerUser} onChange={(e) => setP({ ...p, maxUsesPerUser: Number(e.target.value) })} /></Field>
            <Field label="Valable jusqu’au"><input type="date" value={p.validUntil} onChange={(e) => setP({ ...p, validUntil: e.target.value })} /></Field>
            <Field label="Actif"><select value={String(p.active)} onChange={(e) => setP({ ...p, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          {err && <p className="err">{err}</p>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="primary" onClick={save}>Enregistrer</button></div>
        </Modal>
      )}
    </Page>
  );
}
