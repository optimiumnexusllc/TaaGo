import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { haversineMeters } from '../../common/geo';

export interface RouteEstimate {
  distanceM: number;
  durationS: number;
  source: 'osrm' | 'google' | 'haversine';
}

/**
 * Estimation distance / durée. Recommandé en Afrique de l'Ouest : OSRM auto-hébergé
 * sur les données OpenStreetMap (pas de coût par requête). Google en option.
 * Repli automatique sur une estimation à vol d'oiseau × facteur de détour.
 */
@Injectable()
export class RoutingService {
  private readonly log = new Logger('Routing');
  constructor(private readonly cfg: ConfigService) {}

  async estimate(fromLat: number, fromLng: number, toLat: number, toLng: number): Promise<RouteEstimate> {
    const provider = this.cfg.get<string>('routing.provider');
    try {
      if (provider === 'osrm') return await this.osrm(fromLat, fromLng, toLat, toLng);
      if (provider === 'google') return await this.google(fromLat, fromLng, toLat, toLng);
    } catch (e) {
      this.log.warn(`Routage ${provider} indisponible, repli haversine : ${(e as Error).message}`);
    }
    return this.fallback(fromLat, fromLng, toLat, toLng);
  }

  fallback(fromLat: number, fromLng: number, toLat: number, toLng: number): RouteEstimate {
    const distanceM = Math.round(haversineMeters(fromLat, fromLng, toLat, toLng) * this.cfg.get<number>('routing.detourFactor')!);
    const speedMs = (this.cfg.get<number>('routing.avgSpeedKmh')! * 1000) / 3600;
    return { distanceM, durationS: Math.round(distanceM / speedMs) + 60, source: 'haversine' };
  }

  private async osrm(fLat: number, fLng: number, tLat: number, tLng: number): Promise<RouteEstimate> {
    const base = this.cfg.get<string>('routing.osrmUrl');
    const res = await fetch(`${base}/route/v1/driving/${fLng},${fLat};${tLng},${tLat}?overview=false`, {
      signal: AbortSignal.timeout(3000),
    });
    const j: any = await res.json();
    if (j.code !== 'Ok') throw new Error(j.code);
    return { distanceM: Math.round(j.routes[0].distance), durationS: Math.round(j.routes[0].duration), source: 'osrm' };
  }

  private async google(fLat: number, fLng: number, tLat: number, tLng: number): Promise<RouteEstimate> {
    const key = this.cfg.get<string>('routing.googleKey');
    const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${fLat},${fLng}&destinations=${tLat},${tLng}&key=${key}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const j: any = await res.json();
    const el = j.rows?.[0]?.elements?.[0];
    if (el?.status !== 'OK') throw new Error(el?.status ?? j.status);
    return { distanceM: el.distance.value, durationS: el.duration.value, source: 'google' };
  }
}
