import { createHmac, timingSafeEqual } from 'crypto';
import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, probe, StatusResult } from './provider';

/**
 * Moneroo : agrégateur multi-pays (Orange Money et Moov Money au Mali, Airtel Money
 * au Niger, carte bancaire). Flux : POST /payments/initialize → page Moneroo →
 * webhook signé (X-Moneroo-Signature, HMAC-SHA256 du corps) → revérification par
 * GET /payments/{id}/verify : le webhook seul ne crédite jamais rien.
 */
const METHOD_CODES: Record<string, Record<string, string>> = {
  ML: { orange_money: 'orange_ml', moov_money: 'moov_ml', card: 'card_xof' },
  NE: { airtel_money: 'airtel_ne', card: 'card_xof' },
  CI: { orange_money: 'orange_ci', mtn_momo: 'mtn_ci', moov_money: 'moov_ci', wave: 'wave_ci', card: 'card_xof' },
  SN: { orange_money: 'orange_sn', wave: 'wave_sn', card: 'card_xof' },
};

export class MonerooProvider implements PaymentProvider {
  readonly name = 'moneroo';
  constructor(private readonly c: { secretKey?: string; webhookSecret?: string; baseUrl: string }) {}

  private headers() {
    return { Authorization: `Bearer ${this.c.secretKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const code = METHOD_CODES[ctx.countryCode]?.[p.method];
    const digits = (ctx.customer.phone ?? '').replace(/\D/g, '');
    const res = await fetch(`${this.c.baseUrl}/payments/initialize`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        amount: p.amount,
        currency: p.currency,
        description: ctx.description.slice(0, 120),
        return_url: ctx.returnUrl,
        // Moneroo exige un e-mail : à défaut, adresse technique non distribuable
        customer: {
          email: ctx.customer.email || `client.${digits || p.reference.toLowerCase()}@example.com`,
          first_name: ctx.customer.firstName || 'Client',
          last_name: ctx.customer.lastName || 'Client',
          phone: digits || undefined,
          country: ctx.countryCode,
        },
        metadata: { reference: p.reference },
        methods: code ? [code] : undefined,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.data?.checkout_url) return { status: 'failed', raw: { message: j.message } };
    return { status: 'pending', providerRef: j.data.id, checkoutUrl: j.data.checkout_url };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    if (!p.providerRef) return { status: 'pending' };
    const res = await fetch(`${this.c.baseUrl}/payments/${encodeURIComponent(p.providerRef)}/verify`, { headers: this.headers(), signal: AbortSignal.timeout(15000) });
    const j: any = await res.json().catch(() => ({}));
    const d = j.data ?? {};
    if (d.status === 'success') {
      if (Number(d.amount) < p.amount) return { status: 'failed', reason: 'Montant incorrect', raw: d };
      if (d.currency?.code && d.currency.code !== p.currency) return { status: 'failed', reason: 'Devise incorrecte', raw: d };
      return { status: 'succeeded', raw: { id: d.id } };
    }
    if (d.status === 'failed' || d.status === 'cancelled') return { status: 'failed', reason: d.status === 'cancelled' ? 'Paiement annulé' : 'Paiement refusé' };
    return { status: 'pending' };
  }

  async parseWebhook(headers: Record<string, any>, raw: Buffer, body: any) {
    const sig = String(headers['x-moneroo-signature'] ?? '');
    if (!sig || !this.c.webhookSecret) return null;
    const expected = createHmac('sha256', this.c.webhookSecret).update(raw).digest('hex');
    if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
    const d = body?.data ?? {};
    if (!d.id && !d.metadata?.reference) return null;
    return { reference: d.metadata?.reference ? String(d.metadata.reference) : undefined, providerRef: d.id ? String(d.id) : undefined };
  }

  testConnection() {
    // identifiant inexistant : 404 si la clé est acceptée, 401 sinon
    return probe(`${this.c.baseUrl}/payments/verification-connexion/verify`, { headers: this.headers() }, 'Clé secrète acceptée par Moneroo');
  }
}
