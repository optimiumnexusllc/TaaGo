import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api, dt, realtime } from '../api';
import { Page, useLoad } from '../components/ui';
import { useApp } from '../store';

export default function Safety() {
  const { tenantId } = useApp();
  const { data, error, reload } = useLoad(() => api('/admin/sos', { query: { tenantId } }), [tenantId]);
  useEffect(() => {
    const s = realtime();
    const h = () => {
      reload();
      try {
        new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play();
      } catch { /* son indisponible */ }
    };
    s?.on('sos:new', h);
    return () => void s?.off('sos:new', h);
  }, [reload]);
  const resolve = async (id: string) => {
    const note = prompt('Compte rendu de l’intervention ?');
    if (note === null) return;
    await api(`/admin/sos/${id}/resolve`, { method: 'POST', body: { note } });
    reload();
  };
  return (
    <Page title="Sécurité / SOS" sub="Les alertes arrivent en temps réel. Le contact d’urgence du passager reçoit aussi un SMS avec le lien de suivi.">
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Date</th><th>Type</th><th>Course</th><th>Position</th><th>Statut</th><th /></tr></thead>
          <tbody>{data?.map((s: any) => (
            <tr key={s.id} style={!s.resolved ? { background: '#fdf0ee' } : undefined}>
              <td>{dt(s.createdAt)}</td>
              <td>{s.type === 'long_stop' ? <span className="badge warn">Arrêt anormal</span> : <span className="badge bad">SOS</span>}</td>
              <td><Link to={`/rides/${s.rideId}`}>Voir la course</Link></td>
              <td>{s.lat ? <a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=17/${s.lat}/${s.lng}`}>{s.lat.toFixed(5)}, {s.lng.toFixed(5)}</a> : '—'}</td>
              <td>{s.resolved ? <><span className="badge ok">traitée</span><div className="muted">{s.resolutionNote}</div></> : <span className="badge bad">OUVERTE</span>}</td>
              <td>{!s.resolved && <button className="primary" onClick={() => resolve(s.id)}>Marquer traitée</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.length && <p className="muted">Aucune alerte.</p>}
      </div>
    </Page>
  );
}
