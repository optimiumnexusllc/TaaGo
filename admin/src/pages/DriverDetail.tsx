import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, dt, money, safeUrl } from '../api';
import { Field, Modal, PAY_LABEL, Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const DOC_LABEL: Record<string, string> = {
  id_card: 'Pièce d’identité', driving_license: 'Permis de conduire', vehicle_registration: 'Carte grise',
  insurance: 'Assurance', vtc_permit: 'Autorisation de transport', photo: 'Photo', other: 'Autre',
};

export default function DriverDetail() {
  const { id } = useParams();
  const { tenantId, currency } = useApp();
  const { data: d, error, reload } = useLoad(() => api(`/admin/drivers/${id}`), [id]);
  const classes = useLoad(() => api('/admin/vehicle-classes', { query: { tenantId } }), [tenantId]);
  const fleets = useLoad(() => api('/admin/fleets', { query: { tenantId } }), [tenantId]);
  const [edit, setEdit] = useState<any>(null);
  const [wallet, setWallet] = useState<{ amount: string; note: string } | null>(null);
  const [msg, setMsg] = useState('');

  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="muted">Chargement…</p>;

  const act = async (fn: () => Promise<unknown>) => {
    setMsg('');
    try {
      await fn();
      await reload();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const setStatus = (status: string) =>
    act(async () => {
      const reason = status === 'approved' ? undefined : prompt('Motif (visible par le chauffeur) ?') ?? undefined;
      await api(`/admin/drivers/${id}/status`, { method: 'POST', body: { status, reason } });
    });
  const setDocStatus = (type: string, status: string) => {
    // refus : le motif part au chauffeur (notification et SMS)
    const note = status === 'rejected' ? prompt('Motif du refus (visible par le chauffeur) ?') ?? undefined : undefined;
    if (status === 'rejected' && !note) return;
    return act(() => api(`/admin/drivers/${id}`, { method: 'PATCH', body: { documents: d.documents.map((x: any) => (x.type === type ? { ...x, status, note } : x)) } }));
  };
  const codes = [...new Set((classes.data ?? []).map((c: any) => c.code))] as string[];

  return (
    <Page
      title={`${d.user?.firstName ?? ''} ${d.user?.lastName ?? ''}`.trim() || d.user?.phone}
      sub={`${d.user?.phone} · inscrit le ${dt(d.createdAt)}`}
      actions={
        <>
          <Status s={d.status} />
          {d.status !== 'approved' && <button className="primary" onClick={() => setStatus('approved')}>Valider</button>}
          {d.status === 'pending' && <button className="danger" onClick={() => setStatus('rejected')}>Refuser</button>}
          {d.status === 'approved' && <button className="danger" onClick={() => setStatus('suspended')}>Suspendre</button>}
          <button onClick={() => setEdit({ ...d })}>Modifier</button>
          <button onClick={() => setWallet({ amount: '', note: '' })}>Ajuster le solde</button>
        </>
      }
    >
      {msg && <p className="err">{msg}</p>}
      {d.rejectionReason && <p className="muted">Motif : {d.rejectionReason}</p>}
      {d.checklist && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Dossier : {d.checklist.percent} % {d.checklist.readyToApprove ? '· prêt à valider' : d.checklist.readyForReview ? '· complet, vérifications de l’équipe à faire' : '· incomplet'}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {d.checklist.steps.filter((s: any) => !s.done).map((s: any) => (
              <li key={s.key}>{s.owner === 'team' ? 'Équipe : ' : 'Chauffeur : '}{s.label}{s.hint ? <span className="muted"> ({s.hint})</span> : null}</li>
            ))}
            {d.checklist.steps.every((s: any) => s.done) && <li>Tout est en ordre.</li>}
          </ul>
        </div>
      )}
      <div className="grid two">
        <div className="card">
          <h2>Profil & véhicule</h2>
          <table><tbody>
            <tr><th>Véhicule</th><td>{[d.vehicleMake, d.vehicleModel, d.vehicleColor, d.vehicleYear].filter(Boolean).join(' ') || '—'}{d.vehicleEngineCc ? ` · ${d.vehicleEngineCc} cm³` : ''}</td></tr>
            <tr><th>Plaque</th><td>{d.vehiclePlate ?? '—'}</td></tr>
            <tr><th>Permis</th><td>{d.licenseNumber ?? '—'}</td></tr>
            <tr><th>Catégories</th><td>{d.vehicleClassCodes.join(', ') || '—'}</td></tr>
            <tr><th>Parc</th><td>{d.fleet?.name ?? 'Indépendant'}</td></tr>
            <tr><th>Retraits</th><td>{d.payoutMethod ? `${PAY_LABEL[d.payoutMethod]} ${d.payoutPhone}` : '—'}</td></tr>
            <tr><th>Note</th><td>{d.user?.rating?.toFixed(2)} ({d.user?.ratingCount} avis)</td></tr>
            <tr><th>Taux d’acceptation</th><td>{d.offersReceived ? Math.round((d.offersAccepted / d.offersReceived) * 100) + ' %' : '—'}</td></tr>
            <tr><th>Désistements</th><td>{d.cancellations ?? 0} {d.offersAccepted > 0 && <span className="muted">({Math.round(((d.cancellations ?? 0) / d.offersAccepted) * 100)} % des courses acceptées)</span>}</td></tr>
            <tr><th>En ligne</th><td>{d.online ? 'Oui' : 'Non'} {d.position && <span className="muted">({d.position.lat.toFixed(4)}, {d.position.lng.toFixed(4)})</span>}</td></tr>
          </tbody></table>
        </div>
        <div className="card">
          <h2>Documents</h2>
          {!d.documents.length && <p className="muted">Aucun document envoyé.</p>}
          <table className="docs"><tbody>
            {d.documents.map((doc: any) => (
              <tr key={doc.type}>
                <td>{DOC_LABEL[doc.type]}<br /><Status s={doc.status} />{doc.expiresAt && <div className="muted">expire le {doc.expiresAt}</div>}</td>
                <td>{safeUrl(doc.url) ? <a href={safeUrl(doc.url)} target="_blank" rel="noreferrer noopener">{/\.(png|jpe?g|webp)$/i.test(doc.url) ? <img src={safeUrl(doc.url)} alt={doc.type} /> : 'Ouvrir'}</a> : <span className="badge bad">Lien refusé</span>}</td>
                <td className="row">
                  <button onClick={() => setDocStatus(doc.type, 'approved')}>✓</button>
                  <button className="danger" onClick={() => setDocStatus(doc.type, 'rejected')}>✕</button>
                </td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="card">
          <h2>Portefeuille : {money(d.walletBalance, currency)}</h2>
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Montant</th><th>Solde</th></tr></thead>
            <tbody>{d.wallet.map((t: any) => (
              <tr key={t.id}><td>{dt(t.createdAt)}</td><td>{t.type}{t.note && <div className="muted">{t.note}</div>}</td><td style={{ color: t.amount < 0 ? 'var(--danger)' : 'var(--ok)' }}>{money(t.amount, currency)}</td><td>{money(t.balanceAfter, currency)}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="card">
          <h2>Dernières courses</h2>
          <table><tbody>{d.recentRides.map((r: any) => (
            <tr key={r.id}><td>{dt(r.createdAt)}</td><td>{r.pickupAddress} → {r.dropoffAddress}</td><td>{money(r.finalFare ?? r.estimatedFare, currency)}</td><td><Status s={r.status} /></td></tr>
          ))}</tbody></table>
        </div>
      </div>

      {edit && (
        <Modal title="Modifier le chauffeur" onClose={() => setEdit(null)}>
          <div className="form">
            {(['vehicleMake', 'vehicleModel', 'vehicleColor', 'vehiclePlate', 'licenseNumber', 'payoutPhone'] as const).map((k) => (
              <Field key={k} label={k}><input value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></Field>
            ))}
            <Field label="Année"><input type="number" value={edit.vehicleYear ?? ''} onChange={(e) => setEdit({ ...edit, vehicleYear: Number(e.target.value) || null })} /></Field>
            <Field label="Cylindrée moto (cm³)"><input type="number" value={edit.vehicleEngineCc ?? ''} onChange={(e) => setEdit({ ...edit, vehicleEngineCc: Number(e.target.value) || null })} /></Field>
            <Field label="Parc">
              <select value={edit.fleetId ?? ''} onChange={(e) => setEdit({ ...edit, fleetId: e.target.value || null })}>
                <option value="">Indépendant</option>
                {fleets.data?.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </Field>
          </div>
          <p className="muted">Catégories de service</p>
          <div className="row">
            {codes.map((c) => (
              <label key={c} className="row" style={{ display: 'flex' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={edit.vehicleClassCodes.includes(c)}
                  onChange={(e) => setEdit({ ...edit, vehicleClassCodes: e.target.checked ? [...edit.vehicleClassCodes, c] : edit.vehicleClassCodes.filter((x: string) => x !== c) })} />
                {c}
              </label>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="primary" onClick={() => act(async () => {
              const { vehicleMake, vehicleModel, vehicleColor, vehiclePlate, licenseNumber, payoutPhone, vehicleYear, vehicleEngineCc, fleetId, vehicleClassCodes } = edit;
              await api(`/admin/drivers/${id}`, { method: 'PATCH', body: { vehicleMake, vehicleModel, vehicleColor, vehiclePlate, licenseNumber, payoutPhone, vehicleYear, vehicleEngineCc, fleetId, vehicleClassCodes } });
              setEdit(null);
            })}>Enregistrer</button>
          </div>
        </Modal>
      )}

      {wallet && (
        <Modal title="Ajuster le solde" onClose={() => setWallet(null)}>
          <div className="form">
            <Field label={`Montant (${currency}, négatif pour débiter)`}><input type="number" value={wallet.amount} onChange={(e) => setWallet({ ...wallet, amount: e.target.value })} /></Field>
            <Field label="Motif (obligatoire)"><input value={wallet.note} onChange={(e) => setWallet({ ...wallet, note: e.target.value })} /></Field>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="primary" disabled={!wallet.note || !Number(wallet.amount)} onClick={() => act(async () => {
              await api(`/admin/drivers/${id}/wallet`, { method: 'POST', body: { amount: Math.round(Number(wallet.amount)), note: wallet.note } });
              setWallet(null);
            })}>Valider</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
