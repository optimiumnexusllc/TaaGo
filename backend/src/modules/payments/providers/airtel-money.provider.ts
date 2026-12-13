import { constants, publicEncrypt } from 'crypto';
import { nationalLength } from '../../../common/util';
import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';

/**
 * Airtel Money en direct (API Open Airtel Africa, collecte « USSD push ») :
 * le client reçoit sur son téléphone une demande de validation avec son code secret.
 * Flux : jeton OAuth → POST /merchant/v1/payments/ → rappel (callback) → revérification
 * par GET /standard/v1/payments/{id} (on ne se fie jamais au rappel seul).
 * Bac à sable : https://openapiuat.airtel.africa ; production : https://openapi.airtel.africa
 * Statuts Airtel : TS = réussi, TF = échoué, TA / TIP = en cours.
 */
export class AirtelMoneyProvider implements PaymentProvider {
  readonly name = 'airtel_money';
  private token?: { v: string; exp: number };
  constructor(private readonly c: { clientId?: string; clientSecret?: string; baseUrl: string; country: string; disbursementPin?: string; pinPublicKey?: string }) {}

  /** Envoi d'argent possible seulement avec le code secret du compte et la clé publique d'Airtel */
  canPayout() {
    return !!(this.c.clientId && this.c.clientSecret && this.c.disbursementPin && this.c.pinPublicKey);
  }

  /** Le code secret est chiffré avec la clé publique RSA fournie par Airtel (PKCS#1 v1.5) */
  private encryptedPin() {
    const raw = (this.c.pinPublicKey ?? '').trim();
    const pem = raw.includes('BEGIN') ? raw : `-----BEGIN PUBLIC KEY-----\n${raw.replace(/(.{64})/g, '$1\n')}\n-----END PUBLIC KEY-----`;
    return publicEncrypt({ key: pem, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(this.c.disbursementPin ?? '')).toString('base64');
  }

  private async auth() {
    if (this.token && this.token.exp > Date.now()) return this.token.v;
    const res = await fetch(`${this.c.baseUrl}/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: '*/*' },
      body: JSON.stringify({ client_id: this.c.clientId, client_secret: this.c.clientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new Error('Airtel OAuth refusé');
    this.token = { v: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 180) - 30) * 1000 };
    return this.token.v;
  }

  private headers(token: string, country: string, currency: string) {
    return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: '*/*', 'X-Country': country, 'X-Currency': currency };
  }

  /** Airtel attend le numéro national, sans indicatif pays */
  static msisdn(phone: string | undefined, nationalLength = 8) {
    const digits = (phone ?? '').replace(/\D/g, '');
    return digits.slice(-nationalLength);
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const country = ctx.countryCode || this.c.country;
    const res = await fetch(`${this.c.baseUrl}/merchant/v1/payments/`, {
      method: 'POST',
      headers: this.headers(await this.auth(), country, p.currency),
      body: JSON.stringify({
        reference: ctx.description.replace(/[^\w\s-]/g, ' ').slice(0, 64),
        subscriber: { country, currency: p.currency, msisdn: AirtelMoneyProvider.msisdn(ctx.customer.phone, nationalLength(country)) },
        transaction: { amount: p.amount, country, currency: p.currency, id: p.reference },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || j.status?.success === false) return { status: 'failed', raw: j };
    return {
      status: 'pending',
      providerRef: j.data?.transaction?.id ?? p.reference,
      instructions: 'Validez le paiement sur votre téléphone avec votre code secret Airtel Money',
      raw: j,
    };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/standard/v1/payments/${encodeURIComponent(p.reference)}`, {
      headers: this.headers(await this.auth(), this.c.country, p.currency),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    const st = j.data?.transaction?.status;
    if (st === 'TS') return { status: 'succeeded', providerRef: j.data.transaction.airtel_money_id, raw: j };
    if (st === 'TF') return { status: 'failed', reason: j.data.transaction.message ?? 'Refusé', raw: j };
    return { status: 'pending', raw: j };
  }

  async parseWebhook(_h: Record<string, any>, _raw: Buffer, body: any) {
    const id = body?.transaction?.id;
    return id ? { reference: String(id) } : null;
  }

  /** Versement vers un compte Airtel Money (reversements commerçants, retraits chauffeurs) */
  async payout(p: { reference: string; amount: number; currency: string; phone: string; countryCode: string }): Promise<StatusResult> {
    const country = p.countryCode || this.c.country;
    const res = await fetch(`${this.c.baseUrl}/standard/v1/disbursements/`, {
      method: 'POST',
      headers: this.headers(await this.auth(), country, p.currency),
      body: JSON.stringify({
        payee: { msisdn: AirtelMoneyProvider.msisdn(p.phone, nationalLength(country)) },
        reference: p.reference.slice(0, 64),
        pin: this.encryptedPin(),
        transaction: { amount: p.amount, id: p.reference },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const j: any = await res.json().catch(() => null);
    // erreur serveur ou réponse illisible : l'issue est inconnue, le rapprochement tranchera
    if (!j || res.status >= 500) return { status: 'processing', reason: `Réponse incertaine d'Airtel (HTTP ${res.status})` };
    if (!res.ok || j.status?.success === false) return { status: 'failed', reason: j.status?.message ?? 'Versement refusé', raw: j };
    const st = j.data?.transaction?.status;
    if (st === 'TS') return { status: 'succeeded', providerRef: j.data.transaction.reference_id ?? j.data.transaction.airtel_money_id, raw: j };
    if (st === 'TF') return { status: 'failed', reason: j.data.transaction.message ?? 'Versement refusé', raw: j };
    return { status: 'processing', raw: j };
  }

  async payoutStatus(p: { reference: string; currency: string; countryCode: string }): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/standard/v1/disbursements/${encodeURIComponent(p.reference)}`, {
      headers: this.headers(await this.auth(), p.countryCode || this.c.country, p.currency),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    const st = j.data?.transaction?.status;
    if (st === 'TS') return { status: 'succeeded', providerRef: j.data.transaction.airtel_money_id, raw: j };
    if (st === 'TF') return { status: 'failed', reason: j.data.transaction.message ?? 'Versement refusé', raw: j };
    return { status: 'processing', raw: j };
  }

  async testConnection() {
    try {
      await this.auth();
      return { ok: true, message: this.canPayout() ? 'Jeton Airtel obtenu ; envois automatiques possibles' : 'Jeton Airtel obtenu ; envois non configurés (code secret ou clé publique manquants)' };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }
}
