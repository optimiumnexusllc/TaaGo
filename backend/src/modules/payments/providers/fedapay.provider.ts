import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, probe, StatusResult } from './provider';

/**
 * FedaPay : agrégateur présent au Niger (Airtel Money) et au Mali (Orange Money), carte bancaire.
 * Flux : POST /transactions → POST /transactions/{id}/token (lien de paiement) → page FedaPay →
 * webhook → revérification par GET /transactions/{id}. Le webhook n'est qu'un signal :
 * le statut et le montant sont toujours relus auprès de FedaPay.
 */
const unwrap = (j: any) => j?.['v1/transaction'] ?? j?.transaction ?? j;

export class FedaPayProvider implements PaymentProvider {
  readonly name = 'fedapay';
  constructor(private readonly c: { secretKey?: string; baseUrl: string }) {}

  private headers() {
    return { Authorization: `Bearer ${this.c.secretKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const phone = (ctx.customer.phone ?? '').replace(/[^\d+]/g, '');
    const res = await fetch(`${this.c.baseUrl}/transactions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        description: ctx.description.slice(0, 120),
        amount: p.amount,
        currency: { iso: p.currency },
        callback_url: ctx.returnUrl,
        custom_metadata: { reference: p.reference },
        customer: {
          firstname: ctx.customer.firstName || 'Client',
          lastname: ctx.customer.lastName || 'Client',
          email: ctx.customer.email || undefined,
          phone_number: phone ? { number: phone, country: ctx.countryCode.toLowerCase() } : undefined,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const t = unwrap(await res.json().catch(() => ({})));
    if (!res.ok || !t?.id) return { status: 'failed', raw: { message: t?.message } };
    const tok = await fetch(`${this.c.baseUrl}/transactions/${t.id}/token`, { method: 'POST', headers: this.headers(), signal: AbortSignal.timeout(15000) });
    const k: any = await tok.json().catch(() => ({}));
    if (!tok.ok || !k.url) return { status: 'failed', providerRef: String(t.id), raw: { message: k.message } };
    return { status: 'pending', providerRef: String(t.id), checkoutUrl: k.url };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    if (!p.providerRef) return { status: 'pending' };
    const res = await fetch(`${this.c.baseUrl}/transactions/${encodeURIComponent(p.providerRef)}`, { headers: this.headers(), signal: AbortSignal.timeout(15000) });
    const t = unwrap(await res.json().catch(() => ({})));
    if (t?.status === 'approved' || t?.status === 'transferred') {
      if (Number(t.amount) < p.amount) return { status: 'failed', reason: 'Montant incorrect' };
      return { status: 'succeeded' };
    }
    if (['declined', 'canceled', 'refunded', 'expired'].includes(t?.status)) return { status: 'failed', reason: t.status === 'canceled' ? 'Paiement annulé' : 'Paiement refusé' };
    return { status: 'pending' };
  }

  async parseWebhook(_h: any, _raw: Buffer, body: any) {
    const e = body?.entity ?? {};
    if (!e.id) return null;
    return { providerRef: String(e.id), reference: e.custom_metadata?.reference ? String(e.custom_metadata.reference) : undefined };
  }

  testConnection() {
    return probe(`${this.c.baseUrl}/transactions?per_page=1`, { headers: this.headers() }, 'Clé secrète acceptée par FedaPay');
  }
}
