import { useState } from 'react';
import { api, dt } from '../api';
import { Page, Pager, useLoad } from '../components/ui';
import { useApp } from '../store';

const LIMIT = 50;
export default function Users() {
  const { tenantId } = useApp();
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useLoad(() => api('/admin/users', { query: { tenantId, role: 'passenger', q, limit: LIMIT, offset } }), [tenantId, q, offset]);
  const toggle = async (u: any) => {
    if (!confirm(u.blocked ? 'Débloquer ce compte ?' : 'Bloquer ce compte ?')) return;
    await api(`/admin/users/${u.id}/block`, { method: 'POST', body: { blocked: !u.blocked } }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <Page title="Passagers" actions={<input placeholder="Nom ou téléphone…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} style={{ width: 240 }} />}>
      {error && <p className="err">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Nom</th><th>Téléphone</th><th>Note</th><th>Inscription</th><th /></tr></thead>
          <tbody>{data?.items.map((u: any) => (
            <tr key={u.id}>
              <td>{u.firstName} {u.lastName} {u.blocked && <span className="badge bad">bloqué</span>}</td>
              <td>{u.phone}</td><td>{u.rating?.toFixed(2)}</td><td>{dt(u.createdAt)}</td>
              <td><button className={u.blocked ? '' : 'danger'} onClick={() => toggle(u)}>{u.blocked ? 'Débloquer' : 'Bloquer'}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {data && <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />}
      </div>
    </Page>
  );
}
