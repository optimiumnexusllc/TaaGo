import { createHash, timingSafeEqual } from 'crypto';
import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';

/**
 * PayDunya : Orange Money, Moov Money, Wave et carte au Mali sur une page de paiement.
 * Flux : POST /checkout-invoice/create → page PayDunya → notification (IPN) dont
 * data[hash] = SHA-512 de la clé principale → revérification par GET /checkout-invoice/confirm/{token}.
 */
export class PayDunyaProvider implements PaymentProvider {
  readonly name = 'paydunya';
  constructor(private readonly c: { masterKey?: string; privateKey?: string; token?: string; storeName?: string; baseUrl: string }) {}

  private headers() {
    return {
      'PAYDUNYA-MASTER-KEY': this.c.masterKey ?? '',
      'PAYDUNYA-PRIVATE-KEY': this.c.privateKey ?? '',
      'PAYDUNYA-TOKEN': this.c.token ?? '',
      'Content-Type': 'application/json',
    };
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const res = await fetch(`${this.c.baseUrl}/checkout-invoice/create`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        invoice: { total_amount: p.amount, description: ctx.description.slice(0, 120) },
        store: { name: this.c.storeName || 'Paiement' },
        actions: { cancel_url: ctx.returnUrl, return_url: ctx.returnUrl, callback_url: ctx.notifyUrl },
        custom_data: { reference: p.reference },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (j.response_code !== '00' || !j.token) return { status: 'failed', raw: { message: j.response_text } };
    return { status: 'pending', providerRef: j.token, checkoutUrl: j.response_text };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    if (!p.providerRef) return { status: 'pending' };
    const res = await fetch(`${this.c.baseUrl}/checkout-invoice/confirm/${encodeURIComponent(p.providerRef)}`, { headers: this.headers(), signal: AbortSignal.timeout(15000) });
    const j: any = await res.json().catch(() => ({}));
    if (j.status === 'completed') {
      if (Number(j.invoice?.total_amount) < p.amount) return { status: 'failed', reason: 'Montant incorrect' };
      return { status: 'succeeded' };
    }
    if (j.status === 'cancelled' || j.status === 'failed') return { status: 'failed', reason: 'Paiement annulé ou refusé' };
    return { status: 'pending' };
  }

  /** L'IPN arrive en formulaire (data[hash], data[invoice][token]…) : lu depuis le corps décodé ou brut */
  async parseWebhook(_h: any, raw: Buffer, body: any) {
    let d = body?.data;
    if (!d) {
      const f = new URLSearchParams(raw.toString());
      d = { hash: f.get('data[hash]'), invoice: { token: f.get('data[invoice][token]') }, custom_data: { reference: f.get('data[custom_data][reference]') } };
    }
    const expected = createHash('sha512').update(this.c.masterKey ?? '').digest('hex');
    const hash = String(d?.hash ?? '');
    if (!this.c.masterKey || hash.length !== expected.length || !timingSafeEqual(Buffer.from(hash), Buffer.from(expected))) return null;
    const token = d.invoice?.token;
    const ref = d.custom_data?.reference;
    if (!token && !ref) return null;
    return { providerRef: token ? String(token) : undefined, reference: ref ? String(ref) : undefined };
  }

  async testConnection() {
    try {
      const res = await fetch(`${this.c.baseUrl}/checkout-invoice/confirm/verification-connexion`, { headers: this.headers(), signal: AbortSignal.timeout(12000) });
      const j: any = await res.json().catch(() => ({}));
      const text = String(j.response_text ?? '');
      if (res.status === 401 || res.status === 403 || /(cl[ée]|key|token).*(invalide|incorrect|invalid)|(invalide|incorrect|invalid).*(cl[ée]|key|token)/i.test(text)) {
        return { ok: false, message: `Clés refusées par PayDunya${text ? ` : ${text}` : ''}` };
      }
      return { ok: true, message: 'PayDunya joignable. Les clés seront confirmées par un premier paiement en mode test.' };
    } catch (e) {
      return { ok: false, message: `PayDunya injoignable : ${(e as Error).message}` };
    }
  }
}
