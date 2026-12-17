import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { DataSource, MoreThanOrEqual } from 'typeorm';
import { assertTenantAccess, AuthUser, CurrentUser, Roles, Permissions } from '../../common/auth';
import { AuditLog, Driver, Fleet, Ride, RideStatus, User, UserRole } from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { PartnerToolsService } from './partner-tools.service';

const ONE_WEEK_MS = 604_800_000;
const REF_MIN = 3;
const REF_MAX = 120;

interface FleetDriverView {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly status: string;
  readonly online: boolean;
  readonly vehicle: string;
  readonly completedRides: number;
  readonly ridesThisWeek: number;
  readonly rating: number | null;
}

export class FleetPayoutDto {
  @IsInt() @Min(1) readonly amount!: number;
  /** Référence du virement ou de l'envoi mobile money au parc */
  @IsString() @MinLength(REF_MIN) @MaxLength(REF_MAX) readonly reference!: string;
}

/**
 * Espace du gestionnaire de parc (rôle fleet_manager) : ses chauffeurs et la part qui lui revient.
 * Il gère le code d'invitation de son parc et peut en retirer un chauffeur ;
 * les reversements de sa part sont faits par l'équipe de la marque.
 */
@ApiTags('fleet')
@ApiBearerAuth()
@Roles(UserRole.FLEET_MANAGER)
@Controller('fleet')
export class FleetPortalController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tools: PartnerToolsService,
  ) {}

  /** Parc confié à ce gérant, dans sa marque */
  private async ownFleet(u: AuthUser, id: string): Promise<Fleet> {
    const fleet = await this.ds.getRepository(Fleet).findOneBy({ id, managerUserId: u.sub, ...(u.tenantId && { tenantId: u.tenantId }) });
    if (!fleet) throw new NotFoundException();
    return fleet;
  }

  /** Nouveau code d'invitation : l'ancien ne marche plus */
  @Post(':id/invite-code')
  async newCode(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ inviteCode: string }> {
    await this.ownFleet(u, id);
    return this.tools.regenerateCode(id, () => undefined);
  }

  /** Retirer un chauffeur du parc (il pourra en rejoindre un autre) */
  @Delete(':id/drivers/:driverId')
  async removeDriver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('driverId', ParseUUIDPipe) driverId: string): Promise<{ removed: boolean }> {
    return this.tools.removeDriver(u, await this.ownFleet(u, id), driverId);
  }

  @Get('me')
  async me(@CurrentUser() u: AuthUser): Promise<(Fleet & { drivers: FleetDriverView[] })[]> {
    const fleets = await this.ds.getRepository(Fleet).find({ where: { managerUserId: u.sub, ...(u.tenantId && { tenantId: u.tenantId }) } });
    if (!fleets.length) throw new NotFoundException('Aucun parc ne vous est confié : contactez l’équipe de la marque');
    const since = new Date(Date.now() - ONE_WEEK_MS);
    return Promise.all(
      fleets.map(async (f) => {
        const drivers = await this.ds.getRepository(Driver).find({ where: { fleetId: f.id }, relations: { user: true }, order: { createdAt: 'ASC' } });
        const views = await Promise.all(
          drivers.map(async (d): Promise<FleetDriverView> => ({
            id: d.id,
            name: `${d.user?.firstName ?? ''} ${d.user?.lastName ?? ''}`.trim() || '—',
            phone: d.user?.phone ?? null,
            status: d.status,
            online: d.online,
            vehicle: [d.vehicleMake, d.vehicleModel, d.vehiclePlate].filter(Boolean).join(' '),
            completedRides: d.completedRides,
            ridesThisWeek: await this.ds.getRepository(Ride).count({ where: { driverId: d.id, status: RideStatus.COMPLETED, completedAt: MoreThanOrEqual(since) } }),
            rating: d.user?.rating ?? null,
          })),
        );
        return { ...f, inviteCode: await this.tools.ensureCode(f), drivers: views };
      }),
    );
  }
}

/** Back-office : reverser au parc la part accumulée (envoi fait hors plateforme, référence obligatoire) */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPERADMIN)
@Controller('admin/fleets')
export class FleetPayoutController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly notifications: NotificationsService,
    private readonly tools: PartnerToolsService,
  ) {}

  /** Nouveau code d'invitation du parc (l'ancien ne marche plus) */
  @Permissions('fleets.manage') @Post(':id/invite-code')
  async inviteCode(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ inviteCode: string }> {
    return this.tools.regenerateCode(id, (f) => {
      assertTenantAccess(u, f.tenantId);
      if (u.role === UserRole.SUPPORT) throw new ForbiddenException();
    });
  }

  @Permissions('fleets.manage') @Post(':id/payout')
  async payout(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FleetPayoutDto): Promise<Fleet> {
    const fleet = await this.ds.getRepository(Fleet).findOneBy({ id });
    if (!fleet) throw new NotFoundException();
    assertTenantAccess(u, fleet.tenantId);
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException();
    // retrait atomique : jamais plus que la part réellement accumulée
    const res = await this.ds
      .createQueryBuilder()
      .update(Fleet)
      .set({ walletBalance: () => `"walletBalance" - ${Number(dto.amount)}` })
      .where('id = :id AND "walletBalance" >= :amount', { id, amount: dto.amount })
      .execute();
    if (!res.affected) throw new BadRequestException({ message: 'Montant supérieur à la part disponible du parc', code: 'FLEET_BALANCE' });
    await this.ds.getRepository(AuditLog).save({ tenantId: fleet.tenantId, actorId: u.sub, action: 'fleet.payout', entity: 'fleet', entityId: id, data: { amount: dto.amount, reference: dto.reference.trim() } });
    const manager = fleet.managerUserId ? await this.ds.getRepository(User).findOneBy({ id: fleet.managerUserId }) : null;
    const to = manager?.phone ?? fleet.phone;
    if (to) await this.notifications.sendSms(to, `Reversement de ${dto.amount} à votre parc « ${fleet.name} » (réf. ${dto.reference.trim()}).`).catch(() => undefined);
    return this.ds.getRepository(Fleet).findOneByOrFail({ id });
  }
}
