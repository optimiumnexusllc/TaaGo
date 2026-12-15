/**
 * Fiabilité d'un client, comme le « Top ! Peu d'annulations » des grands services de VTC :
 * part de ses courses récentes annulées après qu'un chauffeur s'est engagé (ou abandonnées
 * sur place). Un client fiable est servi normalement ; un client qui annule beaucoup voit sa
 * recherche démarrer un peu plus tard, pour ne pas mobiliser les chauffeurs pour rien.
 * Fonctions pures : testées sans base.
 */

export type ReliabilityLevel = 'new' | 'top' | 'ok' | 'low';

export interface ReliabilityStats {
  /** Courses terminées */
  readonly completed: number;
  /** Annulées par le client après l'acceptation d'un chauffeur */
  readonly lateCancels: number;
  /** Client absent au point de départ */
  readonly noShows: number;
}

export interface Reliability {
  readonly level: ReliabilityLevel;
  readonly label: string;
  readonly hint: string;
  /** Part des courses annulées tardivement, en pourcentage */
  readonly cancelPct: number;
  readonly considered: number;
  /** Délai avant la première offre aux chauffeurs, en millisecondes */
  readonly searchDelayMs: number;
}

/** Courses nécessaires avant de juger */
const MIN_RIDES = 3;
/** Jusqu'à 10 % : « Top ! » */
const TOP_MAX = 0.1;
/** Jusqu'à 25 % : quelques annulations, sans effet */
const OK_MAX = 0.25;
/** Au-delà : la recherche démarre 8 secondes plus tard */
const LOW_SEARCH_DELAY_MS = 8000;
const PCT = 100;

export const reliabilityOf = (s: ReliabilityStats): Reliability => {
  const bad = s.lateCancels + s.noShows;
  const considered = s.completed + bad;
  const rate = considered ? bad / considered : 0;
  const cancelPct = Math.round(rate * PCT);
  const base = { cancelPct, considered };
  if (considered < MIN_RIDES) {
    return { ...base, level: 'new', label: 'Nouveau client', hint: 'Vos premières courses construisent votre fiabilité', searchDelayMs: 0 };
  }
  if (rate <= TOP_MAX) {
    return { ...base, level: 'top', label: 'Top ! Peu d’annulations', hint: 'Impacte la vitesse de recherche : vos courses partent sans attendre', searchDelayMs: 0 };
  }
  if (rate <= OK_MAX) {
    return { ...base, level: 'ok', label: 'Quelques annulations', hint: 'Annulez avant qu’un chauffeur accepte : cela ne compte pas', searchDelayMs: 0 };
  }
  return {
    ...base,
    level: 'low',
    label: 'Beaucoup d’annulations',
    hint: 'Votre recherche démarre quelques secondes plus tard. Moins d’annulations après l’acceptation : retour à la normale',
    searchDelayMs: LOW_SEARCH_DELAY_MS,
  };
};
