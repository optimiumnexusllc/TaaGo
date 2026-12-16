import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, Modal, PAY_LABEL, Page } from '../components/ui';
import { useApp } from '../store';


function Preview({ b }: { b: any }) {
  return (
    <div className="phone">
      <div className="screen">
        <div className="hdr" style={{ background: `linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor})` }}>
          {b.logoUrl ? <img src={b.logoUrl} alt="" style={{ height: 26 }} /> : b.appName || 'Votre marque'}
        </div>
        <div className="body">
          <div className="sheet">
            <b>Où allez-vous ?</b>
            <div style={{ background: '#f1f5f9', borderRadius: 10, padding: 9, color: '#94a3b8' }}>Destination</div>
            <div className="cta" style={{ background: b.primaryColor, color: '#fff' }}>Commander</div>
            <div className="cta" style={{ background: `${b.secondaryColor}33`, color: '#0b1220' }}>Moto · 1 150 FCFA</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Brands() {
  const { tenants, tenantId, reloadTenants, isSuper, setTenantId } = useApp();
  const [t, setT] = useState<any>(null);
  const [creating, setCreating] = useState<any>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    api('/admin/tenants').then((list: any[]) => setT(list.find((x) => x.id === tenantId) ?? null));
  }, [tenantId, tenants]);
  if (!t) return <p className="muted">Chargement…</p>;

  const b = t.branding;
  const setB = (k: string, v: string) => setT({ ...t, branding: { ...b, [k]: v } });
  const save = async () => {
    setMsg('');
    try {
      // les moyens de paiement se règlent dans leur écran : ne pas écraser une modification faite là-bas
      const { id, slug, createdAt, updatedAt, paymentProviders, ...body } = t;
      await api(`/admin/tenants/${id}`, { method: 'PATCH', body });
      await reloadTenants();
      setMsg('Enregistré ✓ Les apps de cette marque se mettront à jour à leur prochain démarrage.');
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  return (
    <Page
      title="Marques (white label)"
      sub={`Identifiant de marque : ${t.slug} — à renseigner dans la compilation des apps (TENANT_SLUG)`}
      actions={<>{isSuper && <button onClick={() => setCreating({ slug: '', name: '', countryCode: '', currency: 'XOF', phonePrefix: '+', timezone: 'Africa/Abidjan', appName: '', primaryColor: '#0E7C66', secondaryColor: '#F5B700' })}>+ Nouvelle marque</button>}<button className="primary" onClick={save}>Enregistrer</button></>}
    >
      {msg && <p className={msg.includes('✓') ? 'muted' : 'err'}>{msg}</p>}
      <div className="grid" style={{ gridTemplateColumns: '1fr 260px' }}>
        <div className="grid">
          <div className="card">
            <h2>Identité visuelle</h2>
            <div className="form">
              <Field label="Nom de l’application"><input value={b.appName} onChange={(e) => setB('appName', e.target.value)} /></Field>
              <Field label="Couleur principale"><input type="color" value={b.primaryColor} onChange={(e) => setB('primaryColor', e.target.value)} /></Field>
              <Field label="Couleur secondaire"><input type="color" value={b.secondaryColor} onChange={(e) => setB('secondaryColor', e.target.value)} /></Field>
              <Field label="URL du logo"><input value={b.logoUrl ?? ''} onChange={(e) => setB('logoUrl', e.target.value)} /></Field>
              <Field label="Raison sociale"><input value={b.legalName ?? ''} onChange={(e) => setB('legalName', e.target.value)} /></Field>
              <Field label="Site web"><input value={b.website ?? ''} onChange={(e) => setB('website', e.target.value)} /></Field>
              <Field label="CGU (URL)"><input value={b.termsUrl ?? ''} onChange={(e) => setB('termsUrl', e.target.value)} /></Field>
              <Field label="Confidentialité (URL)"><input value={b.privacyUrl ?? ''} onChange={(e) => setB('privacyUrl', e.target.value)} /></Field>
              <Field label="Télécharger l’app chauffeur (URL https, ouverte par « Travaillez comme chauffeur »)"><input value={b.driverAppUrl ?? ''} onChange={(e) => setB('driverAppUrl', e.target.value)} placeholder="https://play.google.com/store/apps/details?id=…" /></Field>
              <Field label="Télécharger l’app client (URL https, envoyée dans les invitations des prospects)"><input value={b.passengerAppUrl ?? ''} onChange={(e) => setB('passengerAppUrl', e.target.value)} placeholder="https://play.google.com/store/apps/details?id=…" /></Field>
            </div>
          </div>
          <div className="card">
            <h2>Pays & support</h2>
            <div className="form">
              <Field label="Nom interne"><input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field>
              <Field label="Pays (ISO)"><input value={t.countryCode} maxLength={2} onChange={(e) => setT({ ...t, countryCode: e.target.value.toUpperCase() })} /></Field>
              <Field label="Devise"><input value={t.currency} maxLength={3} onChange={(e) => setT({ ...t, currency: e.target.value.toUpperCase() })} /></Field>
              <Field label="Indicatif"><input value={t.phonePrefix} onChange={(e) => setT({ ...t, phonePrefix: e.target.value })} /></Field>
              <Field label="Fuseau horaire"><input value={t.timezone} onChange={(e) => setT({ ...t, timezone: e.target.value })} /></Field>
              <Field label="Langues (fr,bm,en…)"><input value={t.locales.join(',')} onChange={(e) => setT({ ...t, locales: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
              <Field label="Téléphone support"><input value={t.supportPhone ?? ''} onChange={(e) => setT({ ...t, supportPhone: e.target.value })} /></Field>
              <Field label="WhatsApp support"><input value={t.supportWhatsapp ?? ''} onChange={(e) => setT({ ...t, supportWhatsapp: e.target.value })} /></Field>
              <Field label="Raison sociale (affichée aux usagers)"><input value={t.legalName ?? ''} onChange={(e) => setT({ ...t, legalName: e.target.value })} /></Field>
              <Field label="N° d’autorisation d’exploiter"><input value={t.operatorLicenseRef ?? ''} onChange={(e) => setT({ ...t, operatorLicenseRef: e.target.value })} placeholder="Délivré par le ministère des Transports" /></Field>
            </div>
          </div>
          <div className="card">
            <h2>Fonctionnalités</h2>
            <div className="form">
              {([
                ['negotiation', 'Prix proposé par le passager (offres des chauffeurs)'],
                ['delivery', 'Envoi de colis'],
                ['moving', 'Déménagement (camionnettes, camions, déménageurs)'],
                ['freight', 'Fret (camions porteurs, semi-remorques)'],
                ['cashOnDelivery', 'Paiement à la livraison (le livreur encaisse pour le commerçant)'],
                ['saleLinks', 'Liens de vente WhatsApp et avances aux commerçants'],
                ['ussd', 'Commande sans smartphone (USSD, SMS)'],
                ['relayPoints', 'Points relais de quartier'],
                ['catalog', 'Catalogue du quotidien (gaz, eau)'],
                ['restaurants', 'Restauration : menus, commandes acceptées par le restaurant, livraison à la fin de la préparation'],
                ['shops', 'Vitrine des boutiques de quartier dans l’app passager'],
                ['school', 'Transport scolaire par abonnement'],
                ['seasonal', 'Offres de saison et convois'],
                ['lines', 'Lignes à places : cars, sotrama, taxi collectif, colis par car'],
                ['freightExchange', 'Bourse de fret longue distance et suivi hors réseau'],
                ['driverFinance', 'Tontine, location-vente, partage des bénéfices'],
                ['rewards', 'Récompenses en crédit téléphonique et data'],
                ['scheduled', 'Réservation à l’avance'],
                ['multiStop', 'Arrêts intermédiaires'],
                ['driverSubscriptions', 'Forfaits chauffeur sans commission'],
                ['tips', 'Pourboires'],
                ['chat', 'Messagerie passager ↔ chauffeur'],
                ['maskedCalls', 'Appels masqués (numéros jamais révélés)'],
                ['driverSelfie', 'Selfie de contrôle du chauffeur avant de passer en ligne'],
                ['licenseCheck', 'Permis vérifié auprès de l’autorité avant validation'],
                ['riderSelfie', 'Selfie du passager avant sa 1re course (ajoute une étape)'],
                ['chainOrders', 'Commandes en chaîne (course suivante proposée au chauffeur qui termine tout près)'],
                ['paidWaiting', 'Attente payante au départ après les minutes gratuites de la catégorie'],
              ] as const).map(([k, label]) => (
                <label key={k} className="row" style={{ display: 'flex', fontWeight: 500, color: 'var(--ink)' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={t.features?.[k] ?? false} onChange={(e) => setT({ ...t, features: { ...t.features, [k]: e.target.checked } })} />
                  {label}
                </label>
              ))}
              <Field label="Validité d’un selfie chauffeur (heures)"><input type="number" min={1} max={168} value={t.selfieValidityHours ?? 12} onChange={(e) => setT({ ...t, selfieValidityHours: Number(e.target.value) })} /></Field>
              <Field label="Prix proposé minimum (% du prix recommandé)"><input type="number" value={t.negotiationMinPct} onChange={(e) => setT({ ...t, negotiationMinPct: Number(e.target.value) })} /></Field>
              <Field label="Supplément carburant (%, 0 à 30, affiché à part dans le devis)"><input type="number" min={0} max={30} value={t.fuelSurchargePct ?? 0} onChange={(e) => setT({ ...t, fuelSurchargePct: Number(e.target.value) })} /></Field>
            </div>
          </div>
          <div className="card">
            <h2>Modèle économique</h2>
            <div className="form">
              <Field label="Commission plateforme (%)"><input type="number" step="0.5" disabled={!isSuper} value={t.commissionBps / 100} onChange={(e) => setT({ ...t, commissionBps: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Frais paiement à la livraison (%)"><input type="number" step="0.5" disabled={!isSuper} value={(t.codFeeBps ?? 100) / 100} onChange={(e) => setT({ ...t, codFeeBps: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Avance commerçant : frais (%)"><input type="number" step="0.5" disabled={!isSuper} value={(t.advanceFeeBps ?? 200) / 100} onChange={(e) => setT({ ...t, advanceFeeBps: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Commission fret longue distance (%)"><input type="number" step="0.5" disabled={!isSuper} value={(t.freightCommissionBps ?? 500) / 100} onChange={(e) => setT({ ...t, freightCommissionBps: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Commission sur les places (%)"><input type="number" step="0.5" disabled={!isSuper} value={(t.seatCommissionBps ?? 1000) / 100} onChange={(e) => setT({ ...t, seatCommissionBps: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Points de fidélité pour 1 000 dépensés"><input type="number" value={t.loyaltyPointsPer1000 ?? 10} onChange={(e) => setT({ ...t, loyaltyPointsPer1000: Math.max(0, Math.round(Number(e.target.value))) })} /></Field>
              <Field label="Code USSD affiché aux clients"><input value={t.ussdCode ?? ''} placeholder="*123*45#" onChange={(e) => setT({ ...t, ussdCode: e.target.value })} /></Field>
              <Field label="Frais minimum par colis"><input type="number" step="50" disabled={!isSuper} value={t.codFeeMin ?? 100} onChange={(e) => setT({ ...t, codFeeMin: Math.max(0, Math.round(Number(e.target.value))) })} /></Field>
              <Field label={`Solde chauffeur minimum (${t.currency})`}><input type="number" value={t.driverMinBalance} onChange={(e) => setT({ ...t, driverMinBalance: Math.round(Number(e.target.value)) })} /></Field>
              {isSuper && <Field label="Marque active"><select value={String(t.active)} onChange={(e) => setT({ ...t, active: e.target.value === 'true' })}><option value="true">Oui</option><option value="false">Non</option></select></Field>}
            </div>
            <p className="muted">En dessous du solde minimum (dette de commissions sur les courses en espèces), le chauffeur ne peut plus se mettre en ligne avant d’avoir rechargé.</p>
          </div>
          <div className="card">
            <h2>Moyens de paiement</h2>
            <p className="muted">
              {t.paymentProviders.filter((p: any) => p.enabled).map((p: any) => p.label ?? PAY_LABEL[p.method] ?? p.method).join(' · ') || 'Aucun moyen actif'}
            </p>
            <p className="muted">Fournisseurs, secours, montants, connexions aux opérateurs et agrégateurs : écran dédié.</p>
            <a href="#/payment-settings"><button type="button">Ouvrir « Moyens de paiement »</button></a>
          </div>
        </div>
        <div style={{ position: 'sticky', top: 20, alignSelf: 'start' }}>
          <p className="muted">Aperçu de l’app passager</p>
          <Preview b={b} />
        </div>
      </div>

      {creating && (
        <Modal title="Nouvelle marque" onClose={() => setCreating(null)}>
          <div className="form">
            {(['slug', 'name', 'appName', 'countryCode', 'currency', 'phonePrefix', 'timezone'] as const).map((k) => (
              <Field key={k} label={k}><input value={creating[k]} onChange={(e) => setCreating({ ...creating, [k]: e.target.value })} /></Field>
            ))}
            <Field label="Couleur principale"><input type="color" value={creating.primaryColor} onChange={(e) => setCreating({ ...creating, primaryColor: e.target.value })} /></Field>
            <Field label="Couleur secondaire"><input type="color" value={creating.secondaryColor} onChange={(e) => setCreating({ ...creating, secondaryColor: e.target.value })} /></Field>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="primary" onClick={async () => {
              try {
                const c = creating;
                const created = await api('/admin/tenants', { method: 'POST', body: {
                  slug: c.slug.toLowerCase(), name: c.name, countryCode: c.countryCode.toUpperCase(), currency: c.currency.toUpperCase(),
                  phonePrefix: c.phonePrefix, timezone: c.timezone,
                  branding: { appName: c.appName, primaryColor: c.primaryColor, secondaryColor: c.secondaryColor },
                  paymentProviders: [{ method: 'cash', provider: 'cash', enabled: true, label: 'Espèces' }],
                } });
                await reloadTenants();
                setTenantId(created.id);
                setCreating(null);
              } catch (e: any) { alert(e.message); }
            }}>Créer</button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
