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
  readonly inviteCode?: string | null;
  readonly drivers: readonly FleetDriver[];
}

const BPS_PER_PERCENT = 100;
const CARD_GAP = 16;
const RATING_DIGITS = 2;

/** Espace du gestionnaire de parc : ses chauffeurs, leur activité et la part qui revient au parc */
export default function FleetPortal() {
  const { currency } = useApp();
  const { data, error, reload } = useLoad(() => api<FleetView[]>('/fleet/me'), []);
  const renew = async (f: FleetView) => {
    if (!confirm('Créer un nouveau code ? L’ancien ne marchera plus (les chauffeurs déjà rattachés restent).')) return;
    await api(`/fleet/${f.id}/invite-code`, { method: 'POST' }).catch((e) => alert(e.message));
    reload();
  };
  const removeDriver = async (f: FleetView, d: FleetDriver) => {
    if (!confirm(`Retirer ${d.name} de « ${f.name} » ? Ses courses passées restent comptées.`)) return;
    await api(`/fleet/${f.id}/drivers/${d.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <Page title="Mon parc" sub="Vos chauffeurs, leur activité de la semaine et la part du parc. Donnez votre code à vos chauffeurs : ils le saisissent dans l’app chauffeur (Mon parc). Les reversements de votre part sont faits par l’équipe de la marque.">
      {error && <p className="err">{error}</p>}
      {data?.map((f) => (
        <div className="card" key={f.id} style={{ marginBottom: CARD_GAP }}>
          <h3>{f.name}</h3>
          <p>Code d’invitation des chauffeurs : <b><code>{f.inviteCode ?? '—'}</code></b> <button onClick={() => renew(f)}>Nouveau code</button></p>
          <p>Part du parc : <b>{(f.shareBps / BPS_PER_PERCENT).toFixed(1)} %</b> du revenu des chauffeurs · disponible : <b>{money(f.walletBalance, currency)}</b></p>
          <table>
            <thead><tr><th>Chauffeur</th><th>Téléphone</th><th>Véhicule</th><th>Statut</th><th>Courses (7 j)</th><th>Courses (total)</th><th>Note</th><th /></tr></thead>
            <tbody>{f.drivers.map((d) => (
              <tr key={d.id}>
                <td>{d.name} {d.online && <span className="badge ok">en ligne</span>}</td>
                <td>{d.phone}</td>
                <td>{d.vehicle || '—'}</td>
                <td><Status s={d.status} /></td>
                <td>{d.ridesThisWeek}</td>
                <td>{d.completedRides}</td>
                <td>{d.rating != null ? d.rating.toFixed(RATING_DIGITS) : '—'}</td>
                <td><button className="danger" onClick={() => removeDriver(f, d)}>Retirer</button></td>
              </tr>
            ))}</tbody>
          </table>
          {!f.drivers.length && <p className="muted">Aucun chauffeur rattaché : donnez votre code à vos chauffeurs, ils le saisissent dans l’app chauffeur.</p>}
        </div>
      ))}
    </Page>
  );
}
