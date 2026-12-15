import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { InjectRedis } from './redis.provider';

export interface NearbyDriver {
  driverId: string;
  distanceM: number;
  lat: number;
  lng: number;
  /** Cap du véhicule (0 = inconnu) */
  heading: number;
}

/**
 * Positions des chauffeurs EN LIGNE, en mémoire Redis (GEO) :
 *   geo:{tenantId}:{classCode}   → index géographique par catégorie
 *   drv:{driverId}               → hash { lat, lng, heading, ts, classes, tenantId }
 *   busy:{tenantId}              → set des chauffeurs en course ou avec une offre en cours
 */
@Injectable()
export class DriverLocationsService {
  constructor(@InjectRedis() private readonly redis: Redis, private readonly cfg: ConfigService) {}

  async goOnline(tenantId: string, driverId: string, classes: string[], lat: number, lng: number) {
    await this.redis.hset(`drv:${driverId}`, { tenantId, classes: classes.join(','), lat, lng, ts: Date.now() });
    await this.redis.sadd(`online:${tenantId}`, driverId);
    await this.update(tenantId, driverId, lat, lng);
  }

  async goOffline(tenantId: string, driverId: string) {
    const classes = (await this.redis.hget(`drv:${driverId}`, 'classes'))?.split(',').filter(Boolean) ?? [];
    const multi = this.redis.multi();
    for (const c of classes) multi.zrem(`geo:${tenantId}:${c}`, driverId);
    multi.del(`drv:${driverId}`);
    multi.srem(`online:${tenantId}`, driverId);
    await multi.exec();
  }

  async update(tenantId: string, driverId: string, lat: number, lng: number, heading?: number) {
    const classes = (await this.redis.hget(`drv:${driverId}`, 'classes'))?.split(',').filter(Boolean);
    if (!classes) return false; // hors ligne
    const multi = this.redis.multi();
    for (const c of classes) multi.geoadd(`geo:${tenantId}:${c}`, lng, lat, driverId);
    multi.hset(`drv:${driverId}`, { lat, lng, heading: heading ?? 0, ts: Date.now() });
    await multi.exec();
    return true;
  }

  async position(driverId: string) {
    const h = await this.redis.hgetall(`drv:${driverId}`);
    if (!h.lat) return null;
    return { lat: +h.lat, lng: +h.lng, heading: +(h.heading ?? 0), ts: +h.ts };
  }

  async nearby(tenantId: string, classCode: string, lat: number, lng: number, radiusKm: number, exclude: Set<string>) {
    const res = (await this.redis.geosearch(
      `geo:${tenantId}:${classCode}`,
      'FROMLONLAT', lng, lat,
      'BYRADIUS', radiusKm, 'km',
      'ASC', 'COUNT', 30, 'WITHDIST',
    )) as [string, string][];
    const busy = new Set(await this.redis.smembers(`busy:${tenantId}`));
    const staleMs = this.cfg.get<number>('dispatch.driverStaleSeconds')! * 1000;
    const out: NearbyDriver[] = [];
    // positions lues en un seul aller-retour Redis
    const kept = res.filter(([driverId]) => !busy.has(driverId) && !exclude.has(driverId));
    const pipe = this.redis.pipeline();
    kept.forEach(([driverId]) => pipe.hgetall(`drv:${driverId}`));
    const rows = (await pipe.exec()) ?? [];
    for (const [i, [driverId, km]] of kept.entries()) {
      const h = (rows[i]?.[1] ?? {}) as Record<string, string>;
      const ts = Number(h.ts);
      if (!ts || Date.now() - ts > staleMs) continue; // GPS muet : on ignore
      out.push({ driverId, distanceM: Math.round(parseFloat(km) * 1000), lat: +h.lat, lng: +h.lng, heading: +(h.heading ?? 0) });
    }
    return out;
  }

  /** Chauffeurs OCCUPÉS de la catégorie près d'un point (candidats aux commandes en chaîne) */
  async nearbyBusy(tenantId: string, classCode: string, lat: number, lng: number, radiusKm: number, exclude: Set<string>) {
    const res = (await this.redis.geosearch(`geo:${tenantId}:${classCode}`, 'FROMLONLAT', lng, lat, 'BYRADIUS', radiusKm, 'km', 'ASC', 'COUNT', 100)) as string[]; // les libres ne doivent pas évincer les occupés
    const busy = new Set(await this.redis.smembers(`busy:${tenantId}`));
    const staleMs = this.cfg.get<number>('dispatch.driverStaleSeconds')! * 1000;
    const out: { driverId: string; lat: number; lng: number; heading: number }[] = [];
    for (const driverId of res) {
      if (!busy.has(driverId) || exclude.has(driverId)) continue;
      const h = await this.redis.hgetall(`drv:${driverId}`);
      if (!h.ts || Date.now() - Number(h.ts) > staleMs) continue;
      out.push({ driverId, lat: +h.lat, lng: +h.lng, heading: +(h.heading ?? 0) });
    }
    return out;
  }

  /** Verrou atomique : retourne false si le chauffeur est déjà occupé */
  async markBusy(tenantId: string, driverId: string) {
    return (await this.redis.sadd(`busy:${tenantId}`, driverId)) === 1;
  }

  async markFree(tenantId: string, driverId: string) {
    await this.redis.srem(`busy:${tenantId}`, driverId);
  }

  /** Chauffeurs en ligne d'une marque (ensemble Redis tenu à jour, sans KEYS) */
  async onlineDrivers(tenantId: string) {
    const ids = await this.redis.smembers(`online:${tenantId}`);
    const busy = new Set(await this.redis.smembers(`busy:${tenantId}`));
    const pipe = this.redis.pipeline();
    ids.forEach((id) => pipe.hgetall(`drv:${id}`));
    const res = (await pipe.exec()) ?? [];
    return ids
      .map((driverId, i) => ({ driverId, h: (res[i]?.[1] ?? {}) as Record<string, string> }))
      .filter((x) => x.h.lat)
      .map(({ driverId, h }) => ({ driverId, lat: +h.lat, lng: +h.lng, classes: (h.classes ?? '').split(','), busy: busy.has(driverId), ts: +h.ts }));
  }

  /** Chauffeurs dont le GPS est muet depuis `staleMs` (app fermée, réseau coupé) */
  async staleDrivers(tenantId: string, staleMs: number) {
    return (await this.onlineDrivers(tenantId)).filter((d) => !d.ts || Date.now() - d.ts > staleMs).map((d) => d.driverId);
  }

}
