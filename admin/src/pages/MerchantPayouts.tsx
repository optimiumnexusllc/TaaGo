import { useState } from 'react';
import { api, dt, money } from '../api';
import { PAY_LABEL, Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const PROVIDERS: Record<string, string> = { wave: 'Wave', airtel_money: 'Airtel Money', cinetpay_transfer: 'CinetPay Transfert', mock: 'simulation' };

/** Paiement à la livraison : reversements aux commerçants (argent encaissé par les livreurs) */
export default function MerchantPayouts() {
  const { tenantId, currency } = useApp();
  const [status, setStatus] = useState('pending');
  const { data, error, reload } = useLoad(() => api('/admin/merchant-payouts', { query: { tenantId, status } }), [tenantId, status]);
  const decide = async (p: any, s: 'paid' | 'rejected') => {
    const reference = prompt(s === 'paid'
      ? `Référence de la transaction ${PAY_LABEL[p.method] ?? p.method} (${money(p.amount, currency)} vers ${p.phone}) ?`
      : 'Motif du refus (communiqué au commerçant) ?');
    if (!reference?.trim()) return;
    await api(`/admin/merchant-payouts/${p.id}`, { method: 'POST', body: { status: s, reference } }).catch((e) => alert(e.message));
    reload();
  };
  const retry = async (p: any) => {
    if (!confirm(`Relancer l’envoi automatique de ${money(p.amount, currency)} vers ${p.phone} ?${p.failureReason ? `\n\nDernier motif : ${p.failureReason}` : ''}`)) return;
    await api(`/admin/merchant-payouts/${p.id}/retry`, { method: 'POST' }).catch((e) => alert(e.message));
    reload();
  };
  const total = (data ?? []).reduce((a: number, p: any) => a + p.amount, 0);
  return (
    <Page
      title="Reversements commerçants"
      sub="Les reversements partent automatiquement (dans les plafonds). Ici : ceux qu’un opérateur a refusés ou qui dépassent un plafond. Relancez l’envoi automatique, payez à la main avec la référence, ou refusez (montant restitué)."
      actions={
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 170 }}>
          <option value="pending">À traiter</option><option value="processing">Envoi en cours</option><option value="paid">Payés</option><option value="rejected">Refusés</option><option value="">Tous</option>
        </select>
      }
    >
      {error && <p className="err">{error}</p>}
      <div className="card">
        {!!data?.length && <p className="muted">{data.length} demande(s) · {money(total, currency)}</p>}
        <table>
          <thead><tr><th>Date</th><th>Moyen</th><th>Numéro</th><th>Montant</th><th>Statut</th><th>Référence / motif</th><th /></tr></thead>
          <tbody>{data?.map((p: any) => (
            <tr key={p.id}>
              <td>{dt(p.createdAt)}</td><td>{PAY_LABEL[p.method] ?? p.method}</td><td>{p.phone}</td><td><b>{money(p.amount, currency)}</b></td>
              <td><Status s={p.status} />{p.auto && <div className="muted">automatique{p.provider ? ` · ${PROVIDERS[p.provider] ?? p.provider}` : ''}{p.attempts > 1 ? ` · ${p.attempts} essais` : ''}</div>}</td>
              <td>{p.reference ?? '—'}{p.processedAt && <div className="muted">{dt(p.processedAt)}</div>}{p.failureReason && <div className="badge warn" style={{ whiteSpace: 'normal' }}>{p.failureReason}</div>}</td>
              <td>{p.status === 'pending' && <div className="row">
                <button onClick={() => retry(p)}>Relancer l’envoi</button>
                <button className="ghost" onClick={() => decide(p, 'paid')}>Payé à la main</button>
                <button className="ghost" onClick={() => decide(p, 'rejected')}>Refuser</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.length && <p className="muted">Aucune demande.</p>}
      </div>
    </Page>
  );
}
