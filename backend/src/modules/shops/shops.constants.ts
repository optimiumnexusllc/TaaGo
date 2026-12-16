/** Millisecondes dans une minute */
export const MINUTE_MS = 60_000;
const LIMITS_ID_LENGTH = 24;
const LIMITS_NAME_LENGTH = 120;
const LIMITS_OPTION_NAME_LENGTH = 60;
const LIMITS_SECTION_LENGTH = 60;
const LIMITS_CATEGORY_LENGTH = 60;
const LIMITS_DESCRIPTION_LENGTH = 600;
const LIMITS_URL_LENGTH = 300;
const LIMITS_ADDRESS_LENGTH = 200;
const LIMITS_LANDMARK_LENGTH = 300;
const LIMITS_NOTE_LENGTH = 300;
const LIMITS_REASON_LENGTH = 200;
const LIMITS_PHONE_LENGTH = 20;
const LIMITS_SEARCH_LENGTH = 60;
const LIMITS_PRICE_MIN = 100;
const LIMITS_PRICE_MAX = 500_000;
const LIMITS_OPTION_PRICE_MAX = 100_000;
const LIMITS_STOCK_MAX = 100_000;
const LIMITS_SORT_MAX = 10_000;
const LIMITS_CHOICES_PER_GROUP = 20;
const LIMITS_GROUPS_PER_PRODUCT = 8;
const LIMITS_QUANTITY_MAX = 20;
const LIMITS_LINES_PER_ORDER = 30;
const LIMITS_PREP_MAX = 120;
const LIMITS_MIN_ORDER_MAX = 200_000;
const LIMITS_PAUSE_MAX_MINUTES = 1440;
const LIMITS_PRODUCTS_PER_SHOP = 300;
const LIMITS_SHOPS_PER_OWNER = 5;
const LIMITS_ORDER_AMOUNT_MAX = 300_000;
const LIMITS_OPEN_ORDERS_PER_CUSTOMER = 3;
const TIMING_ACCEPT_MINUTES = 8;
const TIMING_DRIVER_LEAD_MINUTES = 8;
const TIMING_DISPATCH_ATTEMPTS = 6;
const TIMING_TICK_MS = 30_000;
const TIMING_TICK_LOCK_SECONDS = 25;
const TIMING_DISPATCH_LOCK_SECONDS = 30;
const TIMING_STUCK_DISPATCH_MINUTES = 2;
const VITRINE_RADIUS_METERS = 20_000;
const VITRINE_MAX_RESULTS = 60;
const VITRINE_METERS_PER_KM = 1000;
const VITRINE_KM_DECIMALS = 10;

/** Bornes des saisies et des commandes de la vitrine (francs CFA, minutes, nombres de lignes) */
export const LIMITS = {
  idLength: LIMITS_ID_LENGTH,
  nameLength: LIMITS_NAME_LENGTH,
  optionNameLength: LIMITS_OPTION_NAME_LENGTH,
  sectionLength: LIMITS_SECTION_LENGTH,
  categoryLength: LIMITS_CATEGORY_LENGTH,
  descriptionLength: LIMITS_DESCRIPTION_LENGTH,
  urlLength: LIMITS_URL_LENGTH,
  addressLength: LIMITS_ADDRESS_LENGTH,
  landmarkLength: LIMITS_LANDMARK_LENGTH,
  noteLength: LIMITS_NOTE_LENGTH,
  reasonLength: LIMITS_REASON_LENGTH,
  phoneLength: LIMITS_PHONE_LENGTH,
  searchLength: LIMITS_SEARCH_LENGTH,
  priceMin: LIMITS_PRICE_MIN,
  priceMax: LIMITS_PRICE_MAX,
  optionPriceMax: LIMITS_OPTION_PRICE_MAX,
  stockMax: LIMITS_STOCK_MAX,
  sortMax: LIMITS_SORT_MAX,
  choicesPerGroup: LIMITS_CHOICES_PER_GROUP,
  groupsPerProduct: LIMITS_GROUPS_PER_PRODUCT,
  quantityMax: LIMITS_QUANTITY_MAX,
  linesPerOrder: LIMITS_LINES_PER_ORDER,
  prepMax: LIMITS_PREP_MAX,
  minOrderMax: LIMITS_MIN_ORDER_MAX,
  pauseMaxMinutes: LIMITS_PAUSE_MAX_MINUTES,
  productsPerShop: LIMITS_PRODUCTS_PER_SHOP,
  shopsPerOwner: LIMITS_SHOPS_PER_OWNER,
  /** Plafond d'une commande réglée au livreur */
  orderAmountMax: LIMITS_ORDER_AMOUNT_MAX,
  /** Commandes non terminées qu'un client peut avoir en même temps */
  openOrdersPerCustomer: LIMITS_OPEN_ORDERS_PER_CUSTOMER,
} as const;

/** Délais du parcours d'une commande */
export const TIMING = {
  /** Sans réponse du commerce dans ce délai, la commande expire (le client n'a rien payé) */
  acceptMinutes: TIMING_ACCEPT_MINUTES,
  /** La course part ce nombre de minutes avant la fin de la préparation, le temps que le livreur arrive */
  driverLeadMinutes: TIMING_DRIVER_LEAD_MINUTES,
  /** Essais de lancement de la course avant d'abandonner (un essai par passage du planificateur) */
  dispatchAttempts: TIMING_DISPATCH_ATTEMPTS,
  /** Passage du planificateur */
  tickMs: TIMING_TICK_MS,
  /** Verrou du planificateur (une seule instance) et verrou de lancement par commande */
  tickLockSeconds: TIMING_TICK_LOCK_SECONDS,
  dispatchLockSeconds: TIMING_DISPATCH_LOCK_SECONDS,
  /** Réservation « dispatching » restée en l'état (instance arrêtée) : reprise après ce délai */
  stuckDispatchMinutes: TIMING_STUCK_DISPATCH_MINUTES,
} as const;

/** Vitrine : rayon de recherche et nombre de commerces renvoyés */
export const VITRINE = {
  radiusMeters: VITRINE_RADIUS_METERS,
  maxResults: VITRINE_MAX_RESULTS,
  /** Distance affichée au dixième de kilomètre */
  metersPerKm: VITRINE_METERS_PER_KM,
  kmDecimals: VITRINE_KM_DECIMALS,
} as const;

const ORDER_RATE_LIMIT = 10;
const ORDER_RATE_SECONDS = 60;
/** Commandes et annulations par client : 10 par minute au plus (par compte, pas par adresse IP : les opérateurs mobiles partagent les adresses) */
export const ORDER_RATE = { limit: ORDER_RATE_LIMIT, seconds: ORDER_RATE_SECONDS } as const;

/** Chiffres du numéro court de commande (« #4821 ») */
export const ORDER_NUMBER_DIGITS = 4;
/** Longueur des identifiants d'options attribués par le serveur */
export const OPTION_ID_BYTES = 4;
