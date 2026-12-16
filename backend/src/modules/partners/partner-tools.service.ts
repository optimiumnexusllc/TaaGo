import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import Redis from 'ioredis';
import { DataSource, EntityManager, ILike, In, IsNull } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import {
  AuditLog,
  CatalogItem,
  Shop,
  Driver,
  Fleet,
  LeaseContract,
  Line,
  PARTNER_KINDS,
  PartnerApplication,
  PartnerKind,
  PROSPECT_STATUSES,
  Prospect,
  ProspectOptOut,
  ProspectStatus,
  Ride,
  ACTIVE_RIDE_STATUSES,
  User,
  UserRole,
  VehicleClass,
  VehicleOffer,
  VehicleOfferRequest,
} from '../../database/entities';
import { InjectRedis } from '../geo/redis.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';

// ------------------------------------------------------------------ réglages
/** Code de parc : 6 caractères sans 0/O ni 1/I, lisibles au téléphone */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const CODE_ATTEMPTS = 8;
/** Essais de code par chauffeur et par heure (anti-devinette) */
const JOIN_TRIES_PER_HOUR = 5;
/** Changements de parc (arrivée ou départ) par chauffeur et par jour */
const FLEET_CHANGES_PER_DAY = 3;
/** SMS d'arrivée ou de départ envoyés au gérant d'un parc, par jour */
const MANAGER_SMS_PER_DAY = 20;
/** Plaque : longueur de la colonne des contrats */
const PLATE_MAX = 20;
const LINE_NAME_MAX = 120;
/** Invitations au plus par prospect, toutes dates confondues */
const INVITES_PER_PROSPECT = 5;
const ONE_HOUR_S = 3600;
const ONE_DAY_S = 86_400;
const TWO_DAYS_S = 172_800;
/** Import d'une liste de prospects, invitations groupées */
const IMPORT_MAX = 500;
const BULK_INVITE_MAX = 100;
const LIST_MAX = 500;
/** SMS d'invitation envoyés par marque et par jour (coût et image de la marque) */
const DEFAULT_INVITES_PER_DAY = 300;
const NAME_MIN = 2;
const NAME_MAX = 120;
/** Spécialité d'un restaurant ou d'une boutique (« grillades », « épicerie ») */
const CATEGORY_MAX = 60;
/** Préparation proposée par défaut : un restaurant cuisine, une boutique emballe */
const RESTAURANT_PREP_MINUTES = 20;
const BOUTIQUE_PREP_MINUTES = 5;
/** Commerces au plus par propriétaire (comme dans la console) */
const SHOPS_PER_OWNER = 5;
const TEXT_MAX = 60;
const NOTES_MAX = 1000;
/** Offres de véhicules : bornes des montants en francs CFA */
const PRICE_MIN = 50_000;
const PRICE_MAX = 50_000_000;
const INSTALLMENT_MIN = 500;
const STOCK_MAX = 10_000;
const OFFER_LABEL_MAX = 120;
const OFFER_TEXT_MAX = 300;
const OFFERS_PER_DEALER = 50;
const PENDING_REQUESTS_PER_DRIVER = 3;
/** Ligne créée à la validation d'un opérateur : prix d'une place */
const SEAT_PRICE_MIN = 100;
const SEAT_PRICE_MAX = 1_000_000;
const LINE_CODE_DIGITS = 4;
/** Produit du catalogue créé à la validation d'un vendeur */
const UNIT_PRICE_MIN = 50;
const UNIT_PRICE_MAX = 5_000_000;
const CATALOG_CATEGORIES = ['gaz', 'eau', 'autre'] as const;
/** Violation d'une contrainte d'unicité PostgreSQL */
const PG_UNIQUE = '23505';
const DECIMAL_BASE = 10;
/** Tentatives numérotées 0..n-1, pour essayer des codes l'un après l'autre */
const attempts = (): number[] => Array.from({ length: CODE_ATTEMPTS }, (_, i) => i);

const KIND_LABELS: Record<PartnerKind, string> = {
  relay_point: 'point relais',
  vendor: 'vendeur du catalogue',
  fleet: 'gestionnaire de parc',
  line_operator: 'opérateur de ligne',
  school_transport: 'transport scolaire',
  carrier_company: 'société de transport',
  merchant: 'commerçant',
  vehicle_dealer: 'vendeur de véhicules',
  restaurant: 'restaurant',
  boutique: 'boutique',
};

/** Étapes que l'équipe peut fixer à la main ; « inscrit » et « actif » viennent aussi des candidatures */
const STATUS_ORDER = Object.fromEntries(PROSPECT_STATUSES.map((s, i) => [s, i])) as Record<ProspectStatus, number>;

export interface ProspectInput {
  readonly kind: string;
  readonly businessName: string;
  readonly phone: string;
  readonly contactName?: string;
  readonly category?: string;
  readonly district?: string;
  readonly notes?: string;
}

export interface ProspectPatch {
  readonly status?: string;
  readonly notes?: string;
  readonly kind?: string;
  readonly businessName?: string;
  readonly contactName?: string;
  readonly category?: string;
  readonly district?: string;
  readonly ownerId?: string | null;
  readonly optOut?: boolean;
}

export interface OfferInput {
  readonly label?: string;
  readonly vehicleClassCode?: string;
  readonly totalPrice?: number;
  readonly deposit?: number;
  readonly dailyInstallment?: number;
  readonly stock?: number | null;
  readonly description?: string;
  readonly active?: boolean;
}

export interface ImportReport {
  readonly created: number;
  readonly duplicates: number;
  readonly linked: number;
  readonly invalid: { readonly row: number; readonly reason: string }[];
}

export interface InviteResult {
  readonly id: string;
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
}

const clean = (v: string | undefined | null, max: number): string | null => {
  const t = (v ?? '').trim();
  return t ? t.slice(0, max) : null;
};

const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Erreur 429 avec un code lisible par les apps */
const tooMany = (message: string, code: string): HttpException => new HttpException({ message, code }, HttpStatus.TOO_MANY_REQUESTS);

/**
 * Outils d'intégration des partenaires :
 * - code d'invitation des parcs (les chauffeurs s'y rattachent seuls) ;
 * - prospects suivis par l'équipe, invités par SMS, rattachés à leur candidature ;
 * - offres des vendeurs de véhicules et contrats de location-vente créés à partir d'elles.
 */
@Injectable()
export class PartnerToolsService {
  private readonly log = new Logger('PartnerTools');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRedis() private readonly redis: Redis,
    private readonly tenants: TenantsService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
  ) {}

  /** Compteur à durée fixe, créé avec sa durée en une seule commande (jamais de compteur éternel) */
  private async bump(key: string, ttlS: number): Promise<number> {
    const res = await this.redis.multi().set(key, 0, 'EX', ttlS, 'NX').incr(key).exec();
    return Number(res?.[1]?.[1] ?? 0);
  }

  // ================================================================== codes de parc
  private newCode(): string {
    return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length))).join('');
  }

  /** Attribue un nouveau code unique dans la marque (en remplaçant l'ancien) */
  async assignCode(m: EntityManager, fleet: Fleet): Promise<string> {
    const found = await attempts().reduce<Promise<string | null>>(async (prev) => {
      const done = await prev;
      if (done) return done;
      const code = this.newCode();
      return (await m.exists(Fleet, { where: { tenantId: fleet.tenantId, inviteCode: code } })) ? null : code;
    }, Promise.resolve(null));
    if (!found) throw new ConflictException('Impossible de créer un code de parc, réessayez');
    await m.update(Fleet, { id: fleet.id }, { inviteCode: found });
    return found;
  }

  /** Code existant, ou créé pour un parc qui n'en avait pas encore */
  async ensureCode(fleet: Fleet): Promise<string> {
    if (fleet.inviteCode) return fleet.inviteCode;
    // parc créé avant les codes : un seul code retenu même si la page est ouverte deux fois
    const code = this.newCode();
    try {
      const res = await this.ds.getRepository(Fleet).update({ id: fleet.id, inviteCode: IsNull() }, { inviteCode: code });
      if (res.affected) return code;
    } catch (e) {
      if ((e as { code?: string }).code !== PG_UNIQUE) throw e;
    }
    const again = await this.ds.getRepository(Fleet).findOneByOrFail({ id: fleet.id });
    return again.inviteCode ?? this.assignCode(this.ds.manager, again);
  }

  /** Nouveau code : l'ancien ne marche plus (code diffusé trop largement) */
  async regenerateCode(fleetId: string, check: (f: Fleet) => void): Promise<{ inviteCode: string }> {
    const fleet = await this.ds.getRepository(Fleet).findOneBy({ id: fleetId });
    if (!fleet) throw new NotFoundException();
    check(fleet);
    return { inviteCode: await this.assignCode(this.ds.manager, fleet) };
  }

  /** Code saisi tel que dicté : majuscules, sans espaces ni tirets */
  private static normalizeCode(raw: string): string {
    // retire espaces, tirets et points ajoutés en recopiant le code :
    // « ab-c 12.3 » devient « ABC123 » ; les lettres et chiffres restent (« X » n'est pas retiré).
    // https://regex101.com/?regex=%5B%5Cs.-%5D&testString=ab-c%2012.3&flags=g
    return String(raw ?? '').toUpperCase().replace(/[\s.-]/g, '');
  }

  private async driverOf(u: AuthUser): Promise<Driver> {
    const d = await this.ds.getRepository(Driver).findOne({ where: { userId: u.sub } });
    if (!d || (u.tenantId && d.tenantId !== u.tenantId)) throw new NotFoundException('Profil chauffeur introuvable');
    return d;
  }

  async myFleet(u: AuthUser): Promise<{ id: string; name: string } | null> {
    const d = await this.driverOf(u);
    if (!d.fleetId) return null;
    const f = await this.ds.getRepository(Fleet).findOneBy({ id: d.fleetId });
    return f ? { id: f.id, name: f.name } : null;
  }

  /** Le chauffeur se rattache au parc dont il a reçu le code */
  async joinFleet(u: AuthUser, rawCode: string): Promise<{ id: string; name: string }> {
    const d = await this.driverOf(u);
    // tous les essais comptent, réussis ou non : rejoindre puis quitter ne remet pas le compteur à zéro
    const tries = await this.bump(`fleetjoin:${u.sub}`, ONE_HOUR_S);
    if (tries > JOIN_TRIES_PER_HOUR) throw tooMany('Trop d’essais de code : réessayez dans une heure', 'TOO_MANY_ATTEMPTS');
    const code = PartnerToolsService.normalizeCode(rawCode);
    const fleet = code.length === CODE_LENGTH
      ? await this.ds.getRepository(Fleet).findOne({ where: { tenantId: d.tenantId, inviteCode: code, active: true } })
      : null;
    if (!fleet) throw new NotFoundException({ message: 'Code de parc inconnu : vérifiez-le auprès de votre gérant', code: 'FLEET_CODE' });
    if (d.fleetId === fleet.id) return { id: fleet.id, name: fleet.name };
    if (d.fleetId) {
      throw new ConflictException({ message: 'Vous êtes déjà rattaché à un autre parc : quittez-le d’abord', code: 'FLEET_ALREADY' });
    }
    await this.fleetChange(u.sub);
    // rattachement conditionnel : deux codes saisis en même temps ne rattachent qu'à un seul parc
    const res = await this.ds.getRepository(Driver).update({ id: d.id, fleetId: IsNull() }, { fleetId: fleet.id });
    if (!res.affected) throw new ConflictException({ message: 'Vous êtes déjà rattaché à un autre parc : quittez-le d’abord', code: 'FLEET_ALREADY' });
    await this.ds.getRepository(AuditLog).save({ tenantId: d.tenantId, actorId: u.sub, action: 'fleet.join', entity: 'driver', entityId: d.id, data: { fleetId: fleet.id } });
    await this.tellManager(fleet, `un chauffeur a rejoint votre parc « ${fleet.name} » avec votre code.`);
    return { id: fleet.id, name: fleet.name };
  }

  async leaveFleet(u: AuthUser): Promise<{ left: boolean }> {
    const d = await this.driverOf(u);
    if (!d.fleetId) return { left: false };
    await this.fleetChange(u.sub);
    const fleet = await this.ds.getRepository(Fleet).findOneBy({ id: d.fleetId });
    await this.ds.getRepository(Driver).update({ id: d.id }, { fleetId: null });
    await this.ds.getRepository(AuditLog).save({ tenantId: d.tenantId, actorId: u.sub, action: 'fleet.leave', entity: 'driver', entityId: d.id, data: { fleetId: d.fleetId } });
    if (fleet) await this.tellManager(fleet, `un chauffeur a quitté votre parc « ${fleet.name} ».`);
    return { left: true };
  }

  /** Le gérant retire un chauffeur de son parc (ses courses passées restent comptées) */
  async removeDriver(actor: AuthUser, fleet: Fleet, driverId: string): Promise<{ removed: boolean }> {
    const res = await this.ds.getRepository(Driver).update({ id: driverId, fleetId: fleet.id }, { fleetId: null });
    if (!res.affected) throw new NotFoundException('Chauffeur absent de ce parc');
    await this.ds.getRepository(AuditLog).save({ tenantId: fleet.tenantId, actorId: actor.sub, action: 'fleet.remove_driver', entity: 'driver', entityId: driverId, data: { fleetId: fleet.id } });
    return { removed: true };
  }

  /** Changer de parc reste rare : 3 arrivées ou départs par jour */
  private async fleetChange(userId: string): Promise<void> {
    if ((await this.bump(`fleetchg:${userId}`, ONE_DAY_S)) > FLEET_CHANGES_PER_DAY) {
      throw tooMany('Trop de changements de parc aujourd’hui : réessayez demain', 'TOO_MANY_CHANGES');
    }
  }

  private async tellManager(fleet: Fleet, text: string): Promise<void> {
    // plafond par parc : pas d'avalanche de SMS au gérant
    if ((await this.bump(`fleetsms:${fleet.id}`, ONE_DAY_S)) > MANAGER_SMS_PER_DAY) return;
    const tenant = await this.tenants.byId(fleet.tenantId);
    const manager = fleet.managerUserId ? await this.ds.getRepository(User).findOneBy({ id: fleet.managerUserId }) : null;
    const to = manager?.phone ?? fleet.phone;
    if (to) await this.notifications.sendSms(to, `${tenant.branding.appName} : ${text}`).catch(() => undefined);
  }

  // ================================================================== prospects
  async listProspects(tenantId: string | undefined, f: { status?: string; kind?: string; q?: string }): Promise<{ items: Prospect[]; counts: Record<string, number> }> {
    const base = { ...(tenantId && { tenantId }) };
    const where = {
      ...base,
      ...(f.status && (PROSPECT_STATUSES as readonly string[]).includes(f.status) && { status: f.status as ProspectStatus }),
      ...(f.kind && (PARTNER_KINDS as readonly string[]).includes(f.kind) && { kind: f.kind as PartnerKind }),
    };
    const q = clean(f.q, TEXT_MAX);
    // recherche sans jokers SQL fournis par l'utilisateur : retire « % », « _ » et « \ »
    // (« 50%_off » devient « 50off » ; « Boutique » reste tel quel).
    // https://regex101.com/?regex=%5B%25_%5C%5C%5D&testString=50%25_off&flags=g
    const like = q ? `%${q.replace(/[%_\\]/g, '')}%` : null;
    const items = await this.ds.getRepository(Prospect).find({
      where: like ? [{ ...where, businessName: ILike(like) }, { ...where, phone: ILike(like) }, { ...where, district: ILike(like) }] : where,
      order: { updatedAt: 'DESC' },
      take: LIST_MAX,
    });
    const rows: { status: string; n: string }[] = await this.ds.getRepository(Prospect)
      .createQueryBuilder('p')
      .select('p.status', 'status')
      .addSelect('COUNT(*)', 'n')
      .where(tenantId ? 'p.tenantId = :tenantId' : '1=1', { tenantId })
      .groupBy('p.status')
      .getRawMany();
    const counts = Object.fromEntries(PROSPECT_STATUSES.map((s) => [s, Number(rows.find((r) => r.status === s)?.n ?? 0)]));
    return { items, counts };
  }

  /** Import d'une liste (tableur collé ou fichier) : numéros du pays seulement, doublons ignorés */
  async importProspects(actor: AuthUser, tenantId: string, items: readonly ProspectInput[]): Promise<ImportReport> {
    if (!items.length) throw new BadRequestException('Liste vide');
    if (items.length > IMPORT_MAX) throw new BadRequestException(`Au plus ${IMPORT_MAX} lignes par import`);
    const tenant = await this.tenants.byId(tenantId);
    const invalid: { row: number; reason: string }[] = [];
    const valid: { row: number; p: Partial<Prospect> }[] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    items.forEach((it, i) => {
      const row = i + 1;
      const kind = String(it.kind ?? '').trim();
      if (!(PARTNER_KINDS as readonly string[]).includes(kind)) return void invalid.push({ row, reason: `type inconnu « ${kind} »` });
      const name = clean(it.businessName, NAME_MAX);
      if (!name || name.length < NAME_MIN) return void invalid.push({ row, reason: 'nom manquant' });
      let phone: string;
      try {
        phone = normalizePhone(String(it.phone ?? ''), tenant.phonePrefix);
      } catch (e) {
        return void invalid.push({ row, reason: (e as Error).message });
      }
      if (seen.has(phone)) return void duplicates++;
      seen.add(phone);
      valid.push({
        row,
        p: {
          tenantId, kind: kind as PartnerKind, businessName: name, phone,
          contactName: clean(it.contactName, NAME_MAX), category: clean(it.category, TEXT_MAX), district: clean(it.district, TEXT_MAX),
          notes: clean(it.notes, NOTES_MAX), ownerId: actor.sub, status: 'to_contact',
        },
      });
    });
    let created = 0;
    let linked = 0;
    if (valid.length) {
      const existing = await this.ds.getRepository(Prospect).find({ where: { tenantId, phone: In(valid.map((v) => v.p.phone!)) }, select: ['phone'] });
      const known = new Set(existing.map((e) => e.phone));
      const stopped = new Set((await this.ds.getRepository(ProspectOptOut).find({ where: { tenantId, phone: In(valid.map((v) => v.p.phone!)) }, select: ['phone'] })).map((o) => o.phone));
      const fresh = valid.filter((v) => !known.has(v.p.phone!)).map((v) => (stopped.has(v.p.phone!) ? { ...v, p: { ...v.p, optOut: true } } : v));
      duplicates += valid.length - fresh.length;
      if (fresh.length) {
        const res = await this.ds.createQueryBuilder().insert().into(Prospect).values(fresh.map((v) => v.p)).orIgnore().returning(['id', 'phone']).execute();
        const inserted = res.raw as { id: string; phone: string }[];
        created = inserted.length;
        duplicates += fresh.length - inserted.length;
        // entreprise déjà inscrite avec ce numéro : on la rattache tout de suite
        const flags = await inserted.reduce<Promise<boolean[]>>(async (acc, r) => [...(await acc), await this.linkExisting(tenantId, r.id, r.phone)], Promise.resolve([]));
        linked = flags.filter(Boolean).length;
      }
    }
    return { created, duplicates, linked, invalid };
  }

  private async linkExisting(tenantId: string, prospectId: string, phone: string): Promise<boolean> {
    const user = await this.ds.getRepository(User).findOne({ where: { tenantId, phone }, select: ['id'] });
    if (!user) return false;
    const app = await this.ds.getRepository(PartnerApplication).findOne({ where: { userId: user.id }, order: { createdAt: 'DESC' } });
    const status: ProspectStatus = app?.status === 'approved' ? 'active' : 'signed_up';
    await this.ds.getRepository(Prospect).update({ id: prospectId }, { userId: user.id, applicationId: app?.id ?? null, status });
    return true;
  }

  async getProspect(id: string): Promise<Prospect> {
    const p = await this.ds.getRepository(Prospect).findOneBy({ id });
    if (!p) throw new NotFoundException();
    return p;
  }

  async updateProspect(p: Prospect, patch: ProspectPatch): Promise<Prospect> {
    const changes: Partial<Prospect> = {};
    if (patch.status !== undefined) {
      if (!(PROSPECT_STATUSES as readonly string[]).includes(patch.status)) throw new BadRequestException('Étape inconnue');
      changes.status = patch.status as ProspectStatus;
    }
    if (patch.kind !== undefined) {
      if (!(PARTNER_KINDS as readonly string[]).includes(patch.kind)) throw new BadRequestException('Type inconnu');
      changes.kind = patch.kind as PartnerKind;
    }
    if (patch.businessName !== undefined) {
      const name = clean(patch.businessName, NAME_MAX);
      if (!name || name.length < NAME_MIN) throw new BadRequestException('Nom trop court');
      changes.businessName = name;
    }
    if (patch.notes !== undefined) changes.notes = clean(patch.notes, NOTES_MAX);
    if (patch.contactName !== undefined) changes.contactName = clean(patch.contactName, NAME_MAX);
    if (patch.category !== undefined) changes.category = clean(patch.category, TEXT_MAX);
    if (patch.district !== undefined) changes.district = clean(patch.district, TEXT_MAX);
    // « ne plus contacter » ne se retire pas depuis la console : le consentement donné par STOP est respecté
    if (patch.optOut === false && p.optOut) throw new BadRequestException({ message: 'Cette entreprise a demandé à ne plus être contactée : ce choix ne s’annule pas depuis la console', code: 'OPT_OUT_LOCKED' });
    if (patch.optOut === true && !p.optOut) {
      changes.optOut = true;
      await this.ds.createQueryBuilder().insert().into(ProspectOptOut).values({ tenantId: p.tenantId, phone: p.phone, source: 'team' }).orIgnore().execute();
    }
    if (patch.ownerId !== undefined) {
      if (patch.ownerId) {
        // le suivi ne se confie qu'à un membre de l'équipe de la même marque
        const owner = await this.ds.getRepository(User).findOne({ where: { id: patch.ownerId, tenantId: p.tenantId, role: In([UserRole.ADMIN, UserRole.SUPPORT]) } });
        if (!owner) throw new BadRequestException({ message: 'Membre de l’équipe inconnu dans cette marque', code: 'FOREIGN_REF' });
      }
      changes.ownerId = patch.ownerId || null;
    }
    if (Object.keys(changes).length) await this.ds.getRepository(Prospect).update({ id: p.id }, changes);
    return this.getProspect(p.id);
  }

  async removeProspect(p: Prospect): Promise<{ deleted: boolean }> {
    await this.ds.getRepository(Prospect).delete({ id: p.id });
    return { deleted: true };
  }

  /** SMS d'invitation : au plus un par prospect et par jour, plafond quotidien par marque */
  async invite(p: Prospect): Promise<InviteResult> {
    if (p.optOut || (await this.ds.getRepository(ProspectOptOut).exists({ where: { tenantId: p.tenantId, phone: p.phone } }))) {
      return { id: p.id, ok: false, code: 'OPT_OUT', message: 'A demandé à ne plus être contacté' };
    }
    if (p.inviteCount >= INVITES_PER_PROSPECT) return { id: p.id, ok: false, code: 'INVITE_LIMIT', message: `Déjà invité ${INVITES_PER_PROSPECT} fois : passez le voir` };
    if (p.status === 'refused' || p.status === 'active') return { id: p.id, ok: false, code: 'NOT_INVITABLE', message: 'Prospect refusé ou déjà actif' };
    const once = await this.redis.set(`prospinv:${p.id}`, '1', 'EX', ONE_DAY_S, 'NX');
    if (!once) return { id: p.id, ok: false, code: 'INVITE_TOO_SOON', message: 'Déjà invité ces dernières 24 heures' };
    const day = new Date().toISOString().slice(0, 10);
    const capKey = `prospinvday:${p.tenantId}:${day}`;
    const sent = await this.redis.incr(capKey);
    if (sent === 1) await this.redis.expire(capKey, TWO_DAYS_S);
    const cap = Number(process.env.PROSPECT_INVITES_PER_DAY) || DEFAULT_INVITES_PER_DAY;
    if (sent > cap) {
      await this.redis.del(`prospinv:${p.id}`);
      return { id: p.id, ok: false, code: 'DAILY_CAP', message: `Plafond de ${cap} invitations par jour atteint` };
    }
    const tenant = await this.tenants.byId(p.tenantId);
    const app = tenant.branding.appName;
    const url = tenant.branding.passengerAppUrl ? ` : ${tenant.branding.passengerAppUrl}` : '';
    const text = `${app} : bonjour ${p.businessName}, devenez partenaire ${app} (${KIND_LABELS[p.kind]}). Installez l’app ${app}${url}, puis Mon compte > Devenir partenaire. Répondez STOP pour ne plus être contacté.`;
    try {
      await this.notifications.sendSms(p.phone, text);
    } catch (e) {
      await this.redis.del(`prospinv:${p.id}`);
      await this.redis.decr(capKey);
      this.log.warn(`Invitation ${p.id} non envoyée : ${(e as Error).message}`);
      return { id: p.id, ok: false, code: 'SMS_FAILED', message: 'SMS non envoyé' };
    }
    await this.ds.getRepository(Prospect).createQueryBuilder().update()
      .set({ inviteCount: () => '"inviteCount" + 1', invitedAt: new Date(), ...(p.status === 'to_contact' && { status: 'contacted' as ProspectStatus }) })
      .where('id = :id', { id: p.id })
      .execute();
    return { id: p.id, ok: true };
  }

  async inviteMany(tenantId: string | undefined, ids: readonly string[]): Promise<InviteResult[]> {
    if (!ids.length || ids.length > BULK_INVITE_MAX) throw new BadRequestException(`Entre 1 et ${BULK_INVITE_MAX} prospects par envoi`);
    const list = await this.ds.getRepository(Prospect).find({ where: { id: In([...new Set(ids)]), ...(tenantId && { tenantId }) } });
    // l'un après l'autre : le plafond quotidien reste exact
    return list.reduce<Promise<InviteResult[]>>(async (acc, p) => [...(await acc), await this.invite(p)], Promise.resolve([]));
  }

  /** Candidature déposée : le prospect au même numéro passe à « inscrit » */
  async onApplication(app: PartnerApplication, phone: string | undefined | null): Promise<void> {
    if (!phone) return;
    const p = await this.ds.getRepository(Prospect).findOne({ where: { tenantId: app.tenantId, phone } });
    if (!p || p.status === 'refused') return;
    const status: ProspectStatus = STATUS_ORDER[p.status] < STATUS_ORDER.signed_up ? 'signed_up' : p.status;
    await this.ds.getRepository(Prospect).update({ id: p.id }, { userId: app.userId, applicationId: app.id, status });
  }

  /** Candidature acceptée : le prospect rattaché devient « actif » */
  async onApproval(app: PartnerApplication): Promise<void> {
    // par compte : la candidature acceptée n'est pas forcément la dernière déposée
    await this.ds.getRepository(Prospect).update({ tenantId: app.tenantId, userId: app.userId }, { status: 'active' });
  }

  /**
   * Réponse STOP : le numéro n'est plus jamais invité, même s'il est supprimé puis réimporté.
   * Vrai si ce numéro est un prospect de la marque.
   */
  async optOutPhone(tenantId: string, phone: string): Promise<boolean> {
    const res = await this.ds.getRepository(Prospect).update({ tenantId, phone }, { optOut: true });
    if (res.affected) await this.ds.createQueryBuilder().insert().into(ProspectOptOut).values({ tenantId, phone, source: 'sms' }).orIgnore().execute();
    return Boolean(res.affected);
  }

  /** Un numéro démarché peut-il dire STOP sans annuler une course en cours ? */
  async hasActiveRide(tenantId: string, phone: string): Promise<boolean> {
    const u = await this.ds.getRepository(User).findOne({ where: { tenantId, phone }, select: ['id'] });
    if (!u) return false;
    return this.ds.getRepository(Ride).exists({ where: { passengerId: u.id, status: In(ACTIVE_RIDE_STATUSES) } });
  }

  // ================================================================== offres de véhicules
  /** Le compte est-il un vendeur de véhicules accepté par la marque ? */
  private async dealerName(u: AuthUser): Promise<string> {
    if (!u.tenantId) throw new ForbiddenException();
    const app = await this.ds.getRepository(PartnerApplication).findOne({ where: { userId: u.sub, kind: 'vehicle_dealer', status: 'approved', tenantId: u.tenantId }, order: { reviewedAt: 'DESC' } });
    if (!app) throw new ForbiddenException({ message: 'Réservé aux vendeurs de véhicules acceptés par la marque', code: 'NOT_DEALER' });
    return app.businessName;
  }

  private async checkOffer(tenantId: string, o: OfferInput, partial: boolean, current?: VehicleOffer): Promise<Partial<VehicleOffer>> {
    const out: Partial<VehicleOffer> = {};
    if (o.label !== undefined || !partial) {
      const label = clean(o.label, OFFER_LABEL_MAX);
      if (!label || label.length < NAME_MIN) throw new BadRequestException('Indiquez le véhicule (marque, modèle)');
      out.label = label;
    }
    if (o.vehicleClassCode !== undefined || !partial) {
      const code = String(o.vehicleClassCode ?? '');
      if (!(await this.ds.getRepository(VehicleClass).exists({ where: { tenantId, code } }))) throw new BadRequestException({ message: 'Catégorie de véhicule inconnue', code: 'FOREIGN_REF' });
      out.vehicleClassCode = code;
    }
    if (o.totalPrice !== undefined || !partial) {
      if (!isIntIn(o.totalPrice, PRICE_MIN, PRICE_MAX)) throw new BadRequestException(`Prix total : entre ${PRICE_MIN} et ${PRICE_MAX} FCFA`);
      out.totalPrice = o.totalPrice;
    }
    const total = out.totalPrice ?? current?.totalPrice ?? 0;
    if (o.deposit !== undefined) {
      if (!isIntIn(o.deposit, 0, total)) throw new BadRequestException('Apport : entre 0 et le prix total');
      out.deposit = o.deposit;
    }
    if (o.dailyInstallment !== undefined || !partial) {
      if (!isIntIn(o.dailyInstallment, INSTALLMENT_MIN, total)) throw new BadRequestException(`Échéance journalière : entre ${INSTALLMENT_MIN} FCFA et le prix total`);
      out.dailyInstallment = o.dailyInstallment;
    }
    if ((out.deposit ?? current?.deposit ?? 0) > total) throw new BadRequestException('Apport supérieur au prix total');
    if ((out.dailyInstallment ?? current?.dailyInstallment ?? 0) > total) throw new BadRequestException('Échéance journalière supérieure au prix total');
    if (o.stock !== undefined) {
      if (o.stock !== null && !isIntIn(o.stock, 0, STOCK_MAX)) throw new BadRequestException('Stock invalide');
      out.stock = o.stock;
    }
    if (o.description !== undefined) out.description = clean(o.description, OFFER_TEXT_MAX);
    if (o.active !== undefined) out.active = Boolean(o.active);
    return out;
  }

  async myOffers(u: AuthUser): Promise<VehicleOffer[]> {
    await this.dealerName(u);
    return this.ds.getRepository(VehicleOffer).find({ where: { dealerUserId: u.sub }, order: { createdAt: 'DESC' } });
  }

  async createOffer(u: AuthUser, o: OfferInput): Promise<VehicleOffer> {
    const dealerName = await this.dealerName(u);
    if ((await this.ds.getRepository(VehicleOffer).count({ where: { dealerUserId: u.sub } })) >= OFFERS_PER_DEALER) {
      throw new BadRequestException(`Au plus ${OFFERS_PER_DEALER} offres par vendeur`);
    }
    const fields = await this.checkOffer(u.tenantId!, o, false);
    const repo = this.ds.getRepository(VehicleOffer);
    return repo.save(repo.create({ ...fields, tenantId: u.tenantId!, dealerUserId: u.sub, dealerName }));
  }

  async updateOffer(u: AuthUser, id: string, o: OfferInput): Promise<VehicleOffer> {
    await this.dealerName(u);
    const offer = await this.ds.getRepository(VehicleOffer).findOneBy({ id, dealerUserId: u.sub });
    if (!offer) throw new NotFoundException();
    const fields = await this.checkOffer(offer.tenantId, o, true, offer);
    if (Object.keys(fields).length) await this.ds.getRepository(VehicleOffer).update({ id }, fields);
    return this.ds.getRepository(VehicleOffer).findOneByOrFail({ id });
  }

  /** Demandes reçues : prénom du chauffeur seulement, son numéro reste à l'équipe */
  async dealerRequests(u: AuthUser): Promise<{ id: string; offerId: string; label: string; status: string; driverFirstName: string; createdAt: Date }[]> {
    await this.dealerName(u);
    const offers = await this.ds.getRepository(VehicleOffer).find({ where: { dealerUserId: u.sub }, select: ['id', 'label'] });
    if (!offers.length) return [];
    const reqs = await this.ds.getRepository(VehicleOfferRequest).find({ where: { offerId: In(offers.map((x) => x.id)) }, order: { createdAt: 'DESC' }, take: LIST_MAX });
    const drivers = reqs.length ? await this.ds.getRepository(Driver).find({ where: { id: In(reqs.map((r) => r.driverId)) }, relations: { user: true } }) : [];
    return reqs.map((r) => ({
      id: r.id,
      offerId: r.offerId,
      label: offers.find((x) => x.id === r.offerId)?.label ?? '',
      status: r.status,
      driverFirstName: drivers.find((d) => d.id === r.driverId)?.user?.firstName || 'Chauffeur',
      createdAt: r.createdAt,
    }));
  }

  /** Offres visibles des chauffeurs de la marque */
  async offersForDrivers(u: AuthUser): Promise<VehicleOffer[]> {
    const d = await this.driverOf(u);
    return this.ds.getRepository(VehicleOffer).find({ where: { tenantId: d.tenantId, active: true }, order: { dailyInstallment: 'ASC' }, take: LIST_MAX });
  }

  async requestOffer(u: AuthUser, offerId: string, note?: string): Promise<VehicleOfferRequest> {
    const d = await this.driverOf(u);
    const offer = await this.ds.getRepository(VehicleOffer).findOneBy({ id: offerId, tenantId: d.tenantId, active: true });
    if (!offer) throw new NotFoundException('Offre indisponible');
    if (offer.stock === 0) throw new BadRequestException({ message: 'Plus de véhicule disponible pour cette offre', code: 'OUT_OF_STOCK' });
    let saved: VehicleOfferRequest;
    try {
      saved = await this.ds.transaction(async (m) => {
        // chauffeur verrouillé : des demandes simultanées ne dépassent pas la limite
        await m.findOne(Driver, { where: { id: d.id }, lock: { mode: 'pessimistic_write' } });
        const pending = await m.count(VehicleOfferRequest, { where: { driverId: d.id, status: 'pending' } });
        if (pending >= PENDING_REQUESTS_PER_DRIVER) throw new BadRequestException({ message: `Au plus ${PENDING_REQUESTS_PER_DRIVER} demandes en attente`, code: 'TOO_MANY' });
        // montants vus par le chauffeur : le contrat les reprendra, même si le vendeur change son offre
        return m.save(m.create(VehicleOfferRequest, {
          tenantId: d.tenantId, offerId, driverId: d.id, status: 'pending', note: clean(note, OFFER_TEXT_MAX),
          totalPrice: offer.totalPrice, deposit: offer.deposit, dailyInstallment: offer.dailyInstallment,
        }));
      });
    } catch (e) {
      // l'index unique « une demande en attente par offre et par chauffeur » protège des doubles envois
      if ((e as { code?: string }).code === PG_UNIQUE) throw new ConflictException({ message: 'Demande déjà envoyée pour cette offre', code: 'ALREADY_REQUESTED' });
      throw e;
    }
    this.rt.toAdmins(d.tenantId, 'vehicle:request', { id: saved.id, offerId });
    const dealer = await this.ds.getRepository(User).findOneBy({ id: offer.dealerUserId });
    await this.notifications.push(dealer?.passengerPushToken ?? dealer?.pushToken, 'Nouvelle demande', 'Un chauffeur s’intéresse à une de vos offres : ouvrez l’app.', { type: 'vehicle_request', id: saved.id }).catch(() => undefined);
    return saved;
  }

  async myRequests(u: AuthUser): Promise<(VehicleOfferRequest & { offer: VehicleOffer | null })[]> {
    const d = await this.driverOf(u);
    const reqs = await this.ds.getRepository(VehicleOfferRequest).find({ where: { driverId: d.id }, order: { createdAt: 'DESC' }, take: LIST_MAX });
    const offers = reqs.length ? await this.ds.getRepository(VehicleOffer).find({ where: { id: In(reqs.map((r) => r.offerId)) } }) : [];
    return reqs.map((r) => ({ ...r, offer: offers.find((o) => o.id === r.offerId) ?? null }));
  }

  async adminOffers(tenantId: string | undefined): Promise<VehicleOffer[]> {
    return this.ds.getRepository(VehicleOffer).find({ where: { ...(tenantId && { tenantId }) }, order: { createdAt: 'DESC' }, take: LIST_MAX });
  }

  async adminRequests(tenantId: string | undefined, status?: string): Promise<{ id: string; status: string; createdAt: Date; note: string | null; decisionNote: string | null; amounts: { totalPrice: number; deposit: number; dailyInstallment: number }; offer: VehicleOffer | null; driver: { id: string; name: string; phone: string | null } | null; leaseContractId: string | null }[]> {
    const reqs = await this.ds.getRepository(VehicleOfferRequest).find({
      where: { ...(tenantId && { tenantId }), ...(status && ['pending', 'contracted', 'declined'].includes(status) && { status: status as VehicleOfferRequest['status'] }) },
      order: { createdAt: 'DESC' },
      take: LIST_MAX,
    });
    if (!reqs.length) return [];
    const offers = await this.ds.getRepository(VehicleOffer).find({ where: { id: In(reqs.map((r) => r.offerId)) } });
    const drivers = await this.ds.getRepository(Driver).find({ where: { id: In(reqs.map((r) => r.driverId)) }, relations: { user: true } });
    return reqs.map((r) => {
      const d = drivers.find((x) => x.id === r.driverId);
      return {
        id: r.id, status: r.status, createdAt: r.createdAt, note: r.note ?? null, decisionNote: r.decisionNote ?? null, leaseContractId: r.leaseContractId ?? null,
        amounts: { totalPrice: r.totalPrice, deposit: r.deposit, dailyInstallment: r.dailyInstallment },
        offer: offers.find((o) => o.id === r.offerId) ?? null,
        driver: d ? { id: d.id, name: `${d.user?.firstName ?? ''} ${d.user?.lastName ?? ''}`.trim() || '—', phone: d.user?.phone ?? null } : null,
      };
    });
  }

  /**
   * Contrat de location-vente créé à partir de la demande : montants vus par le chauffeur en la faisant,
   * stock décompté atomiquement, demande traitée une seule fois. Aucun argent ne bouge ici :
   * les échéances sont prélevées ensuite par le traitement quotidien existant.
   */
  async contractFromRequest(actor: AuthUser, id: string, extra: { plate?: string; graceDays?: number }, check: (tenantId: string) => void): Promise<LeaseContract> {
    const result = await this.ds.transaction(async (m) => {
      const req = await m.findOne(VehicleOfferRequest, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!req) throw new NotFoundException();
      check(req.tenantId);
      if (req.status !== 'pending') throw new BadRequestException({ message: 'Demande déjà traitée', code: 'ALREADY_DECIDED' });
      const offer = await m.findOne(VehicleOffer, { where: { id: req.offerId }, lock: { mode: 'pessimistic_write' } });
      if (!offer || !offer.active) throw new BadRequestException({ message: 'Offre retirée par le vendeur', code: 'OFFER_INACTIVE' });
      if (offer.stock != null) {
        if (offer.stock <= 0) throw new BadRequestException({ message: 'Plus de véhicule disponible pour cette offre', code: 'OUT_OF_STOCK' });
        await m.update(VehicleOffer, { id: offer.id }, { stock: offer.stock - 1 });
      }
      const graceDays = extra.graceDays ?? undefined;
      const lease = await m.save(m.create(LeaseContract, {
        tenantId: req.tenantId, driverId: req.driverId, vehicleLabel: offer.label, plate: clean(extra.plate, PLATE_MAX),
        totalPrice: req.totalPrice, deposit: req.deposit, dailyInstallment: req.dailyInstallment,
        offerId: offer.id, dealerUserId: offer.dealerUserId, status: 'active', ...(graceDays !== undefined && { graceDays }),
      }));
      await m.update(VehicleOfferRequest, { id }, { status: 'contracted', leaseContractId: lease.id });
      await m.save(m.create(AuditLog, { tenantId: req.tenantId, actorId: actor.sub, action: 'vehicle.contract', entity: 'lease_contract', entityId: lease.id, data: { requestId: id, offerId: offer.id } }));
      return { lease, req, offer };
    });
    await this.tellRequestParties(result.req, result.offer, `contrat de location-vente signé pour « ${result.offer.label} ».`);
    return result.lease;
  }

  async declineRequest(actor: AuthUser, id: string, note: string, check: (tenantId: string) => void): Promise<VehicleOfferRequest> {
    const reason = clean(note, OFFER_TEXT_MAX);
    if (!reason) throw new BadRequestException({ message: 'Indiquez le motif : il est envoyé au chauffeur', code: 'REASON_REQUIRED' });
    const req = await this.ds.getRepository(VehicleOfferRequest).findOneBy({ id });
    if (!req) throw new NotFoundException();
    check(req.tenantId);
    const res = await this.ds.getRepository(VehicleOfferRequest).update({ id, status: 'pending' }, { status: 'declined', decisionNote: reason });
    if (!res.affected) throw new BadRequestException({ message: 'Demande déjà traitée', code: 'ALREADY_DECIDED' });
    await this.ds.getRepository(AuditLog).save({ tenantId: req.tenantId, actorId: actor.sub, action: 'vehicle.decline', entity: 'vehicle_offer_request', entityId: id, data: { reason } });
    const offer = await this.ds.getRepository(VehicleOffer).findOneBy({ id: req.offerId });
    if (offer) await this.tellRequestParties(req, offer, `demande non retenue pour « ${offer.label} ». Motif : ${reason}`, false);
    return this.ds.getRepository(VehicleOfferRequest).findOneByOrFail({ id });
  }

  private async tellRequestParties(req: VehicleOfferRequest, offer: VehicleOffer, text: string, dealerToo = true): Promise<void> {
    const tenant = await this.tenants.byId(req.tenantId);
    const driver = await this.ds.getRepository(Driver).findOne({ where: { id: req.driverId }, relations: { user: true } });
    const msg = `${tenant.branding.appName} : ${text}`;
    if (driver?.user) {
      // push neutre (il transite par Google) ; le détail part par SMS et dans l'app
      await this.notifications.push(driver.user.pushToken, 'Location-vente', 'Votre demande a une réponse : ouvrez l’app.', { type: 'vehicle_request', id: req.id }).catch(() => undefined);
      if (driver.user.phone) await this.notifications.sendSms(driver.user.phone, msg).catch(() => undefined);
    }
    if (dealerToo) {
      const dealer = await this.ds.getRepository(User).findOneBy({ id: offer.dealerUserId });
      await this.notifications.push(dealer?.passengerPushToken ?? dealer?.pushToken, 'Location-vente', 'Une demande sur vos offres a avancé : ouvrez l’app.', { type: 'vehicle_request', id: req.id }).catch(() => undefined);
    }
  }

  // ================================================================== créations à la validation
  /** Ligne créée en brouillon (inactive) à partir de la candidature d'un opérateur de ligne */
  async draftLine(m: EntityManager, app: PartnerApplication): Promise<string | null> {
    const origin = clean(String(app.details.origin ?? ''), TEXT_MAX);
    const destination = clean(String(app.details.destination ?? ''), TEXT_MAX);
    const seatPrice = Number(app.details.seatPrice);
    if (!origin || !destination || !isIntIn(seatPrice, SEAT_PRICE_MIN, SEAT_PRICE_MAX)) return null;
    const kind = app.details.lineKind === 'urban' ? 'urban' : 'intercity';
    const code = await attempts().reduce<Promise<string | null>>(async (prev) => {
      const done = await prev;
      if (done) return done;
      const c = `OP-${String(randomInt(DECIMAL_BASE ** LINE_CODE_DIGITS)).padStart(LINE_CODE_DIGITS, '0')}`;
      return (await m.exists(Line, { where: { tenantId: app.tenantId, code: c } })) ? null : c;
    }, Promise.resolve(null));
    if (!code) return null;
    const line = await m.save(m.create(Line, {
      tenantId: app.tenantId, cityId: app.cityId ?? null, kind, code, name: `${origin} – ${destination}`.slice(0, LINE_NAME_MAX),
      operatorName: app.businessName, operatorUserId: app.userId, origin, destination, seatPrice, active: false,
    }));
    return line.id;
  }

  /** Produit du catalogue créé en brouillon (inactif) à partir de la candidature d'un vendeur */
  async draftCatalogItem(m: EntityManager, app: PartnerApplication): Promise<string | null> {
    const product = clean(String(app.details.product ?? ''), NAME_MAX);
    const unitPrice = Number(app.details.unitPrice);
    if (!product || !isIntIn(unitPrice, UNIT_PRICE_MIN, UNIT_PRICE_MAX) || app.lat == null || app.lng == null) return null;
    const category = (CATALOG_CATEGORIES as readonly string[]).includes(String(app.details.category)) ? String(app.details.category) : 'autre';
    const item = await m.save(m.create(CatalogItem, {
      tenantId: app.tenantId, cityId: app.cityId ?? null, category, name: product, unitPrice, requiresEmptyReturn: category === 'gaz',
      vendorUserId: app.userId, vendorName: app.businessName, pickupLat: app.lat, pickupLng: app.lng, pickupAddress: app.address ?? null, active: false,
    }));
    return item.id;
  }

  /** Restaurant ou boutique créé en brouillon (hors vitrine) à partir de la candidature ; le commerce ajoute son menu */
  async draftShop(m: EntityManager, app: PartnerApplication): Promise<string | null> {
    if (app.lat == null || app.lng == null || (app.kind !== 'restaurant' && app.kind !== 'boutique')) return null;
    if ((await m.count(Shop, { where: { ownerUserId: app.userId } })) >= SHOPS_PER_OWNER) return null;
    const category = clean(String(app.details.category ?? ''), CATEGORY_MAX) || 'autre';
    const shop = await m.save(m.create(Shop, {
      tenantId: app.tenantId, cityId: app.cityId ?? null, ownerUserId: app.userId, kind: app.kind, name: clean(app.businessName, NAME_MAX) ?? app.businessName,
      category, lat: app.lat, lng: app.lng, address: app.address ?? null, status: 'draft',
      prepMinutes: app.kind === 'restaurant' ? RESTAURANT_PREP_MINUTES : BOUTIQUE_PREP_MINUTES,
    }));
    return shop.id;
  }
}
