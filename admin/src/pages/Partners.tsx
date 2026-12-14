import { useState } from 'react';
import { api, dt } from '../api';
import { Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const KIND: Record<string, string> = {
  relay_point: 'Point relais',
  vendor: 'Vendeur du catalogue',
  fleet: 'Gestionnaire de parc',
  line_operator: 'Opérateur de ligne',
  school_transport: 'Transport scolaire',
  carrier_company: 'Société de transport',
  merchant: 'Commerçant',
};

/** Ce que crée une validation : le reste se configure ensuite dans « Services de proximité » ou « Équipe » */
const ON_APPROVE: Record<string, string> = {
  relay_point: 'crée le point relais (visible dans l’app du candidat)',
  fleet: 'crée le parc ; créez ensuite son compte « Gestionnaire de parc » dans Équipe, puis renseignez son e-mail dans le parc',
  vendor: 'ajoutez ensuite ses articles dans Services > Catalogue',
  line_operator: 'créez ensuite ses lignes et départs dans Services',
  school_transport: 'créez ensuite ses circuits dans Services > Scolaire',
  carrier_company: 'ses chauffeurs s’inscrivent ensuite dans l’app chauffeur',
  merchant: 'il crée ensuite ses liens de vente depuis l’app',
};

interface Application {
  readonly id: string;
  readonly kind: string;
  readonly businessName: string;
  readonly contactName?: string | null;
  readonly address?: string | null;
  readonly lat?: number | null;
  readonly lng?: number | null;
  readonly details?: Record<string, string | number | boolean>;
  readonly status: string;
  readonly reviewNote?: string | null;
  readonly createdAt: string;
  readonly applicant: { readonly firstName?: string | null; readonly lastName?: string | null; readonly phone?: string | null } | null;
}

const BPS_PER_PERCENT = 100;
const SELECT_WIDTH = 170;
const COORD_DIGITS = 4;

/** Candidatures des partenaires déposées depuis l'app : examen, validation ou refus motivé */
export default function Partners() {
  const { tenantId } = useApp();
  const [status, setStatus] = useState('pending');
  const { data, error, reload } = useLoad(() => api<Application[]>('/admin/partner-applications', { query: { tenantId, status } }), [tenantId, status]);
  const decide = async (a: Application, decision: 'approved' | 'rejected') => {
    const note = prompt(decision === 'approved'
      ? `Valider « ${a.businessName} » (${KIND[a.kind]}) : ${ON_APPROVE[a.kind] ?? ''}.\nMessage au candidat (facultatif) ?`
      : 'Motif du refus (envoyé au candidat) ?');
    if (note === null) return;
    if (decision === 'rejected' && !note.trim()) { alert('Le motif du refus est obligatoire : il est envoyé au candidat.'); return; }
    const body: Record<string, unknown> = { decision, note: note.trim() || undefined };
    if (decision === 'approved' && a.kind === 'relay_point') {
      const fee = prompt('Rémunération par colis remis (laisser vide : valeur par défaut) ?');
      if (fee && fee.trim()) {
        const n = Number(fee.replace(/\s/g, ''));
        if (!Number.isInteger(n) || n < 0) { alert('Rémunération : un nombre entier, sans virgule.'); return; }
        body.feePerParcel = n;
      }
    }
    if (decision === 'approved' && a.kind === 'fleet') {
      const pct = prompt('Part du revenu des chauffeurs reversée au parc, en % (0 à 50) ?', '0');
      if (pct && pct.trim()) {
        const n = Number(pct.replace(',', '.'));
        if (isNaN(n) || n < 0 || n > 50) { alert('Part du parc : un pourcentage entre 0 et 50.'); return; }
        body.shareBps = Math.round(n * BPS_PER_PERCENT);
      }
    }
    await api(`/admin/partner-applications/${a.id}/decision`, { method: 'POST', body }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <Page
      title="Candidatures partenaires"
      sub="Points relais, vendeurs, parcs, opérateurs de ligne, transport scolaire, transporteurs et commerçants candidatent depuis l’app. Le candidat est prévenu de la décision par notification et SMS."
      actions={
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: SELECT_WIDTH }}>
          <option value="pending">À examiner</option><option value="approved">Acceptées</option><option value="rejected">Refusées</option><option value="">Toutes</option>
        </select>
      }
    >
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Date</th><th>Type</th><th>Structure</th><th>Candidat</th><th>Adresse</th><th>Détails</th><th>Statut</th><th /></tr></thead>
          <tbody>{data?.map((a) => (
            <tr key={a.id}>
              <td>{dt(a.createdAt)}</td>
              <td>{KIND[a.kind] ?? a.kind}</td>
              <td><b>{a.businessName}</b>{a.contactName && <div className="muted">{a.contactName}</div>}</td>
              <td>{[a.applicant?.firstName, a.applicant?.lastName].filter(Boolean).join(' ') || '—'}<div className="muted">{a.applicant?.phone}</div></td>
              <td>{a.address ?? '—'}{a.lat != null && <div className="muted">{Number(a.lat).toFixed(COORD_DIGITS)}, {Number(a.lng).toFixed(COORD_DIGITS)}</div>}</td>
              <td className="muted">{Object.entries(a.details ?? {}).map(([k, v]) => `${k} : ${v}`).join(' · ') || '—'}</td>
              <td><Status s={a.status} />{a.reviewNote && <div className="muted">{a.reviewNote}</div>}</td>
              <td>{a.status === 'pending' && <div className="row">
                <button className="primary" onClick={() => decide(a, 'approved')}>Valider</button>
                <button className="danger" onClick={() => decide(a, 'rejected')}>Refuser</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.length && <p className="muted">Aucune candidature.</p>}
      </div>
    </Page>
  );
}
