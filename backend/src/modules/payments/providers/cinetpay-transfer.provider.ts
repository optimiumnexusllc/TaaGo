import { nationalLength } from '../../../common/util';
import { InitiateResult, PaymentProvider, StatusResult } from './provider';

/**
 * Envoi d'argent vers un compte mobile money via l'API Transfert de CinetPay
 * (Orange Money, Moov Money, Wave… selon le pays). Sert aux reversements commerçants
 * et aux retraits chauffeurs quand le moyen de paiement n'a pas d'API d'envoi directe.
 * Flux : jeton (/auth/login) → contact (/transfer/contact) → envoi (/transfer/money/send/contact)
 * → contrôle (/transfer/check/money). Statuts CinetPay : NEW / REC = en cours, VAL = réussi, REJ = refusé.
 * À vérifier avec votre compte : certains comptes exigent une validation par e-mail des transferts,
 * à désactiver auprès de CinetPay pour un envoi entièrement automatique.
 */
export class CinetPayTransferProvider implements PaymentProvider {
  readonly name = 'cinetpay_transfer';
  private token?: { v: string; exp: number };
  constructor(private readonly c: { apiKey?: string; password?: string; baseUrl: string; notifyUrl: string }) {}

  canPayout() {
    return !!(this.c.apiKey && this.c.password);
  }

  // l'API Transfert ne sert pas à encaisser
  async initiate(): Promise<InitiateResult> {
    return { status: 'failed' };
  }
  async checkStatus(): Promise<StatusResult> {
    return { status: 'failed' };
  }
  // les notifications de transfert sont ignorées : le rapprochement interroge CinetPay directement
  async parseWebhook() {
    return null;
  }

  private async auth() {
    if (this.token && this.token.exp > Date.now()) return this.token.v;
    const res = await fetch(`${this.c.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ apikey: this.c.apiKey ?? '', password: this.c.password ?? '' }).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (j.code !== 0 || !j.data?.token) throw new Error(`CinetPay transfert : authentification refusée (${j.message ?? res.status})`);
    this.token = { v: j.data.token, exp: Date.now() + 4 * 60_000 };
    return this.token.v;
  }

  /** « +22370123456 » → préfixe « 223 » et numéro national « 70123456 » */
  static split(phone: string, countryCode: string) {
    const digits = phone.replace(/\D/g, '');
    const len = nationalLength(countryCode);
    return { prefix: digits.slice(0, digits.length - len), phone: digits.slice(-len) };
  }

  private async post(path: string, data: unknown) {
    const token = await this.auth();
    const res = await fetch(`${this.c.baseUrl}${path}?token=${encodeURIComponent(token)}&lang=fr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: JSON.stringify(data) }).toString(),
      signal: AbortSignal.timeout(20000),
    });
    // réponse illisible ou erreur serveur : l'issue du transfert est inconnue (jamais « refusé »)
    const j: any = await res.json().catch(() => null);
    if (!j || res.status >= 500) return { __uncertain: true, __http: res.status };
    return j;
  }

  async payout(p: { reference: string; amount: number; currency: string; phone: string; countryCode: string }): Promise<StatusResult> {
    const { prefix, phone } = CinetPayTransferProvider.split(p.phone, p.countryCode);
    // le contact doit exister (réponse « déjà existant » acceptée)
    await this.post('/transfer/contact', [{ prefix, phone, name: 'Client', surname: p.reference, email: `${p.reference.toLowerCase()}@noreply.invalid` }]);
    const j = await this.post('/transfer/money/send/contact', [{ prefix, phone, amount: p.amount, notify_url: this.c.notifyUrl, client_transaction_id: p.reference }]);
    if (j.__uncertain) return { status: 'processing', reason: `Réponse incertaine de CinetPay (HTTP ${j.__http}) : vérification au rapprochement` };
    if (j.code !== 0) return { status: 'failed', reason: j.description ?? j.message ?? 'Transfert refusé', raw: j };
    const item = Array.isArray(j.data) ? (Array.isArray(j.data[0]) ? j.data[0][0] : j.data[0]) : j.data;
    const st = item?.treatment_status;
    if (st === 'VAL') return { status: 'succeeded', providerRef: item?.transaction_id, raw: j };
    if (st === 'REJ') return { status: 'failed', reason: item?.status ?? 'Transfert rejeté', raw: j };
    return { status: 'processing', providerRef: item?.transaction_id, raw: j };
  }

  async payoutStatus(p: { reference: string }): Promise<StatusResult> {
    const token = await this.auth();
    const res = await fetch(`${this.c.baseUrl}/transfer/check/money?token=${encodeURIComponent(token)}&lang=fr&client_transaction_id=${encodeURIComponent(p.reference)}`, {
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    const item = Array.isArray(j.data) ? j.data[0] : j.data;
    const st = item?.treatment_status;
    if (st === 'VAL') return { status: 'succeeded', providerRef: item?.transaction_id, raw: j };
    if (st === 'REJ') return { status: 'failed', reason: item?.comment ?? 'Transfert rejeté', raw: j };
    return { status: 'processing', raw: j };
  }
}
