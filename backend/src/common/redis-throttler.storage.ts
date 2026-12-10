import { Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import Redis from 'ioredis';
import { InjectRedis } from '../modules/geo/redis.provider';

/**
 * Compteurs de limitation de débit dans Redis : avec plusieurs instances de
 * l'API, la limite reste globale (en mémoire, chaque instance comptait à part).
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(@InjectRedis() private readonly redis: Redis) {}

  async increment(key: string, ttl: number): Promise<ThrottlerStorageRecord> {
    const k = `throttle:${key}`;
    const res = await this.redis.multi().incr(k).pexpire(k, ttl, 'NX').pttl(k).exec();
    const totalHits = Number(res?.[0]?.[1] ?? 1);
    const pttl = Number(res?.[2]?.[1] ?? ttl);
    return { totalHits, timeToExpire: Math.ceil(Math.max(pttl, 0) / 1000) };
  }
}
