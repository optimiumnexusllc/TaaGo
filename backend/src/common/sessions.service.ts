import { Global, Injectable, Module } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { Repository } from 'typeorm';
import { User } from '../database/entities';
import { InjectRedis } from '../modules/geo/redis.provider';

/**
 * Révocation des sessions. Chaque jeton porte la version de session de
 * l'utilisateur (tv). La version courante est mise en cache dans Redis ; un
 * jeton d'une version antérieure est refusé immédiatement, sans attendre son expiration.
 */
@Injectable()
export class SessionsService {
  constructor(@InjectRedis() private readonly redis: Redis, @InjectRepository(User) private readonly users: Repository<User>) {}

  async current(userId: string): Promise<number | null> {
    const cached = await this.redis.get(`tv:${userId}`);
    if (cached !== null) return cached === 'x' ? null : Number(cached);
    const u = await this.users.findOne({ where: { id: userId }, select: ['id', 'tokenVersion', 'blocked', 'deletedAt'] });
    const v = !u || u.blocked || u.deletedAt ? null : u.tokenVersion;
    await this.redis.set(`tv:${userId}`, v === null ? 'x' : String(v), 'EX', 600);
    return v;
  }

  async isValid(userId: string, tv: number | undefined) {
    const v = await this.current(userId);
    return v !== null && (tv ?? 0) === v;
  }

  /** Invalide tous les jetons de l'utilisateur (déconnexion partout, blocage, suppression) */
  async revokeAll(userId: string) {
    await this.users.increment({ id: userId }, 'tokenVersion', 1);
    await this.redis.del(`tv:${userId}`);
    // connexions temps réel déjà ouvertes : coupées aussi (branché par la passerelle)
    this.onRevoke?.(userId);
  }

  onRevoke?: (userId: string) => void;

  async refreshCache(userId: string) {
    await this.redis.del(`tv:${userId}`);
  }
}

@Global()
@Module({ imports: [TypeOrmModule.forFeature([User])], providers: [SessionsService], exports: [SessionsService] })
export class SessionsModule {}
