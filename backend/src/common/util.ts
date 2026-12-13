import { randomBytes, randomInt } from 'crypto';

export const randomPin = (len = 4) => Array.from({ length: len }, () => randomInt(0, 10)).join('');
export const randomToken = (bytes = 16) => randomBytes(bytes).toString('base64url');
export const reference = (prefix: string) =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`;

/**
 * Longueur du numéro national (sans indicatif) par pays. Valeurs publiques des
 * plans de numérotation : à vérifier auprès du régulateur avant d'ouvrir un pays.
 */
export const NATIONAL_LENGTH: Record<string, number> = {
  '+223': 8, // Mali
  '+221': 9, // Sénégal
  '+225': 10, // Côte d'Ivoire
  '+226': 8, // Burkina Faso
  '+227': 8, // Niger
  '+228': 8, // Togo
  '+229': 10, // Bénin
  '+224': 9, // Guinée
  '+237': 9, // Cameroun
  '+233': 9, // Ghana
  '+234': 10, // Nigeria
  '+235': 8, // Tchad
  '+242': 9, // Congo
  '+241': 8, // Gabon
  '+243': 9, // RD Congo
};

/** Indicatif téléphonique par pays (code ISO) : relie le pays d'une marque à NATIONAL_LENGTH */
export const DIAL_CODE: Record<string, string> = {
  ML: '+223', SN: '+221', CI: '+225', BF: '+226', NE: '+227', TG: '+228', BJ: '+229', GN: '+224', CM: '+237', GH: '+233',
  TD: '+235', CG: '+242', GA: '+241', CD: '+243',
};

/** Longueur du numéro national d'un pays (code ISO), 8 chiffres à défaut */
export function nationalLength(countryCode: string) {
  return NATIONAL_LENGTH[DIAL_CODE[countryCode?.toUpperCase()] ?? ''] ?? 8;
}

/**
 * Normalise un numéro au format E.164 et le RESTREINT au pays de la marque.
 * Anti-fraude : refuser les numéros étrangers empêche le « pompage de SMS »
 * (codes envoyés en masse vers des numéros surtaxés aux frais de la plateforme).
 */
export function normalizePhone(raw: string, prefix: string): string {
  let p = raw.replace(/[\s.\-()]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (!p.startsWith('+')) p = prefix + (NATIONAL_LENGTH[prefix] === 10 ? p : p.replace(/^0+/, ''));
  if (!p.startsWith(prefix)) throw new Error('Seuls les numéros du pays sont acceptés');
  const national = p.slice(prefix.length);
  const expected = NATIONAL_LENGTH[prefix];
  if (!/^\d+$/.test(national) || (expected ? national.length !== expected : national.length < 7 || national.length > 12)) {
    throw new Error('Numéro de téléphone invalide');
  }
  return p;
}

export function roundTo(value: number, step: number): number {
  if (!step || step <= 1) return Math.round(value);
  return Math.ceil(value / step) * step;
}
