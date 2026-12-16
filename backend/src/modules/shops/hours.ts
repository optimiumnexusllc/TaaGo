import { OpeningHours } from '../../database/entities/shops';

/** Minutes dans une heure et dans une journée */
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const DAYS_PER_WEEK = 7;
/** Une plage = [ouverture, fermeture] */
const RANGE_SIZE = 2;
/** Plages au plus par jour (midi, soir, nuit) */
export const MAX_RANGES_PER_DAY = 3;
const DAY_KEYS = ['0', '1', '2', '3', '4', '5', '6'] as const;
type DayKey = (typeof DAY_KEYS)[number];
const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] as const;
/** Jours renvoyés par Intl en anglais court, dans l'ordre de getDay() */
const INTL_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// Heure au format 24 h : "08:00" et "23:59" passent ; "8:00", "24:00" et "12h30" sont refusés.
// Essai : https://regex101.com/?regex=%5E(%5B01%5D%5Cd%7C2%5B0-3%5D)%3A(%5B0-5%5D%5Cd)%24&testString=08%3A00
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** « 18:30 » → 1110 */
export const toMinutes = (hhmm: string): number => {
  const m = HHMM.exec(hhmm);
  if (!m) throw new Error(`Heure invalide « ${hhmm} » : format 08:00 attendu`);
  return Number(m[1]) * MINUTES_PER_HOUR + Number(m[2]);
};

/** Jour de la semaine (0 = dimanche) et minutes écoulées depuis minuit, dans le fuseau de la marque */
export const localClock = (now: Date, timeZone: string): { readonly day: number; readonly minutes: number } => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  const day = INTL_DAYS.indexOf(get('weekday') as (typeof INTL_DAYS)[number]);
  return { day, minutes: Number(get('hour')) * MINUTES_PER_HOUR + Number(get('minute')) };
};

const rangesOf = (hours: OpeningHours, day: number): readonly (readonly [string, string])[] => hours[DAY_KEYS[(day + DAYS_PER_WEEK) % DAYS_PER_WEEK]] ?? [];

/** Une plage dont la fermeture précède l'ouverture déborde sur le lendemain (« 18:00 » → « 02:00 ») */
const overnight = (r: readonly [string, string]): boolean => toMinutes(r[1]) <= toMinutes(r[0]);

/** Aucune plage saisie : le commerce est considéré ouvert (il se met en pause lui-même) */
export const hasHours = (hours: OpeningHours): boolean => DAY_KEYS.some((k) => (hours[k]?.length ?? 0) > 0);

/** Ouvert à ce moment de la semaine ? */
export const isOpenAt = (hours: OpeningHours, day: number, minutes: number): boolean => {
  if (!hasHours(hours)) return true;
  const today = rangesOf(hours, day).some((r) => {
    const from = toMinutes(r[0]);
    return overnight(r) ? minutes >= from : minutes >= from && minutes < toMinutes(r[1]);
  });
  const fromYesterday = rangesOf(hours, day - 1).some((r) => overnight(r) && minutes < toMinutes(r[1]));
  return today || fromYesterday;
};

/** Prochaine ouverture lisible (« à 18:00 », « mardi à 08:00 ») ; null si jamais ouvert */
export const nextOpening = (hours: OpeningHours, day: number, minutes: number): string | null => {
  const offsets = Array.from({ length: DAYS_PER_WEEK + 1 }, (_, i) => i);
  const found = offsets
    .map((offset) => ({ offset, starts: rangesOf(hours, day + offset).map((r) => r[0]).filter((s) => offset > 0 || toMinutes(s) > minutes).sort() }))
    .find((d) => d.starts.length > 0);
  if (!found) return null;
  const time = found.starts[0];
  if (found.offset === 0) return `à ${time}`;
  if (found.offset === 1) return `demain à ${time}`;
  return `${DAY_NAMES[(day + found.offset) % DAYS_PER_WEEK]} à ${time}`;
};

/**
 * Contrôle des horaires saisis : clés 0 à 6, trois plages au plus par jour, heures au format 08:00,
 * ouverture différente de la fermeture. Renvoie une copie propre ou lève une erreur lisible.
 */
export const cleanHours = (input: unknown): OpeningHours => {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Horaires : un objet par jour attendu');
  const entries = Object.entries(input as Record<string, unknown>);
  const unknownKey = entries.find(([k]) => !(DAY_KEYS as readonly string[]).includes(k));
  if (unknownKey) throw new Error(`Horaires : jour inconnu « ${unknownKey[0]} » (0 = dimanche … 6 = samedi)`);
  return Object.fromEntries(
    entries.map(([k, v]) => {
      if (!Array.isArray(v) || v.length > MAX_RANGES_PER_DAY) throw new Error(`Horaires du ${DAY_NAMES[Number(k)]} : ${MAX_RANGES_PER_DAY} plages au plus`);
      const ranges = v.map((r: unknown) => {
        if (!Array.isArray(r) || r.length !== RANGE_SIZE || typeof r[0] !== 'string' || typeof r[1] !== 'string') throw new Error(`Horaires du ${DAY_NAMES[Number(k)]} : plage [ouverture, fermeture] attendue`);
        if (toMinutes(r[0]) === toMinutes(r[1])) throw new Error(`Horaires du ${DAY_NAMES[Number(k)]} : ouverture et fermeture identiques`);
        return [r[0], r[1]] as const;
      });
      return [k as DayKey, ranges];
    }),
  ) as OpeningHours;
};

/** Minutes d'une journée, pour borner une pause */
export const DAY_MINUTES = MINUTES_PER_DAY;
