import { ChangeEvent, useState } from 'react';
import { api, dt } from '../api';
import { Field, Modal, Page, useLoad } from '../components/ui';
import { useApp } from '../store';

/** Types de partenaires, dans l'ordre du formulaire « Devenir partenaire » de l'app */
export const PARTNER_KIND_LABELS: Record<string, string> = {
  relay_point: 'Point relais',
  vendor: 'Vendeur du catalogue',
  fleet: 'Parc (gestionnaire)',
  line_operator: 'Opérateur de ligne',
  school_transport: 'Transport scolaire',
  carrier_company: 'Société de transport',
  merchant: 'Commerçant (livraisons)',
  vehicle_dealer: 'Vendeur de véhicules',
};

const STATUS_LABELS: Record<string, string> = {
  to_contact: 'À contacter',
  contacted: 'Contacté',
  visited: 'Visité',
  signed_up: 'Inscrit',
  active: 'Actif',
  refused: 'Refus',
};

const STATUS_BADGE: Record<string, string> = { to_contact: '', contacted: 'info', visited: 'info', signed_up: 'warn', active: 'ok', refused: 'err' };

/** Mots acceptés dans la colonne « type » d'un tableur, en plus des codes */
const KIND_WORDS: Record<string, string> = {
  'point relais': 'relay_point', relais: 'relay_point', boutique: 'merchant', commerce: 'merchant', commercant: 'merchant', 'commerçant': 'merchant',
  vendeur: 'vendor', parc: 'fleet', flotte: 'fleet', 'gare routiere': 'line_operator', 'gare routière': 'line_operator', compagnie: 'line_operator',
  car: 'line_operator', bus: 'line_operator', scolaire: 'school_transport', transporteur: 'carrier_company', camions: 'carrier_company',
  concessionnaire: 'vehicle_dealer', 'vendeur de vehicules': 'vehicle_dealer', 'vendeur de véhicules': 'vehicle_dealer',
};

interface Prospect {
  readonly id: string;
  readonly kind: string;
  readonly businessName: string;
  readonly contactName?: string | null;
  readonly phone: string;
  readonly category?: string | null;
  readonly district?: string | null;
  readonly status: string;
  readonly notes?: string | null;
  readonly inviteCount: number;
  readonly invitedAt?: string | null;
  readonly optOut: boolean;
  readonly userId?: string | null;
  readonly updatedAt: string;
}

interface Listing {
  readonly items: Prospect[];
  readonly counts: Record<string, number>;
}

interface Report {
  readonly created: number;
  readonly duplicates: number;
  readonly linked: number;
  readonly invalid: { readonly row: number; readonly reason: string }[];
}

interface InviteResult {
  readonly id: string;
  readonly ok: boolean;
  readonly message?: string;
}

const SELECT_WIDTH = 170;
const SEARCH_WIDTH = 220;
const BULK_MAX = 100;
const TEXTAREA_ROWS = 10;
const FIELDS = ['kind', 'businessName', 'phone', 'category', 'district', 'contactName'] as const;
const GAP = 12;
const SMALL_GAP = 8;
const NOTES_WIDTH = 260;
const NOTES_ROWS = 4;
/** Séparateurs reconnus, du plus sûr au plus courant */
const SEPARATORS = ['\t', ';', ','] as const;
/** Guillemets d'une cellule CSV : « "Boutique Awa" » devient « Boutique Awa » ; « Awa » reste tel quel.
 *  https://regex101.com/?regex=%5E%22%7C%22%24&testString=%22Boutique%20Awa%22&flags=g */
const QUOTES = /^"|"$/g;
/** Fin de ligne Windows ou Unix : coupe « a\r\nb » et « a\nb » ; « a b » n'est pas coupé.
 *  https://regex101.com/?regex=%5Cr%3F%5Cn&testString=a%0D%0Ab%0Ac */
const NEWLINE = /\r?\n/;
/** En-tête d'un tableur : « Type ; Nom… » ou « kind,… » ; « typographie » n'en est pas un.
 *  https://regex101.com/?regex=%5E(type%7Ckind)%5Cb&testString=Type%3BNom&flags=i */
const HEADER = /^(type|kind)\b/i;

/** Une ligne de tableur : séparateur tabulation (copier-coller), point-virgule ou virgule */
const splitLine = (line: string): string[] => {
  const sep = SEPARATORS.find((x) => line.includes(x)) ?? ',';
  return line.split(sep).map((c) => c.trim().replace(QUOTES, ''));
};

const toKind = (raw: string): string => {
  const k = raw.trim().toLowerCase();
  return PARTNER_KIND_LABELS[k] ? k : KIND_WORDS[k] ?? Object.entries(PARTNER_KIND_LABELS).find(([, l]) => l.toLowerCase() === k)?.[0] ?? k;
};

/** Lignes collées → prospects ; une première ligne d'en-tête (« type ; nom ; … ») est ignorée */
const parseRows = (text: string): Record<string, string>[] => {
  const lines = text.split(NEWLINE).filter((l) => l.trim());
  const body = lines.length && HEADER.test(lines[0].trim()) ? lines.slice(1) : lines;
  return body.map((l) => {
    const cells = splitLine(l);
    const row = Object.fromEntries(FIELDS.map((f, i) => [f, cells[i] ?? '']));
    return { ...row, kind: toKind(row.kind) };
  });
};

/** Entreprises démarchées : import d'une liste, suivi des visites, invitation par SMS vers « Devenir partenaire » */
export default function Prospects() {
  const { tenantId, user } = useApp();
  const readOnly = user?.role === 'support';
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [edit, setEdit] = useState<Prospect | null>(null);
  const { data, error, reload } = useLoad(() => api<Listing>('/admin/prospects', { query: { tenantId, status, kind, q } }), [tenantId, status, kind, q]);

  const toggle = (id: string) => setSelected((s) => {
    if (s.includes(id)) return s.filter((x) => x !== id);
    if (s.length >= BULK_MAX) { alert(`Au plus ${BULK_MAX} prospects par envoi.`); return s; }
    return [...s, id];
  });
  const summary = (res: InviteResult[]) => {
    const sent = res.filter((r) => r.ok).length;
    const skipped = res.filter((r) => !r.ok).map((r) => `${data?.items.find((p) => p.id === r.id)?.businessName ?? r.id} : ${r.message}`);
    alert(`${sent} invitation(s) envoyée(s).${skipped.length ? `\nNon envoyées :\n${skipped.join('\n')}` : ''}`);
  };
  const invite = async (ids: string[]) => {
    if (!ids.length) return;
    try {
      summary(await api<InviteResult[]>('/admin/prospects/invite', { method: 'POST', body: { ids }, query: { tenantId } }));
      setSelected([]);
      reload();
    } catch (e) { alert((e as Error).message); }
  };
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => setPasted(String(reader.result ?? ''));
    reader.readAsText(f, 'utf-8');
  };
  const doImport = async () => {
    const items = parseRows(pasted);
    if (!items.length) { alert('Collez au moins une ligne.'); return; }
    try {
      setReport(await api<Report>('/admin/prospects/import', { method: 'POST', body: { items, tenantId } }));
      setPasted('');
      reload();
    } catch (e) { alert((e as Error).message); }
  };
  const save = async (p: Prospect) => {
    try {
      await api(`/admin/prospects/${p.id}`, { method: 'PATCH', body: { status: p.status, notes: p.notes ?? '', contactName: p.contactName ?? '', category: p.category ?? '', district: p.district ?? '', kind: p.kind, ...(p.optOut && { optOut: true }) } });
      setEdit(null);
      reload();
    } catch (e) { alert((e as Error).message); }
  };
  const remove = async (p: Prospect) => {
    if (!confirm(`Supprimer « ${p.businessName} » et son numéro de la liste ?`)) return;
    await api(`/admin/prospects/${p.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
    setEdit(null);
    reload();
  };

  return (
    <Page
      title="Prospects partenaires"
      sub="Parcs, gares routières, boutiques et vendeurs de véhicules à démarcher. L’invitation SMS donne le lien de l’app et le chemin « Devenir partenaire » ; la candidature déposée avec le même numéro est rattachée toute seule."
      actions={<div className="row">
        <input placeholder="Nom, numéro, quartier…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: SEARCH_WIDTH }} />
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: SELECT_WIDTH }}>
          <option value="">Tous les types</option>
          {Object.entries(PARTNER_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {!readOnly && <button className="primary" onClick={() => { setImporting(true); setReport(null); }}>Importer une liste</button>}
      </div>}
    >
      {error && <p className="err">{error}</p>}
      <div className="row" style={{ marginBottom: GAP, flexWrap: 'wrap' }}>
        <button className={status === '' ? 'primary' : ''} onClick={() => setStatus('')}>Tous</button>
        {Object.entries(STATUS_LABELS).map(([s, l]) => (
          <button key={s} className={status === s ? 'primary' : ''} onClick={() => setStatus(s)}>{l} <span className="muted">{data?.counts[s] ?? 0}</span></button>
        ))}
        {!readOnly && selected.length > 0 && <button className="primary" onClick={() => invite(selected)}>Inviter par SMS ({selected.length})</button>}
      </div>
      <div className="card">
        <table>
          <thead><tr>{!readOnly && <th />}<th>Entreprise</th><th>Type</th><th>Téléphone</th><th>Quartier</th><th>Étape</th><th>Invitations</th><th>Notes</th><th /></tr></thead>
          <tbody>{data?.items.map((p) => (
            <tr key={p.id}>
              {!readOnly && <td><input type="checkbox" aria-label={`Choisir ${p.businessName}`} checked={selected.includes(p.id)} disabled={p.optOut} onChange={() => toggle(p.id)} /></td>}
              <td><b>{p.businessName}</b>{p.contactName && <div className="muted">{p.contactName}</div>}{p.category && <div className="muted">{p.category}</div>}</td>
              <td>{PARTNER_KIND_LABELS[p.kind] ?? p.kind}</td>
              <td>{p.phone}{p.optOut && <div><span className="badge err">STOP</span></div>}</td>
              <td>{p.district ?? '—'}</td>
              <td><span className={`badge ${STATUS_BADGE[p.status] ?? ''}`}>{STATUS_LABELS[p.status] ?? p.status}</span></td>
              <td>{p.inviteCount}{p.invitedAt && <div className="muted">{dt(p.invitedAt)}</div>}</td>
              <td className="muted" style={{ maxWidth: NOTES_WIDTH }}>{p.notes ?? ''}</td>
              <td>{!readOnly && <div className="row">
                <button onClick={() => setEdit({ ...p })}>Suivi</button>
                {!p.optOut && !['active', 'refused'].includes(p.status) && <button onClick={() => invite([p.id])}>Inviter</button>}
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {data && !data.items.length && <p className="muted">Aucun prospect. Importez la liste des parcs, gares et boutiques à démarcher.</p>}
      </div>

      {importing && (
        <Modal title="Importer des prospects" onClose={() => setImporting(false)}>
          <p className="muted">Une ligne par entreprise, colonnes dans cet ordre : <b>type ; nom ; téléphone ; secteur ; quartier ; contact</b>. Collez depuis un tableur ou choisissez un fichier CSV (500 lignes au plus). Type : point relais, boutique, vendeur, parc, compagnie (car), scolaire, transporteur, concessionnaire.</p>
          <input type="file" accept=".csv,.txt,text/csv" onChange={onFile} />
          <textarea rows={TEXTAREA_ROWS} style={{ width: '100%', marginTop: SMALL_GAP }} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'parc;Parc Lafiabougou;70 12 34 56;taxis-motos;Lafiabougou;Moussa\nboutique;Boutique Awa;76 00 00 00;téléphones;Grand Marché;Awa'} />
          {report && <div className="card" style={{ marginTop: SMALL_GAP }}>
            <p><b>{report.created}</b> ajouté(s) · {report.duplicates} déjà dans la liste · {report.linked} déjà inscrit(s) dans l’app</p>
            {report.invalid.length > 0 && <ul>{report.invalid.map((r) => <li key={r.row}>Ligne {r.row} : {r.reason}</li>)}</ul>}
          </div>}
          <div className="row" style={{ marginTop: SMALL_GAP }}><button className="primary" onClick={doImport}>Importer</button></div>
        </Modal>
      )}

      {edit && (
        <Modal title={edit.businessName} onClose={() => setEdit(null)}>
          <Field label="Étape">
            <select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
              {Object.entries(STATUS_LABELS).map(([s, l]) => <option key={s} value={s}>{l}</option>)}
            </select>
          </Field>
          <Field label="Type">
            <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
              {Object.entries(PARTNER_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Contact"><input value={edit.contactName ?? ''} onChange={(e) => setEdit({ ...edit, contactName: e.target.value })} /></Field>
          <Field label="Secteur"><input value={edit.category ?? ''} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></Field>
          <Field label="Quartier"><input value={edit.district ?? ''} onChange={(e) => setEdit({ ...edit, district: e.target.value })} /></Field>
          <Field label="Notes de visite"><textarea rows={NOTES_ROWS} style={{ width: '100%' }} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          <label className="row"><input type="checkbox" checked={edit.optOut} disabled={data?.items.find((x) => x.id === edit.id)?.optOut} onChange={(e) => setEdit({ ...edit, optOut: e.target.checked })} /> Ne plus contacter (demande de l’entreprise, définitif)</label>
          <div className="row" style={{ marginTop: GAP, justifyContent: 'space-between' }}>
            <button className="danger" onClick={() => remove(edit)}>Supprimer</button>
            <button className="primary" onClick={() => save(edit)}>Enregistrer</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
