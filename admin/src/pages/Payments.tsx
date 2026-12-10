import { useState } from 'react';
import { api, dt, money } from '../api';
import { PAY_LABEL, Page, Pager, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const LIMIT = 50;
const PURPOSE: Record<string, string> = { ride: 'Course', driver_topup: 'Recharge chauffeur', driver_payout: 'Retrait chauffeur' };
export default function Payments() {
  const { tenantId, currency } = useApp();
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error } = useLoad(() => api('/admin/payments', { query: { tenantId, status, limit: LIMIT, offset } }), [tenantId, status, offset]);
  return (
    <Page
      title="Paiements"
      sub="Transactions mobile money et carte (les courses en espèces n’apparaissent pas ici)"
      actions={
        <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} style={{ width: 170 }}>
          <option value="">Tous</option><option value="succeeded">Payés</option><option value="pending">En attente</option><option value="failed">Échecs</option>
        </select>
      }
    >
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Date</th><th>Référence</th><th>Objet</th><th>Moyen</th><th>Téléphone</th><th>Montant</th><th>Statut</th></tr></thead>
          <tbody>{data?.items.map((p: any) => (
            <tr key={p.id}>
              <td>{dt(p.createdAt)}</td><td>{p.reference}<div className="muted">{p.providerRef}</div></td><td>{PURPOSE[p.purpose] ?? p.purpose}</td>
              <td>{PAY_LABEL[p.method]} <span className="muted">via {p.provider}</span></td><td>{p.payerPhone}</td><td>{money(p.amount, currency)}</td>
              <td><Status s={p.status} />{p.failureReason && <div className="muted">{p.failureReason}</div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.items.length && <p className="muted">Aucune transaction.</p>}
        {data && <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />}
      </div>
    </Page>
  );
}
