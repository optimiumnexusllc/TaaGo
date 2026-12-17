import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Identification des apps mobiles : chaque requête porte « X-Client: passenger/1.2.0 (android) ».
 * Ce n'est pas une preuve d'identité (l'en-tête peut être imité) : il sert à retirer une
 * version trop ancienne ou défectueuse en demandant la mise à jour (réponse 426).
 * La preuve qu'une requête vient d'une vraie app relève de l'attestation (Play Integrity, App Attest).
 */
export type MobileApp = 'passenger' | 'driver';

export interface ClientInfo {
  app: MobileApp;
  version: [number, number, number];
  platform?: 'android' | 'ios';
}

// app/majeur.mineur.correctif, puis la plateforme entre parenthèses (facultative) :
// accepte "passenger/1.2.0 (android)" et "driver/2.0.13", refuse "passenger/1.2" et "web/1.0.0 (android)" ;
// testeur : https://regex101.com/?regex=%5E(passenger%7Cdriver)%5C%2F(%5Cd%7B1%2C4%7D)%5C.(%5Cd%7B1%2C4%7D)%5C.(%5Cd%7B1%2C4%7D)(%3F%3A%20%5C((android%7Cios)%5C))%3F%24
const CLIENT = /^(passenger|driver)\/(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?: \((android|ios)\))?$/;

export const CLIENT_HEADER = 'x-client';
const VERSION_PARTS = 3;
/** « Mise à jour requise » (RFC 9110, absent de l'énumération HttpStatus de Nest) */
export const UPGRADE_REQUIRED = 426;

export function parseClient(raw: unknown): ClientInfo | null {
  const m = typeof raw === 'string' ? CLIENT.exec(raw.trim()) : null;
  if (!m) return null;
  return { app: m[1] as MobileApp, version: [Number(m[2]), Number(m[3]), Number(m[4])], platform: m[5] as ClientInfo['platform'] };
}

/** « 1.4.0 » → [1, 4, 0] ; une version minimale mal écrite vaut 0.0.0 (rien n'est bloqué par erreur de saisie) */
export function parseVersion(v: string | undefined): [number, number, number] {
  const parts = String(v ?? '').trim().split('.').map(Number);
  if (parts.length !== VERSION_PARTS || parts.some((n) => !Number.isInteger(n) || n < 0)) return [0, 0, 0];
  return [parts[0], parts[1], parts[2]];
}

/** a < b, partie par partie */
export function olderThan(a: readonly number[], b: readonly number[]): boolean {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] < b[i];
}

/** CLIENT_CHECK=off (ou false, 0, non, quelle que soit la casse) : contrôle coupé */
export function checkDisabled(cfg: ConfigService): boolean {
  return ['off', 'false', '0', 'non', 'no'].includes(String(cfg.get<string>('clients.check') ?? '').trim().toLowerCase());
}

/** Message et code renvoyés aux apps qui doivent être mises à jour */
export function updateRequired(): HttpException {
  return new HttpException(
    { statusCode: UPGRADE_REQUIRED, code: 'APP_UPDATE_REQUIRED', message: "Cette version de l'application n'est plus acceptée : mettez-la à jour pour continuer." },
    UPGRADE_REQUIRED,
  );
}

/**
 * Contrôle une requête venant d'une app mobile. CLIENT_CHECK=off désactive le contrôle (secours,
 * par exemple si une version publiée envoie un en-tête erroné). `expected` : l'app attendue
 * d'après la route (code demandé « pour le chauffeur ») ou d'après le jeton.
 */
export function assertMobileClient(cfg: ConfigService, raw: unknown, expected?: MobileApp): void {
  if (checkDisabled(cfg)) return;
  const c = parseClient(raw);
  if (!c || (expected && c.app !== expected)) throw updateRequired();
  const min = parseVersion(cfg.get<string>(c.app === 'driver' ? 'clients.minDriver' : 'clients.minPassenger'));
  if (olderThan(c.version, min)) throw updateRequired();
}
