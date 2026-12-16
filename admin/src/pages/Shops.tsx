import { useState } from 'react';
import { api, dt, money, safeUrl } from '../api';
import { Field, Modal, Page, Status, useLoad } from '../components/ui';
import { useApp } from '../store';

type Hours = Record<string, [string, string][]>;

interface OptionChoice { readonly id: string; readonly name: string; readonly price: number }
interface OptionGroup { readonly id: string; readonly name: string; readonly required: boolean; readonly multiple: boolean; readonly choices: readonly OptionChoice[] }

interface Shop {
  readonly id: string;
  readonly kind: 'restaurant' | 'boutique';
  readonly name: string;
  readonly description: string | null;
  readonly category: string;
  readonly imageUrl: string | null;
  readonly lat: number;
  readonly lng: number;
  readonly address: string | null;
  readonly landmark: string | null;
  readonly openingHours: Hours;
  readonly prepMinutes: number;
  readonly minOrder: number;
  readonly status: string;
  readonly ordersCount: number;
  readonly ownerName: string;
  readonly ownerPhone: string | null;
  readonly productsCount: number;
}

interface Product {
  readonly id: string;
  readonly section: string;
  readonly name: string;
  readonly description: string | null;
  readonly price: number;
  readonly imageUrl: string | null;
  readonly options: readonly OptionGroup[];
  readonly available: boolean;
  readonly stock: number | null;
}

interface Order {
  readonly id: string;
  readonly number: string;
  readonly shopName: string;
  readonly items: readonly { readonly name: string; readonly quantity: number; readonly options: readonly string[] }[];
  readonly goodsAmount: number;
  readonly deliveryEstimate: number;
  readonly status: string;
  readonly stage: string;
  readonly reason: string | null;
  readonly rideId: string | null;
  readonly dispatchAttempts: number;
  readonly createdAt: string;
}

const KIND_LABEL: Record<string, string> = { restaurant: 'Restaurant', boutique: 'Boutique' };
const STAGE_LABEL: Record<string, string> = { waiting: 'Attend le commerce', preparing: 'En préparation', delayed: 'Sans livreur : à relancer', delivering: 'En livraison', delivered: 'Livrée', cancelled: 'Annulée' };
/** Commandes que l'équipe peut clore (pas encore en livraison) */
const CLOSABLE = ['placed', 'accepted', 'dispatch_failed'];
const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'] as const;
const SELECT_WIDTH = 160;
const GAP = 14;
const THUMB = 40;
const THUMB_RADIUS = 6;
const OPTION_ROWS = 4;
const DAY_GAP = 4;
const DEFAULT_PREP = 20;
/** Plage « 08:00-14:00 » coupée en ouverture et fermeture */
const RANGE_PARTS = 2;

/** « 08:00-14:00, 18:00-23:00 » → [["08:00","14:00"],["18:00","23:00"]] (contrôle fin par l'API) */
const parseRanges = (text: string): [string, string][] =>
  text.split(',').map((r) => r.trim()).filter(Boolean).map((r) => {
    const parts = r.split('-').map((x) => x.trim());
    if (parts.length !== RANGE_PARTS) throw new Error(`Plage « ${r} » : écrivez 08:00-14:00`);
    return [parts[0], parts[1]];
  });

/** Horaires du formulaire : mêmes plages chaque jour, sauf les jours de fermeture ; vide = toujours ouvert */
const toHours = (ranges: string, closed: readonly number[]): Hours => {
  const parsed = parseRanges(ranges);
  if (parsed.length === 0) return {};
  return Object.fromEntries(DAYS.map((_, d) => [String(d), closed.includes(d) ? [] : parsed]));
};

const fromHours = (h: Hours): { readonly ranges: string; readonly closed: number[] } => {
  const open = Object.entries(h).filter(([, r]) => r.length > 0);
  const first = open[0]?.[1] ?? [];
  return {
    ranges: first.map((r) => `${r[0]}-${r[1]}`).join(', '),
    closed: open.length === 0 ? [] : DAYS.map((_, d) => d).filter((d) => !(h[String(d)]?.length)),
  };
};

/**
 * Options écrites une par ligne : « Taille* : Petit=0, Grand=500 » (* = obligatoire),
 * « +Suppléments : Viande=500, Œuf=200 » (+ = plusieurs choix possibles).
 */
const optionsToText = (groups: readonly OptionGroup[]): string =>
  groups.map((g) => `${g.multiple ? '+' : ''}${g.name}${g.required ? '*' : ''} : ${g.choices.map((c) => `${c.name}=${c.price}`).join(', ')}`).join('\n');

const textToOptions = (text: string, previous: readonly OptionGroup[]) =>
  text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [head, ...rest] = line.split(':');
    if (rest.length === 0) throw new Error(`Option « ${line} » : écrivez « Nom : choix=prix, choix=prix »`);
    const multiple = head.trim().startsWith('+');
    const required = head.trim().endsWith('*');
    const raw = head.trim();
    const name = raw.slice(multiple ? 1 : 0, required ? -1 : undefined).trim();
    const known = previous.find((g) => g.name === name);
    const choices = rest.join(':').split(',').map((c) => c.trim()).filter(Boolean).map((c) => {
      const [label, price] = c.split('=').map((x) => x.trim());
      const amount = Number(price ?? 0);
      if (!label || !Number.isInteger(amount) || amount < 0) throw new Error(`Choix « ${c} » : écrivez Nom=prix (prix entier, 0 si gratuit)`);
      return { id: known?.choices.find((k) => k.name === label)?.id, name: label, price: amount };
    });
    return { id: known?.id, name, required, multiple, choices };
  });

function ShopForm({ shop, onDone }: { readonly shop: Shop | null; readonly onDone: () => void }) {
  const { tenantId, isSuper } = useApp();
  const h = fromHours(shop?.openingHours ?? {});
  const [f, setF] = useState({
    kind: shop?.kind ?? 'restaurant', name: shop?.name ?? '', category: shop?.category ?? '', ownerPhone: shop?.ownerPhone ?? '',
    lat: String(shop?.lat ?? ''), lng: String(shop?.lng ?? ''), address: shop?.address ?? '', landmark: shop?.landmark ?? '',
    description: shop?.description ?? '', imageUrl: shop?.imageUrl ?? '', prepMinutes: String(shop?.prepMinutes ?? DEFAULT_PREP),
    minOrder: String(shop?.minOrder ?? 0), ranges: h.ranges, closed: h.closed,
  });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const body = {
        kind: f.kind, name: f.name.trim(), category: f.category.trim() || undefined, ownerPhone: f.ownerPhone.trim() || undefined,
        lat: Number(f.lat), lng: Number(f.lng), address: f.address, landmark: f.landmark, description: f.description,
        imageUrl: f.imageUrl.trim() || undefined, prepMinutes: Number(f.prepMinutes), minOrder: Number(f.minOrder),
        openingHours: toHours(f.ranges, f.closed), ...(!shop && isSuper && { tenantId }),
      };
      if (shop) await api(`/admin/shops/${shop.id}`, { method: 'PATCH', body });
      else await api('/admin/shops', { method: 'POST', body });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="grid2">
      <Field label="Type"><select value={f.kind} onChange={set('kind')}><option value="restaurant">Restaurant</option><option value="boutique">Boutique</option></select></Field>
      <Field label="Nom"><input value={f.name} onChange={set('name')} /></Field>
      <Field label="Spécialité (grillades, fast-food, épicerie…)"><input value={f.category} onChange={set('category')} /></Field>
      <Field label="Téléphone du propriétaire (son compte dans l’app)"><input value={f.ownerPhone} onChange={set('ownerPhone')} /></Field>
      <Field label="Latitude"><input value={f.lat} onChange={set('lat')} placeholder="13.5128" /></Field>
      <Field label="Longitude"><input value={f.lng} onChange={set('lng')} placeholder="2.1126" /></Field>
      <Field label="Adresse"><input value={f.address} onChange={set('address')} /></Field>
      <Field label="Repère pour le livreur"><input value={f.landmark} onChange={set('landmark')} /></Field>
      <Field label="Description"><input value={f.description} onChange={set('description')} /></Field>
      <Field label="Photo (lien https)"><input value={f.imageUrl} onChange={set('imageUrl')} /></Field>
      <Field label="Préparation habituelle (minutes)"><input type="number" value={f.prepMinutes} onChange={set('prepMinutes')} /></Field>
      <Field label="Commande minimum"><input type="number" value={f.minOrder} onChange={set('minOrder')} /></Field>
      <Field label="Horaires chaque jour (vide = toujours ouvert)"><input value={f.ranges} onChange={set('ranges')} placeholder="08:00-14:00, 18:00-23:30" /></Field>
      <Field label="Jours de fermeture">
        <div className="row">{DAYS.map((d, i) => (
          <label key={d} className="row" style={{ gap: DAY_GAP }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={f.closed.includes(i)} onChange={(e) => setF({ ...f, closed: e.target.checked ? [...f.closed, i] : f.closed.filter((x) => x !== i) })} />{d}
          </label>
        ))}</div>
      </Field>
      {err && <p className="err">{err}</p>}
      <div className="row"><button className="primary" onClick={save}>{shop ? 'Enregistrer' : 'Créer (en brouillon)'}</button></div>
    </div>
  );
}

function MenuEditor({ shop, readOnly }: { readonly shop: Shop; readonly readOnly: boolean }) {
  const { currency } = useApp();
  const products = useLoad(() => api<Product[]>(`/admin/shops/${shop.id}/products`), [shop.id]);
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [f, setF] = useState({ section: '', name: '', price: '', description: '', imageUrl: '', stock: '', options: '' });
  const [err, setErr] = useState('');
  const open = (p: Product | 'new') => {
    const x = p === 'new' ? null : p;
    setF({ section: x?.section ?? 'Menu', name: x?.name ?? '', price: String(x?.price ?? ''), description: x?.description ?? '', imageUrl: x?.imageUrl ?? '', stock: x?.stock == null ? '' : String(x.stock), options: optionsToText(x?.options ?? []) });
    setErr('');
    setEdit(p);
  };
  const save = async () => {
    try {
      const previous = edit && edit !== 'new' ? edit.options : [];
      const body = {
        section: f.section, name: f.name, price: Number(f.price), description: f.description, imageUrl: f.imageUrl.trim() || undefined,
        stock: f.stock.trim() === '' ? null : Number(f.stock), options: textToOptions(f.options, previous),
      };
      if (edit === 'new') await api(`/admin/shops/${shop.id}/products`, { method: 'POST', body });
      else await api(`/admin/shop-products/${(edit as Product).id}`, { method: 'PATCH', body });
      setEdit(null);
      products.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const toggle = async (p: Product) => {
    await api(`/admin/shop-products/${p.id}`, { method: 'PATCH', body: { available: !p.available } }).catch((e) => alert(e.message));
    products.reload();
  };
  const remove = async (p: Product) => {
    if (!confirm(`Supprimer « ${p.name} » du menu ?`)) return;
    await api(`/admin/shop-products/${p.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
    products.reload();
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="wide">
      {!readOnly && <div className="row" style={{ marginBottom: GAP }}><button className="primary" onClick={() => open('new')}>Ajouter un article</button></div>}
      {products.error && <p className="err">{products.error}</p>}
      <table>
        <thead><tr><th /><th>Rubrique</th><th>Article</th><th>Prix</th><th>Options</th><th>Stock</th><th>Disponible</th><th /></tr></thead>
        <tbody>{products.data?.map((p) => (
          <tr key={p.id}>
            <td>{safeUrl(p.imageUrl) && <img src={safeUrl(p.imageUrl)} alt="" width={THUMB} height={THUMB} style={{ objectFit: 'cover', borderRadius: THUMB_RADIUS }} />}</td>
            <td>{p.section}</td><td><b>{p.name}</b>{p.description && <div className="muted">{p.description}</div>}</td>
            <td>{money(p.price, currency)}</td>
            <td className="muted">{p.options.map((g) => `${g.name}${g.required ? '*' : ''} (${g.choices.length})`).join(' · ') || '—'}</td>
            <td>{p.stock ?? '—'}</td>
            <td>{readOnly && (p.available ? 'oui' : 'non')}{!readOnly && <button onClick={() => toggle(p)}>{p.available ? 'Oui' : 'Épuisé'}</button>}</td>
            <td>{!readOnly && <div className="row nowrap"><button onClick={() => open(p)}>Modifier</button><button className="danger" onClick={() => remove(p)}>Supprimer</button></div>}</td>
          </tr>
        ))}</tbody>
      </table>
      {products.data && !products.data.length && <p className="muted">Menu vide : le commerce n’apparaît dans la vitrine qu’avec au moins un article disponible.</p>}
      {edit && (
        <Modal title={edit === 'new' ? 'Nouvel article' : `Modifier « ${(edit as Product).name} »`} onClose={() => setEdit(null)}>
          <div className="grid2">
            <Field label="Rubrique (Plats, Boissons…)"><input value={f.section} onChange={set('section')} /></Field>
            <Field label="Nom"><input value={f.name} onChange={set('name')} /></Field>
            <Field label={`Prix (${currency})`}><input type="number" value={f.price} onChange={set('price')} /></Field>
            <Field label="Stock (vide = non suivi)"><input type="number" value={f.stock} onChange={set('stock')} /></Field>
            <Field label="Description"><input value={f.description} onChange={set('description')} /></Field>
            <Field label="Photo (lien https)"><input value={f.imageUrl} onChange={set('imageUrl')} /></Field>
          </div>
          <Field label="Options, une par ligne — « Taille* : Petit=0, Grand=500 » (* obligatoire), « +Suppléments : Viande=500 » (+ plusieurs choix)">
            <textarea rows={OPTION_ROWS} value={f.options} onChange={set('options')} />
          </Field>
          {err && <p className="err">{err}</p>}
          <div className="row"><button className="primary" onClick={save}>Enregistrer</button></div>
        </Modal>
      )}
    </div>
  );
}

/**
 * Restaurants et boutiques de la vitrine : l'équipe crée ou reprend les fiches issues des candidatures,
 * vérifie le menu puis active ; les commandes de toutes les enseignes sont suivies ici.
 */
export default function Shops() {
  const { tenantId, currency, user } = useApp();
  const readOnly = user?.role === 'support';
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const shops = useLoad(() => api<Shop[]>('/admin/shops', { query: { tenantId, kind: kind || undefined, status: status || undefined } }), [tenantId, kind, status]);
  const orders = useLoad(() => api<Order[]>('/admin/shop-orders', { query: { tenantId } }), [tenantId]);
  const [form, setForm] = useState<Shop | 'new' | null>(null);
  const [menu, setMenu] = useState<Shop | null>(null);

  const closeOrder = async (o: Order) => {
    const reason = prompt(`Clore la commande #${o.number} ? Motif (envoyé au client) :`, 'Commande bloquée, close par l’équipe');
    if (reason === null) return;
    if (!reason.trim()) { alert('Le motif est obligatoire.'); return; }
    await api(`/admin/shop-orders/${o.id}/cancel`, { method: 'POST', body: { reason: reason.trim() } }).catch((e) => alert(e.message));
    orders.reload();
  };

  const setShopStatus = async (s: Shop, next: string) => {
    if (next === 'active' && s.productsCount === 0 && !confirm('Ce commerce n’a aucun article : il restera invisible tant que son menu est vide. Activer quand même ?')) return;
    await api(`/admin/shops/${s.id}`, { method: 'PATCH', body: { status: next } }).catch((e) => alert(e.message));
    shops.reload();
  };

  return (
    <Page
      title="Restaurants et boutiques"
      sub="Vitrine de l’app passager. Le client commande, le commerce accepte avec un temps de préparation, la course part pour arriver quand c’est prêt ; la marchandise est encaissée par le livreur et créditée au commerce (frais du paiement à la livraison déduits)."
      actions={
        <div className="row">
          <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: SELECT_WIDTH }}><option value="">Tous les types</option><option value="restaurant">Restaurants</option><option value="boutique">Boutiques</option></select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: SELECT_WIDTH }}><option value="">Tous les statuts</option><option value="draft">Brouillons</option><option value="active">Actifs</option><option value="suspended">Suspendus</option></select>
          {!readOnly && <button className="primary" onClick={() => setForm('new')}>Nouveau commerce</button>}
        </div>
      }
    >
      {shops.error && <p className="err">{shops.error}</p>}
      <div className="card" style={{ marginBottom: GAP }}>
        <table>
          <thead><tr><th>Commerce</th><th>Type</th><th>Propriétaire</th><th>Menu</th><th>Préparation</th><th>Commandes</th><th>Statut</th><th /></tr></thead>
          <tbody>{shops.data?.map((s) => (
            <tr key={s.id}>
              <td><b>{s.name}</b><div className="muted">{s.category}{s.address ? ` · ${s.address}` : ''}</div></td>
              <td>{KIND_LABEL[s.kind]}</td>
              <td>{s.ownerName || '—'}<div className="muted">{s.ownerPhone}</div></td>
              <td><button onClick={() => setMenu(s)}>{s.productsCount} article(s)</button></td>
              <td>{s.prepMinutes} min</td>
              <td>{s.ordersCount}</td>
              <td><Status s={s.status} /></td>
              <td>{!readOnly && <div className="row nowrap">
                <button onClick={() => setForm(s)}>Modifier</button>
                {s.status !== 'active' && <button className="primary" onClick={() => setShopStatus(s, 'active')}>Activer</button>}
                {s.status === 'active' && <button className="danger" onClick={() => setShopStatus(s, 'suspended')}>Suspendre</button>}
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
        {shops.data && !shops.data.length && <p className="muted">Aucun commerce. Les candidatures « Restaurant » et « Boutique » acceptées arrivent ici en brouillon.</p>}
      </div>
      <div className="card">
        <h2>Dernières commandes</h2>
        <table>
          <thead><tr><th>Date</th><th>N°</th><th>Commerce</th><th>Articles</th><th>Marchandise</th><th>Course estimée</th><th>Étape</th><th /></tr></thead>
          <tbody>{orders.data?.map((o) => (
            <tr key={o.id}>
              <td>{dt(o.createdAt)}</td><td>#{o.number}</td><td>{o.shopName}</td>
              <td className="muted">{o.items.map((i) => `${i.quantity} × ${i.name}${i.options.length ? ` (${i.options.join(', ')})` : ''}`).join(' ; ')}</td>
              <td>{money(o.goodsAmount, currency)}</td><td>{money(o.deliveryEstimate, currency)}</td>
              <td>{STAGE_LABEL[o.stage] ?? o.stage}{o.reason && <div className="muted">{o.reason}</div>}</td>
              <td>
                {o.rideId && <a href={`#/rides/${o.rideId}`}>Course</a>}
                {!readOnly && CLOSABLE.includes(o.status) && <button className="danger" onClick={() => closeOrder(o)}>Clore</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
        {orders.data && !orders.data.length && <p className="muted">Aucune commande pour le moment.</p>}
      </div>
      {form && <Modal title={form === 'new' ? 'Nouveau commerce' : `Modifier « ${form.name} »`} onClose={() => setForm(null)}><ShopForm shop={form === 'new' ? null : form} onDone={() => { setForm(null); shops.reload(); }} /></Modal>}
      {menu && <Modal title={`Menu de « ${menu.name} »`} onClose={() => { setMenu(null); shops.reload(); }}><MenuEditor shop={menu} readOnly={readOnly} /></Modal>}
    </Page>
  );
}
