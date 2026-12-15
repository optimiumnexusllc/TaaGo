import { useState } from 'react';
import { api, dt, money } from '../api';
import { Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

interface Offer {
  readonly id: string;
  readonly dealerName: string;
  readonly label: string;
  readonly vehicleClassCode: string;
  readonly totalPrice: number;
  readonly deposit: number;
  readonly dailyInstallment: number;
  readonly stock?: number | null;
  readonly active: boolean;
  readonly createdAt: string;
}

interface OfferRequest {
  readonly id: string;
  readonly status: string;
  readonly createdAt: string;
  readonly note: string | null;
  readonly decisionNote: string | null;
  /** Montants vus par le chauffeur en faisant sa demande : ce sont ceux du contrat */
  readonly amounts: { readonly totalPrice: number; readonly deposit: number; readonly dailyInstallment: number };
  readonly leaseContractId: string | null;
  readonly offer: Offer | null;
  readonly driver: { readonly id: string; readonly name: string; readonly phone: string | null } | null;
}

const SELECT_WIDTH = 170;
const GAP = 14;
const GRACE_MAX = 30;
const PLATE_MAX = 20;

/**
 * Location-vente proposée par les vendeurs de véhicules partenaires : les chauffeurs demandent une offre
 * dans leur app, l'équipe vérifie le dossier puis crée le contrat aux montants de l'offre.
 */
export default function VehicleOffers() {
  const { tenantId, currency, user } = useApp();
  const readOnly = user?.role === 'support';
  const [status, setStatus] = useState('pending');
  const requests = useLoad(() => api<OfferRequest[]>('/admin/vehicle-requests', { query: { tenantId, status } }), [tenantId, status]);
  const offers = useLoad(() => api<Offer[]>('/admin/vehicle-offers', { query: { tenantId } }), [tenantId]);

  const contract = async (r: OfferRequest) => {
    if (!r.offer) return;
    const a = r.amounts;
    const plate = prompt(`Contrat de location-vente pour ${r.driver?.name ?? 'ce chauffeur'} : « ${r.offer.label} », ${money(a.totalPrice, currency)}, apport ${money(a.deposit, currency)}, ${money(a.dailyInstallment, currency)} par jour (montants vus par le chauffeur lors de sa demande).\nPlaque du véhicule remis (facultatif, ${PLATE_MAX} caractères) ?`);
    if (plate === null) return;
    if (plate.trim().length > PLATE_MAX) { alert(`Plaque : ${PLATE_MAX} caractères au plus.`); return; }
    const grace = prompt(`Délai de grâce avant blocage, en jours (0 à ${GRACE_MAX}, vide : valeur par défaut) ?`);
    if (grace === null) return;
    const graceDays = grace.trim() ? Number(grace) : undefined;
    if (graceDays !== undefined && !(Number.isInteger(graceDays) && graceDays >= 0 && graceDays <= GRACE_MAX)) { alert(`Délai de grâce : un nombre entier de 0 à ${GRACE_MAX}.`); return; }
    await api(`/admin/vehicle-requests/${r.id}/contract`, { method: 'POST', body: { plate: plate.trim() || undefined, graceDays } }).catch((e) => alert(e.message));
    requests.reload();
    offers.reload();
  };
  const decline = async (r: OfferRequest) => {
    const note = prompt('Motif du refus (envoyé au chauffeur) ?');
    if (note === null) return;
    if (!note.trim()) { alert('Le motif est obligatoire : il est envoyé au chauffeur.'); return; }
    await api(`/admin/vehicle-requests/${r.id}/decline`, { method: 'POST', body: { note: note.trim() } }).catch((e) => alert(e.message));
    requests.reload();
  };

  return (
    <Page
      title="Location-vente de véhicules"
      sub="Offres publiées par les vendeurs de véhicules acceptés, et demandes des chauffeurs. Le contrat reprend les montants de l’offre ; les échéances sont prélevées chaque jour sur le portefeuille du chauffeur (Services > Location-vente)."
      actions={
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: SELECT_WIDTH }}>
          <option value="pending">À traiter</option><option value="contracted">Contrat signé</option><option value="declined">Refusées</option><option value="">Toutes</option>
        </select>
      }
    >
      {requests.error && <p className="err">{requests.error}</p>}
      <div className="card" style={{ marginBottom: GAP }}>
        <h2>Demandes des chauffeurs</h2>
        <table>
          <thead><tr><th>Date</th><th>Chauffeur</th><th>Véhicule</th><th>Vendeur</th><th>Prix · par jour (à la demande)</th><th>Statut</th><th /></tr></thead>
          <tbody>{requests.data?.map((r) => (
            <tr key={r.id}>
              <td>{dt(r.createdAt)}</td>
              <td>{r.driver ? <a href={`#/drivers/${r.driver.id}`}>{r.driver.name}</a> : '—'}<div className="muted">{r.driver?.phone}</div>{r.note && <div className="muted">« {r.note} »</div>}</td>
              <td>{r.offer?.label ?? '—'}{r.offer?.stock != null && <div className="muted">stock : {r.offer.stock}</div>}</td>
              <td>{r.offer?.dealerName ?? '—'}</td>
              <td>{`${money(r.amounts.totalPrice, currency)} · ${money(r.amounts.dailyInstallment, currency)}`}</td>
              <td><Status s={r.status} />{r.decisionNote && <div className="muted">{r.decisionNote}</div>}</td>
              <td>{!readOnly && r.status === 'pending' && <div className="row">
                <button className="primary" onClick={() => contract(r)}>Créer le contrat</button>
                <button className="danger" onClick={() => decline(r)}>Refuser</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {requests.data && !requests.data.length && <p className="muted">Aucune demande.</p>}
      </div>
      <div className="card">
        <h2>Offres des vendeurs</h2>
        <table>
          <thead><tr><th>Vendeur</th><th>Véhicule</th><th>Catégorie</th><th>Prix total</th><th>Apport</th><th>Par jour</th><th>Stock</th><th>État</th></tr></thead>
          <tbody>{offers.data?.map((o) => (
            <tr key={o.id}>
              <td>{o.dealerName}</td><td><b>{o.label}</b></td><td>{o.vehicleClassCode}</td>
              <td>{money(o.totalPrice, currency)}</td><td>{money(o.deposit, currency)}</td><td>{money(o.dailyInstallment, currency)}</td>
              <td>{o.stock ?? '—'}</td><td>{o.active ? <span className="badge ok">publiée</span> : <span className="badge">retirée</span>}</td>
            </tr>
          ))}</tbody>
        </table>
        {offers.data && !offers.data.length && <p className="muted">Aucune offre : les vendeurs de véhicules acceptés publient leurs offres depuis l’app (Mon compte &gt; Mes offres de véhicules).</p>}
      </div>
    </Page>
  );
}
