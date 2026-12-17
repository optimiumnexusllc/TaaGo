/**
 * Comptes d'examen des boutiques d'applications (Apple, Google) : variable STORE_REVIEW_ACCOUNTS,
 * « +22790000001:739214,+22370000001:518306 ». L'examinateur se connecte avec ce code fixe, sans SMS.
 * Les retraits d'argent leur sont refusés et chaque connexion est journalisée.
 */

/** Numéro international, « + » puis 8 à 15 chiffres : accepte "+22790000001", refuse "90000001" ; testeur : https://regex101.com/?regex=%5E%5C%2B%5Cd%7B8%2C15%7D%24 */
const PHONE = /^\+\d{8,15}$/;
/** Code de 6 chiffres : accepte "739214", refuse "73921" ; testeur : https://regex101.com/?regex=%5E%5Cd%7B6%7D%24 */
const CODE = /^\d{6}$/;
/** Six fois le même chiffre : accepte "777777", refuse "739214" ; testeur : https://regex101.com/?regex=%5E(%5Cd)%5C1%7B5%7D%24 */
const REPEATED = /^(\d)\1{5}$/;
/** Suites trop évidentes, refusées comme codes d'examen */
const OBVIOUS = new Set(['123456', '654321', '012345', '543210', '123123']);

/** Blancs à retirer d'un numéro : trouve les espaces de "+227 90 00", rien dans "+2279000" ; testeur : https://regex101.com/?regex=%5Cs%2B */
const BLANKS = /\s+/g;

const isStrong = (code: string): boolean => CODE.test(code) && !REPEATED.test(code) && !OBVIOUS.has(code);

/**
 * Lit la liste : espaces tolérés dans les numéros (« +227 90 00 00 01 »),
 * entrée mal formée ou code trop simple ignorés.
 */
export function parseReviewAccounts(raw: string | undefined): ReadonlyMap<string, string> {
  const entries = (raw ?? '')
    .split(',')
    .map((e) => e.split(':').map((x) => x.replace(BLANKS, '')))
    .filter(([phone, code]) => PHONE.test(phone ?? '') && isStrong(code ?? ''))
    .map(([phone, code]): [string, string] => [phone, code]);
  return new Map(entries);
}

/** Nombre d'entrées ignorées (pour prévenir l'exploitant au démarrage) */
export function invalidReviewEntries(raw: string | undefined): number {
  const total = (raw ?? '').split(',').filter((e) => e.trim()).length;
  return total - parseReviewAccounts(raw).size;
}

export const reviewCodeFor = (raw: string | undefined, phone: string): string | undefined => parseReviewAccounts(raw).get(phone);

export const isReviewPhone = (raw: string | undefined, phone: string | null | undefined): boolean => !!phone && parseReviewAccounts(raw).has(phone);
