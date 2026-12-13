import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { encryptionKey, openText, sealText } from '../../common/crypto-box';
import { PaymentConnection, Tenant } from '../../database/entities';
import { ALLOWED_API_HOSTS, apiUrlAllowed, defaultBaseUrl, providerDef } from './catalog';
import { AirtelMoneyProvider } from './providers/airtel-money.provider';
import { CinetPayProvider } from './providers/cinetpay.provider';
import { CinetPayTransferProvider } from './providers/cinetpay-transfer.provider';
import { FedaPayProvider } from './providers/fedapay.provider';
import { IPayMoneyProvider } from './providers/ipaymoney.provider';
import { MerchantCodeProvider } from './providers/merchant-code.provider';
import { MonerooProvider } from './providers/moneroo.provider';
import { OrangeMoneyProvider } from './providers/orange-money.provider';
import { PayDunyaProvider } from './providers/paydunya.provider';
import { PaymentProvider } from './providers/provider';
import { WaveProvider } from './providers/wave.provider';

type Values = Record<string, string>;

/**
 * Connexions de paiement par marque. Les identifiants saisis dans le back-office
 * priment sur ceux du fichier d'environnement ; sans connexion, la configuration
 * d'environnement continue de servir (installations existantes).
 */
@Injectable()
export class PaymentConnectionsService {
  private readonly cache = new Map<string, { stamp: number; mode: string; p: PaymentProvider }>();

  constructor(
    @InjectRepository(PaymentConnection) private readonly repo: Repository<PaymentConnection>,
    private readonly cfg: ConfigService,
  ) {}

  list(tenantId: string) {
    return this.repo.find({ where: { tenantId }, order: { provider: 'ASC' } });
  }

  find(tenantId: string, provider: string) {
    return this.repo.findOneBy({ tenantId, provider });
  }

  /** Toutes les valeurs, secrets déchiffrés (usage interne uniquement) */
  values(c: PaymentConnection): Values {
    let secrets: Values = {};
    if (c.secrets) {
      try {
        secrets = JSON.parse(openText(c.secrets));
      } catch {
        throw new BadRequestException('Identifiants illisibles : la clé de chiffrement a changé ? Ressaisissez-les.');
      }
    }
    return { ...(c.settings ?? {}), ...secrets };
  }

  /** Vue du back-office : les secrets ne sortent jamais, seulement « renseigné » et les 4 derniers caractères */
  masked(c: PaymentConnection) {
    const def = providerDef(c.provider);
    const all = this.values(c);
    const fields: Record<string, { set: boolean; value?: string; hint?: string }> = {};
    for (const f of def?.fields ?? []) {
      const v = all[f.key];
      fields[f.key] = f.secret ? { set: !!v, hint: v ? `••••${v.slice(-4)}` : undefined } : { set: !!v, value: v ?? '' };
    }
    return {
      provider: c.provider,
      mode: c.mode,
      enabled: c.enabled,
      fields,
      lastTestAt: c.lastTestAt,
      lastTestOk: c.lastTestOk,
      lastTestMessage: c.lastTestMessage,
      updatedAt: c.updatedAt,
    };
  }

  /**
   * Enregistre une connexion. Pour un champ secret : chaîne vide ou absente = conserver
   * la valeur actuelle ; null = effacer. Les champs obligatoires sont exigés.
   */
  async save(tenant: Tenant, provider: string, body: { mode?: string; enabled?: boolean; values?: Record<string, string | null> }, actorId: string) {
    const def = providerDef(provider);
    if (!def) throw new NotFoundException('Fournisseur inconnu');
    const existing = await this.find(tenant.id, provider);
    const current = existing ? this.values(existing) : {};
    const next: Values = { ...current };
    const input = body.values ?? {};
    for (const f of def.fields) {
      if (!(f.key in input)) continue;
      const v = input[f.key];
      if (v === null) delete next[f.key];
      else if (typeof v === 'string') {
        const t = v.trim();
        if (t.length > 4000) throw new BadRequestException(`${f.label} : valeur trop longue`);
        if (t) next[f.key] = t;
        else if (!f.secret) delete next[f.key];
      }
    }
    for (const key of ['baseUrl', 'scriptUrl']) {
      if (next[key] && !apiUrlAllowed(provider, next[key])) {
        throw new BadRequestException(`Adresse non autorisée pour ${def.name} : seuls ses domaines officiels en https sont acceptés (${(ALLOWED_API_HOSTS[provider] ?? []).join(', ')})`);
      }
    }
    const enabled = body.enabled ?? existing?.enabled ?? true;
    const missing = def.fields.filter((f) => f.required && !next[f.key]).map((f) => f.label);
    if (enabled && missing.length) throw new BadRequestException(`À renseigner : ${missing.join(', ')}`);
    if (provider === 'merchant_code' && enabled && !def.fields.some((f) => f.key !== 'instructions' && next[f.key])) {
      throw new BadRequestException('Renseignez au moins un numéro marchand');
    }
    const mode = body.mode === 'live' ? 'live' : body.mode === 'test' ? 'test' : existing?.mode ?? 'test';
    const settings: Values = {};
    const secrets: Values = {};
    for (const f of def.fields) if (next[f.key]) (f.secret ? secrets : settings)[f.key] = next[f.key];
    const row = existing ?? this.repo.create({ tenantId: tenant.id, provider });
    Object.assign(row, {
      mode,
      enabled,
      settings,
      secrets: Object.keys(secrets).length ? sealText(JSON.stringify(secrets)) : '',
      updatedBy: actorId,
      // de nouveaux identifiants invalident le dernier test
      ...(JSON.stringify(current) !== JSON.stringify(next) || existing?.mode !== mode ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {}),
    });
    const saved = await this.repo.save(row);
    this.cache.delete(`${tenant.id}:${provider}`);
    return saved;
  }

  async remove(tenantId: string, provider: string) {
    await this.repo.delete({ tenantId, provider });
    this.cache.delete(`${tenantId}:${provider}`);
  }

  async recordTest(c: PaymentConnection, r: { ok: boolean; message: string }) {
    await this.repo.update({ id: c.id }, { lastTestAt: new Date(), lastTestOk: r.ok, lastTestMessage: r.message.slice(0, 300) });
  }

  /** Les secrets sont-ils réellement chiffrés (clé configurée) ? */
  encrypted() {
    return !!encryptionKey();
  }

  /** Instance du fournisseur pour cette marque (connexion active), sinon undefined */
  async instance(tenant: Tenant, name: string): Promise<PaymentProvider | undefined> {
    // l'API Transfert CinetPay réutilise la connexion CinetPay de la marque
    const source = name === 'cinetpay_transfer' ? 'cinetpay' : name;
    if (!providerDef(source)) return undefined;
    const key = `${tenant.id}:${name}`;
    const c = await this.find(tenant.id, source);
    if (!c || !c.enabled) {
      this.cache.delete(key);
      return undefined;
    }
    const hit = this.cache.get(key);
    if (hit && hit.stamp === c.updatedAt.getTime()) return hit.p;
    const p = this.build(name, this.values(c), c.mode, tenant);
    if (p) this.cache.set(key, { stamp: c.updatedAt.getTime(), mode: c.mode, p });
    return p;
  }

  /** Construit une instance à partir de valeurs (aussi utilisé pour tester avant d'enregistrer) */
  build(name: string, v: Values, mode: 'test' | 'live', tenant: Tenant): PaymentProvider | undefined {
    const publicUrl = this.cfg.get<string>('publicUrl')!;
    const base = (id: string) => v.baseUrl || defaultBaseUrl(id, mode, tenant.countryCode)!;
    switch (name) {
      case 'orange_money':
        return new OrangeMoneyProvider({
          clientId: v.clientId,
          clientSecret: v.clientSecret,
          merchantKey: v.merchantKey,
          baseUrl: base('orange_money'),
          tokenUrl: 'https://api.orange.com/oauth/v3/token',
          currency: mode === 'test' ? v.testCurrency || 'OUV' : undefined,
        });
      case 'wave':
        return new WaveProvider({ apiKey: v.apiKey, webhookSecret: v.webhookSecret, baseUrl: base('wave') });
      case 'airtel_money':
        return new AirtelMoneyProvider({
          clientId: v.clientId,
          clientSecret: v.clientSecret,
          baseUrl: base('airtel_money'),
          country: tenant.countryCode,
          disbursementPin: v.disbursementPin,
          pinPublicKey: v.pinPublicKey,
        });
      case 'cinetpay':
        return new CinetPayProvider({ apiKey: v.apiKey, siteId: v.siteId, baseUrl: base('cinetpay') });
      case 'cinetpay_transfer':
        if (!v.transferPassword) return undefined;
        return new CinetPayTransferProvider({
          apiKey: v.apiKey,
          password: v.transferPassword,
          baseUrl: this.cfg.get('payments.cinetpayTransfer.baseUrl') ?? 'https://client.cinetpay.com/v1',
          notifyUrl: `${publicUrl}/api/v1/payments/webhook/cinetpay_transfer/t/${tenant.id}`,
        });
      case 'moneroo':
        return new MonerooProvider({ secretKey: v.secretKey, webhookSecret: v.webhookSecret, baseUrl: base('moneroo') });
      case 'fedapay':
        return new FedaPayProvider({ secretKey: v.secretKey, baseUrl: base('fedapay') });
      case 'paydunya':
        return new PayDunyaProvider({ masterKey: v.masterKey, privateKey: v.privateKey, token: v.token, storeName: v.storeName || tenant.branding?.appName, baseUrl: base('paydunya') });
      case 'ipaymoney':
        return new IPayMoneyProvider({ publicKey: v.publicKey, secretKey: v.secretKey, scriptUrl: v.scriptUrl, publicUrl, mode });
      case 'merchant_code':
        return new MerchantCodeProvider({ ...v, publicUrl });
    }
    return undefined;
  }

  /** Mode (test ou production) d'une connexion, pour l'affichage des pages hébergées */
  async modeOf(tenantId: string, provider: string): Promise<'test' | 'live'> {
    return (await this.find(tenantId, provider))?.mode ?? 'live';
  }
}
