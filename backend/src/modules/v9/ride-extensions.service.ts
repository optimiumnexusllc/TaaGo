import Redis from 'ioredis';
import { InjectRedis } from '../geo/redis.provider';
import { checkCodeWithLimit } from '../../common/code-attempts';
import { createHmac } from 'crypto';
import { BadRequestException, ForbiddenException, Global, Injectable, Logger, Module, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, In, IsNull, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { randomPin } from '../../common/util';
import {
  KnownAddress, RelayParcel, RelayPoint, Ride, RideStatus, SaleOrder, SeasonalOffer, Tenant, User,
} from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export const phoneHash = (tenantId: string, phone: string) => createHash('sha256').update(`${tenantId}:${phone}`).digest('hex');

/** Champs v9 acceptés à la commande d'une course (en plus du DTO historique) */
export interface RideV9Input {
  serviceType?: string;
  cargo?: any;
  offerCode?: string;
  units?: number;
  relayPointId?: string;
  useKnownAddress?: boolean;
  recipientPhone?: string;
  dropoffLat: number;
  dropoffLng: number;
  dropoffAddress?: string;
}

/**
 * Extensions des courses (version 9), sans dépendance au module des courses :
 * offre de saison, adresse mémorisée du destinataire, point relais, fidélité, suivi des ventes.
 */
/** Livraison vers l'adresse mémorisée du destinataire : l'expéditeur n'en voit qu'une position approchée */
export const KNOWN_ADDRESS_LABEL = 'Adresse mémorisée du destinataire';

/** Position arrondie à environ 1 km, pour les vues de l'expéditeur */
export const approx = (v: number) => Math.round(v * 100) / 100;

/**
 * Clé du destinataire, jointe à SON lien de suivi (SMS) : elle seule permet de mémoriser ou
 * d'effacer son adresse. Le lien partagé à l'expéditeur ne la contient pas.
 */
export function recipientKey(rideId: string) {
  return createHmac('sha256', process.env.JWT_SECRET ?? 'change-me-in-production').update(`recipient:${rideId}`).digest('hex').slice(0, 24);
}

@Injectable()
export class RideExtensionsService {
  private readonly log = new Logger('RideExt');
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  /**
   * Prépare une demande avant le calcul du prix : applique l'offre de saison (prix unitaire fixé ici,
   * jamais par l'app), remplace l'arrivée par l'adresse mémorisée ou par le point relais.
   */
  async prepare(tenant: Tenant, senderId: string, dto: RideV9Input, normalizedRecipient?: string) {
    const service = dto.serviceType ?? 'ride';
    if (dto.cargo) {
      // le client ne fixe jamais le prix unitaire
      delete dto.cargo.unitFee;
      delete dto.cargo.unitLabel;
      if (!dto.offerCode) delete dto.cargo.units;
    }
    let offer: SeasonalOffer | null = null;
    if (dto.offerCode) {
      const now = new Date();
      offer = await this.ds.getRepository(SeasonalOffer).findOne({
        where: { tenantId: tenant.id, code: dto.offerCode.toLowerCase(), active: true, startsAt: LessThanOrEqual(now), endsAt: MoreThanOrEqual(now) },
      });
      if (!offer) throw new BadRequestException({ message: 'Cette offre n’est pas disponible actuellement', code: 'OFFER_UNAVAILABLE' });
      if (offer.serviceType !== service) throw new BadRequestException({ message: `Cette offre concerne le service « ${offer.serviceType} »`, code: 'OFFER_SERVICE' });
      const units = Math.max(1, Math.min(offer.maxUnits, Math.floor(Number(dto.units ?? dto.cargo?.units ?? 1))));
      dto.cargo = { ...(dto.cargo ?? { description: offer.title }), units, unitFee: offer.unitFee, unitLabel: offer.unitLabel };
    }
    let relay: RelayPoint | null = null;
    if (dto.relayPointId) {
      if (service !== 'delivery') throw new BadRequestException('Le point relais concerne les colis');
      relay = await this.ds.getRepository(RelayPoint).findOneBy({ id: dto.relayPointId, tenantId: tenant.id, active: true });
      if (!relay) throw new NotFoundException('Point relais introuvable');
      const waiting = await this.ds.getRepository(RelayParcel).count({ where: { relayPointId: relay.id, status: In(['awaiting', 'at_relay']) } });
      if (waiting >= relay.capacity) throw new BadRequestException({ message: 'Ce point relais est complet, choisissez-en un autre', code: 'RELAY_FULL' });
      dto.dropoffLat = relay.lat;
      dto.dropoffLng = relay.lng;
      dto.dropoffAddress = `Point relais ${relay.name}${relay.address ? ` (${relay.address})` : ''}`;
    } else if (dto.useKnownAddress) {
      if (!normalizedRecipient) throw new BadRequestException('Téléphone du destinataire requis');
      const known = await this.knownFor(tenant.id, senderId, normalizedRecipient);
      if (!known) throw new BadRequestException({ message: 'Aucune adresse mémorisée utilisable pour ce destinataire', code: 'NO_KNOWN_ADDRESS' });
      dto.dropoffLat = known.lat;
      dto.dropoffLng = known.lng;
      // libellé imposé : il signale aux vues côté expéditeur de ne montrer qu'une position approchée
      dto.dropoffAddress = KNOWN_ADDRESS_LABEL;
    }
    return { offer, relay };
  }

  /**
   * Adresse mémorisée : seulement si le destinataire l'a enregistrée lui-même ET si l'expéditeur
   * lui a déjà fait livrer un colis (on ne révèle rien à un inconnu qui connaîtrait juste le numéro).
   */
  async knownFor(tenantId: string, senderId: string, phone: string) {
    const known = await this.ds.getRepository(KnownAddress).findOneBy({ tenantId, phoneHash: phoneHash(tenantId, phone) });
    if (!known) return null;
    const previous = await this.ds.getRepository(Ride).count({
      where: { tenantId, passengerId: senderId, recipientPhone: phone, status: RideStatus.COMPLETED },
    });
    return previous ? known : null;
  }

  /** Enregistrement par le destinataire depuis sa page de suivi (consentement explicite) */
  async remember(ride: Ride, landmark?: string) {
    if (landmark !== undefined && typeof landmark !== 'string') throw new BadRequestException('Repère invalide');
    if (!ride.recipientPhone || ride.serviceType !== 'delivery' || ride.status !== RideStatus.COMPLETED || ride.relayPointId) {
      throw new BadRequestException('Seul le lieu d’une livraison terminée peut être mémorisé');
    }
    const repo = this.ds.getRepository(KnownAddress);
    const hash = phoneHash(ride.tenantId, ride.recipientPhone);
    const existing = await repo.findOneBy({ tenantId: ride.tenantId, phoneHash: hash });
    await repo.save({ ...(existing ?? {}), tenantId: ride.tenantId, phoneHash: hash, lat: ride.dropoffLat, lng: ride.dropoffLng, landmark: landmark?.slice(0, 300) ?? ride.dropoffLandmark ?? null, uses: existing?.uses ?? 0 });
    return { remembered: true };
  }

  async forget(ride: Ride) {
    if (!ride.recipientPhone) return { forgotten: false };
    await this.ds.getRepository(KnownAddress).delete({ tenantId: ride.tenantId, phoneHash: phoneHash(ride.tenantId, ride.recipientPhone) });
    return { forgotten: true };
  }

  /** Après création : colis en point relais */
  async afterCreate(ride: Ride, relay: RelayPoint | null) {
    if (!relay || !ride.recipientPhone) return;
    await this.ds.getRepository(RelayParcel).save({
      tenantId: ride.tenantId, rideId: ride.id, relayPointId: relay.id, recipientPhone: ride.recipientPhone, pickupCode: randomPin(6),
    });
  }

  /**
   * SMS à l'acceptation : pour un point relais, le code de remise va au commerçant relais
   * (c'est lui qui réceptionne) et le destinataire est prévenu du lieu de retrait.
   */
  async notifyRelay(ride: Ride, appName: string): Promise<boolean> {
    if (!ride.relayPointId) return false;
    const relay = await this.ds.getRepository(RelayPoint).findOneBy({ id: ride.relayPointId });
    const owner = relay ? await this.ds.getRepository(User).findOneBy({ id: relay.ownerUserId }) : null;
    const sms = (to: string | null | undefined, t: string) => (to ? this.notifications.sendSms(to, t).catch(() => undefined) : undefined);
    await sms(owner?.phone, `${appName} : un colis pour ${ride.recipientName ?? 'un client'} arrive à votre point relais. Donnez le code ${ride.deliveryCode} au livreur à la réception.`);
    await sms(ride.recipientPhone, `${appName} : votre colis (${ride.packageDescription ?? 'colis'}) sera déposé au point relais ${relay?.name ?? ''}${relay?.address ? `, ${relay.address}` : ''} (${relay?.hours ?? ''}). Vous recevrez votre code de retrait à son arrivée.`);
    return true;
  }

  /** Course terminée : colis en relais, vente livrée, points de fidélité */
  async onCompleted(ride: Ride) {
    try {
      const tenant = await this.ds.getRepository(Tenant).findOneByOrFail({ id: ride.tenantId });
      if (ride.relayPointId) {
        const parcel = await this.ds.getRepository(RelayParcel).findOneBy({ rideId: ride.id });
        if (parcel && parcel.status === 'awaiting') {
          await this.ds.getRepository(RelayParcel).update({ id: parcel.id }, { status: 'at_relay', arrivedAt: new Date() });
          const relay = await this.ds.getRepository(RelayPoint).findOneBy({ id: ride.relayPointId });
          const cod = ride.codAmount ? ` Montant à régler : ${ride.codAmount} ${ride.currency}.` : '';
          await this.notifications
            .sendSms(parcel.recipientPhone, `${tenant.branding.appName} : votre colis est arrivé au point relais ${relay?.name ?? ''} (${relay?.hours ?? ''}). Code de retrait : ${parcel.pickupCode}.${cod}`)
            .catch(() => undefined);
        }
      }
      await this.ds.getRepository(SaleOrder).update({ rideId: ride.id }, { status: 'delivered' });
      const fare = ride.finalFare ?? ride.estimatedFare ?? 0;
      const points = Math.floor((fare * (tenant.loyaltyPointsPer1000 ?? 0)) / 1000);
      if (points > 0) {
        await this.ds.getRepository(User).increment({ id: ride.passengerId }, 'loyaltyPoints', points);
        this.rt.toUser(ride.passengerId, 'loyalty:earned', { rideId: ride.id, points });
      }
    } catch (e) {
      this.log.error(`onCompleted ${ride.id}: ${(e as Error).message}`);
    }
  }

  async relayInfo(rideId: string, withCode: boolean) {
    const parcel = await this.ds.getRepository(RelayParcel).findOneBy({ rideId });
    if (!parcel) return null;
    const relay = await this.ds.getRepository(RelayPoint).findOneBy({ id: parcel.relayPointId });
    return { name: relay?.name, address: relay?.address, hours: relay?.hours, status: parcel.status, pickupCode: withCode ? parcel.pickupCode : undefined };
  }

  async onCancelled(ride: Ride) {
    await this.ds.getRepository(SaleOrder).update({ rideId: ride.id, status: In(['pending', 'dispatched']) }, { status: 'cancelled' });
    await this.ds.getRepository(RelayParcel).update({ rideId: ride.id, status: 'awaiting' }, { status: 'returned' });
  }

  /** Retrait au point relais par le destinataire (le commerçant relais saisit le code) */
  async relayHandover(user: { sub: string; tenantId: string | null }, rideId: string, code: string) {
    const parcel = await this.ds.getRepository(RelayParcel).findOneBy({ rideId });
    if (!parcel || parcel.tenantId !== user.tenantId) throw new NotFoundException();
    const relay = await this.ds.getRepository(RelayPoint).findOneByOrFail({ id: parcel.relayPointId });
    if (relay.ownerUserId !== user.sub) throw new ForbiddenException('Ce colis n’est pas dans votre point relais');
    if (parcel.status !== 'at_relay') throw new BadRequestException('Colis non disponible au retrait');
    await checkCodeWithLimit(this.redis, `relay:${parcel.id}`, code, parcel.pickupCode, 'Code de retrait incorrect');
    // remise du colis et rémunération du relais dans la même transaction : l'une ne va pas sans l'autre
    await this.ds.transaction(async (m) => {
      const res = await m.update(RelayParcel, { id: parcel.id, status: 'at_relay', collectedAt: IsNull() }, { status: 'collected', collectedAt: new Date() });
      if (!res.affected) throw new BadRequestException('Déjà remis');
      // rémunération du relais : créditée sur son solde commerçant (reversable en mobile money)
      if (relay.feePerParcel <= 0) return;
      const u = await m.findOneOrFail(User, { where: { id: relay.ownerUserId }, lock: { mode: 'pessimistic_write' } });
      u.merchantBalance += relay.feePerParcel;
      await m.update(User, { id: u.id }, { merchantBalance: u.merchantBalance });
      await m.query(
        `INSERT INTO merchant_transactions ("tenantId","userId","rideId","type","amount","balanceAfter","note") VALUES ($1,$2,$3,'relay_fee',$4,$5,$6)`,
        [parcel.tenantId, u.id, rideId, relay.feePerParcel, u.merchantBalance, 'Colis remis au destinataire'],
      );
    });
    return { collected: true, fee: relay.feePerParcel };
  }

  async relayInbox(user: { sub: string; tenantId: string | null }) {
    const points = await this.ds.getRepository(RelayPoint).find({ where: { ownerUserId: user.sub, tenantId: user.tenantId! } });
    if (!points.length) return { points: [], parcels: [] };
    const parcels = await this.ds.getRepository(RelayParcel).find({
      where: { relayPointId: In(points.map((p) => p.id)), status: In(['awaiting', 'at_relay']) },
      order: { createdAt: 'DESC' },
    });
    const rides = parcels.length ? await this.ds.getRepository(Ride).find({ where: { id: In(parcels.map((p) => p.rideId)) } }) : [];
    return {
      points,
      parcels: parcels.map((p) => {
        const r = rides.find((x) => x.id === p.rideId);
        return { rideId: p.rideId, status: p.status, recipientName: r?.recipientName, recipientPhone: p.recipientPhone, description: r?.packageDescription, codAmount: r?.codAmount ?? null, arrivedAt: p.arrivedAt };
      }),
    };
  }
}

@Global()
@Module({ providers: [RideExtensionsService], exports: [RideExtensionsService] })
export class RideExtensionsModule {}
