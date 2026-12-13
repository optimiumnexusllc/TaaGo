import { Payment } from '../../../database/entities';

export interface InitiateResult {
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  providerRef?: string;
  /** URL de paiement à ouvrir dans l'app (page hébergée par l'opérateur) */
  checkoutUrl?: string;
  /** Instructions à afficher (ex. composer un code USSD) */
  instructions?: string;
  raw?: Record<string, unknown>;
}

export interface StatusResult {
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled';
  providerRef?: string;
  reason?: string;
  raw?: Record<string, unknown>;
}

export interface PaymentContext {
  payment: Payment;
  description: string;
  customer: { phone?: string; firstName?: string; lastName?: string; email?: string };
  countryCode: string;
  notifyUrl: string;
  returnUrl: string;
}

export interface WebhookMatch {
  reference?: string;
  providerRef?: string;
  secret?: string;
  status?: 'succeeded' | 'failed';
  /** montant et devise annoncés par le webhook (fournisseurs sans API de statut) */
  amount?: number;
  currency?: string;
}

export interface HostedContext {
  appName: string;
  primaryColor: string;
  methodLabel: string;
  returnUrl: string;
  notifyUrl: string;
  declareUrl: string;
  mode: 'test' | 'live';
}

/** Échappement HTML des valeurs insérées dans les pages hébergées */
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Test de connexion : appel authentifié léger ; 401/403 = identifiants refusés */
export async function probe(url: string, init: RequestInit, okMessage: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
    if (res.status === 401 || res.status === 403) return { ok: false, message: `Identifiants refusés (HTTP ${res.status})` };
    if (res.status >= 500) return { ok: false, message: `Le fournisseur répond en erreur (HTTP ${res.status})` };
    return { ok: true, message: okMessage };
  } catch (e) {
    return { ok: false, message: `Fournisseur injoignable : ${(e as Error).message}` };
  }
}

/** Contrat commun à tous les moyens de paiement */
export interface PaymentProvider {
  readonly name: string;
  initiate(ctx: PaymentContext): Promise<InitiateResult>;
  checkStatus(payment: Payment): Promise<StatusResult>;
  /**
   * Valide un webhook et identifie le paiement concerné : par notre référence, ou à défaut par
   * la référence du fournisseur. `secret` : valeur à comparer avec celle mémorisée à la création
   * du paiement (raw.notif_token). `status` : statut transmis par un webhook signé, utilisé
   * seulement par les fournisseurs sans API de statut (trustsSignedWebhook).
   */
  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, body: any): Promise<WebhookMatch | null>;
  /** Vérifie les identifiants auprès du fournisseur (bouton « Tester la connexion ») */
  testConnection?(): Promise<{ ok: boolean; message: string }>;
  /** Page de paiement servie par notre API (code marchand, script d'un agrégateur) */
  hostedPage?(payment: Payment, ctx: HostedContext): string;
  /** Paiement confirmé par une personne de l'équipe (code marchand) */
  readonly manual?: boolean;
  /** Pas d'API de statut : le statut d'un webhook signé fait foi */
  readonly trustsSignedWebhook?: boolean;
  /** Envoi d'argent vers un portefeuille mobile (retraits chauffeurs). Optionnel. */
  payout?(p: { reference: string; amount: number; currency: string; phone: string; countryCode: string }): Promise<StatusResult>;
  /** Statut d'un envoi resté « en cours » (rapprochement automatique). Optionnel. */
  payoutStatus?(p: { reference: string; providerRef?: string | null; currency: string; countryCode: string }): Promise<StatusResult>;
  /** Les identifiants nécessaires à l'envoi d'argent sont-ils configurés ? */
  canPayout?(): boolean;
}
