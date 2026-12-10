import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, API_URL, dt, realtime, session } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

const VERIF: Record<string, [string, string]> = {
  verified: ['ok', 'Vérifié'],
  unverified: ['warn', 'À vérifier'],
  rejected: ['bad', 'Refusé'],
};
const CAT: Record<string, string> = {
  fare: 'Prix de la course',
  commission: 'Commission',
  cancellation: 'Annulation',
  rating: 'Note reçue',
  penalty: 'Pénalité',
  passenger_behaviour: 'Comportement du passager',
  other: 'Autre',
};
const STATUS: Record<string, string> = { pending: 'En attente', approved: 'Validé', rejected: 'Refusé', suspended: 'Suspendu' };
const today = () => new Date().toISOString().slice(0, 10);

/** Confiance & conformité : permis, selfies, contestations, export pour les autorités */
export default function Trust() {
  const { tenantId } = useApp();
  const [tab, setTab] = useState<'compliance' | 'selfies' | 'disputes'>('compliance');
  const comp = useLoad(() => api('/admin/compliance', { query: { tenantId } }), [tenantId]);
  const selfies = useLoad(() => api('/admin/selfies', { query: { tenantId, status: 'review' } }), [tenantId]);
  const disputes = useLoad(() => api('/admin/disputes', { query: { tenantId, status: 'open' } }), [tenantId]);
  const [verify, setVerify] = useState<any>(null);
  const [resolve, setResolve] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    const s = realtime();
    const a = () => selfies.reload();
    const b = () => disputes.reload();
    s?.on('selfie:review', a);
    s?.on('selfie:alert', a);
    s?.on('dispute:new', b);
    return () => void (s?.off('selfie:review', a), s?.off('selfie:alert', a), s?.off('dispute:new', b));
  }, [selfies.reload, disputes.reload]);

  const exportCsv = async () => {
    const r = await fetch(`${API_URL}/api/v1/admin/compliance/drivers.csv${tenantId ? `?tenantId=${tenantId}` : ''}`, {
      headers: { Authorization: `Bearer ${session()?.accessToken}` },
    });
    if (!r.ok) return setErr('Export impossible : reconnectez-vous');
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `conformite-chauffeurs-${today()}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const review = async (id: string, status: 'passed' | 'failed') => {
    const note = status === 'failed' ? prompt('Motif du refus (le chauffeur sera déconnecté) ?') : '';
    if (note === null) return;
    await api(`/admin/selfies/${id}`, { method: 'POST', body: { status, note } });
    selfies.reload();
  };

  const c = comp.data?.counts;
  return (
    <Page
      title="Confiance & conformité"
      sub="Permis vérifiés auprès de l’autorité, selfies de contrôle, contestations des chauffeurs et des passagers."
      actions={<button onClick={exportCsv}>Exporter pour les autorités (CSV)</button>}
    >
      {(err || comp.error) && <p className="err">{err || comp.error}</p>}
      {c && (
        <div className="grid kpis">
          <div className="card kpi"><div className="head"><span className="l">Chauffeurs</span></div><div className="v">{c.drivers}</div></div>
          <div className="card kpi"><div className="head"><span className="l">Validés sans permis vérifié</span></div><div className="v" style={{ color: c.approvedUnverified ? 'var(--danger)' : undefined }}>{c.approvedUnverified}</div></div>
          <div className="card kpi"><div className="head"><span className="l">Permis expirés</span></div><div className="v" style={{ color: c.licenseExpired ? 'var(--danger)' : undefined }}>{c.licenseExpired}</div></div>
          <div className="card kpi"><div className="head"><span className="l">Expirent sous 30 j</span></div><div className="v">{c.licenseExpiringSoon}</div></div>
          <div className="card kpi"><div className="head"><span className="l">Assurances expirées</span></div><div className="v">{c.insuranceExpired}</div></div>
        </div>
      )}
      <div className="row" style={{ gap: 8, margin: '12px 0' }}>
        <button className={tab === 'compliance' ? 'primary' : ''} onClick={() => setTab('compliance')}>Permis & assurances</button>
        <button className={tab === 'selfies' ? 'primary' : ''} onClick={() => setTab('selfies')}>Selfies à contrôler {selfies.data?.length ? `(${selfies.data.length})` : ''}</button>
        <button className={tab === 'disputes' ? 'primary' : ''} onClick={() => setTab('disputes')}>Contestations {disputes.data?.length ? `(${disputes.data.length})` : ''}</button>
      </div>

      {tab === 'compliance' && (
        <div className="card">
          <table>
            <thead><tr><th>Chauffeur</th><th>Statut</th><th>Plaque</th><th>Permis</th><th>Expiration</th><th>Assurance</th><th>Vérification</th><th /></tr></thead>
            <tbody>{comp.data?.drivers.map((d: any) => {
              const [k, l] = VERIF[d.licenseVerification] ?? VERIF.unverified;
              const expired = d.licenseExpiry && d.licenseExpiry < today();
              const insExpired = d.insuranceExpiry && d.insuranceExpiry < today();
              return (
                <tr key={d.id}>
                  <td><Link to={`/drivers/${d.id}`}>{d.name}</Link></td>
                  <td>{STATUS[d.status] ?? d.status}</td>
                  <td>{d.plate ?? '—'}</td>
                  <td>{d.licenseNumber ?? '—'} {d.licenseCategory && <span className="muted">({d.licenseCategory})</span>}</td>
                  <td>{d.licenseExpiry ? <span className={expired ? 'badge bad' : ''}>{d.licenseExpiry}</span> : '—'}</td>
                  <td>{d.insuranceExpiry ? <span className={insExpired ? 'badge bad' : ''}>{d.insuranceExpiry}</span> : '—'}</td>
                  <td><span className={`badge ${k}`}>{l}</span>{d.licenseVerifiedRef && <div className="muted">Réf. {d.licenseVerifiedRef}</div>}</td>
                  <td><button onClick={() => setVerify({ ...d, result: 'verified', reference: '' })}>Vérifier</button></td>
                </tr>
              );
            })}</tbody>
          </table>
          <p className="muted">
            Vérifiez chaque permis auprès de l’autorité qui l’a délivré (au Mali, la direction en charge des transports terrestres), puis notez la référence de sa réponse.
            Sans vérification, un chauffeur ne peut pas être validé.
          </p>
        </div>
      )}

      {tab === 'selfies' && (
        <div className="card">
          {selfies.data && !selfies.data.length && <p className="muted">Aucun selfie en attente de contrôle.</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
            {selfies.data?.map((s: any) => (
              <div key={s.id} className="card" style={{ margin: 0 }}>
                {s.photoUrl ? <img src={s.photoUrl} alt="Selfie" style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', borderRadius: 12 }} /> : <p className="muted">Photo supprimée</p>}
                <p style={{ margin: '8px 0 4px' }}><b>{s.user?.firstName} {s.user?.lastName}</b> <span className="muted">{s.subject === 'driver' ? 'chauffeur' : 'passager'}</span></p>
                <p className="muted" style={{ margin: 0 }}>Consigne : {s.challenge}</p>
                <p className="muted" style={{ margin: '0 0 8px' }}>{dt(s.createdAt)}{s.note ? ` · ${s.note}` : ''}</p>
                <div className="row" style={{ gap: 8 }}>
                  <button className="primary" onClick={() => review(s.id, 'passed')}>Conforme</button>
                  <button className="danger" onClick={() => review(s.id, 'failed')}>Refuser</button>
                </div>
              </div>
            ))}
          </div>
          <p className="muted">Comparez avec la photo du dossier et vérifiez que le geste demandé est bien fait. Un refus déconnecte immédiatement le chauffeur.</p>
        </div>
      )}

      {tab === 'disputes' && (
        <div className="card">
          <table>
            <thead><tr><th>Date</th><th>Qui</th><th>Motif</th><th>Message</th><th>Course</th><th /></tr></thead>
            <tbody>{disputes.data?.map((d: any) => (
              <tr key={d.id}>
                <td>{dt(d.createdAt)}</td>
                <td>{d.role === 'driver' ? 'Chauffeur' : 'Passager'}</td>
                <td>{CAT[d.category] ?? d.category}</td>
                <td style={{ maxWidth: 360 }}>{d.message}</td>
                <td>{d.rideId ? <Link to={`/rides/${d.rideId}`}>Voir</Link> : '—'}</td>
                <td><button className="primary" onClick={() => setResolve({ ...d, status: 'accepted', refundAmount: 0, resolution: '' })}>Traiter</button></td>
              </tr>
            ))}</tbody>
          </table>
          {disputes.data && !disputes.data.length && <p className="muted">Aucune contestation ouverte.</p>}
        </div>
      )}

      {verify && (
        <Modal title={`Permis de ${verify.name}`} onClose={() => setVerify(null)}>
          <div className="form">
            <Field label="Résultat"><select value={verify.result} onChange={(e) => setVerify({ ...verify, result: e.target.value })}><option value="verified">Authentique</option><option value="rejected">Faux ou invalide</option></select></Field>
            <Field label="Référence de la réponse de l’autorité"><input value={verify.reference} onChange={(e) => setVerify({ ...verify, reference: e.target.value })} placeholder="N° de courrier, de registre…" /></Field>
            <Field label="N° de permis"><input value={verify.licenseNumber ?? ''} onChange={(e) => setVerify({ ...verify, licenseNumber: e.target.value })} /></Field>
            <Field label="Catégorie"><input value={verify.licenseCategory ?? ''} onChange={(e) => setVerify({ ...verify, licenseCategory: e.target.value })} placeholder="A, B…" /></Field>
            <Field label="Expiration du permis"><input type="date" value={verify.licenseExpiry ?? ''} onChange={(e) => setVerify({ ...verify, licenseExpiry: e.target.value })} /></Field>
            <Field label="Expiration de l’assurance"><input type="date" value={verify.insuranceExpiry ?? ''} onChange={(e) => setVerify({ ...verify, insuranceExpiry: e.target.value })} /></Field>
            <button
              className="primary"
              onClick={async () => {
                try {
                  const { result, reference, licenseNumber, licenseCategory, licenseExpiry, insuranceExpiry } = verify;
                  await api(`/admin/drivers/${verify.id}/license`, { method: 'POST', body: { result, reference, licenseNumber, licenseCategory, licenseExpiry: licenseExpiry || undefined, insuranceExpiry: insuranceExpiry || undefined } });
                  setVerify(null);
                  comp.reload();
                } catch (e: any) {
                  alert(e.message);
                }
              }}
            >Enregistrer</button>
          </div>
        </Modal>
      )}

      {resolve && (
        <Modal title="Traiter la contestation" onClose={() => setResolve(null)}>
          <p>{resolve.message}</p>
          <div className="form">
            <Field label="Décision"><select value={resolve.status} onChange={(e) => setResolve({ ...resolve, status: e.target.value })}><option value="accepted">Acceptée</option><option value="rejected">Refusée</option></select></Field>
            {resolve.status === 'accepted' && (
              <Field label={resolve.role === 'driver' ? 'Montant crédité au portefeuille' : 'Crédit offert au passager'}><input type="number" min={0} value={resolve.refundAmount} onChange={(e) => setResolve({ ...resolve, refundAmount: Number(e.target.value) })} /></Field>
            )}
            <Field label="Réponse envoyée à la personne"><textarea rows={3} value={resolve.resolution} onChange={(e) => setResolve({ ...resolve, resolution: e.target.value })} /></Field>
            <button
              className="primary"
              onClick={async () => {
                try {
                  await api(`/admin/disputes/${resolve.id}/resolve`, { method: 'POST', body: { status: resolve.status, refundAmount: resolve.refundAmount, resolution: resolve.resolution } });
                  setResolve(null);
                  disputes.reload();
                } catch (e: any) {
                  alert(e.message);
                }
              }}
            >Envoyer la décision</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
