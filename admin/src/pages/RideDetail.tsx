import { useParams } from 'react-router-dom';
import { api, dt, money, safeUrl } from '../api';
import { PAY_LABEL, Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

const FLAG_LABEL = (f: string) =>
  f.startsWith('gps_jumps') ? `Sauts GPS impossibles (${f.split(':')[1]})` : f.startsWith('early_end') ? `Fin anticipée à ${f.split(':')[1].replace('m_from_dropoff', ' m')} de la destination` : f;

export default function RideDetail() {
  const { id } = useParams();
  const { currency } = useApp();
  const { data: r, error, reload } = useLoad(() => api(`/admin/rides/${id}`), [id]);
  if (error) return <p className="err">{error}</p>;
  if (!r) return <p className="muted">Chargement…</p>;
  const active = ['searching', 'accepted', 'arrived', 'in_progress'].includes(r.status);
  const cancel = async () => {
    const reason = prompt('Motif de l’annulation ?');
    if (reason === null) return;
    await api(`/admin/rides/${id}/cancel`, { method: 'POST', body: { reason } }).catch((e) => alert(e.message));
    reload();
  };
  const rows: [string, any][] = [
    ['Statut', <Status s={r.status} />],
    ...(r.flags?.length ? [['⚠ Signalements', <div className="row">{r.flags.map((f: string) => <span key={f} className="badge warn">{FLAG_LABEL(f)}</span>)}</div>] as [string, any]] : []),
    ['Catégorie', r.vehicleClassCode],
    ['Service', r.serviceType === 'delivery' ? `Colis : ${r.packageDescription ?? ''} → ${r.recipientName ?? ''} ${r.recipientPhone ?? ''}`
      : r.serviceType === 'moving' ? 'Déménagement' : r.serviceType === 'freight' ? 'Fret' : 'Transport de personne'],
    ...(r.cargo ? [['Chargement', <div>
      <div><b>{r.cargo.description}</b>{r.cargo.cargoType && r.cargo.cargoType !== 'general' && <> <span className="badge info">{r.cargo.cargoType}</span></>}</div>
      <div className="muted">{[r.cargo.weightKg && `${r.cargo.weightKg} kg`, r.cargo.volumeM3 && `${r.cargo.volumeM3} m³`, r.cargo.helpers && `${r.cargo.helpers} déménageur(s)`,
        r.cargo.floorsPickup != null && `départ : ${r.cargo.floorsPickup}e étage${r.cargo.elevatorPickup ? ' (ascenseur)' : ''}`,
        r.cargo.floorsDropoff != null && `arrivée : ${r.cargo.floorsDropoff}e étage${r.cargo.elevatorDropoff ? ' (ascenseur)' : ''}`,
        r.cargo.declaredValue && `valeur déclarée ${money(r.cargo.declaredValue, currency)}`].filter(Boolean).join(' · ')}</div>
    </div>] as [string, any]] : []),
    ...(r.codAmount ? [['Paiement à la livraison', <>{money(r.codAmount, currency)} à encaisser auprès du destinataire {r.codCollectedAt
      ? <span className="badge ok">encaissé {dt(r.codCollectedAt)}</span> : <span className="badge warn">non encaissé</span>}</>] as [string, any]] : []),
    ...(r.source && r.source !== 'app' ? [['Origine', { ussd: 'USSD (sans Internet)', sms: 'SMS', link: 'Lien de vente WhatsApp', catalog: 'Catalogue gaz / eau', convoy: 'Convoi' }[r.source as string] ?? r.source] as [string, any]] : []),
    ...(r.dropoffLandmark ? [['Repère à l’arrivée', r.dropoffLandmark] as [string, any]] : []),
    ...(r.offerCode ? [['Offre de saison', `${r.offerCode}${r.cargo?.units ? ` · ${r.cargo.units} ${r.cargo.unitLabel ?? 'unité(s)'}` : ''}`] as [string, any]] : []),
    ...(r.relayPointId ? [['Point relais', r.relayPointId] as [string, any]] : []),
    ...(r.extras?.total ? [['Suppléments', `${money(r.extras.total, currency)} (déménageurs ${money(r.extras.helpers, currency)} · étages ${money(r.extras.floors, currency)} · assurance ${money(r.extras.insurance, currency)}${r.extras.season ? ` · saison ${money(r.extras.season, currency)}` : ''})`] as [string, any]] : []),
    ...(r.proofPhotos?.length ? [['Photos preuves', <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{r.proofPhotos.map((p: any, i: number) => (
      <a key={i} href={safeUrl(p.url)} target="_blank" rel="noreferrer noopener" style={{ textAlign: 'center' }}>
        <img src={safeUrl(p.url)} alt={p.stage} style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 10, display: 'block' }} />
        <span className="muted">{p.stage === 'pickup' ? 'Chargement' : 'Livraison'} · {dt(p.at)}</span></a>))}</div>] as [string, any]] : []),
    ['Tarification', r.pricingMode === 'offer' ? `Prix proposé ${money(r.offeredFare, currency)} (recommandé ${money(r.recommendedFare, currency)})` : 'Prix calculé'],
    ...(r.scheduledAt ? [['Réservée pour', dt(r.scheduledAt)] as [string, any]] : []),
    ...(r.riderName ? [['Pour un proche', `${r.riderName} ${r.riderPhone ?? ''}`] as [string, any]] : []),
    ...(r.stops?.length ? [['Arrêts', r.stops.map((s: any) => s.address || `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}`).join(' · ')] as [string, any]] : []),
    ['Départ', r.pickupAddress || `${r.pickupLat}, ${r.pickupLng}`],
    ['Arrivée', r.dropoffAddress || `${r.dropoffLat}, ${r.dropoffLng}`],
    ['Distance', `${((r.actualDistanceM ?? r.estimatedDistanceM) / 1000).toFixed(1)} km`],
    ['Prix estimé / final', `${money(r.estimatedFare, currency)} / ${money(r.finalFare, currency)}`],
    ['Remise', r.discount ? `${money(r.discount, currency)} (${r.promoCode})` : '—'],
    ['Majoration', r.surgeMultiplier > 1 ? `×${r.surgeMultiplier}` : '—'],
    ['Commission plateforme', money(r.commission, currency)],
    ['Part parc', money(r.fleetShare, currency)],
    ['Gain chauffeur', money(r.driverEarning, currency)],
    ['Pourboire', r.tip ? money(r.tip, currency) : '—'],
    ['Crédit utilisé', r.creditUsed ? money(r.creditUsed, currency) : '—'],
    ['Paiement', <>{PAY_LABEL[r.paymentMethod]} <Status s={r.paymentStatus} /></>],
    ['Passager', `${r.passenger?.firstName ?? ''} ${r.passenger?.phone ?? ''}`],
    ['Chauffeur', r.driver ? `${r.driver.user?.firstName ?? ''} ${r.driver.user?.phone ?? ''} · ${r.driver.vehiclePlate ?? ''}` : '—'],
    ['Note donnée au chauffeur', r.passengerRating ? `${r.passengerRating}/5 ${r.passengerComment ?? ''}` : '—'],
    ['Motif d’annulation', r.cancelReason ?? '—'],
  ];
  const timeline: [string, string][] = [
    ['Demandée', r.createdAt], ['Acceptée', r.acceptedAt], ['Chauffeur arrivé', r.arrivedAt],
    ['Démarrée', r.startedAt], ['Terminée', r.completedAt], ['Annulée', r.cancelledAt],
  ];
  return (
    <Page title="Détail de la course" sub={r.id} actions={active && <button className="danger" onClick={cancel}>Annuler la course</button>}>
      <div className="grid two">
        <div className="card"><table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table></div>
        <div className="grid">
          <div className="card">
            <h2>Chronologie</h2>
            <table><tbody>{timeline.filter(([, v]) => v).map(([k, v]) => <tr key={k}><th>{k}</th><td>{dt(v)}</td></tr>)}</tbody></table>
          </div>
          <div className="card">
            <h2>Transactions</h2>
            <table>
              <thead><tr><th>Réf.</th><th>Moyen</th><th>Montant</th><th>Statut</th></tr></thead>
              <tbody>{r.payments.map((p: any) => <tr key={p.id}><td>{p.reference}</td><td>{PAY_LABEL[p.method]} ({p.provider})</td><td>{money(p.amount, currency)}</td><td><Status s={p.status} /></td></tr>)}</tbody>
            </table>
            {!r.payments.length && <p className="muted">Aucune transaction électronique.</p>}
          </div>
        </div>
      </div>
    </Page>
  );
}
