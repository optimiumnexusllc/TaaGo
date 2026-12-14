import { BadRequestException } from '@nestjs/common';
import Redis from 'ioredis';

/** Erreurs tolérées sur un code (retrait en relais, colis de car, livraison de fret) avant blocage */
const MAX_WRONG = 5;
/** Durée du blocage et de la fenêtre de comptage */
const WINDOW_S = 3600;

/**
 * Vérifie un code à 4-6 chiffres sans permettre de le deviner : au-delà de 5 erreurs en une heure
 * sur le même objet, le code est bloqué (même un code juste est alors refusé jusqu'à la fin du délai).
 */
export const checkCodeWithLimit = async (redis: Redis, scope: string, given: string | undefined, expected: string | null | undefined, wrongMessage: string): Promise<void> => {
  const key = `codefail:${scope}`;
  // l'essai est compté AVANT la comparaison (INCR atomique) : des requêtes simultanées ne lisent pas toutes « 0 erreur »
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, WINDOW_S);
  if (n > MAX_WRONG) {
    throw new BadRequestException({ message: 'Trop d’essais : code bloqué pendant une heure. Contactez le support.', code: 'CODE_LOCKED' });
  }
  if (expected && String(given ?? '') === expected) {
    // essai réussi : il ne compte pas comme une erreur
    await redis.decr(key);
    return;
  }
  throw new BadRequestException({ message: wrongMessage, code: 'CODE_WRONG', attemptsLeft: Math.max(0, MAX_WRONG - n) });
};
