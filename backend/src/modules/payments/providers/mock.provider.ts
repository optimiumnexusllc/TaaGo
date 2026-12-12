import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentContext, PaymentProvider, StatusResult } from './provider';

/**
 * Fournisseur de TEST (PAYMENTS_MOCK=true) : simule une page de paiement
 * mobile money. POST /payments/mock/:reference/confirm pour valider.
 */
export class MockProvider implements PaymentProvider {
  readonly name = 'mock';
  constructor(private readonly publicUrl: string) {}
  async initiate(ctx: PaymentContext): Promise<InitiateResult> {
    return {
      status: 'pending',
      providerRef: `MOCK-${ctx.payment.reference}`,
      checkoutUrl: `${this.publicUrl}/api/v1/payments/mock/${ctx.payment.reference}`,
    };
  }
  async checkStatus(p: Payment): Promise<StatusResult> {
    return { status: p.status as StatusResult['status'] };
  }
  async parseWebhook(_h: any, _raw: Buffer, body: any) {
    return body?.reference ? { reference: String(body.reference) } : null;
  }
  /** Montants se terminant par 666 : refus ; par 777 : envoi « en cours » puis confirmé au rapprochement */
  async payout(p: { reference: string; amount: number }): Promise<StatusResult> {
    if (p.amount % 1000 === 666) return { status: 'failed', reason: 'Numéro du bénéficiaire inactif chez l’opérateur' };
    if (p.amount % 1000 === 777) return { status: 'processing', providerRef: `MOCK-PO-${p.reference}` };
    return { status: 'succeeded', providerRef: `MOCK-PO-${p.reference}` };
  }
  async payoutStatus(p: { reference: string }): Promise<StatusResult> {
    return { status: 'succeeded', providerRef: `MOCK-PO-${p.reference}` };
  }
  canPayout() {
    return true;
  }
}
