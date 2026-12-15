/**
 * Classement des chauffeurs pour une commande, à la manière des grands services de VTC :
 * on retient d'abord celui qui ATTEINDRA le client le plus vite (pas seulement le plus proche
 * à vol d'oiseau), puis des points de priorité départagent les chauffeurs proches l'un de l'autre
 * (note des passagers, courses acceptées, ancienneté). Fonctions pures : testées sans base.
 */

/** Détour moyen de la route par rapport à la ligne droite en ville (Bamako, Niamey : ~1,3) */
export const ROAD_FACTOR = 1.3;
const SECONDS_PER_HOUR = 3600;
const METERS_PER_KM = 1000;
/** Temps fixe de prise en charge : se garer, repérer le client */
const PICKUP_OVERHEAD_S = 30;
/** Un point de priorité vaut 15 secondes d'avance (8 points : 2 minutes au plus) */
export const PRIORITY_SECONDS_PER_POINT = 15;
/** Véhicule qui s'éloigne du client : il doit faire demi-tour */
const WRONG_WAY_PENALTY_S = 45;
/** Écart de cap au-delà duquel le véhicule est jugé s'éloigner */
const WRONG_WAY_ANGLE_DEG = 120;
/** En dessous de cette distance, le cap n'a plus d'importance */
const WRONG_WAY_MIN_DISTANCE_M = 300;
const FULL_TURN_DEG = 360;
const HALF_TURN_DEG = 180;

/** Temps estimé pour parcourir une distance à vol d'oiseau, en secondes */
export const etaSeconds = (distanceM: number, speedKmh: number): number =>
  Math.round(((distanceM * ROAD_FACTOR) / METERS_PER_KM / Math.max(speedKmh, 1)) * SECONDS_PER_HOUR) + PICKUP_OVERHEAD_S;

const toRad = (d: number): number => (d * Math.PI) / HALF_TURN_DEG;

/** Cap (0-360°) pour aller d'un point à un autre */
export const bearingDeg = (fromLat: number, fromLng: number, toLat: number, toLng: number): number => {
  const y = Math.sin(toRad(toLng - fromLng)) * Math.cos(toRad(toLat));
  const x = Math.cos(toRad(fromLat)) * Math.sin(toRad(toLat)) - Math.sin(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.cos(toRad(toLng - fromLng));
  return ((Math.atan2(y, x) * HALF_TURN_DEG) / Math.PI + FULL_TURN_DEG) % FULL_TURN_DEG;
};

export interface Position {
  readonly lat: number;
  readonly lng: number;
  /** Cap du véhicule en degrés ; 0 ou absent = inconnu */
  readonly heading?: number;
}

/** Pénalité si le véhicule roule dans la direction opposée au client */
export const wrongWayPenalty = (pos: Position, pickupLat: number, pickupLng: number, distanceM: number): number => {
  if (!pos.heading || distanceM < WRONG_WAY_MIN_DISTANCE_M) return 0;
  const target = bearingDeg(pos.lat, pos.lng, pickupLat, pickupLng);
  const diff = Math.abs(((pos.heading - target + FULL_TURN_DEG + HALF_TURN_DEG) % FULL_TURN_DEG) - HALF_TURN_DEG);
  return diff > WRONG_WAY_ANGLE_DEG ? WRONG_WAY_PENALTY_S : 0;
};

export interface DriverStats {
  readonly rating: number;
  readonly ratingCount: number;
  readonly offersReceived: number;
  readonly offersAccepted: number;
  readonly completedRides: number;
  readonly cancellations: number;
}

export interface PriorityItem {
  readonly key: string;
  readonly label: string;
  readonly points: number;
  /** Ce que le chauffeur peut faire pour gagner des points */
  readonly hint: string;
}

/** Notes nécessaires avant que la note compte */
const MIN_RATINGS = 20;
/** Offres nécessaires avant que le taux d'acceptation compte */
const MIN_OFFERS = 20;
const RATING_TOP = 4.9;
const RATING_GOOD = 4.8;
const RATING_LOW = 4.6;
const RATING_BAD = 4.5;
const ACCEPT_GOOD = 0.9;
const ACCEPT_BAD = 0.5;
const CANCEL_BAD = 0.1;
const SENIOR_RIDES = 200;
const REGULAR_RIDES = 50;
const PCT = 100;
/** Points gagnés ou perdus (barème affiché au chauffeur) */
const PTS = { ratingTop: 4, ratingGood: 2, ratingLow: -3, ratingBad: -5, acceptGood: 2, acceptBad: -3, cancelBad: -2, senior: 2, regular: 1 } as const;
const RATE_DECIMALS = 2;

const ratingPoints = (s: DriverStats): number => {
  if (s.ratingCount < MIN_RATINGS) return 0;
  if (s.rating >= RATING_TOP) return PTS.ratingTop;
  if (s.rating >= RATING_GOOD) return PTS.ratingGood;
  if (s.rating < RATING_BAD) return PTS.ratingBad;
  if (s.rating < RATING_LOW) return PTS.ratingLow;
  return 0;
};

const acceptPoints = (s: DriverStats): number => {
  if (s.offersReceived < MIN_OFFERS) return 0;
  const rate = s.offersAccepted / s.offersReceived;
  if (rate >= ACCEPT_GOOD) return PTS.acceptGood;
  if (rate < ACCEPT_BAD) return PTS.acceptBad;
  return 0;
};

const cancelPoints = (s: DriverStats): number => {
  const done = s.completedRides + s.cancellations;
  if (done < REGULAR_RIDES) return 0;
  return s.cancellations / done > CANCEL_BAD ? PTS.cancelBad : 0;
};

const seniorityPoints = (s: DriverStats): number => {
  if (s.completedRides >= SENIOR_RIDES) return PTS.senior;
  if (s.completedRides >= REGULAR_RIDES) return PTS.regular;
  return 0;
};

/** Détail des points de priorité, tel qu'il est montré au chauffeur */
export const priorityDetail = (s: DriverStats): PriorityItem[] => {
  const acceptRate = s.offersReceived ? Math.round((s.offersAccepted / s.offersReceived) * PCT) : null;
  return [
    {
      key: 'rating',
      label: s.ratingCount >= MIN_RATINGS ? `Note des passagers : ${s.rating.toFixed(RATE_DECIMALS)}` : `Note des passagers : comptée après ${MIN_RATINGS} notes`,
      points: ratingPoints(s),
      hint: 'Au-dessus de 4,8 : +2 ; au-dessus de 4,9 : +4 ; sous 4,6 : des points en moins',
    },
    {
      key: 'acceptance',
      label: acceptRate === null ? 'Courses acceptées : pas encore d’offre' : `Courses acceptées : ${acceptRate} %`,
      points: acceptPoints(s),
      hint: 'Acceptez au moins 9 offres sur 10 : +2. Passez en « occupé » plutôt que de refuser',
    },
    {
      key: 'cancellations',
      label: `Désistements : ${s.cancellations}`,
      points: cancelPoints(s),
      hint: 'Plus d’un désistement sur dix courses : −2',
    },
    {
      key: 'seniority',
      label: `Courses terminées : ${s.completedRides}`,
      points: seniorityPoints(s),
      hint: `${REGULAR_RIDES} courses : +1 ; ${SENIOR_RIDES} courses : +2`,
    },
  ];
};

export const priorityPoints = (s: DriverStats): number => priorityDetail(s).reduce((sum, i) => sum + i.points, 0);

/** Score de classement : plus il est petit, plus le chauffeur passe en premier */
export const rankScore = (etaS: number, points: number, penaltyS: number): number => etaS + penaltyS - points * PRIORITY_SECONDS_PER_POINT;

// ------------------------------------------------------------------ commandes en chaîne
/** Rayon de recherche des chauffeurs occupés autour du nouveau client, en km */
export const CHAIN_SEARCH_KM = 3;
/** La course en cours doit être presque finie : moins de 1,5 km jusqu'à sa destination */
export const CHAIN_MAX_REMAINING_M = 1500;
/** Et sa destination doit être proche du nouveau client : moins de 2 km */
export const CHAIN_MAX_LINK_M = 2000;
/** Temps pour déposer le client en cours (paiement, bagages) */
export const DROPOFF_OVERHEAD_S = 90;
