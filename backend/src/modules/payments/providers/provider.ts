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

/** Contrat commun à tous les moyens de paiement */
export interface PaymentProvider {
  readonly name: string;
  initiate(ctx: PaymentContext): Promise<InitiateResult>;
  checkStatus(payment: Payment): Promise<StatusResult>;
  /** Valide un webhook et retourne notre référence de paiement concernée */
  /** `secret` : valeur à comparer avec celle mémorisée à la création du paiement (raw.notif_token) */
  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, body: any): Promise<{ reference: string; secret?: string } | null>;
  /** Envoi d'argent vers un portefeuille mobile (retraits chauffeurs). Optionnel. */
  payout?(p: { reference: string; amount: number; currency: string; phone: string; countryCode: string }): Promise<StatusResult>;
  /** Statut d'un envoi resté « en cours » (rapprochement automatique). Optionnel. */
  payoutStatus?(p: { reference: string; providerRef?: string | null; currency: string; countryCode: string }): Promise<StatusResult>;
  /** Les identifiants nécessaires à l'envoi d'argent sont-ils configurés ? */
  canPayout?(): boolean;
}
