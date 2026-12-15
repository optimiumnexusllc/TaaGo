import { useState } from 'react';
import { api, money } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

const NUM = ['baseFare', 'perKm', 'perMinute', 'minimumFare', 'bookingFee', 'cancellationFee', 'freeWaitMinutes', 'waitPerMinute', 'roundTo', 'seats', 'sortOrder'] as const;
/** Véhicules utilitaires : capacité et suppléments (déménagement, fret) */
const CARGO_NUM = ['capacityKg', 'volumeM3', 'maxHelpers', 'helperFee', 'floorFee', 'insuranceRateBps'] as const;
const CARGO_LABEL: Record<(typeof CARGO_NUM)[number], string> = {
  capacityKg: 'Charge utile (kg)', volumeM3: 'Volume (m³)', maxHelpers: 'Déménageurs maximum', helperFee: 'Prix par déménageur',
  floorFee: 'Supplément par étage sans ascenseur', insuranceRateBps: 'Assurance (points de base : 100 = 1 %)',
};
export const SERVICES: [string, string][] = [['ride', 'Passagers'], ['delivery', 'Colis'], ['moving', 'Déménagement'], ['freight', 'Fret']];
const NUM_LABEL: Record<string, string> = {
  baseFare: 'Prise en charge', perKm: 'Prix / km', perMinute: 'Prix / minute', minimumFare: 'Prix minimum',
  bookingFee: 'Frais de réservation', cancellationFee: 'Frais d’annulation', roundTo: 'Arrondi', seats: 'Places', sortOrder: 'Ordre',
  freeWaitMinutes: 'Attente gratuite au départ (min)', waitPerMinute: 'Minute d’attente au-delà (0 = prix / minute)',
};
const DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export default function Pricing() {
  const { tenantId, currency } = useApp();
  const cities = useLoad(() => api('/admin/cities', { query: { tenantId } }), [tenantId]);
  const classes = useLoad(() => api('/admin/vehicle-classes', { query: { tenantId } }), [tenantId]);
  const surges = useLoad(() => api('/admin/surge-rules', { query: { tenantId } }), [tenantId]);
  const [vc, setVc] = useState<any>(null);
  const [city, setCity] = useState<any>(null);
  const [surge, setSurge] = useState<any>(null);
  const [err, setErr] = useState('');

  const save = async (fn: () => Promise<unknown>, after: () => void) => {
    setErr('');
    try {
      await fn();
      after();
      classes.reload();
      cities.reload();
      surges.reload();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  // simulateur : prix d'un trajet de 5 km / 15 min
  const sim = (c: any) => Math.max(c.minimumFare, c.baseFare + c.perKm * 5 + c.perMinute * 15) + c.bookingFee;

  return (
    <Page title="Villes & tarifs" actions={<button onClick={() => setCity({ name: '', centerLat: '', centerLng: '', radiusKm: 30, active: true })}>+ Ville</button>}>
      {err && <p className="err">{err}</p>}
      {cities.data?.map((c: any) => (
        <div key={c.id} className="card" style={{ marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>{c.name} {!c.active && <span className="badge bad">inactive</span>}</h2>
            <div className="row">
              <button onClick={() => setCity({ ...c })}>Modifier la ville</button>
              <button onClick={() => setVc({ cityId: c.id, code: '', name: '', active: true, seats: 4, baseFare: 0, perKm: 0, perMinute: 0, minimumFare: 0, bookingFee: 0, cancellationFee: 0, freeWaitMinutes: 3, waitPerMinute: 0, roundTo: 50, sortOrder: 9 })}>+ Catégorie</button>
              <button onClick={() => setSurge({ cityId: c.id, label: '', multiplier: 1.2, daysOfWeek: [], startTime: '07:00', endTime: '09:00', active: true })}>+ Majoration</button>
            </div>
          </div>
          <table>
            <thead><tr><th>Catégorie</th><th>Prise en charge</th><th>/ km</th><th>/ min</th><th>Minimum</th><th>Annulation</th><th>Exemple 5 km · 15 min</th><th /></tr></thead>
            <tbody>{classes.data?.filter((v: any) => v.cityId === c.id).map((v: any) => (
              <tr key={v.id}>
                <td><b>{v.name}</b> <span className="muted">({v.code})</span> {!v.active && <span className="badge bad">off</span>}</td>
                <td>{money(v.baseFare, currency)}</td><td>{money(v.perKm, currency)}</td><td>{money(v.perMinute, currency)}</td>
                <td>{money(v.minimumFare, currency)}</td><td>{money(v.cancellationFee, currency)}</td><td><b>{money(sim(v), currency)}</b></td>
                <td><button onClick={() => setVc({ ...v })}>Modifier</button></td>
              </tr>
            ))}</tbody>
          </table>
          <h2 style={{ marginTop: 16 }}>Majorations</h2>
          <table><tbody>{surges.data?.filter((s: any) => s.cityId === c.id).map((s: any) => (
            <tr key={s.id}>
              <td>{s.label}</td><td>×{s.multiplier}</td>
              <td>{s.daysOfWeek.length ? s.daysOfWeek.map((d: number) => DAYS[d - 1]).join(' ') : 'Tous les jours'}</td>
              <td>{s.startTime && `${s.startTime} → ${s.endTime}`}</td>
              <td>{s.active ? <span className="badge ok">active</span> : <span className="badge">inactive</span>}</td>
              <td className="row"><button onClick={() => setSurge({ ...s })}>Modifier</button>
                <button className="danger" onClick={() => confirm('Supprimer ?') && save(() => api(`/admin/surge-rules/${s.id}`, { method: 'DELETE' }), () => undefined)}>Suppr.</button></td>
            </tr>
          ))}</tbody></table>
        </div>
      ))}

      {vc && (
        <Modal title={vc.id ? `Catégorie ${vc.name}` : 'Nouvelle catégorie'} onClose={() => setVc(null)}>
          <div className="form">
            <Field label="Code (moto, eco…)"><input value={vc.code} disabled={!!vc.id} onChange={(e) => setVc({ ...vc, code: e.target.value.toLowerCase() })} /></Field>
            <Field label="Nom affiché"><input value={vc.name} onChange={(e) => setVc({ ...vc, name: e.target.value })} /></Field>
            <Field label="Description"><input value={vc.description ?? ''} onChange={(e) => setVc({ ...vc, description: e.target.value })} /></Field>
            {NUM.map((k) => (
              <Field key={k} label={`${NUM_LABEL[k]}${['seats', 'sortOrder'].includes(k) ? '' : ` (${currency})`}`}>
                <input type="number" value={vc[k]} onChange={(e) => setVc({ ...vc, [k]: Math.round(Number(e.target.value)) })} />
              </Field>
            ))}
            <Field label="Services assurés">
              <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>{SERVICES.map(([k, l]) => (
                <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={(vc.services ?? ['ride', 'delivery']).includes(k)}
                    onChange={(e) => { const cur: string[] = vc.services ?? ['ride', 'delivery']; setVc({ ...vc, services: e.target.checked ? [...cur, k] : cur.filter((x) => x !== k) }); }} /> {l}
                </label>))}</div>
            </Field>
            {CARGO_NUM.map((k) => (
              <Field key={k} label={CARGO_LABEL[k]}>
                <input type="number" step={k === 'volumeM3' ? 0.5 : 1} value={vc[k] ?? ''} placeholder={['capacityKg', 'volumeM3'].includes(k) ? 'sans limite' : '0'}
                  onChange={(e) => setVc({ ...vc, [k]: e.target.value === '' ? (['capacityKg', 'volumeM3'].includes(k) ? null : 0) : Number(e.target.value) })} />
              </Field>
            ))}
            <Field label="Permis exigé (ex. C, CE ; vide = tous)">
              <input value={(vc.licenseCategories ?? []).join(', ')} onChange={(e) => setVc({ ...vc, licenseCategories: e.target.value.toUpperCase().split(/[\s,;]+/).filter(Boolean) })} />
            </Field>
            <Field label="Active"><select value={String(vc.active)} onChange={(e) => setVc({ ...vc, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          <p className="muted">Exemple 5 km · 15 min : <b>{money(sim(vc), currency)}</b> (avant arrondi et majoration)</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="primary" onClick={() => save(() => {
              const { id, tenantId: _t, cityId, city: _c, ...body } = vc;
              return id ? api(`/admin/vehicle-classes/${id}`, { method: 'PATCH', body }) : api('/admin/vehicle-classes', { method: 'POST', body: { ...body, cityId } });
            }, () => setVc(null))}>Enregistrer</button>
          </div>
        </Modal>
      )}

      {city && (
        <Modal title={city.id ? city.name : 'Nouvelle ville'} onClose={() => setCity(null)}>
          <div className="form">
            <Field label="Nom"><input value={city.name} onChange={(e) => setCity({ ...city, name: e.target.value })} /></Field>
            <Field label="Latitude du centre"><input type="number" step="0.0001" value={city.centerLat} onChange={(e) => setCity({ ...city, centerLat: Number(e.target.value) })} /></Field>
            <Field label="Longitude du centre"><input type="number" step="0.0001" value={city.centerLng} onChange={(e) => setCity({ ...city, centerLng: Number(e.target.value) })} /></Field>
            <Field label="Rayon desservi (km)"><input type="number" value={city.radiusKm} onChange={(e) => setCity({ ...city, radiusKm: Number(e.target.value) })} /></Field>
            <Field label="Active"><select value={String(city.active)} onChange={(e) => setCity({ ...city, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={() => save(() => {
              const { id, tenantId: _t, ...body } = city;
              return id ? api(`/admin/cities/${id}`, { method: 'PATCH', body }) : api('/admin/cities', { method: 'POST', body: { ...body, tenantId } });
            }, () => setCity(null))}>Enregistrer</button>
          </div>
        </Modal>
      )}

      {surge && (
        <Modal title="Majoration" onClose={() => setSurge(null)}>
          <div className="form">
            <Field label="Libellé"><input value={surge.label} onChange={(e) => setSurge({ ...surge, label: e.target.value })} /></Field>
            <Field label="Multiplicateur (1 à 3)"><input type="number" step="0.05" value={surge.multiplier} onChange={(e) => setSurge({ ...surge, multiplier: Number(e.target.value) })} /></Field>
            <Field label="Catégorie (vide = toutes)"><input value={surge.vehicleClassCode ?? ''} onChange={(e) => setSurge({ ...surge, vehicleClassCode: e.target.value || null })} /></Field>
            <Field label="De"><input type="time" value={surge.startTime ?? ''} onChange={(e) => setSurge({ ...surge, startTime: e.target.value })} /></Field>
            <Field label="À"><input type="time" value={surge.endTime ?? ''} onChange={(e) => setSurge({ ...surge, endTime: e.target.value })} /></Field>
            <Field label="Active"><select value={String(surge.active)} onChange={(e) => setSurge({ ...surge, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            {DAYS.map((d, i) => (
              <button key={i} className={surge.daysOfWeek.includes(i + 1) ? 'primary' : ''}
                onClick={() => setSurge({ ...surge, daysOfWeek: surge.daysOfWeek.includes(i + 1) ? surge.daysOfWeek.filter((x: number) => x !== i + 1) : [...surge.daysOfWeek, i + 1].sort() })}>{d}</button>
            ))}
            <span className="muted">aucun jour = tous les jours</span>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={() => save(() => {
              const { id, tenantId: _t, ...body } = surge;
              return id ? api(`/admin/surge-rules/${id}`, { method: 'PATCH', body }) : api('/admin/surge-rules', { method: 'POST', body });
            }, () => setSurge(null))}>Enregistrer</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
