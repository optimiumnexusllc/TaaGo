import { timingSafeEqual } from 'crypto';
import { Payment } from '../../../database/entities';
import { esc, HostedContext, InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';
import { hostedShell } from './hosted-page';

/**
 * iPayMoney (i-FUTUR, établissement de paiement agréé au Niger) : Airtel Money,
 * Moov Money (Flooz), Zamani Cash et carte. Le paiement se fait avec son script
 * (checkout.js), sur une page servie par notre API. iPayMoney ne publie pas d'API
 * de statut : la confirmation vient du webhook, dont l'en-tête porte votre clé
 * secrète (« Secret Hash »), comparée à temps constant. Le montant étant saisi dans
 * la page du client, un succès n'est crédité automatiquement que si le webhook
 * annonce un montant au moins égal ; sinon le paiement part « à vérifier ».
 */
export class IPayMoneyProvider implements PaymentProvider {
  readonly name = 'ipaymoney';
  readonly trustsSignedWebhook = true;
  constructor(private readonly c: { publicKey?: string; secretKey?: string; scriptUrl?: string; publicUrl: string; mode: 'test' | 'live' }) {}

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    return { status: 'pending', providerRef: ctx.payment.reference, checkoutUrl: `${this.c.publicUrl}/api/v1/payments/pay/${ctx.payment.reference}` };
  }

  hostedPage(p: Payment, ctx: HostedContext) {
    const env = this.c.mode === 'live' ? 'live' : 'sandbox';
    return hostedShell(
      ctx,
      `<h1>${esc(p.amount.toLocaleString('fr-FR'))} ${esc(p.currency === 'XOF' ? 'FCFA' : p.currency)}</h1>
<p class="muted">${esc(ctx.methodLabel)} · référence ${esc(p.reference)}</p>
<button type="button" class="ipaymoney-button btn" data-amount="${esc(p.amount)}" data-environement="${env}" data-key="${esc(this.c.publicKey)}"
 data-transaction-id="${esc(p.reference)}" data-redirect-url="${esc(ctx.returnUrl)}" data-callback-url="${esc(ctx.returnUrl)}">Payer maintenant</button>
<p class="muted small">Airtel Money, Moov Money, Zamani Cash ou carte : choisissez sur la fenêtre sécurisée iPayMoney.</p>
<script src="${esc(this.c.scriptUrl || 'https://i-pay.money/checkout.js')}"></script>
<script>addEventListener('load',function(){setTimeout(function(){var b=document.querySelector('.ipaymoney-button');if(b)b.click()},600)})</script>`,
    );
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    const s = (p.raw as any)?.webhookStatus;
    if (s === 'succeeded') return { status: 'succeeded' };
    if (s === 'failed') return { status: 'failed', reason: 'Paiement refusé (iPayMoney)' };
    return { status: 'pending' };
  }

  async parseWebhook(headers: Record<string, any>, _raw: Buffer, body: any) {
    const given = String(headers['x-ipaymoney-secret'] ?? headers['secret-hash'] ?? '');
    const secret = this.c.secretKey ?? '';
    if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return null;
    const d = body?.data ?? body ?? {};
    if (!d.external_reference) return null;
    const st = String(d.status ?? '').toLowerCase();
    // seuls un succès ou un échec explicites changent le paiement ; un statut intermédiaire est ignoré
    const status = st === 'succeeded' || st === 'success' ? ('succeeded' as const) : ['failed', 'cancelled', 'canceled', 'expired', 'declined'].includes(st) ? ('failed' as const) : undefined;
    const amount = Number(d.amount ?? d.montant);
    return {
      reference: String(d.external_reference),
      providerRef: d.reference ? String(d.reference) : undefined,
      status,
      amount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
      currency: d.currency ? String(d.currency) : undefined,
    };
  }

  async testConnection() {
    if (!/^pk_/.test(this.c.publicKey ?? '') || !/^sk_/.test(this.c.secretKey ?? '')) {
      return { ok: false, message: 'Les clés iPayMoney commencent par pk_ (publique) et sk_ (secrète)' };
    }
    return { ok: true, message: 'Clés au bon format. iPayMoney n’a pas d’API de test : faites un paiement de 100 F en mode test.' };
  }
}
