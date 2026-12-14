import { api, money } from '../api';
import { Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

interface FleetDriver {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly status: string;
  readonly online: boolean;
  readonly vehicle: string;
  readonly completedRides: number;
  readonly ridesThisWeek: number;
  readonly rating: number | null;
}

interface FleetView {
  readonly id: string;
  readonly name: string;
  readonly shareBps: number;
  readonly walletBalance: number;
  readonly drivers: readonly FleetDriver[];
}

const BPS_PER_PERCENT = 100;
const CARD_GAP = 16;
const RATING_DIGITS = 2;

/** Espace du gestionnaire de parc : ses chauffeurs, leur activité et la part qui revient au parc */
export default function FleetPortal() {
  const { currency } = useApp();
  const { data, error } = useLoad(() => api<FleetView[]>('/fleet/me'), []);
  return (
    <Page title="Mon parc" sub="Vos chauffeurs, leur activité de la semaine et la part du parc. Les reversements de cette part sont faits par l’équipe de la marque.">
      {error && <p className="err">{error}</p>}
      {data?.map((f) => (
        <div className="card" key={f.id} style={{ marginBottom: CARD_GAP }}>
          <h3>{f.name}</h3>
          <p>Part du parc : <b>{(f.shareBps / BPS_PER_PERCENT).toFixed(1)} %</b> du revenu des chauffeurs · disponible : <b>{money(f.walletBalance, currency)}</b></p>
          <table>
            <thead><tr><th>Chauffeur</th><th>Téléphone</th><th>Véhicule</th><th>Statut</th><th>Courses (7 j)</th><th>Courses (total)</th><th>Note</th></tr></thead>
            <tbody>{f.drivers.map((d) => (
              <tr key={d.id}>
                <td>{d.name} {d.online && <span className="badge ok">en ligne</span>}</td>
                <td>{d.phone}</td>
                <td>{d.vehicle || '—'}</td>
                <td><Status s={d.status} /></td>
                <td>{d.ridesThisWeek}</td>
                <td>{d.completedRides}</td>
                <td>{d.rating != null ? d.rating.toFixed(RATING_DIGITS) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
          {!f.drivers.length && <p className="muted">Aucun chauffeur rattaché : l’équipe de la marque rattache les chauffeurs à votre parc.</p>}
        </div>
      ))}
    </Page>
  );
}
