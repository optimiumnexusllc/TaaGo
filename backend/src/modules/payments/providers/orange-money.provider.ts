import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';

/**
 * Orange Money Web Payment (contrat direct avec Orange). L'URL de base dépend du
 * pays et de l'environnement (OM_BASE_URL) : à confirmer avec Orange lors de
 * l'ouverture du compte marchand. Alternative plus simple : passer Orange Money
 * par l'agrégateur (CinetPay).
 */
export class OrangeMoneyProvider implements PaymentProvider {
  readonly name = 'orange_money';
  private token?: { v: string; exp: number };
  constructor(private readonly c: { clientId?: string; clientSecret?: string; merchantKey?: string; baseUrl: string; tokenUrl: string; currency?: string }) {}

  private async auth() {
    if (this.token && this.token.exp > Date.now()) return this.token.v;
    const res = await fetch(this.c.tokenUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${this.c.clientId}:${this.c.clientSecret}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const j: any = await res.json();
    if (!res.ok) throw new Error('Orange OAuth refusé');
    this.token = { v: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
    return this.token.v;
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const res = await fetch(`${this.c.baseUrl}/webpayment`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.auth()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchant_key: this.c.merchantKey,
        // l'environnement de test Orange utilise une devise fictive : OM_CURRENCY permet de la forcer
        currency: this.c.currency ?? process.env.OM_CURRENCY ?? p.currency,
        order_id: p.reference,
        amount: p.amount,
        return_url: ctx.returnUrl,
        cancel_url: ctx.returnUrl,
        notif_url: ctx.notifyUrl,
        lang: 'fr',
        reference: ctx.description.slice(0, 30),
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    if (!res.ok || !j.payment_url) return { status: 'failed', raw: j };
    return { status: 'pending', providerRef: j.pay_token, checkoutUrl: j.payment_url, raw: { notif_token: j.notif_token } };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/transactionstatus`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.auth()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: p.reference, amount: p.amount, pay_token: p.providerRef }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    if (j.status === 'SUCCESS') return { status: 'succeeded', raw: j };
    if (j.status === 'FAILED' || j.status === 'EXPIRED') return { status: 'failed', raw: j };
    return { status: 'pending', raw: j };
  }

  async parseWebhook(_h: any, _raw: Buffer, body: any) {
    // Orange renvoie notif_token, vérifié contre celui reçu à la création (stocké dans raw)
    if (!body?.order_id || !body?.notif_token) return null;
    return { reference: String(body.order_id), secret: String(body.notif_token) };
  }

  async testConnection() {
    try {
      await this.auth();
      return { ok: true, message: this.c.merchantKey ? 'Jeton Orange obtenu, clé marchand enregistrée' : 'Jeton Orange obtenu, mais la clé marchand manque' };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }
}
