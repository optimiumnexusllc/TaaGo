import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money } from '../api';
import { Page, Pager, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const LIMIT = 50;
export default function Drivers() {
  const { tenantId, currency } = useApp();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error } = useLoad(() => api('/admin/drivers', { query: { tenantId, status, q, limit: LIMIT, offset } }), [tenantId, status, q, offset]);
  return (
    <Page
      title="Chauffeurs"
      actions={
        <>
          <input placeholder="Nom, téléphone, plaque…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} style={{ width: 220 }} />
          <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} style={{ width: 170 }}>
            <option value="">Tous</option>
            <option value="pending">À valider</option>
            <option value="approved">Validés</option>
            <option value="suspended">Suspendus</option>
            <option value="rejected">Refusés</option>
          </select>
        </>
      }
    >
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Chauffeur</th><th>Téléphone</th><th>Véhicule</th><th>Catégories</th><th>Parc</th><th>Courses</th><th>Note</th><th>Solde</th><th>Statut</th></tr></thead>
          <tbody>
            {data?.items.map((d: any) => (
              <tr key={d.id} className="click" onClick={() => nav(`/drivers/${d.id}`)}>
                <td>{d.user?.firstName} {d.user?.lastName} {d.online && <span className="badge ok">en ligne</span>}</td>
                <td>{d.user?.phone}</td>
                <td>{[d.vehicleMake, d.vehicleModel, d.vehicleColor].filter(Boolean).join(' ') || '—'}<br /><span className="muted">{d.vehiclePlate}</span></td>
                <td>{d.vehicleClassCodes.join(', ') || '—'}</td>
                <td>{d.fleet?.name ?? '—'}</td>
                <td>{d.completedRides}</td>
                <td>{d.user?.rating?.toFixed(2)}</td>
                <td style={{ color: d.walletBalance < 0 ? 'var(--danger)' : undefined }}>{money(d.walletBalance, currency)}</td>
                <td><Status s={d.status} />{d.onboarding && <div className="muted" title={d.onboarding.missing.join(', ')}>{d.onboarding.readyToApprove ? 'prêt à valider' : d.onboarding.readyForReview ? 'complet' : `dossier ${d.onboarding.percent} %`}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.items.length && <p className="muted">Aucun chauffeur.</p>}
        {data && <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />}
      </div>
    </Page>
  );
}
