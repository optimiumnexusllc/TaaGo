import { useEffect, useMemo, useState } from 'react';
import { api, dt, money, realtime } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

/**
 * Moyens de paiement : ce que voient les clients (moyen, fournisseur, secours, montants),
 * les connexions aux opérateurs et agrégateurs (identifiants chiffrés, mode test ou
 * production, test de connexion), la santé des encaissements et les paiements par
 * code marchand à vérifier.
 */
type FieldDef = { key: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; help?: string; advanced?: boolean };
type Provider = {
  id: string; name: string; kind: 'operator' | 'aggregator' | 'manual'; methodsHere: string[]; coverage: Record<string, string[]>;
  fields: FieldDef[]; capabilities: { collect: boolean; payout: boolean; statusCheck: boolean; webhook: boolean };
  docsUrl?: string; notes: string; webhookUrl: string | null;
};
type Conn = { provider: string; mode: 'test' | 'live'; enabled: boolean; fields: Record<string, { set: boolean; value?: string; hint?: string }>; lastTestAt?: string; lastTestOk?: boolean | null; lastTestMessage?: string };
type Method = { method: string; provider: string; enabled: boolean; label?: string; fallbackProvider?: string | null; minAmount?: number | null; maxAmount?: number | null };
type Overview = {
  tenant: { id: string; name: string; countryCode: string; country: string; currency: string };
  encrypted: boolean; mockMode: boolean; countryMethods: { method: string; label: string }[]; methodLabels: Record<string, string>;
  methods: Method[]; envConfigured: string[]; providers: Provider[]; connections: Conn[];
};

const KIND: Record<string, string> = { operator: 'Opérateur en direct', aggregator: 'Agrégateur', manual: 'Sans API' };
const TABS = [['methods', 'Moyens proposés'], ['connections', 'Connexions'], ['health', 'Santé'], ['verify', 'À vérifier']] as const;

function status(ov: Overview, providerId: string): [string, string] {
  if (providerId === 'cash') return ['Sans connexion', 'ok'];
  const p = ov.providers.find((x) => x.id === providerId);
  if (ov.mockMode && p?.kind !== 'manual') return ['Simulation', 'info'];
  const c = ov.connections.find((x) => x.provider === providerId);
  if (c?.enabled) {
    if (c.lastTestOk === false) return ['Test en échec', 'bad'];
    return c.mode === 'live' ? ['Production', 'ok'] : ['Mode test', 'warn'];
  }
  if (ov.envConfigured.includes(providerId)) return ['Fichier serveur', 'info'];
  return ['Non connecté', 'bad'];
}

export default function PaymentSettings() {
  const { tenantId, user } = useApp();
  const readOnly = user?.role === 'support';
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('methods');
  const { data: ov, error, reload } = useLoad<Overview>(() => api('/admin/payment-settings', { query: { tenantId } }), [tenantId]);
  const verify = useLoad<any[]>(() => api('/admin/payment-settings/to-verify', { query: { tenantId } }), [tenantId]);
  useEffect(() => {
    const s = realtime();
    const h = () => verify.reload();
    s?.on('payment:to-verify', h);
    return () => { s?.off('payment:to-verify', h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);
  return (
    <Page
      title="Moyens de paiement"
      sub={ov ? `${ov.tenant.name} · ${ov.tenant.country} : moyens proposés aux clients, connexions aux opérateurs et agrégateurs, santé des encaissements.` : 'Chargement…'}
      actions={<div className="row">{TABS.map(([k, l]) => (
        <button key={k} className={tab === k ? 'primary' : ''} onClick={() => setTab(k)}>
          {l}{k === 'verify' && !!verify.data?.length && (
            <span className={tab === 'verify' ? 'badge' : 'badge warn'} style={{ marginLeft: 8, ...(tab === 'verify' && { background: 'rgba(0,0,0,.28)', color: 'inherit' }) }}>{verify.data.length}</span>
          )}
        </button>
      ))}</div>}
    >
      {error && <p className="err">{error}</p>}
      {ov && !ov.encrypted && <div className="card" style={{ marginBottom: 16, borderColor: 'var(--warn)' }}><b>Clé de chiffrement absente.</b> <span className="muted">Les identifiants sont stockés sans chiffrement. En production, définissez FILES_ENCRYPTION_KEY_FILE (le serveur refuse de démarrer sans).</span></div>}
      {ov?.mockMode && <div className="card" style={{ marginBottom: 16 }}><span className="badge info">Simulation</span> <span className="muted">PAYMENTS_MOCK est actif sur ce serveur : les paiements en ligne sont simulés, le code marchand reste réel.</span></div>}
      {ov && tab === 'methods' && <Methods ov={ov} readOnly={readOnly} onSaved={reload} />}
      {ov && tab === 'connections' && <Connections ov={ov} readOnly={readOnly} onSaved={reload} />}
      {ov && tab === 'health' && <Health ov={ov} />}
      {ov && tab === 'verify' && <Verify ov={ov} readOnly={readOnly} items={verify.data ?? []} reload={verify.reload} />}
    </Page>
  );
}

// ------------------------------------------------------------------ moyens proposés
function Methods({ ov, readOnly, onSaved }: { ov: Overview; readOnly: boolean; onSaved: () => void }) {
  const label = (m: string) => ov.methodLabels[m] ?? m;
  const initial = useMemo<Method[]>(() => {
    const byMethod = new Map(ov.methods.map((m) => [m.method, m]));
    const order = [...ov.methods.map((m) => m.method), ...ov.countryMethods.map((m) => m.method).filter((m) => !byMethod.has(m))];
    return order.map((m) => byMethod.get(m) ?? {
      method: m,
      label: ov.countryMethods.find((x) => x.method === m)?.label ?? label(m),
      enabled: false,
      provider: m === 'cash' ? 'cash' : ov.providers.find((p) => p.methodsHere.includes(m))?.id ?? '',
      fallbackProvider: null, minAmount: null, maxAmount: null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ov]);
  const [rows, setRows] = useState<Method[]>(initial);
  const [msg, setMsg] = useState<{ ok?: string; err?: string; warnings?: string[] }>({});
  useEffect(() => setRows(initial), [initial]);
  const set = (i: number, patch: Partial<Method>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };
  const options = (method: string, exclude?: string | null) => {
    const here = ov.providers.filter((p) => p.methodsHere.includes(method) && p.id !== exclude);
    const others = ov.providers.filter((p) => !p.methodsHere.includes(method) && p.id !== exclude && Object.values(p.coverage).some((l) => l.includes(method)));
    return (
      <>
        {here.length > 0 && <optgroup label={`Disponibles au ${ov.tenant.country}`}>{here.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        {others.length > 0 && <optgroup label="Autres pays (selon votre contrat)">{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        {ov.mockMode && <option value="mock">Simulation</option>}
      </>
    );
  };
  const save = async () => {
    setMsg({});
    try {
      const r = await api<{ warnings: string[] }>('/admin/payment-settings/methods', { method: 'PUT', query: { tenantId: ov.tenant.id }, body: { methods: rows.filter((r) => r.enabled || ov.methods.some((m) => m.method === r.method)) } });
      setMsg({ ok: 'Moyens de paiement enregistrés : les apps les affichent dès leur prochain démarrage.', warnings: r.warnings });
      onSaved();
    } catch (e) {
      setMsg({ err: (e as Error).message });
    }
  };
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        Pour chaque moyen : le fournisseur qui le traite et, si vous le souhaitez, un fournisseur de secours. Le secours prend le relais automatiquement
        quand le principal est injoignable ou refuse de créer le paiement. Les montants minimum et maximum sont contrôlés avant tout appel à l’opérateur.
        L’ordre est celui des apps.
      </p>
      <table>
        <thead><tr><th>Ordre</th><th>Actif</th><th>Moyen et libellé</th><th>Fournisseur</th><th>Secours</th><th>Min.</th><th>Max.</th><th>Connexion</th></tr></thead>
        <tbody>{rows.map((r, i) => {
          const [st, cls] = status(ov, r.provider);
          const fb = r.fallbackProvider ? status(ov, r.fallbackProvider) : null;
          return (
            <tr key={r.method} style={{ opacity: r.enabled ? 1 : 0.6 }}>
              <td style={{ whiteSpace: 'nowrap' }}><button className="ghost" disabled={readOnly || i === 0} onClick={() => move(i, -1)} aria-label="Monter">↑</button><button className="ghost" disabled={readOnly || i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Descendre">↓</button></td>
              <td><input type="checkbox" disabled={readOnly} checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} aria-label={`Activer ${label(r.method)}`} /></td>
              <td style={{ minWidth: 170 }}><input disabled={readOnly} value={r.label ?? ''} maxLength={40} onChange={(e) => set(i, { label: e.target.value })} /><div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>{label(r.method)}</div></td>
              <td style={{ minWidth: 190 }}>{r.method === 'cash' ? <span className="muted">Encaissé par le chauffeur</span> : (
                <select disabled={readOnly} value={r.provider} onChange={(e) => set(i, { provider: e.target.value, fallbackProvider: r.fallbackProvider === e.target.value ? null : r.fallbackProvider })}>
                  {!r.provider && <option value="">— Choisir —</option>}
                  {options(r.method)}
                  {r.provider && !ov.providers.some((p) => p.id === r.provider) && r.provider !== 'mock' && <option value={r.provider}>{r.provider}</option>}
                </select>
              )}</td>
              <td style={{ minWidth: 170 }}>{r.method !== 'cash' && (
                <select disabled={readOnly} value={r.fallbackProvider ?? ''} onChange={(e) => set(i, { fallbackProvider: e.target.value || null })}>
                  <option value="">Aucun</option>
                  {options(r.method, r.provider)}
                </select>
              )}</td>
              <td style={{ minWidth: 100 }}>{r.method !== 'cash' && <input disabled={readOnly} type="number" min={0} value={r.minAmount ?? ''} placeholder="—" onChange={(e) => set(i, { minAmount: e.target.value ? Number(e.target.value) : null })} />}</td>
              <td style={{ minWidth: 130 }}>{r.method !== 'cash' && <input disabled={readOnly} type="number" min={0} value={r.maxAmount ?? ''} placeholder="—" onChange={(e) => set(i, { maxAmount: e.target.value ? Number(e.target.value) : null })} />}</td>
              <td><span className={`badge ${cls}`}>{st}</span>{fb && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>secours : {fb[0].toLowerCase()}</div>}</td>
            </tr>
          );
        })}</tbody>
      </table>
      {msg.err && <p className="err">{msg.err}</p>}
      {msg.ok && <p style={{ color: 'var(--ok)' }}>{msg.ok}</p>}
      {msg.warnings?.map((w) => <p key={w} className="badge warn" style={{ whiteSpace: 'normal', display: 'flex', marginTop: 6 }}>{w}</p>)}
      {!readOnly && <div className="row" style={{ marginTop: 12 }}><button className="primary" onClick={save}>Enregistrer</button><button className="ghost" onClick={() => setRows(initial)}>Annuler les modifications</button></div>}
    </div>
  );
}

// ------------------------------------------------------------------ connexions
function Connections({ ov, readOnly, onSaved }: { ov: Overview; readOnly: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState<Provider | null>(null);
  const [all, setAll] = useState(false);
  const [testing, setTesting] = useState('');
  const label = (m: string) => ov.methodLabels[m] ?? m;
  const used = (id: string) => ov.methods.filter((m) => m.enabled && (m.provider === id || m.fallbackProvider === id)).map((m) => m.label ?? label(m.method));
  const list = ov.providers.filter((p) => all || p.methodsHere.length || ov.connections.some((c) => c.provider === p.id));
  const test = async (p: Provider) => {
    setTesting(p.id);
    await api(`/admin/payment-settings/connections/${p.id}/test`, { method: 'POST', query: { tenantId: ov.tenant.id } }).catch((e) => alert(e.message));
    setTesting('');
    onSaved();
  };
  return (
    <>
      {(['operator', 'aggregator', 'manual'] as const).map((kind) => {
        const items = list.filter((p) => p.kind === kind);
        if (!items.length) return null;
        return (
          <div key={kind} style={{ marginBottom: 18 }}>
            <h2 style={{ margin: '4px 0 10px' }}>{{ operator: 'Opérateurs en direct', aggregator: 'Agrégateurs', manual: 'Sans API : code marchand' }[kind]}</h2>
            <div className="grid two">{items.map((p) => {
              const c = ov.connections.find((x) => x.provider === p.id);
              const [st, cls] = status(ov, p.id);
              const u = used(p.id);
              return (
                <div key={p.id} className="card hover">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <div><b style={{ fontSize: 15 }}>{p.name}</b> <span className="muted" style={{ fontSize: 12 }}>· {KIND[p.kind]}</span></div>
                    <span className={`badge ${cls}`}>{st}</span>
                  </div>
                  <div className="row" style={{ margin: '10px 0' }}>
                    {(p.methodsHere.length ? p.methodsHere : Object.entries(p.coverage).flatMap(([cc, l]) => l.map((m) => `${m}@${cc}`)).slice(0, 6)).map((m) => (
                      <span key={m} className="badge">{m.includes('@') ? `${label(m.split('@')[0])} (${m.split('@')[1]})` : label(m)}</span>
                    ))}
                  </div>
                  <p className="muted" style={{ fontSize: 13, margin: '6px 0' }}>{p.notes}</p>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {p.capabilities.payout && 'Encaissement et envois automatiques · '}
                    {p.capabilities.statusCheck ? 'Statut revérifié auprès du fournisseur' : 'Confirmation par webhook signé ou par l’équipe'}
                    {u.length > 0 && <> · utilisé par <b>{u.join(', ')}</b></>}
                  </div>
                  {c?.lastTestAt && <p style={{ fontSize: 12.5, margin: '8px 0 0', color: c.lastTestOk ? 'var(--ok)' : 'var(--danger)' }}>{c.lastTestOk ? '✓' : '✗'} {c.lastTestMessage} <span className="muted">({dt(c.lastTestAt)})</span></p>}
                  <div className="row" style={{ marginTop: 12 }}>
                    {!readOnly && <button className={c ? '' : 'primary'} onClick={() => setEdit(p)}>{c ? 'Modifier' : 'Connecter'}</button>}
                    {!readOnly && c && <button disabled={testing === p.id} onClick={() => test(p)}>{testing === p.id ? 'Test en cours…' : 'Tester la connexion'}</button>}
                    {p.docsUrl && <a className="muted" href={p.docsUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12.5 }}>Documentation ↗</a>}
                  </div>
                </div>
              );
            })}</div>
          </div>
        );
      })}
      <button className="ghost" onClick={() => setAll(!all)}>{all ? `Ne montrer que les fournisseurs du ${ov.tenant.country}` : 'Afficher aussi les fournisseurs d’autres pays'}</button>
      {edit && <ConnectionForm ov={ov} p={edit} c={ov.connections.find((x) => x.provider === edit.id)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onSaved(); }} />}
    </>
  );
}

function ConnectionForm({ ov, p, c, onClose, onSaved }: { ov: Overview; p: Provider; c?: Conn; onClose: () => void; onSaved: () => void }) {
  const [mode, setMode] = useState<'test' | 'live'>(c?.mode ?? 'test');
  const [enabled, setEnabled] = useState(c?.enabled ?? true);
  const [values, setValues] = useState<Record<string, string | null>>(() => Object.fromEntries(p.fields.filter((f) => !f.secret).map((f) => [f.key, c?.fields[f.key]?.value ?? ''])));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const q = { tenantId: ov.tenant.id };
  const fieldsFor = (adv: boolean) => p.fields.filter((f) => !!f.advanced === adv && (p.kind !== 'manual' || f.key === 'instructions' || ov.countryMethods.some((m) => m.method === f.key)));
  const save = async (thenTest: boolean) => {
    setBusy(true);
    setErr('');
    try {
      await api(`/admin/payment-settings/connections/${p.id}`, { method: 'PUT', query: q, body: { mode, enabled, values } });
      if (thenTest) await api(`/admin/payment-settings/connections/${p.id}/test`, { method: 'POST', query: q });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm(`Supprimer la connexion ${p.name} ? Les identifiants seront effacés.`)) return;
    try {
      await api(`/admin/payment-settings/connections/${p.id}`, { method: 'DELETE', query: q });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const input = (f: FieldDef) => {
    const cur = c?.fields[f.key];
    if (f.secret) {
      return (
        <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`}>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input type="password" autoComplete="new-password" value={values[f.key] ?? ''} disabled={values[f.key] === null}
              placeholder={values[f.key] === null ? 'Sera effacé' : cur?.set ? `${cur.hint} : laisser vide pour conserver` : f.placeholder ?? ''}
              onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            {cur?.set && !f.required && <button type="button" className="ghost" onClick={() => setValues({ ...values, [f.key]: values[f.key] === null ? '' : null })}>{values[f.key] === null ? 'Garder' : 'Effacer'}</button>}
          </div>
          {f.help && <span style={{ fontWeight: 400 }}>{f.help}</span>}
        </Field>
      );
    }
    const long = f.key === 'instructions' || f.key === 'pinPublicKey';
    return (
      <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`}>
        {long
          ? <textarea rows={3} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          : <input value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
        {f.help && <span style={{ fontWeight: 400 }}>{f.help}</span>}
      </Field>
    );
  };
  const adv = fieldsFor(true);
  return (
    <Modal title={`${c ? 'Modifier' : 'Connecter'} ${p.name}`} onClose={onClose}>
      <div>
        <p className="muted" style={{ marginTop: 0 }}>{p.notes}</p>
        {p.kind !== 'manual' && (
          <div className="form" style={{ marginBottom: 12 }}>
            <Field label="Mode">
              <select value={mode} onChange={(e) => setMode(e.target.value as 'test' | 'live')}>
                <option value="test">Test (bac à sable, aucun argent réel)</option>
                <option value="live">Production (paiements réels)</option>
              </select>
            </Field>
            <Field label="Connexion"><select value={String(enabled)} onChange={(e) => setEnabled(e.target.value === 'true')}><option value="true">Active</option><option value="false">Suspendue</option></select></Field>
          </div>
        )}
        <div className="form">{fieldsFor(false).map(input)}</div>
        {adv.length > 0 && <details style={{ marginTop: 12 }}><summary className="muted" style={{ cursor: 'pointer' }}>Réglages avancés</summary><div className="form" style={{ marginTop: 10 }}>{adv.map(input)}</div></details>}
        {p.webhookUrl && (
          <Field label="URL de notification à déclarer chez le fournisseur">
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input readOnly value={p.webhookUrl} onFocus={(e) => e.target.select()} />
              <button type="button" onClick={() => { navigator.clipboard?.writeText(p.webhookUrl!).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? 'Copiée' : 'Copier'}</button>
            </div>
            <span style={{ fontWeight: 400 }}>Propre à {ov.tenant.name} : la signature est vérifiée avec les identifiants ci-dessus, puis le paiement est revérifié auprès du fournisseur.</span>
          </Field>
        )}
        <p className="muted" style={{ fontSize: 12 }}>Les valeurs secrètes sont chiffrées en base et ne sont plus jamais affichées : seuls leurs 4 derniers caractères le sont.</p>
        {err && <p className="err">{err}</p>}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" disabled={busy} onClick={() => save(true)}>{busy ? 'Enregistrement…' : 'Enregistrer et tester'}</button>
          <button disabled={busy} onClick={() => save(false)}>Enregistrer</button>
          {c && <button className="danger" disabled={busy} onClick={remove} style={{ marginLeft: 'auto' }}>Supprimer</button>}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ santé
function Health({ ov }: { ov: Overview }) {
  const [days, setDays] = useState(7);
  const { data, error } = useLoad<any>(() => api('/admin/payment-settings/health', { query: { tenantId: ov.tenant.id, days } }), [ov.tenant.id, days]);
  const name = (id: string) => ov.providers.find((p) => p.id === id)?.name ?? (id === 'mock' ? 'Simulation' : id);
  const rows: any[] = data?.rows ?? [];
  const tot = rows.reduce((a, r) => ({ s: a.s + r.succeeded, f: a.f + r.failed + r.abandoned, v: a.v + r.volume }), { s: 0, f: 0, v: 0 });
  const secs = (s: number | null) => (s == null ? '—' : s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="muted">Période</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 160 }}><option value={1}>24 heures</option><option value={7}>7 jours</option><option value={30}>30 jours</option></select>
      </div>
      {error && <p className="err">{error}</p>}
      <div className="grid kpis" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="l">Encaissé</div><div className="v">{money(tot.v, ov.tenant.currency)}</div><div className="d">{tot.s} paiement(s) réussi(s)</div></div>
        <div className="card kpi"><div className="l">Taux de réussite</div><div className="v">{tot.s + tot.f ? `${Math.round((100 * tot.s) / (tot.s + tot.f))} %` : '—'}</div><div className="d">abandons compris (plus de 30 min sans réponse)</div></div>
        <div className="card kpi"><div className="l">Bascules sur le secours</div><div className="v">{data?.fallbackCount ?? '—'}</div><div className="d">paiements sauvés par le fournisseur de secours</div></div>
      </div>
      <div className="card">
        <table>
          <thead><tr><th>Fournisseur</th><th>Moyen</th><th>Paiements</th><th>Réussite</th><th>Volume</th><th>Refus</th><th>Abandons</th><th>Confirmation (médiane)</th><th>Dernier succès</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.provider}-${r.method}`}>
              <td>{name(r.provider)}</td><td>{ov.methodLabels[r.method] ?? r.method}</td><td>{r.total}{r.ongoing > 0 && <span className="muted"> ({r.ongoing} en cours)</span>}</td>
              <td style={{ minWidth: 130 }}>{r.successRate == null ? '—' : (
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--line)' }}><div style={{ width: `${r.successRate}%`, height: 6, borderRadius: 3, background: r.successRate >= 85 ? 'var(--ok)' : r.successRate >= 60 ? 'var(--warn)' : 'var(--danger)' }} /></div>
                  <b>{r.successRate} %</b>
                </div>
              )}</td>
              <td>{money(r.volume, ov.tenant.currency)}</td><td>{r.failed}</td><td>{r.abandoned}</td><td>{secs(r.medianSeconds)}</td><td>{dt(r.lastSuccessAt)}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !rows.length && <p className="muted">Aucun paiement en ligne sur la période.</p>}
      </div>
      {!!data?.reasons?.length && (
        <div className="card" style={{ marginTop: 16 }}>
          <h2 style={{ marginTop: 0 }}>Motifs de refus</h2>
          <table><thead><tr><th>Fournisseur</th><th>Motif</th><th>Nombre</th></tr></thead>
            <tbody>{data.reasons.map((r: any, i: number) => <tr key={i}><td>{name(r.provider)}</td><td>{r.reason}</td><td>{r.n}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ code marchand et confirmations incomplètes à vérifier
const PURPOSE: Record<string, string> = { ride: 'Course', tip: 'Pourboire', driver_topup: 'Recharge chauffeur' };
function Verify({ ov, readOnly, items, reload }: { ov: Overview; readOnly: boolean; items: any[]; reload: () => void }) {
  const decide = async (p: any, approve: boolean) => {
    let note: string | null | undefined;
    if (approve) {
      if (!confirm(`Valider ${money(p.amount, p.currency)} (${ov.methodLabels[p.method]}, référence ${p.declaredTxId ?? p.providerRef ?? p.reference}) ?\n\nVérifiez d’abord sur le relevé de l’opérateur que la référence et le montant correspondent.`)) return;
    } else {
      note = prompt('Motif du refus (communiqué au client) ?');
      if (!note?.trim()) return;
    }
    await api(`/admin/payment-settings/payments/${p.id}/review`, { method: 'POST', query: { tenantId: ov.tenant.id }, body: { approve, note } }).catch((e) => alert(e.message));
    reload();
  };
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        Paiements par code marchand (le client a payé par USSD et saisi la référence de son SMS) et confirmations d’agrégateur incomplètes (montant non annoncé
        ou inférieur). Contrôlez sur le relevé de l’opérateur ou de l’agrégateur que la référence et le montant correspondent, puis validez : la course, la recharge
        ou l’abonnement est réglé aussitôt. Une référence ne peut servir qu’une fois.
      </p>
      <table>
        <thead><tr><th>Déclaré le</th><th>Objet</th><th>Moyen</th><th>Montant</th><th>Référence opérateur</th><th>Numéro payeur</th><th>Client</th><th /></tr></thead>
        <tbody>{items.map((p) => (
          <tr key={p.id}>
            <td>{dt(p.declaredAt ?? p.createdAt)}<div className="muted">{p.reference}</div></td><td>{PURPOSE[p.purpose] ?? p.purpose}</td><td>{ov.methodLabels[p.method] ?? p.method}{p.provider !== 'merchant_code' && <div className="muted">via {ov.providers.find((x) => x.id === p.provider)?.name ?? p.provider}</div>}</td>
            <td><b>{money(p.amount, p.currency)}</b>{p.needsReview && <div className="badge warn" title="Confirmation de l’agrégateur à contrôler">{p.needsReview}</div>}</td><td><code>{p.declaredTxId ?? p.providerRef ?? '—'}</code></td><td>{p.declaredPhone ?? '—'}</td>
            <td>{p.payer?.name ?? '—'}<div className="muted">{p.payer?.phone}</div></td>
            <td>{!readOnly && <div className="row"><button className="primary" onClick={() => decide(p, true)}>Valider</button><button className="ghost" onClick={() => decide(p, false)}>Refuser</button></div>}</td>
          </tr>
        ))}</tbody>
      </table>
      {!items.length && <p className="muted">Aucun paiement à vérifier.</p>}
    </div>
  );
}
