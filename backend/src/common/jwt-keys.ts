import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { JsonWebTokenError, TokenExpiredError } from 'jsonwebtoken';

/** Émetteur inscrit dans chaque jeton : un jeton signé ailleurs avec la même clé est refusé. */
export const JWT_ISSUER = 'taago-api';
export const JWT_ALGORITHM = 'HS256';

const SECONDS_PER_HOUR = 3600;
/** Durée par défaut d'une session web (back-office, portail des parcs), en heures */
const DEFAULT_WEB_SESSION_HOURS = 12;

/** Durée maximale d'une session web (équipe, parcs), en secondes, renouvellements compris */
export function webSessionMaxSeconds(cfg: ConfigService): number {
  const hours = Number(cfg.get<string | number>('jwt.webSessionHours') ?? DEFAULT_WEB_SESSION_HOURS);
  // valeur vide, nulle ou illisible : durée par défaut (une faute de saisie ne doit pas bloquer le back-office)
  const valid = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_WEB_SESSION_HOURS;
  return Math.floor(valid * SECONDS_PER_HOUR);
}

/** Secondes restantes d'une session ouverte à `startedAt` (secondes Unix) ; 0 si elle est terminée */
export function webSessionRemaining(startedAt: number | undefined, nowSeconds: number, maxSeconds: number): number {
  if (!startedAt || startedAt > nowSeconds) return 0;
  return Math.max(0, startedAt + maxSeconds - nowSeconds);
}

/**
 * Vérifie un jeton. Si sa signature ne correspond pas à la clé actuelle mais à la précédente
 * (JWT_SECRET_PREVIOUS), il est accepté : la clé peut changer sans déconnecter tout le monde.
 * Un jeton expiré, d'un autre émetteur ou d'un autre algorithme est refusé dans tous les cas.
 */
export function verifyJwt<T extends object>(jwt: JwtService, cfg: ConfigService, token: string): T {
  try {
    return jwt.verify<T>(token);
  } catch (e) {
    const previous = cfg.get<string>('jwt.previousSecret');
    const badSignature = e instanceof JsonWebTokenError && !(e instanceof TokenExpiredError) && e.message === 'invalid signature';
    if (!previous || !badSignature) throw e;
    return jwt.verify<T>(token, { secret: previous, algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER });
  }
}
