/**
 * Catalogue des moyens de paiement et des fournisseurs, par pays.
 *
 * Un MOYEN est ce que le client choisit (Orange Money, Moov Money, Wave…).
 * Un FOURNISSEUR est le canal technique qui le traite : l'opérateur en direct
 * (Orange Money Web Pay, Wave Checkout, Airtel Money), un agrégateur (CinetPay,
 * Moneroo, FedaPay, PayDunya, iPayMoney) ou le paiement par code marchand
 * (le client paie par USSD puis saisit la référence reçue, l'équipe valide).
 *
 * La couverture indiquée est celle publiée par chaque fournisseur ; elle dépend
 * aussi de votre contrat marchand : le bouton « Tester la connexion » et un
 * premier paiement en mode test restent la vérification qui fait foi.
 */
export type ProviderKind = 'operator' | 'aggregator' | 'manual' | 'internal';

export interface ProviderField {
  key: string;
  label: string;
  /** Valeur secrète : chiffrée en base, jamais renvoyée au back-office */
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** Réglage avancé (replié par défaut dans le back-office) */
  advanced?: boolean;
}

export interface ProviderDef {
  id: string;
  name: string;
  kind: ProviderKind;
  /** Moyens couverts, par pays (codes ISO à 2 lettres) */
  coverage: Record<string, string[]>;
  fields: ProviderField[];
  capabilities: { collect: boolean; payout: boolean; statusCheck: boolean; webhook: boolean };
  docsUrl?: string;
  /** Points à connaître, affichés dans le back-office */
  notes: string;
}

/** Moyens proposés par défaut dans chaque pays, dans l'ordre d'affichage conseillé */
export const COUNTRY_METHODS: Record<string, { method: string; label: string }[]> = {
  ML: [
    { method: 'orange_money', label: 'Orange Money' },
    { method: 'moov_money', label: 'Moov Money' },
    { method: 'wave', label: 'Wave' },
    { method: 'sama_money', label: 'Sama Money' },
    { method: 'coris_money', label: 'Coris Money' },
    { method: 'wizall', label: 'Wizall Money' },
    { method: 'card', label: 'Carte bancaire' },
    { method: 'cash', label: 'Espèces' },
  ],
  NE: [
    { method: 'airtel_money', label: 'Airtel Money' },
    { method: 'moov_money', label: 'Moov Money (Flooz)' },
    { method: 'zamani_cash', label: 'Zamani Cash' },
    { method: 'wave', label: 'Wave' },
    { method: 'card', label: 'Carte bancaire' },
    { method: 'cash', label: 'Espèces' },
  ],
};

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Espèces',
  orange_money: 'Orange Money',
  moov_money: 'Moov Money',
  wave: 'Wave',
  sama_money: 'Sama Money',
  coris_money: 'Coris Money',
  wizall: 'Wizall Money',
  airtel_money: 'Airtel Money',
  zamani_cash: 'Zamani Cash',
  mtn_momo: 'MTN MoMo',
  mpesa: 'M-Pesa',
  card: 'Carte bancaire',
  wallet: 'Portefeuille',
};

const BASE_URL: ProviderField = { key: 'baseUrl', label: "URL de l'API", advanced: true, help: 'Laissez vide pour utiliser celle du mode choisi (test ou production).' };

export const PROVIDERS: ProviderDef[] = [
  // ------------------------------------------------------------------ opérateurs en direct
  {
    id: 'orange_money',
    name: 'Orange Money Web Pay',
    kind: 'operator',
    coverage: { ML: ['orange_money'], SN: ['orange_money'], CI: ['orange_money'], BF: ['orange_money'], GN: ['orange_money'] },
    fields: [
      { key: 'clientId', label: 'Client ID', required: true, help: 'Portail développeur Orange (developer.orange.com), application « Orange Money Webpay ».' },
      { key: 'clientSecret', label: 'Client secret', secret: true, required: true },
      { key: 'merchantKey', label: 'Clé marchand (merchant key)', secret: true, required: true, help: 'Fournie par Orange Money à l’ouverture du compte marchand.' },
      { key: 'testCurrency', label: 'Devise du bac à sable', advanced: true, placeholder: 'OUV', help: 'Le bac à sable Orange utilise une devise fictive (OUV).' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: false, statusCheck: true, webhook: true },
    docsUrl: 'https://developer.orange.com/apis/om-webpay',
    notes: 'Contrat direct avec Orange : frais les plus bas sur Orange Money. Le client valide sur la page Orange (code OTP ou #144#).',
  },
  {
    id: 'wave',
    name: 'Wave Checkout',
    kind: 'operator',
    coverage: { ML: ['wave'], NE: ['wave'], SN: ['wave'], CI: ['wave'], BF: ['wave'] },
    fields: [
      { key: 'apiKey', label: 'Clé API', secret: true, required: true, help: 'Wave Business > Développeurs. Activez les droits « checkout » et, pour les envois, « payout ».' },
      { key: 'webhookSecret', label: 'Secret des webhooks', secret: true, required: true, help: 'Affiché à la création du webhook dans Wave Business.' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: true, statusCheck: true, webhook: true },
    docsUrl: 'https://docs.wave.com/checkout',
    notes: 'Le client paie dans son application Wave. Envois automatiques (reversements, retraits) avec la même clé. Au Niger, Wave se déploie : vérifiez l’ouverture de votre compte marchand.',
  },
  {
    id: 'airtel_money',
    name: 'Airtel Money (Open API)',
    kind: 'operator',
    coverage: { NE: ['airtel_money'], TD: ['airtel_money'], CG: ['airtel_money'], GA: ['airtel_money'] },
    fields: [
      { key: 'clientId', label: 'Client ID', required: true, help: 'Portail développeur Airtel Africa (developers.airtel.africa).' },
      { key: 'clientSecret', label: 'Client secret', secret: true, required: true },
      { key: 'disbursementPin', label: 'Code secret des envois', secret: true, help: 'Uniquement pour les envois automatiques (retraits, reversements).' },
      { key: 'pinPublicKey', label: 'Clé publique RSA d’Airtel', secret: true, advanced: true, help: 'Sert à chiffrer le code secret des envois.' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: true, statusCheck: true, webhook: true },
    docsUrl: 'https://developers.airtel.africa',
    notes: 'Le client reçoit une demande de validation sur son téléphone (code secret Airtel Money), sans quitter l’application.',
  },
  // ------------------------------------------------------------------ agrégateurs
  {
    id: 'cinetpay',
    name: 'CinetPay',
    kind: 'aggregator',
    coverage: {
      ML: ['orange_money', 'moov_money', 'wave', 'card'],
      CI: ['orange_money', 'mtn_momo', 'moov_money', 'wave', 'card'],
      SN: ['orange_money', 'wave', 'card'],
      BF: ['orange_money', 'moov_money', 'card'],
    },
    fields: [
      { key: 'apiKey', label: 'Clé API (apikey)', secret: true, required: true },
      { key: 'siteId', label: 'Site ID', required: true },
      { key: 'secretKey', label: 'Clé secrète (signature des notifications)', secret: true },
      { key: 'transferPassword', label: 'Mot de passe de l’API Transfert', secret: true, help: 'Pour les envois automatiques vers Orange Money et Moov Money.' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: true, statusCheck: true, webhook: true },
    docsUrl: 'https://docs.cinetpay.com',
    notes: 'Un seul contrat pour Orange Money, Moov Money, Wave et la carte au Mali. Pas de couverture annoncée au Niger.',
  },
  {
    id: 'moneroo',
    name: 'Moneroo',
    kind: 'aggregator',
    coverage: {
      ML: ['orange_money', 'moov_money', 'card'],
      NE: ['airtel_money', 'card'],
      CI: ['orange_money', 'mtn_momo', 'moov_money', 'wave', 'card'],
      SN: ['orange_money', 'wave', 'card'],
    },
    fields: [
      { key: 'secretKey', label: 'Clé secrète API', secret: true, required: true, help: 'Tableau de bord Moneroo > Développeurs. Une clé de test active le bac à sable.' },
      { key: 'webhookSecret', label: 'Secret de signature des webhooks', secret: true, required: true },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: false, statusCheck: true, webhook: true },
    docsUrl: 'https://docs.moneroo.io',
    notes: 'Orange Money et Moov Money au Mali, Airtel Money au Niger, carte bancaire dans les deux pays. Le client est dirigé vers le bon opérateur sans choisir à nouveau.',
  },
  {
    id: 'fedapay',
    name: 'FedaPay',
    kind: 'aggregator',
    coverage: { ML: ['orange_money', 'card'], NE: ['airtel_money', 'card'], CI: ['orange_money', 'mtn_momo', 'moov_money', 'wave', 'card'], SN: ['orange_money', 'wave', 'card'] },
    fields: [
      { key: 'secretKey', label: 'Clé secrète (sk_…)', secret: true, required: true, help: 'Tableau de bord FedaPay > Paramètres > API. sk_sandbox_… en test, sk_live_… en production.' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: false, statusCheck: true, webhook: true },
    docsUrl: 'https://docs.fedapay.com',
    notes: 'Bureau au Niger, Airtel Money et carte. Les notifications sont revérifiées auprès de FedaPay avant tout crédit.',
  },
  {
    id: 'paydunya',
    name: 'PayDunya',
    kind: 'aggregator',
    coverage: { ML: ['orange_money', 'moov_money', 'wave', 'card'], SN: ['orange_money', 'wave', 'card'], CI: ['orange_money', 'mtn_momo', 'moov_money', 'wave', 'card'], BF: ['orange_money', 'moov_money', 'card'] },
    fields: [
      { key: 'masterKey', label: 'Clé principale (master key)', secret: true, required: true },
      { key: 'privateKey', label: 'Clé privée', secret: true, required: true },
      { key: 'token', label: 'Jeton (token)', secret: true, required: true },
      { key: 'storeName', label: 'Nom affiché sur la page de paiement', placeholder: 'Taago' },
      BASE_URL,
    ],
    capabilities: { collect: true, payout: false, statusCheck: true, webhook: true },
    docsUrl: 'https://developers.paydunya.com',
    notes: 'Orange Money, Moov Money, Wave et carte au Mali sur une seule page de paiement.',
  },
  {
    id: 'ipaymoney',
    name: 'iPayMoney',
    kind: 'aggregator',
    coverage: { NE: ['airtel_money', 'moov_money', 'zamani_cash', 'card'] },
    fields: [
      { key: 'publicKey', label: 'Clé publique (pk_…)', required: true, help: 'Compte iPayMoney > Développeurs.' },
      { key: 'secretKey', label: 'Clé secrète (sk_…)', secret: true, required: true, help: 'À saisir aussi comme « Secret Hash » du webhook dans iPayMoney.' },
      { key: 'scriptUrl', label: 'Script de paiement', advanced: true, placeholder: 'https://i-pay.money/checkout.js' },
    ],
    capabilities: { collect: true, payout: false, statusCheck: false, webhook: true },
    docsUrl: 'https://ipaymoney.gitbook.io/ipaymoney',
    notes: 'Agrégateur nigérien agréé : Airtel Money, Moov Money (Flooz), Zamani Cash et carte. Pas d’API de statut publiée : la confirmation arrive par webhook, signé par votre clé secrète. Un succès n’est crédité automatiquement que si le webhook annonce le montant complet ; sinon le paiement passe dans « À vérifier ».',
  },
  // ------------------------------------------------------------------ sans API
  {
    id: 'merchant_code',
    name: 'Code marchand (USSD) avec validation',
    kind: 'manual',
    coverage: {
      ML: ['orange_money', 'moov_money', 'wave', 'sama_money', 'coris_money', 'wizall'],
      NE: ['airtel_money', 'moov_money', 'zamani_cash', 'wave'],
    },
    fields: [
      { key: 'orange_money', label: 'Numéro ou code marchand Orange Money' },
      { key: 'moov_money', label: 'Numéro ou code marchand Moov Money' },
      { key: 'wave', label: 'Numéro marchand Wave' },
      { key: 'sama_money', label: 'Numéro marchand Sama Money' },
      { key: 'coris_money', label: 'Numéro marchand Coris Money' },
      { key: 'wizall', label: 'Numéro marchand Wizall Money' },
      { key: 'airtel_money', label: 'Numéro marchand Airtel Money' },
      { key: 'zamani_cash', label: 'Numéro marchand Zamani Cash' },
      { key: 'instructions', label: 'Consignes au client', placeholder: 'Ex. : composez *555#, choisissez « Paiement marchand »…', help: 'Affichées sur la page de paiement, sous le numéro marchand.' },
    ],
    capabilities: { collect: true, payout: false, statusCheck: false, webhook: false },
    notes: 'Pour un opérateur sans API ou en attendant le contrat : le client paie le numéro marchand par USSD puis saisit la référence du SMS de confirmation. Votre équipe valide dans « Moyens de paiement > À vérifier ».',
  },
];

export const INTERNAL_PROVIDERS = ['cash', 'mock', 'cinetpay_transfer'];

export function providerDef(id: string) {
  return PROVIDERS.find((p) => p.id === id);
}

/** Fournisseurs qui proposent ce moyen dans ce pays */
export function providersFor(country: string, method: string) {
  return PROVIDERS.filter((p) => p.coverage[country]?.includes(method));
}

/**
 * Domaines autorisés pour l'URL d'API d'une connexion : une URL libre permettrait d'envoyer
 * les vérifications de statut vers un faux serveur qui répondrait « payé ».
 */
export const ALLOWED_API_HOSTS: Record<string, string[]> = {
  orange_money: ['api.orange.com'],
  wave: ['api.wave.com'],
  airtel_money: ['openapi.airtel.africa', 'openapiuat.airtel.africa'],
  cinetpay: ['api-checkout.cinetpay.com', 'client.cinetpay.com'],
  moneroo: ['api.moneroo.io'],
  fedapay: ['api.fedapay.com', 'sandbox-api.fedapay.com'],
  paydunya: ['app.paydunya.com'],
  ipaymoney: ['i-pay.money'],
};

export function apiUrlAllowed(provider: string, url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (ALLOWED_API_HOSTS[provider] ?? []).includes(u.hostname);
  } catch {
    return false;
  }
}

/** URL par défaut selon le mode (test ou production) */
export function defaultBaseUrl(provider: string, mode: 'test' | 'live', country: string): string | undefined {
  const cc = country.toLowerCase();
  switch (provider) {
    case 'orange_money':
      return mode === 'test' ? 'https://api.orange.com/orange-money-webpay/dev/v1' : `https://api.orange.com/orange-money-webpay/${cc}/v1`;
    case 'wave':
      return 'https://api.wave.com/v1';
    case 'airtel_money':
      return mode === 'test' ? 'https://openapiuat.airtel.africa' : 'https://openapi.airtel.africa';
    case 'cinetpay':
      return 'https://api-checkout.cinetpay.com/v2';
    case 'moneroo':
      return 'https://api.moneroo.io/v1';
    case 'fedapay':
      return mode === 'test' ? 'https://sandbox-api.fedapay.com/v1' : 'https://api.fedapay.com/v1';
    case 'paydunya':
      return mode === 'test' ? 'https://app.paydunya.com/sandbox-api/v1' : 'https://app.paydunya.com/api/v1';
  }
  return undefined;
}
