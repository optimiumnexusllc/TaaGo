import { createHmac, timingSafeEqual } from 'crypto';
import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, probe, StatusResult } from './provider';

/**
 * Wave Checkout API (Sénégal, Côte d'Ivoire, Mali, Burkina Faso…).
 * Session de paiement → l'app ouvre wave_launch_url → webhook signé (en-tête Wave-Signature).
 */
export class WaveProvider implements PaymentProvider {
  readonly name = 'wave';
  constructor(private readonly c: { apiKey?: string; webhookSecret?: string; baseUrl: string }) {}

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const res = await fetch(`${this.c.baseUrl}/checkout/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.c.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': p.reference },
      body: JSON.stringify({
        amount: String(p.amount),
        currency: p.currency,
        client_reference: p.reference,
        success_url: ctx.returnUrl,
        error_url: ctx.returnUrl,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    if (!res.ok) return { status: 'failed', raw: j };
    return { status: 'pending', providerRef: j.id, checkoutUrl: j.wave_launch_url, raw: j };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/checkout/sessions/${p.providerRef}`, {
      headers: { Authorization: `Bearer ${this.c.apiKey}` },
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    if (j.payment_status === 'succeeded') return { status: 'succeeded', raw: j };
    if (j.checkout_status === 'expired' || j.payment_status === 'cancelled') return { status: 'failed', raw: j };
    return { status: 'pending', raw: j };
  }

  async parseWebhook(headers: Record<string, any>, raw: Buffer, body: any) {
    const sig = String(headers['wave-signature'] ?? '');
    const parts = Object.fromEntries(sig.split(',').map((kv) => kv.split('=') as [string, string]));
    if (!parts.t || !parts.v1 || !this.c.webhookSecret) return null;
    // anti-rejeu : signature de moins de 5 minutes
    if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return null;
    const expected = createHmac('sha256', this.c.webhookSecret).update(parts.t + raw.toString()).digest('hex');
    const ok = expected.length === parts.v1.length && timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
    if (!ok) return null;
    const ref = body?.data?.client_reference;
    return ref ? { reference: String(ref) } : null;
  }

  async payout(p: { reference: string; amount: number; currency: string; phone: string }): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/payout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.c.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': p.reference },
      body: JSON.stringify({ currency: p.currency, receive_amount: String(p.amount), mobile: p.phone, client_reference: p.reference }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => null);
    // erreur serveur ou réponse illisible : l'envoi a pu partir, le rapprochement tranchera
    if (!j || res.status >= 500) return { status: 'processing', reason: `Réponse incertaine de Wave (HTTP ${res.status})` };
    if (!res.ok) return { status: 'failed', reason: j.message, raw: j };
    return { status: j.status === 'succeeded' ? 'succeeded' : 'processing', providerRef: j.id, raw: j };
  }

  async payoutStatus(p: { providerRef?: string | null }): Promise<StatusResult> {
    if (!p.providerRef) return { status: 'pending' };
    const res = await fetch(`${this.c.baseUrl}/payout/${encodeURIComponent(p.providerRef)}`, { headers: { Authorization: `Bearer ${this.c.apiKey}` }, signal: AbortSignal.timeout(15000) });
    const j: any = await res.json().catch(() => ({}));
    if (j.status === 'succeeded') return { status: 'succeeded', providerRef: j.id, raw: j };
    if (j.status === 'failed' || j.status === 'reversed') return { status: 'failed', reason: j.payout_error?.error_message ?? j.status, raw: j };
    return { status: 'processing', raw: j };
  }

  canPayout() {
    return !!this.c.apiKey;
  }

  testConnection() {
    // session inexistante : 404 si la clé est acceptée, 401 sinon
    return probe(`${this.c.baseUrl}/checkout/sessions/verification-connexion`, { headers: { Authorization: `Bearer ${this.c.apiKey}` } }, 'Clé API acceptée par Wave');
  }
}
