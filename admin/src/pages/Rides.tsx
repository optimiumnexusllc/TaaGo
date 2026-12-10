import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dt, money, realtime } from '../api';
import { PAY_LABEL, Page, Pager, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const LIMIT = 50;
export default function Rides() {
  const { tenantId, currency } = useApp();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useLoad(() => api('/admin/rides', { query: { tenantId, status, limit: LIMIT, offset } }), [tenantId, status, offset]);
  useEffect(() => {
    const s = realtime();
    s?.on('ride:update', reload).on('ride:new', reload);
    return () => void s?.off('ride:update', reload).off('ride:new', reload);
  }, [reload]);
  return (
    <Page
      title="Courses"
      actions={
        <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} style={{ width: 200 }}>
          <option value="">Toutes</option>
          <option value="active">En cours</option>
          <option value="completed">Terminées</option>
          <option value="scheduled">Réservées</option>
          <option value="delivery">Colis</option>
          <option value="moving">Déménagements</option>
          <option value="freight">Fret</option>
          <option value="offer">Prix proposé</option>
          <option value="flagged">À vérifier (fraude ?)</option>
          <option value="no_driver">Sans chauffeur</option>
          <option value="cancelled_by_passenger">Annulées (passager)</option>
          <option value="cancelled_by_driver">Annulées (chauffeur)</option>
        </select>
      }
    >
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Date</th><th>Trajet</th><th>Passager</th><th>Chauffeur</th><th>Catégorie</th><th>Prix</th><th>Paiement</th><th>Statut</th></tr></thead>
          <tbody>
            {data?.items.map((r: any) => (
              <tr key={r.id} className="click" onClick={() => nav(`/rides/${r.id}`)}>
                <td>{dt(r.createdAt)}</td>
                <td>{r.pickupAddress || '—'}<br /><span className="muted">→ {r.dropoffAddress || '—'}</span></td>
                <td>{r.passenger?.firstName || r.passenger?.phone}</td>
                <td>{r.driver ? r.driver.user?.firstName || r.driver.user?.phone : '—'}</td>
                <td>{r.vehicleClassCode}{r.serviceType !== 'ride' && <> <span className="badge info">{({ delivery: 'colis', moving: 'déménagement', freight: 'fret' } as any)[r.serviceType]}</span></>}{r.pricingMode === 'offer' && <> <span className="badge warn">négocié</span></>}{r.scheduledAt && <div className="muted">prévue {dt(r.scheduledAt)}</div>}</td>
                <td>{money(r.finalFare ?? r.estimatedFare, currency)}</td>
                <td>{PAY_LABEL[r.paymentMethod]}<br /><Status s={r.paymentStatus} /></td>
                <td><Status s={r.status} />{r.flags?.length > 0 && <div><span className="badge bad" title={r.flags.join(', ')}>à vérifier</span></div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.items.length && <p className="muted">Aucune course.</p>}
        {data && <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />}
      </div>
    </Page>
  );
}
