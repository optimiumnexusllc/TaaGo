import { Payment, PaymentStatus } from '../../../database/entities';
import { esc, HostedContext, InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';
import { hostedShell } from './hosted-page';

/**
 * Paiement par code marchand : pour un opérateur sans API (Sama Money, Zamani Cash…)
 * ou en attendant le contrat. Le client paie le numéro marchand depuis son menu USSD,
 * puis saisit la référence du SMS de confirmation sur notre page. Le paiement passe
 * « à vérifier » et l'équipe le valide après contrôle sur le relevé de l'opérateur.
 * Une même référence ne peut servir qu'une fois.
 */
export class MerchantCodeProvider implements PaymentProvider {
  readonly name = 'merchant_code';
  readonly manual = true;
  constructor(private readonly c: Record<string, string | undefined> & { publicUrl: string }) {}

  numberFor(method: string) {
    return (this.c[method] ?? '').trim();
  }

  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    const n = this.numberFor(ctx.payment.method);
    if (!n) return { status: 'failed', raw: { message: 'Numéro marchand non renseigné pour ce moyen de paiement' } };
    return {
      status: 'pending',
      checkoutUrl: `${this.c.publicUrl}/api/v1/payments/pay/${ctx.payment.reference}`,
      instructions: `Payez ${ctx.payment.amount} au numéro marchand ${n}, puis saisissez la référence reçue par SMS.`,
    };
  }

  hostedPage(p: Payment, ctx: HostedContext) {
    const amount = `${p.amount.toLocaleString('fr-FR')} ${p.currency === 'XOF' ? 'FCFA' : p.currency}`;
    const head = `<h1>${esc(amount)}</h1><p class="muted">${esc(ctx.methodLabel)} · référence ${esc(p.reference)}</p>`;
    if (p.status === PaymentStatus.SUCCEEDED) return hostedShell(ctx, `${head}<p class="ok">Paiement confirmé. Vous pouvez revenir à l’application.</p>`);
    if (p.status === PaymentStatus.PROCESSING)
      return hostedShell(ctx, `${head}<p class="warn">Référence reçue (${esc((p.raw as any)?.declaredTxId)}). Notre équipe vérifie le paiement, vous serez prévenu dans l’application.</p>`);
    if (p.status !== PaymentStatus.PENDING) return hostedShell(ctx, `${head}<p class="err">Ce paiement n’est plus en attente (${esc(p.failureReason ?? p.status)}).</p>`);
    const custom = (this.c.instructions ?? '').trim();
    return hostedShell(
      ctx,
      `${head}<div class="box"><div class="small muted">Numéro marchand ${esc(ctx.methodLabel)}</div><div class="num">${esc(this.numberFor(p.method))}</div></div>
<ol><li>Depuis le menu ${esc(ctx.methodLabel)} de votre téléphone, payez exactement <b>${esc(amount)}</b> à ce numéro marchand.</li>
<li>Recopiez ci-dessous la référence de la transaction indiquée dans le SMS de confirmation.</li></ol>
${custom ? `<p class="small">${esc(custom)}</p>` : ''}
<form method="post" action="${esc(ctx.declareUrl)}">
<label for="tx">Référence de la transaction</label><input id="tx" name="txId" required minlength="4" maxlength="40" pattern="[A-Za-z0-9.\\-]{4,40}" autocomplete="off" placeholder="Ex. : MP231213.1542.A12345">
<label for="ph">Numéro qui a payé</label><input id="ph" name="phone" inputmode="tel" maxlength="20" placeholder="${esc(p.payerPhone ?? '')}">
<button class="btn" type="submit">J’ai payé, envoyer la référence</button></form>`,
    );
  }

  async checkStatus(p: Payment): Promise<StatusResult> {
    return { status: p.status === PaymentStatus.PROCESSING ? 'processing' : 'pending' };
  }

  async parseWebhook() {
    return null;
  }

  async testConnection() {
    return { ok: true, message: 'Aucune connexion nécessaire : vérifiez que chaque moyen proposé a son numéro marchand.' };
  }
}
