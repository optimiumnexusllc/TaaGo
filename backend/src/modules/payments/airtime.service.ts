import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AirtimeRequest {
  reference: string;
  countryCode: string;
  /** numéro complet, ex. +22370123456 */
  phone: string;
  /** valeur faciale en monnaie locale */
  amount: number;
  kind: 'airtime' | 'data';
  /** identifiant de l'opérateur ou du forfait chez le fournisseur (sinon détection automatique) */
  productId?: string | null;
}

export interface AirtimeResult {
  status: 'succeeded' | 'processing' | 'failed';
  providerRef?: string;
  reason?: string;
}

interface AirtimeProvider {
  readonly name: string;
  send(r: AirtimeRequest): Promise<AirtimeResult>;
  status(providerRef: string): Promise<AirtimeResult>;
}

/** Fournisseur de test : valeurs se terminant par 66 refusées, par 77 confirmées plus tard */
class MockAirtime implements AirtimeProvider {
  readonly name = 'mock';
  async send(r: AirtimeRequest): Promise<AirtimeResult> {
    if (r.amount % 100 === 66) return { status: 'failed', reason: 'Numéro non éligible à la recharge' };
    if (r.amount % 100 === 77) return { status: 'processing', providerRef: `MOCK-AT-${r.reference}` };
    return { status: 'succeeded', providerRef: `MOCK-AT-${r.reference}` };
  }
  async status(ref: string): Promise<AirtimeResult> {
    return { status: 'succeeded', providerRef: ref };
  }
}

/**
 * Reloadly (recharges et forfaits internet, 140+ pays dont le Mali et le Niger).
 * Jeton OAuth (audience topups ou topups-sandbox), opérateur détecté depuis le numéro si le forfait
 * n'est pas précisé, montant en monnaie locale (useLocalAmount). Vérifiez dans votre tableau de bord
 * Reloadly que les opérateurs visés acceptent les montants locaux.
 */
class ReloadlyAirtime implements AirtimeProvider {
  readonly name = 'reloadly';
  private token?: { v: string; exp: number };
  constructor(private readonly c: { clientId?: string; clientSecret?: string; sandbox: boolean }) {}
  private get base() {
    return this.c.sandbox ? 'https://topups-sandbox.reloadly.com' : 'https://topups.reloadly.com';
  }
  private async auth() {
    if (this.token && this.token.exp > Date.now()) return this.token.v;
    const res = await fetch('https://auth.reloadly.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: this.c.clientId, client_secret: this.c.clientSecret, grant_type: 'client_credentials', audience: this.base }),
      signal: AbortSignal.timeout(15000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new Error('Reloadly : authentification refusée');
    this.token = { v: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 };
    return this.token.v;
  }
  private headers(t: string) {
    return { Authorization: `Bearer ${t}`, Accept: 'application/com.reloadly.topups-v1+json', 'Content-Type': 'application/json' };
  }
  async send(r: AirtimeRequest): Promise<AirtimeResult> {
    const t = await this.auth();
    let operatorId = r.productId ? Number(r.productId) : undefined;
    if (!operatorId) {
      const d = await fetch(`${this.base}/operators/auto-detect/phone/${encodeURIComponent(r.phone)}/countries/${r.countryCode}`, { headers: this.headers(t), signal: AbortSignal.timeout(15000) });
      const dj: any = await d.json().catch(() => ({}));
      operatorId = dj.operatorId ?? dj.id;
      if (!operatorId) return { status: 'failed', reason: 'Opérateur du numéro non reconnu' };
    }
    const res = await fetch(`${this.base}/topups`, {
      method: 'POST',
      headers: this.headers(t),
      body: JSON.stringify({ operatorId, amount: r.amount, useLocalAmount: true, customIdentifier: r.reference, recipientPhone: { countryCode: r.countryCode, number: r.phone } }),
      signal: AbortSignal.timeout(30000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { status: 'failed', reason: j.message ?? `Refusé (${res.status})` };
    const st = String(j.status ?? '').toUpperCase();
    if (st === 'SUCCESSFUL') return { status: 'succeeded', providerRef: String(j.transactionId) };
    if (st === 'FAILED' || st === 'REFUNDED') return { status: 'failed', reason: j.message ?? st };
    return { status: 'processing', providerRef: j.transactionId ? String(j.transactionId) : undefined };
  }
  async status(ref: string): Promise<AirtimeResult> {
    const t = await this.auth();
    const res = await fetch(`${this.base}/topups/${encodeURIComponent(ref)}/status`, { headers: this.headers(t), signal: AbortSignal.timeout(15000) });
    const j: any = await res.json().catch(() => ({}));
    const st = String(j.status ?? '').toUpperCase();
    if (st === 'SUCCESSFUL') return { status: 'succeeded', providerRef: ref };
    if (st === 'FAILED' || st === 'REFUNDED') return { status: 'failed', reason: j.message ?? st };
    return { status: 'processing', providerRef: ref };
  }
}

/** Envoi automatique de crédit téléphonique et de forfaits internet (récompenses clients) */
@Injectable()
export class AirtimeService {
  private readonly log = new Logger('Airtime');
  private readonly provider: AirtimeProvider | null;
  constructor(cfg: ConfigService) {
    const a = cfg.get('airtime');
    if (cfg.get('payments.mockEnabled')) this.provider = new MockAirtime();
    else if (a?.provider === 'reloadly' && a.reloadly?.clientId) this.provider = new ReloadlyAirtime(a.reloadly);
    else this.provider = null;
  }
  get enabled() {
    return !!this.provider;
  }
  get name() {
    return this.provider?.name ?? null;
  }
  /** Une erreur réseau ne prouve pas l'échec : l'envoi passe « en cours » et sera vérifié */
  async send(r: AirtimeRequest): Promise<AirtimeResult> {
    if (!this.provider) return { status: 'failed', reason: 'Envoi automatique non configuré' };
    try {
      return await this.provider.send(r);
    } catch (e) {
      this.log.warn(`envoi ${r.reference} incertain : ${(e as Error).message}`);
      return { status: 'processing', reason: (e as Error).message };
    }
  }
  async status(providerRef: string): Promise<AirtimeResult> {
    if (!this.provider) return { status: 'processing' };
    try {
      return await this.provider.status(providerRef);
    } catch (e) {
      return { status: 'processing', reason: (e as Error).message };
    }
  }
}
