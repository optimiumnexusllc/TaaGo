import { useState } from 'react';
import { api, dt, money } from '../api';
import { Field, Modal, Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

/**
 * Services de proximité (version 9) : un écran par ressource, généré à partir de la liste blanche
 * des champs exposée par l'API, plus les actions qui demandent une décision humaine
 * (récompenses à envoyer, partage des bénéfices).
 */
type Spec = { key: string; label: string; help: string; extra?: string[]; columns: string[] };

const SPECS: { group: string; items: Spec[] }[] = [
  {
    group: 'Accès pour tous',
    items: [
      { key: 'landmarks', label: 'Quartiers et repères', help: 'Servent à commander par USSD et SMS, et à choisir son quartier sur la page de commande. Synonymes séparés par des virgules.', columns: ['name', 'kind', 'aliases', 'active'] },
      { key: 'relay-points', label: 'Points relais', help: 'Boutiques de quartier qui reçoivent les colis et les remettent contre un code. Indiquez le numéro du commerçant.', extra: ['ownerPhone'], columns: ['name', 'address', 'hours', 'feePerParcel', 'capacity', 'active'] },
    ],
  },
  {
    group: 'Commerce',
    items: [
      { key: 'catalog-items', label: 'Catalogue gaz et eau', help: 'Articles livrés depuis un dépôt. Le dépôt (numéro) est crédité de la marchandise encaissée par le livreur.', extra: ['vendorPhone'], columns: ['category', 'name', 'unitPrice', 'vendorName', 'stock', 'active'] },
      { key: 'sale-orders', label: 'Commandes des liens de vente', help: 'Commandes passées depuis les liens WhatsApp des commerçants.', columns: ['createdAt', 'buyerName', 'buyerPhone', 'quantity', 'codAmount', 'status'] },
    ],
  },
  {
    group: 'Écoles, saisons, convois',
    items: [
      { key: 'school-routes', label: 'Lignes scolaires', help: 'Indiquez le numéro du chauffeur affecté : il est rémunéré à chaque abonnement payé.', extra: ['driverPhone'], columns: ['name', 'schoolName', 'morningTime', 'afternoonTime', 'monthlyPrice', 'seats', 'active'] },
      { key: 'school-subscriptions', label: 'Abonnements scolaires', help: 'Statut et date de fin de période payée.', columns: ['childName', 'childClass', 'status', 'paidUntil', 'createdAt'] },
      { key: 'seasonal-offers', label: 'Offres de saison', help: 'Tabaski (moutons), rentrée, Ramadan… Prix par unité ajouté au trajet, sur la période indiquée.', columns: ['code', 'title', 'serviceType', 'unitLabel', 'unitFee', 'startsAt', 'endsAt', 'active'] },
      { key: 'convoys', label: 'Convois', help: 'Mariages, baptêmes, funérailles : plusieurs véhicules réservés ensemble.', columns: ['title', 'eventType', 'vehicles', 'scheduledAt', 'discountBps', 'status'] },
    ],
  },
  {
    group: 'Lignes à places',
    items: [
      { key: 'lines', label: 'Lignes (cars, sotrama, taxi collectif)', help: 'Interurbain : départs programmés par la compagnie. Urbain : le chauffeur annonce son départ depuis l’app.', columns: ['kind', 'code', 'name', 'seatPrice', 'parcelBaseFee', 'parcelPerKg', 'active'] },
      { key: 'departures', label: 'Départs', help: 'Départs des cars. Indiquez le numéro du chauffeur pour qu’il contrôle les billets et charge les colis.', extra: ['driverPhone'], columns: ['departsAt', 'vehiclePlate', 'seats', 'seatsSold', 'status'] },
      { key: 'bus-parcels', label: 'Colis par car', help: 'Dépôt, chargement, arrivée et retrait se font depuis le guichet (bouton Action).', columns: ['trackingCode', 'description', 'weightKg', 'fee', 'recipientPhone', 'status'] },
    ],
  },
  {
    group: 'Fret',
    items: [
      { key: 'corridors', label: 'Corridors', help: 'Frontières, documents exigés et zones sans réseau connues (positions envoyées en différé).', columns: ['code', 'name', 'borderPoints', 'distanceKm', 'typicalDays', 'active'] },
      { key: 'freight-loads', label: 'Charges publiées', help: 'Bourse de fret : charges, transporteur retenu, prix convenu, commission.', columns: ['createdAt', 'originCity', 'destCity', 'weightKg', 'truckType', 'agreedPrice', 'status'] },
    ],
  },
  {
    group: 'Chauffeurs et fidélité',
    items: [
      { key: 'lease-contracts', label: 'Location-vente', help: 'Échéance prélevée chaque jour sur le portefeuille ; au-delà du délai de grâce, le chauffeur ne peut plus passer en ligne.', extra: ['driverPhone'], columns: ['vehicleLabel', 'plate', 'totalPrice', 'dailyInstallment', 'paidAmount', 'overdueDays', 'status'] },
      { key: 'tontines', label: 'Tontines', help: 'Créées par les chauffeurs, ordre de passage tiré au sort.', columns: ['name', 'contribution', 'periodDays', 'maxMembers', 'currentRound', 'status'] },
      { key: 'reward-items', label: 'Récompenses (crédit, data)', help: 'Catalogue des récompenses échangeables contre des points de fidélité.', columns: ['label', 'kind', 'operator', 'pointsCost', 'value', 'active'] },
    ],
  },
];

const LABELS: Record<string, string> = {
  name: 'Nom', kind: 'Type', aliases: 'Synonymes', active: 'Actif', address: 'Adresse', hours: 'Horaires', feePerParcel: 'Rémunération / colis', capacity: 'Capacité',
  category: 'Catégorie', unitPrice: 'Prix unitaire', vendorName: 'Dépôt', stock: 'Stock', buyerName: 'Acheteur', buyerPhone: 'Téléphone', quantity: 'Qté', codAmount: 'À encaisser',
  status: 'Statut', createdAt: 'Créé le', schoolName: 'École', morningTime: 'Matin', afternoonTime: 'Soir', monthlyPrice: 'Prix / mois', seats: 'Places', childName: 'Enfant',
  childClass: 'Classe', paidUntil: 'Payé jusqu’au', code: 'Code', title: 'Titre', serviceType: 'Service', unitLabel: 'Unité', unitFee: 'Prix / unité', startsAt: 'Début', endsAt: 'Fin',
  eventType: 'Événement', vehicles: 'Véhicules', scheduledAt: 'Prévu le', discountBps: 'Remise (pb)', seatPrice: 'Prix de la place', parcelBaseFee: 'Colis : forfait',
  parcelPerKg: 'Colis : / kg', departsAt: 'Départ', vehiclePlate: 'Plaque', seatsSold: 'Vendues', trackingCode: 'Suivi', description: 'Description', weightKg: 'Poids (kg)',
  fee: 'Prix', recipientPhone: 'Destinataire', borderPoints: 'Frontières', distanceKm: 'Distance (km)', typicalDays: 'Jours', originCity: 'Départ', destCity: 'Arrivée',
  truckType: 'Camion', agreedPrice: 'Prix convenu', vehicleLabel: 'Véhicule', plate: 'Plaque', totalPrice: 'Prix total', dailyInstallment: 'Échéance / jour', paidAmount: 'Payé',
  overdueDays: 'Jours de retard', contribution: 'Cotisation', periodDays: 'Période (j)', maxMembers: 'Membres max', currentRound: 'Tour', label: 'Libellé', operator: 'Opérateur',
  pointsCost: 'Points', value: 'Valeur', providerProductId: 'Forfait chez le fournisseur (vide = crédit, opérateur détecté)', ownerPhone: 'Téléphone du commerçant relais', vendorPhone: 'Téléphone du dépôt', driverPhone: 'Téléphone du chauffeur', lat: 'Latitude',
  lng: 'Longitude', cityId: 'Ville', sortOrder: 'Ordre', origin: 'Origine', destination: 'Destination', operatorName: 'Compagnie', durationMinutes: 'Durée (min)', lineId: 'Ligne',
  requiredDocs: 'Documents exigés', blackSpots: 'Zones sans réseau', requiresEmptyReturn: 'Bouteille vide à rendre', vehicleClassCodes: 'Catégories', maxUnits: 'Unités max',
  deposit: 'Apport', restDays: 'Jours sans prélèvement (1-7)', graceDays: 'Délai de grâce (j)', days: 'Jours (1-7)', schoolLat: 'École : latitude', schoolLng: 'École : longitude',
  pickupLat: 'Dépôt : latitude', pickupLng: 'Dépôt : longitude', pickupAddress: 'Dépôt : adresse', driverId: 'Chauffeur', ownerUserId: 'Commerçant', vendorUserId: 'Dépôt (id)', stops: 'Arrêts',
};

const NUM = /(Price|Fee|fee|Bps|Kg|Km|Days|days|Minutes|Installment|seats|Seats|stock|capacity|lat$|lng$|Lat$|Lng$|value|pointsCost|vehicles|maxUnits|maxMembers|contribution|deposit|sortOrder|Amount|Cost|weightKg)/;
const BOOL = new Set(['active', 'requiresEmptyReturn']);
const ARRAY = new Set(['aliases', 'borderPoints', 'requiredDocs', 'blackSpots', 'vehicleClassCodes']);
const INT_ARRAY = new Set(['days', 'restDays']);
const DATE = new Set(['startsAt', 'endsAt', 'departsAt']);
const HIDDEN = new Set(['ownerUserId', 'vendorUserId', 'driverId', 'stops']);

const VALUE_LABELS: Record<string, Record<string, string>> = {
  truckType: { semi: 'Semi-remorque', porteur: 'Porteur', plateau: 'Plateau', citerne: 'Citerne', frigo: 'Frigorifique', benne: 'Benne' },
  kind: { intercity: 'Interurbain', urban: 'Urbain', quartier: 'Quartier', marche: 'Marché', gare: 'Gare', hopital: 'Hôpital', ecole: 'École', repere: 'Repère', airtime: 'Crédit', data: 'Internet' },
  category: { gaz: 'Gaz', eau: 'Eau', autre: 'Autre' },
  eventType: { mariage: 'Mariage', bapteme: 'Baptême', funerailles: 'Funérailles', delegation: 'Délégation', autre: 'Autre' },
  serviceType: { delivery: 'Colis', moving: 'Déménagement', freight: 'Fret', ride: 'Course' },
};

function cell(k: string, v: any, currency: string) {
  if (v == null || v === '') return '—';
  if (VALUE_LABELS[k]?.[v]) return VALUE_LABELS[k][v];
  if (typeof v === 'number' && /(Kg|Km|weight|seats|Sold|ordersCount|capacity|stock)/i.test(k)) return v.toLocaleString('fr-FR');
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (Array.isArray(v)) return v.join(', ');
  if (k === 'status') return <Status s={v} />;
  if (/At$|Until$/.test(k)) return dt(v);
  if (/(Price|Fee|fee|Amount|amount|Installment|contribution|totalPrice|agreedPrice)$/.test(k) || k === 'fee') return money(v, currency);
  return String(v);
}

function ResourceForm({ spec, fields, row, onClose, onSaved }: { spec: Spec; fields: string[]; row?: any; onClose: () => void; onSaved: () => void }) {
  const { tenantId } = useApp();
  const all = [...fields.filter((f) => !HIDDEN.has(f)), ...(spec.extra ?? [])];
  const init: Record<string, string | boolean> = {};
  for (const f of all) {
    const v = row?.[f];
    init[f] = BOOL.has(f) ? (v ?? true) : Array.isArray(v) ? v.join(', ') : DATE.has(f) && v ? new Date(v).toISOString().slice(0, 16) : v != null && typeof v !== 'object' ? String(v) : '';
  }
  const [form, setForm] = useState(init);
  const [err, setErr] = useState('');
  const save = async () => {
    const body: any = {};
    for (const f of all) {
      const v = form[f];
      if (BOOL.has(f)) body[f] = !!v;
      else if (v === '' || v == null) continue;
      else if (ARRAY.has(f)) body[f] = String(v).split(',').map((x) => x.trim()).filter(Boolean);
      else if (INT_ARRAY.has(f)) body[f] = String(v).split(',').map((x) => Number(x.trim())).filter((x) => x >= 1 && x <= 7);
      else if (DATE.has(f)) body[f] = new Date(String(v)).toISOString();
      else if (NUM.test(f) && !f.endsWith('Phone')) body[f] = Number(v);
      else body[f] = v;
    }
    try {
      if (row) await api(`/admin/v9/${spec.key}/${row.id}`, { method: 'PATCH', body });
      else await api(`/admin/v9/${spec.key}`, { method: 'POST', body, query: { tenantId } });
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal title={`${row ? 'Modifier' : 'Ajouter'} : ${spec.label}`} onClose={onClose}>
      <div className="form">
        {all.map((f) => (
          <Field key={f} label={LABELS[f] ?? f}>
            {BOOL.has(f) ? (
              <input type="checkbox" checked={!!form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.checked })} style={{ width: 'auto' }} />
            ) : (
              <input type={DATE.has(f) ? 'datetime-local' : NUM.test(f) && !f.endsWith('Phone') ? 'number' : 'text'} step="any" value={String(form[f] ?? '')} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
            )}
          </Field>
        ))}
      </div>
      {err && <p className="err">{err}</p>}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="ghost" onClick={onClose}>Annuler</button>
        <button onClick={save}>Enregistrer</button>
      </div>
    </Modal>
  );
}

function ParcelAction({ p, onDone }: { p: any; onDone: () => void }) {
  const next: Record<string, [string, string]> = { registered: ['deposit', 'Déposé en gare'], deposited: ['load', 'Chargé'], loaded: ['arrive', 'Arrivé'], arrived: ['collect', 'Remis'] };
  const n = next[p.status];
  if (!n) return null;
  const go = async () => {
    const body: any = { action: n[0] };
    if (n[0] === 'load') body.departureId = prompt('Identifiant du départ (page Départs)') ?? undefined;
    if (n[0] === 'collect') body.code = prompt('Code de retrait donné par le destinataire') ?? '';
    await api(`/bus-parcels/${p.trackingCode}/action`, { method: 'POST', body }).catch((e) => alert(e.message));
    onDone();
  };
  return <button className="ghost" onClick={go}>{n[1]}</button>;
}

function Resource({ spec, meta }: { spec: Spec; meta?: { fields: string[]; readOnly: boolean } }) {
  const { tenantId, currency } = useApp();
  const [edit, setEdit] = useState<any>(null);
  const { data, error, reload } = useLoad(() => api(`/admin/v9/${spec.key}`, { query: { tenantId } }), [tenantId, spec.key]);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div><h2 style={{ margin: 0 }}>{spec.label}</h2><p className="muted" style={{ marginTop: 4 }}>{spec.help}</p></div>
        {meta && !meta.readOnly && <button onClick={() => setEdit({})}>Ajouter</button>}
      </div>
      {error && <p className="err">{error}</p>}
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead><tr>{spec.columns.map((c) => <th key={c}>{LABELS[c] ?? c}</th>)}<th /></tr></thead>
          <tbody>{(data ?? []).map((r: any) => (
            <tr key={r.id}>
              {spec.columns.map((c) => <td key={c}>{cell(c, r[c], currency)}</td>)}
              <td>
                {meta && !meta.readOnly && <button className="ghost" onClick={() => setEdit(r)}>Modifier</button>}
                {spec.key === 'bus-parcels' && <ParcelAction p={r} onDone={reload} />}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {data && !data.length && <p className="muted">Rien pour le moment.</p>}
      {edit && meta && <ResourceForm spec={spec} fields={meta.fields} row={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function Rewards() {
  const { tenantId } = useApp();
  const [status, setStatus] = useState('pending');
  const { data, reload } = useLoad(() => api('/admin/reward-redemptions', { query: { tenantId, status } }), [tenantId, status]);
  const retry = async (r: any) => {
    await api(`/admin/reward-redemptions/${r.id}/retry`, { method: 'POST' }).catch((e) => alert(e.message));
    reload();
  };
  const decide = async (r: any, status: 'sent' | 'rejected') => {
    const reference = status === 'sent' ? prompt(`Référence de l’envoi (${r.label} vers ${r.phone}) ?`) : prompt('Motif du refus ?');
    if (reference === null) return;
    await api(`/admin/reward-redemptions/${r.id}`, { method: 'POST', body: { status, reference } }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Récompenses</h2>
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 170 }}>
          <option value="pending">À traiter</option><option value="processing">Envoi en cours</option><option value="sent">Envoyées</option><option value="rejected">Refusées</option>
        </select>
      </div>
      <p className="muted">Crédits et forfaits partent automatiquement (fournisseur de recharges). Ici : ceux que le fournisseur a refusés. Relancez, envoyez à la main avec la référence, ou refusez (points restitués).</p>
      <table>
        <thead><tr><th>Date</th><th>Récompense</th><th>Numéro</th><th>Points</th><th>Motif</th><th /></tr></thead>
        <tbody>{(data ?? []).map((r: any) => (
          <tr key={r.id}><td>{dt(r.createdAt)}</td><td>{r.label}{r.auto && <div className="muted">automatique{r.attempts > 1 ? ` · ${r.attempts} essais` : ''}</div>}</td><td>{r.phone}</td><td>{r.points}</td>
            <td>{r.failureReason ?? r.reference ?? '—'}</td>
            <td className="row">{r.status === 'pending' && <><button onClick={() => retry(r)}>Relancer</button><button className="ghost" onClick={() => decide(r, 'sent')}>Envoyé à la main</button><button className="ghost" onClick={() => decide(r, 'rejected')}>Refuser</button></>}</td></tr>
        ))}</tbody>
      </table>
      {data && !data.length && <p className="muted">Rien ici.</p>}
    </div>
  );
}

function ProfitShare() {
  const { tenantId, currency } = useApp();
  const { data, reload } = useLoad(() => api('/admin/profit-shares', { query: { tenantId } }), [tenantId]);
  const month = new Date().toISOString().slice(0, 7);
  const [f, setF] = useState({ periodStart: `${month}-01`, periodEnd: new Date().toISOString().slice(0, 10), pool: 500000, minRides: 20 });
  const preview = async () => {
    await api('/admin/profit-shares', { method: 'POST', body: f, query: { tenantId } }).catch((e) => alert(e.message));
    reload();
  };
  const distribute = async (id: string) => {
    if (!confirm('Créditer les portefeuilles des chauffeurs ? Cette action est définitive.')) return;
    await api(`/admin/profit-shares/${id}/distribute`, { method: 'POST' }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <div className="card">
      <h2>Partage des bénéfices avec les chauffeurs associés</h2>
      <p className="muted">Score = courses terminées × qualité (note ≥ 4,8 : ×1,3 ; ≥ 4,5 : ×1,15 ; &lt; 4 : ×0,5). Vérifiez l’aperçu avant de distribuer.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <Field label="Du"><input type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} /></Field>
        <Field label="Au"><input type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} /></Field>
        <Field label="Enveloppe"><input type="number" value={f.pool} onChange={(e) => setF({ ...f, pool: Number(e.target.value) })} /></Field>
        <Field label="Courses minimum"><input type="number" value={f.minRides} onChange={(e) => setF({ ...f, minRides: Number(e.target.value) })} /></Field>
        <button onClick={preview} style={{ alignSelf: 'flex-end' }}>Calculer l’aperçu</button>
      </div>
      {(data ?? []).map((r: any) => (
        <details key={r.id} style={{ marginTop: 12 }}>
          <summary>{r.periodStart} → {r.periodEnd} · {money(r.pool, currency)} · {r.allocations.filter((a: any) => a.amount > 0).length} chauffeurs · <Status s={r.status === 'distributed' ? 'paid' : 'pending'} />
            {r.status === 'preview' && <button style={{ marginLeft: 10 }} onClick={() => distribute(r.id)}>Distribuer</button>}</summary>
          <table><thead><tr><th>Chauffeur</th><th>Courses</th><th>Note</th><th>Score</th><th>Part</th></tr></thead>
            <tbody>{r.allocations.map((a: any) => <tr key={a.driverId}><td>{a.name || a.driverId.slice(0, 8)}</td><td>{a.rides}</td><td>{a.rating?.toFixed?.(2)}</td><td>{a.score}</td><td>{money(a.amount, currency)}</td></tr>)}</tbody></table>
        </details>
      ))}
    </div>
  );
}

export default function Services() {
  const [tab, setTab] = useState('landmarks');
  const { data: resources } = useLoad(() => api('/admin/v9/resources'), []);
  const meta = (k: string) => (resources ?? []).find((r: any) => r.name === k);
  const spec = SPECS.flatMap((g) => g.items).find((s) => s.key === tab);
  return (
    <Page title="Services de proximité" sub="USSD et SMS, relais, catalogue, scolaire, saisons, lignes à places, fret, solidarité des chauffeurs">
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <nav className="card" style={{ minWidth: 230, position: 'sticky', top: 12 }}>
          {SPECS.map((g) => (
            <div key={g.group} style={{ marginBottom: 10 }}>
              <div className="muted" style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>{g.group}</div>
              {g.items.map((s) => (
                <div key={s.key}><button className={tab === s.key ? '' : 'ghost'} style={{ width: '100%', textAlign: 'left', marginTop: 4 }} onClick={() => setTab(s.key)}>{s.label}</button></div>
              ))}
            </div>
          ))}
          <div className="muted" style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>Décisions</div>
          <button className={tab === 'rewards' ? '' : 'ghost'} style={{ width: '100%', textAlign: 'left', marginTop: 4 }} onClick={() => setTab('rewards')}>Récompenses à envoyer</button>
          <button className={tab === 'profit' ? '' : 'ghost'} style={{ width: '100%', textAlign: 'left', marginTop: 4 }} onClick={() => setTab('profit')}>Partage des bénéfices</button>
        </nav>
        <div style={{ flex: 1, minWidth: 0 }}>
          {spec && <Resource key={spec.key} spec={spec} meta={meta(spec.key)} />}
          {tab === 'rewards' && <Rewards />}
          {tab === 'profit' && <ProfitShare />}
        </div>
      </div>
    </Page>
  );
}
