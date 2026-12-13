import { Payment, PaymentMethod } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';

/**
 * CinetPay — agrégateur couvrant Orange Money, Moov Money, Wave, MTN MoMo et les cartes
 * dans plusieurs pays d'Afrique de l'Ouest et du Centre (dont Mali, Côte d'Ivoire,
 * Sénégal, Burkina Faso, Cameroun…). Un seul contrat pour démarrer dans plusieurs pays.
 * Flux : création d'un lien de paiement → webhook (notify_url) → vérification serveur
 * (on ne fait JAMAIS confiance au webhook seul : on revérifie via /payment/check).
 * Vérifiez les champs exacts avec la documentation de votre compte marchand.
 */
export class CinetPayProvider implements PaymentProvider {
  readonly name = 'cinetpay';
  constructor(private readonly c: { apiKey?: string; siteId?: string; baseUrl: string }) {}

  private channelFor(method: PaymentMethod) {
    return method === PaymentMethod.CARD ? 'CREDIT_CARD' : 'MOBILE_MONEY';
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const p = ctx.payment;
    const res = await fetch(`${this.c.baseUrl}/payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apikey: this.c.apiKey,
        site_id: this.c.siteId,
        transaction_id: p.reference,
        amount: p.amount,
        currency: p.currency,
        description: ctx.description.replace(/[^\w\s-]/g, ' ').slice(0, 100),
        notify_url: ctx.notifyUrl,
        return_url: ctx.returnUrl,
        channels: this.channelFor(p.method),
        customer_phone_number: ctx.customer.phone,
        customer_name: ctx.customer.firstName || 'Client',
        customer_surname: ctx.customer.lastName || 'Client',
        customer_country: ctx.countryCode,
        lang: 'fr',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    if (j.code !== '201') return { status: 'failed', raw: j };
    return { status: 'pending', providerRef: j.data?.payment_token, checkoutUrl: j.data?.payment_url, raw: j };
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    const res = await fetch(`${this.c.baseUrl}/payment/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apikey: this.c.apiKey, site_id: this.c.siteId, transaction_id: p.reference }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json();
    const st = j.data?.status;
    if (st === 'ACCEPTED') {
      if (Number(j.data?.amount) < p.amount) return { status: 'failed', reason: 'Montant incorrect', raw: j };
      if (j.data?.currency && j.data.currency !== p.currency) return { status: 'failed', reason: 'Devise incorrecte', raw: j };
      return { status: 'succeeded', providerRef: j.data?.operator_id, raw: j };
    }
    if (st === 'REFUSED' || st === 'CANCELED') return { status: 'failed', reason: j.message, raw: j };
    return { status: 'pending', raw: j };
  }

  async parseWebhook(_h: any, _raw: Buffer, body: any) {
    // Le webhook transmet cpm_trans_id = notre référence ; le statut est revérifié par checkStatus
    const ref = body?.cpm_trans_id ?? body?.transaction_id;
    return ref ? { reference: String(ref) } : null;
  }

  async testConnection() {
    try {
      const res = await fetch(`${this.c.baseUrl}/payment/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apikey: this.c.apiKey, site_id: this.c.siteId, transaction_id: 'verification-connexion' }),
        signal: AbortSignal.timeout(12000),
      });
      const j: any = await res.json().catch(() => ({}));
      // 608 : champs manquants, 609 : clé API inconnue, 613 : site inconnu
      if (['608', '609', '613'].includes(String(j.code))) return { ok: false, message: `Identifiants refusés par CinetPay (${j.message ?? j.code})` };
      return { ok: true, message: 'Clé API et site acceptés par CinetPay' };
    } catch (e) {
      return { ok: false, message: `CinetPay injoignable : ${(e as Error).message}` };
    }
  }
}
