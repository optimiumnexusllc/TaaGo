import { Payment } from '../../../database/entities';
import { InitiateResult, PaymentProvider, StatusResult } from './provider';

export class CashProvider implements PaymentProvider {
  readonly name = 'cash';
  async initiate(): Promise<InitiateResult> {
    return { status: 'succeeded', instructions: 'Paiement en espèces au chauffeur' };
  }
  async checkStatus(_: Payment): Promise<StatusResult> {
    return { status: 'succeeded' };
  }
  async parseWebhook() {
    return null;
  }
}
