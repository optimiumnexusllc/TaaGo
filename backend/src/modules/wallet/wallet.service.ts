import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Driver, Fleet, PaymentMethod, Ride, Tenant, WalletTransaction, WalletTxType } from '../../database/entities';

/**
 * Portefeuille chauffeur (grand livre en écritures signées) :
 * - Course en ESPÈCES : le chauffeur encaisse tout → on débite commission + part du parc
 *   (et on lui rembourse la remise promo financée par la plateforme).
 * - Course payée ÉLECTRONIQUEMENT : la plateforme encaisse → on crédite la part du chauffeur.
 * Le solde peut devenir négatif (dette de commission) jusqu'à Tenant.driverMinBalance ;
 * en dessous, le chauffeur ne peut plus se mettre en ligne tant qu'il n'a pas rechargé.
 */
@Injectable()
export class WalletService {
  /** Chauffeurs passés sous le solde minimum (prévenus par RidesService après règlement) */
  readonly lowBalance = new Set<string>();
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  split(tenant: Tenant, ride: Ride, fleet: Fleet | null, subscribed = false) {
    const gross = (ride.finalFare ?? ride.estimatedFare) + ride.discount;
    // chauffeur sous forfait : aucune commission sur la course
    const commission = subscribed ? 0 : Math.round((gross * tenant.commissionBps) / 10_000);
    const fleetShare = fleet ? Math.round(((gross - commission) * fleet.shareBps) / 10_000) : 0;
    return { gross, commission, fleetShare, driverEarning: gross - commission - fleetShare };
  }

  async settleRide(tenant: Tenant, rideId: string) {
    return this.ds.transaction(async (em) => {
      const ride = await em.findOneOrFail(Ride, { where: { id: rideId }, lock: { mode: 'pessimistic_write' } });
      if (ride.commission != null) return ride; // déjà réglé (idempotent)
      const driver = await em.findOneOrFail(Driver, { where: { id: ride.driverId! }, lock: { mode: 'pessimistic_write' } });
      const fleet = driver.fleetId ? await em.findOne(Fleet, { where: { id: driver.fleetId }, lock: { mode: 'pessimistic_write' } }) : null;
      const at = ride.completedAt ?? new Date();
      const s = this.split(tenant, ride, fleet, !!driver.subscriptionUntil && driver.subscriptionUntil > at);

      const entries: [WalletTxType, number][] =
        ride.paymentMethod === PaymentMethod.CASH
          ? [
              [WalletTxType.COMMISSION, -s.commission],
              [WalletTxType.FLEET_SHARE, -s.fleetShare],
              [WalletTxType.BONUS, ride.discount],
            ]
          : [
              [WalletTxType.RIDE_EARNING, s.gross],
              [WalletTxType.COMMISSION, -s.commission],
              [WalletTxType.FLEET_SHARE, -s.fleetShare],
            ];
      for (const [type, amount] of entries) {
        if (!amount) continue;
        driver.walletBalance += amount;
        await em.save(
          em.create(WalletTransaction, {
            tenantId: tenant.id,
            driverId: driver.id,
            type,
            amount,
            balanceAfter: driver.walletBalance,
            rideId: ride.id,
            note: type === WalletTxType.BONUS ? 'Remboursement remise promo' : undefined,
          }),
        );
      }
      if (fleet && s.fleetShare) {
        fleet.walletBalance += s.fleetShare;
        await em.save(fleet);
        await em.save(
          em.create(WalletTransaction, {
            tenantId: tenant.id,
            fleetId: fleet.id,
            type: WalletTxType.FLEET_SHARE,
            amount: s.fleetShare,
            balanceAfter: fleet.walletBalance,
            rideId: ride.id,
          }),
        );
      }
      driver.completedRides += 1;
      await em.save(driver);
      if (driver.walletBalance < tenant.driverMinBalance) this.lowBalance.add(driver.id);
      ride.commission = s.commission;
      ride.fleetShare = s.fleetShare;
      ride.driverEarning = s.driverEarning;
      return em.save(ride);
    });
  }

  async apply(
    tenantId: string,
    driverId: string,
    type: WalletTxType,
    amount: number,
    meta: { note?: string; paymentId?: string; createdBy?: string; rideId?: string } = {},
    em?: EntityManager,
  ) {
    const run = async (m: EntityManager) => {
      const driver = await m.findOneOrFail(Driver, { where: { id: driverId, tenantId }, lock: { mode: 'pessimistic_write' } });
      if (type === WalletTxType.PAYOUT && driver.walletBalance + amount < 0) {
        throw new BadRequestException('Solde insuffisant');
      }
      driver.walletBalance += amount;
      await m.save(driver);
      return m.save(
        m.create(WalletTransaction, {
          tenantId,
          driverId,
          type,
          amount,
          balanceAfter: driver.walletBalance,
          note: meta.note,
          paymentId: meta.paymentId,
          createdBy: meta.createdBy,
          rideId: meta.rideId,
        }),
      );
    };
    return em ? run(em) : this.ds.transaction(run);
  }

  history(driverId: string, limit = 50, offset = 0) {
    return this.ds.getRepository(WalletTransaction).find({
      where: { driverId },
      order: { createdAt: 'DESC' },
      take: Math.min(limit, 200),
      skip: offset,
    });
  }
}
