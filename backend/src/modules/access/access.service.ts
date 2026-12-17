import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { isUUID } from 'class-validator';
import Redis from 'ioredis';
import { FindOptionsWhere, ILike, In, IsNull, Not, Repository } from 'typeorm';
import { assertTenantAccess, AuthUser, PermissionResolver, scopeTenant } from '../../common/auth';
import { SessionsService } from '../../common/sessions.service';
import { StaffRole, Tenant, User, UserRole } from '../../database/entities';
import { InjectRedis } from '../geo/redis.provider';
import { ALL_PERMISSION_CODES, DEFAULT_ADMIN_PERMISSIONS, DEFAULT_SUPPORT_PERMISSIONS, isPermission, PERMISSIONS, SYSTEM_ROLES } from './permissions';

/** Durée de vie des permissions en cache (secondes) : vidé à chaque changement de rôle ou de membre */
const CACHE_SECONDS = 300;
/** Coût du hachage des mots de passe (identique à la création historique des comptes) */
const BCRYPT_COST = 12;
/** Taille maximale d'une page de la liste de l'équipe */
const TEAM_PAGE_MAX = 200;
/** Code d'erreur PostgreSQL : violation d'unicité */
const PG_UNIQUE_VIOLATION = '23505';

const STAFF_ROLES = [UserRole.ADMIN, UserRole.SUPPORT];
const ALL = new Set(ALL_PERMISSION_CODES);
const NONE: ReadonlySet<string> = new Set<string>();

/** Accès attribué à un membre : rôle intégré (admin, support, superadmin) ou identifiant d'un rôle personnalisé */
export type AccessKey = 'admin' | 'support' | 'superadmin' | string;

export interface MemberInput {
  readonly email: string;
  readonly password: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly access: AccessKey;
  readonly tenantId?: string;
}

export interface MemberPatch {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly access?: AccessKey;
}

export interface RoleInput {
  readonly tenantId?: string;
  readonly name: string;
  readonly description?: string;
  readonly permissions: readonly string[];
}

interface ResolvedAccess {
  readonly role: UserRole;
  readonly roleId: string | null;
  readonly permissions: readonly string[];
}

const cacheKey = (userId: string): string => `perm:${userId}`;

/**
 * Rôles et permissions de l'équipe : calcul des permissions effectives (mises en cache dans Redis),
 * rôles personnalisés par marque, gestion des membres. Règle d'or : personne ne donne plus qu'il n'a,
 * et personne ne modifie un membre qui a plus de pouvoirs que lui.
 */
@Injectable()
export class AccessService implements PermissionResolver {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(StaffRole) private readonly roles: Repository<StaffRole>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    @InjectRedis() private readonly redis: Redis,
    private readonly sessions: SessionsService,
  ) {}

  // ------------------------------------------------------------ permissions effectives

  async permissionsOf(u: AuthUser): Promise<ReadonlySet<string>> {
    if (u.role === UserRole.SUPERADMIN) return ALL;
    if (!STAFF_ROLES.includes(u.role)) return NONE;
    const cached = await this.redis.get(cacheKey(u.sub));
    if (cached !== null) return new Set(JSON.parse(cached) as string[]);
    const user = await this.users.findOne({ where: { id: u.sub }, select: ['id', 'role', 'roleId', 'tenantId'] });
    const list = user ? await this.compute(user) : [];
    await this.redis.set(cacheKey(u.sub), JSON.stringify(list), 'EX', CACHE_SECONDS);
    return new Set(list);
  }

  async hasCustomRole(userId: string): Promise<boolean> {
    return this.users.exist({ where: { id: userId, roleId: Not(IsNull()) } });
  }

  async has(u: AuthUser, code: string): Promise<boolean> {
    return (await this.permissionsOf(u)).has(code);
  }

  private async compute(user: Pick<User, 'role' | 'roleId' | 'tenantId'>): Promise<readonly string[]> {
    if (user.role === UserRole.SUPERADMIN) return ALL_PERMISSION_CODES;
    if (user.roleId) {
      // un rôle introuvable ou d'une autre marque ne donne rien (refus par défaut)
      const role = user.tenantId ? await this.roles.findOneBy({ id: user.roleId, tenantId: user.tenantId }) : null;
      return role ? role.permissions.filter(isPermission) : [];
    }
    if (user.role === UserRole.ADMIN) return DEFAULT_ADMIN_PERMISSIONS;
    if (user.role === UserRole.SUPPORT) return DEFAULT_SUPPORT_PERMISSIONS;
    return [];
  }

  private async forget(userIds: readonly string[]): Promise<void> {
    if (userIds.length) await this.redis.del(...userIds.map(cacheKey));
  }

  /** Refuse de donner une permission que l'auteur n'a pas lui-même */
  private async assertGrantable(actor: AuthUser, wanted: readonly string[]): Promise<void> {
    const mine = await this.permissionsOf(actor);
    const missing = wanted.filter((p) => !mine.has(p));
    if (missing.length) throw new ForbiddenException(`Vous ne pouvez pas donner des permissions que vous n'avez pas : ${missing.join(', ')}`);
  }

  /** Utilisé par la création historique des comptes (POST /admin/staff) */
  async assertCanGrantBuiltIn(actor: AuthUser, role: UserRole): Promise<void> {
    if (role === UserRole.ADMIN) await this.assertGrantable(actor, DEFAULT_ADMIN_PERMISSIONS);
    if (role === UserRole.SUPPORT) await this.assertGrantable(actor, DEFAULT_SUPPORT_PERMISSIONS);
  }

  /** Mes droits, pour afficher la console en conséquence */
  async me(u: AuthUser) {
    const permissions = [...(await this.permissionsOf(u))];
    const user = await this.users.findOne({ where: { id: u.sub }, select: ['id', 'role', 'roleId', 'tenantId'] });
    const role = user?.roleId ? await this.roles.findOneBy({ id: user.roleId }) : null;
    return { superadmin: u.role === UserRole.SUPERADMIN, role: u.role, roleId: user?.roleId ?? null, roleName: role?.name ?? this.builtInName(u.role), permissions };
  }

  catalog(): { group: string; items: { code: string; label: string; level: string }[] }[] {
    const groups = [...new Set(PERMISSIONS.map((p) => p.group))];
    return groups.map((group) => ({
      group,
      items: PERMISSIONS.filter((p) => p.group === group).map(({ code, label, level }) => ({ code, label, level })),
    }));
  }

  private builtInName(role: UserRole): string {
    if (role === UserRole.SUPERADMIN) return 'Super-administrateur';
    const system = SYSTEM_ROLES.find((r) => r.id === role);
    return system?.name ?? role;
  }

  // ------------------------------------------------------------ rôles

  async listRoles(actor: AuthUser, requestedTenant?: string) {
    const tenantId = scopeTenant(actor, requestedTenant);
    const custom = await this.roles.find({ where: tenantId ? { tenantId } : {}, order: { name: 'ASC' } });
    const counts = await this.countByRole(custom.map((r) => r.id));
    const builtIn = await this.countBuiltIn(tenantId);
    return [
      ...SYSTEM_ROLES.map((r) => ({ ...r, permissions: [...r.permissions], system: true, tenantId: tenantId ?? null, usersCount: builtIn[r.id] ?? 0 })),
      ...custom.map((r) => ({ ...r, system: false, usersCount: counts[r.id] ?? 0 })),
    ];
  }

  private async countByRole(ids: readonly string[]): Promise<Record<string, number>> {
    if (!ids.length) return {};
    const rows: { roleId: string; n: string }[] = await this.users
      .createQueryBuilder('u')
      .select('u.roleId', 'roleId')
      .addSelect('COUNT(*)', 'n')
      .where('u.roleId IN (:...ids)', { ids })
      .andWhere('u.deletedAt IS NULL')
      .groupBy('u.roleId')
      .getRawMany();
    return Object.fromEntries(rows.map((r) => [r.roleId, Number(r.n)]));
  }

  private async countBuiltIn(tenantId?: string): Promise<Record<string, number>> {
    const count = (role: UserRole): Promise<number> => {
      const qb = this.users.createQueryBuilder('u').where('u.role = :role', { role }).andWhere('u.roleId IS NULL').andWhere('u.deletedAt IS NULL');
      if (tenantId) qb.andWhere('u.tenantId = :tenantId', { tenantId });
      return qb.getCount();
    };
    const [admin, support] = await Promise.all([count(UserRole.ADMIN), count(UserRole.SUPPORT)]);
    return { admin, support };
  }

  private cleanPermissions(list: readonly string[]): string[] {
    const unknown = list.filter((p) => !isPermission(p));
    if (unknown.length) throw new BadRequestException(`Permissions inconnues : ${unknown.join(', ')}`);
    return [...new Set(list)];
  }

  async createRole(actor: AuthUser, dto: RoleInput): Promise<StaffRole> {
    const tenantId = scopeTenant(actor, dto.tenantId) ?? dto.tenantId;
    if (!tenantId) throw new BadRequestException('Choisissez la marque du rôle');
    await this.assertTenantExists(tenantId);
    const permissions = this.cleanPermissions(dto.permissions);
    await this.assertGrantable(actor, permissions);
    return this.saveRole(this.roles.create({ tenantId, name: dto.name.trim(), description: dto.description?.trim() || null, permissions, createdById: actor.sub }));
  }

  async updateRole(actor: AuthUser, id: string, dto: Partial<RoleInput>): Promise<StaffRole> {
    const role = await this.roles.findOneBy({ id });
    if (!role) throw new NotFoundException('Rôle introuvable');
    assertTenantAccess(actor, role.tenantId);
    // on ne modifie pas un rôle plus puissant que soi
    await this.assertGrantable(actor, role.permissions.filter(isPermission));
    if (dto.permissions) {
      role.permissions = this.cleanPermissions(dto.permissions);
      await this.assertGrantable(actor, role.permissions);
    }
    if (dto.name !== undefined) role.name = dto.name.trim();
    if (dto.description !== undefined) role.description = dto.description?.trim() || null;
    const saved = await this.saveRole(role);
    const members = await this.users.find({ where: { roleId: id }, select: ['id'] });
    await this.forget(members.map((m) => m.id));
    return saved;
  }

  async deleteRole(actor: AuthUser, id: string): Promise<{ deleted: boolean }> {
    const role = await this.roles.findOneBy({ id });
    if (!role) throw new NotFoundException('Rôle introuvable');
    assertTenantAccess(actor, role.tenantId);
    await this.assertGrantable(actor, role.permissions.filter(isPermission));
    const used = await this.users.count({ where: { roleId: id } });
    if (used) throw new ConflictException(`Ce rôle est attribué à ${used} membre(s) : changez-leur de rôle d'abord`);
    await this.roles.delete({ id });
    return { deleted: true };
  }

  private async saveRole(role: StaffRole): Promise<StaffRole> {
    try {
      return await this.roles.save(role);
    } catch (e) {
      if ((e as { code?: string }).code === PG_UNIQUE_VIOLATION) throw new ConflictException('Un rôle porte déjà ce nom dans cette marque');
      throw e;
    }
  }

  // ------------------------------------------------------------ membres de l'équipe

  async listTeam(actor: AuthUser, requestedTenant?: string, q?: string) {
    const tenantId = scopeTenant(actor, requestedTenant);
    const roles = actor.role === UserRole.SUPERADMIN && !tenantId ? [...STAFF_ROLES, UserRole.SUPERADMIN] : STAFF_ROLES;
    const base: FindOptionsWhere<User> = { role: In(roles), ...(tenantId && { tenantId }) };
    const term = q?.trim();
    const where = term ? [{ ...base, email: ILike(`%${term}%`) }, { ...base, firstName: ILike(`%${term}%`) }, { ...base, lastName: ILike(`%${term}%`) }] : base;
    const members = await this.users.find({ where, order: { createdAt: 'ASC' }, take: TEAM_PAGE_MAX });
    const roleIds = [...new Set(members.map((m) => m.roleId).filter((x): x is string => !!x))];
    const names = roleIds.length ? await this.roles.find({ where: { id: In(roleIds) }, select: ['id', 'name'] }) : [];
    const byId = Object.fromEntries(names.map((r) => [r.id, r.name]));
    return members.filter((m) => !m.deletedAt).map((m) => this.present(m, byId));
  }

  private present(m: User, roleNames: Record<string, string> = {}) {
    const access = m.roleId ?? (m.role === UserRole.SUPERADMIN ? 'superadmin' : m.role);
    const accessName = m.roleId ? roleNames[m.roleId] ?? 'Rôle supprimé' : this.builtInName(m.role);
    return {
      id: m.id,
      email: m.email,
      firstName: m.firstName,
      lastName: m.lastName,
      tenantId: m.tenantId ?? null,
      role: m.role,
      roleId: m.roleId ?? null,
      access,
      accessName,
      totpEnabled: m.totpEnabled,
      blocked: m.blocked,
      createdAt: m.createdAt,
    };
  }

  /** Traduit l'accès demandé en rôle historique + rôle personnalisé + permissions, pour une marque donnée */
  private async resolveAccess(actor: AuthUser, tenantId: string | null, access: AccessKey): Promise<ResolvedAccess> {
    if (access === 'superadmin') {
      if (actor.role !== UserRole.SUPERADMIN) throw new ForbiddenException('Seul un super-administrateur peut nommer un super-administrateur');
      return { role: UserRole.SUPERADMIN, roleId: null, permissions: ALL_PERMISSION_CODES };
    }
    if (!tenantId) throw new BadRequestException('Choisissez la marque du membre');
    if (access === 'admin') return { role: UserRole.ADMIN, roleId: null, permissions: DEFAULT_ADMIN_PERMISSIONS };
    if (access === 'support') return { role: UserRole.SUPPORT, roleId: null, permissions: DEFAULT_SUPPORT_PERMISSIONS };
    if (!isUUID(access)) throw new BadRequestException('Accès inconnu');
    const role = await this.roles.findOneBy({ id: access, tenantId });
    if (!role) throw new BadRequestException("Ce rôle n'existe pas dans cette marque");
    // un rôle personnalisé s'appuie sur le profil administrateur : ses permissions font le reste
    return { role: UserRole.ADMIN, roleId: role.id, permissions: role.permissions.filter(isPermission) };
  }

  private async assertTenantExists(tenantId: string): Promise<void> {
    if (!(await this.tenants.exist({ where: { id: tenantId } }))) throw new BadRequestException('Marque introuvable');
  }

  async createMember(actor: AuthUser, dto: MemberInput) {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.createQueryBuilder('x').where('lower(x.email) = :e', { e: email }).getExists()) throw new ConflictException('Cette adresse e-mail est déjà utilisée');
    const superadmin = dto.access === 'superadmin';
    const tenantId = superadmin ? null : scopeTenant(actor, dto.tenantId) ?? dto.tenantId ?? null;
    if (tenantId) await this.assertTenantExists(tenantId);
    const access = await this.resolveAccess(actor, tenantId, dto.access);
    await this.assertGrantable(actor, access.permissions);
    const user = await this.users.save(
      this.users.create({
        email,
        passwordHash: await bcrypt.hash(dto.password, BCRYPT_COST),
        firstName: dto.firstName?.trim() ?? '',
        lastName: dto.lastName?.trim() ?? '',
        role: access.role,
        roleId: access.roleId,
        tenantId,
      }),
    );
    return this.presentOne(user);
  }

  /** Charge un membre que l'auteur a le droit de gérer : même marque, pas lui-même, pas plus puissant que lui */
  private async manageable(actor: AuthUser, id: string): Promise<User> {
    if (id === actor.sub) throw new ForbiddenException('Vous ne pouvez pas modifier votre propre accès : demandez à un autre administrateur');
    const target = await this.users.findOneBy({ id });
    if (!target || target.deletedAt || ![...STAFF_ROLES, UserRole.SUPERADMIN].includes(target.role)) throw new NotFoundException('Membre introuvable');
    if (target.role === UserRole.SUPERADMIN && actor.role !== UserRole.SUPERADMIN) throw new ForbiddenException();
    if (target.tenantId) assertTenantAccess(actor, target.tenantId);
    await this.assertGrantable(actor, await this.compute(target));
    return target;
  }

  async updateMember(actor: AuthUser, id: string, dto: MemberPatch) {
    const target = await this.manageable(actor, id);
    if (dto.firstName !== undefined) target.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) target.lastName = dto.lastName.trim();
    let changed = false;
    if (dto.access !== undefined) {
      if (dto.access === 'superadmin' || target.role === UserRole.SUPERADMIN) throw new BadRequestException("Le statut de super-administrateur ne se change pas ici");
      const access = await this.resolveAccess(actor, target.tenantId ?? null, dto.access);
      await this.assertGrantable(actor, access.permissions);
      changed = target.role !== access.role || (target.roleId ?? null) !== access.roleId;
      target.role = access.role;
      target.roleId = access.roleId;
    }
    await this.users.update({ id: target.id }, { firstName: target.firstName, lastName: target.lastName, role: target.role, roleId: target.roleId ?? null });
    // nouveau profil : les jetons en cours portent l'ancien, le membre se reconnecte
    if (changed) await this.sessions.revokeAll(target.id);
    await this.forget([target.id]);
    return this.presentOne(target);
  }

  async setBlocked(actor: AuthUser, id: string, blocked: boolean) {
    const target = await this.manageable(actor, id);
    if (blocked && target.role === UserRole.SUPERADMIN) await this.assertAnotherSuperadmin(target.id);
    await this.users.update({ id }, { blocked });
    if (blocked) await this.sessions.revokeAll(id);
    else await this.sessions.refreshCache(id);
    await this.forget([id]);
    return { ok: true, blocked };
  }

  async resetMfa(actor: AuthUser, id: string) {
    await this.manageable(actor, id);
    await this.users.update({ id }, { totpEnabled: false, totpSecret: null });
    await this.sessions.revokeAll(id);
    return { ok: true };
  }

  async setPassword(actor: AuthUser, id: string, password: string) {
    await this.manageable(actor, id);
    await this.users.update({ id }, { passwordHash: await bcrypt.hash(password, BCRYPT_COST) });
    await this.sessions.revokeAll(id);
    return { ok: true };
  }

  private async assertAnotherSuperadmin(exceptId: string): Promise<void> {
    const others = await this.users
      .createQueryBuilder('u')
      .where('u.role = :r', { r: UserRole.SUPERADMIN })
      .andWhere('u.id <> :id', { id: exceptId })
      .andWhere('u.blocked = false')
      .andWhere('u.deletedAt IS NULL')
      .getCount();
    if (!others) throw new ForbiddenException('Impossible de bloquer le dernier super-administrateur actif');
  }

  private async presentOne(user: User) {
    const role = user.roleId ? await this.roles.findOneBy({ id: user.roleId }) : null;
    return this.present(user, role ? { [role.id]: role.name } : {});
  }
}
