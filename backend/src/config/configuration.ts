export default () => ({
  env: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:3000',
  corsOrigins: (process.env.CORS_ORIGINS ?? '*').split(','),
  database: {
    url: process.env.DATABASE_URL ?? 'postgres://taago:taago@localhost:5432/taago',
    ssl: process.env.DATABASE_SSL === 'true',
  },
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwt: {
    secret: process.env.JWT_SECRET ?? 'change-me-in-production',
    accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL ?? '60d',
    // ancienne clé, acceptée en vérification seulement, le temps de changer JWT_SECRET sans déconnecter tout le monde
    previousSecret: process.env.JWT_SECRET_PREVIOUS || undefined,
    // back-office et portail des parcs : session terminée N heures après la connexion, même en activité
    webSessionHours: process.env.WEB_SESSION_HOURS,
  },
  clients: {
    // apps mobiles : en-tête X-Client obligatoire et version minimale (réponse 426 sinon) ; « off » en secours
    check: process.env.CLIENT_CHECK ?? 'strict',
    minPassenger: process.env.MIN_APP_VERSION_PASSENGER ?? '1.0.0',
    minDriver: process.env.MIN_APP_VERSION_DRIVER ?? '1.0.0',
  },
  otp: {
    ttlSeconds: parseInt(process.env.OTP_TTL_SECONDS ?? '300', 10),
    maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS ?? '5', 10),
    /** En dev uniquement : code fixe pour tester sans SMS */
    devFixedCode: process.env.OTP_DEV_FIXED_CODE,
    // comptes d'examen des boutiques d'applications (Apple, Google), y compris en production :
    // « +22790000001:482915,+22370000001:193847 » ; le code n'est jamais envoyé par SMS
    reviewAccounts: process.env.STORE_REVIEW_ACCOUNTS ?? '',
  },
  sms: {
    // en production, aucun fournisseur par défaut : les codes ne doivent pas finir dans les journaux
    provider: process.env.SMS_PROVIDER ?? (process.env.NODE_ENV === 'production' ? 'none' : 'console'), // console | orange | twilio | africastalking
    sender: process.env.SMS_SENDER ?? 'TAAGO',
    orange: {
      clientId: process.env.ORANGE_SMS_CLIENT_ID,
      clientSecret: process.env.ORANGE_SMS_CLIENT_SECRET,
      senderAddress: process.env.ORANGE_SMS_SENDER_ADDRESS, // ex. tel:+2230000
    },
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID,
      authToken: process.env.TWILIO_AUTH_TOKEN,
      from: process.env.TWILIO_FROM,
    },
    africastalking: {
      username: process.env.AT_USERNAME,
      apiKey: process.env.AT_API_KEY,
    },
  },
  /** Appels masqués : la plateforme appelle d'abord l'appelant, puis le met en relation */
  calls: {
    provider: process.env.CALLS_PROVIDER ?? (process.env.NODE_ENV === 'production' ? 'none' : 'mock'), // mock | twilio | africastalking | none
    fromNumber: process.env.CALLS_FROM_NUMBER, // numéro de la plateforme affiché aux deux parties
    callbackToken: process.env.CALLS_CALLBACK_TOKEN, // secret dans l'URL de rappel Africa's Talking
    maxDurationS: parseInt(process.env.CALLS_MAX_DURATION_S ?? '600', 10),
    /** Après la course : fenêtre pour un objet oublié */
    afterRideMinutes: parseInt(process.env.CALLS_AFTER_RIDE_MINUTES ?? '120', 10),
  },
  /** Vérification d'identité par selfie */
  faceMatch: {
    provider: process.env.FACE_MATCH_PROVIDER ?? (process.env.NODE_ENV === 'production' ? 'manual' : 'mock'), // mock | manual | http
    url: process.env.FACE_MATCH_URL,
    apiKey: process.env.FACE_MATCH_API_KEY,
    threshold: parseFloat(process.env.FACE_MATCH_THRESHOLD ?? '0.8'),
    retentionDays: parseInt(process.env.SELFIE_RETENTION_DAYS ?? '30', 10),
  },
  /** Souveraineté : région d'hébergement déclarée et serveur de tuiles cartographiques */
  dataRegion: process.env.DATA_REGION ?? 'non-déclarée',
  mapTilesUrl: process.env.MAP_TILES_URL ?? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  push: {
    fcmServerKeyJson: process.env.FCM_SERVICE_ACCOUNT_JSON,
  },
  routing: {
    provider: process.env.ROUTING_PROVIDER ?? 'haversine', // haversine | osrm | google
    osrmUrl: process.env.OSRM_URL ?? 'http://localhost:5000',
    googleKey: process.env.GOOGLE_MAPS_API_KEY,
    /** Facteur route/vol d'oiseau quand aucun moteur de routage n'est dispo */
    detourFactor: parseFloat(process.env.ROUTING_DETOUR_FACTOR ?? '1.35'),
    avgSpeedKmh: parseFloat(process.env.ROUTING_AVG_SPEED_KMH ?? '22'),
  },
  dispatch: {
    searchRadiusKm: parseFloat(process.env.DISPATCH_RADIUS_KM ?? '5'),
    maxRadiusKm: parseFloat(process.env.DISPATCH_MAX_RADIUS_KM ?? '10'),
    offerTimeoutSeconds: parseInt(process.env.DISPATCH_OFFER_TIMEOUT_S ?? '15', 10),
    maxOffers: parseInt(process.env.DISPATCH_MAX_OFFERS ?? '8', 10),
    driverStaleSeconds: parseInt(process.env.DRIVER_STALE_SECONDS ?? '90', 10),
  },
  payments: {
    cinetpay: {
      apiKey: process.env.CINETPAY_API_KEY,
      siteId: process.env.CINETPAY_SITE_ID,
      secretKey: process.env.CINETPAY_SECRET_KEY,
      baseUrl: process.env.CINETPAY_BASE_URL ?? 'https://api-checkout.cinetpay.com/v2',
    },
    wave: {
      apiKey: process.env.WAVE_API_KEY,
      webhookSecret: process.env.WAVE_WEBHOOK_SECRET,
      baseUrl: process.env.WAVE_BASE_URL ?? 'https://api.wave.com/v1',
    },
    orangeMoney: {
      clientId: process.env.OM_CLIENT_ID,
      clientSecret: process.env.OM_CLIENT_SECRET,
      merchantKey: process.env.OM_MERCHANT_KEY,
      baseUrl: process.env.OM_BASE_URL ?? 'https://api.orange.com/orange-money-webpay/dev/v1',
      tokenUrl: process.env.OM_TOKEN_URL ?? 'https://api.orange.com/oauth/v3/token',
    },
    airtelMoney: {
      clientId: process.env.AIRTEL_CLIENT_ID,
      clientSecret: process.env.AIRTEL_CLIENT_SECRET,
      baseUrl: process.env.AIRTEL_BASE_URL ?? 'https://openapiuat.airtel.africa',
      country: process.env.AIRTEL_COUNTRY ?? 'NE',
      // versements (reversements, retraits) : code secret du compte et clé publique RSA d'Airtel
      disbursementPin: process.env.AIRTEL_DISBURSEMENT_PIN,
      pinPublicKey: process.env.AIRTEL_PIN_PUBLIC_KEY,
    },
    /** API Transfert CinetPay : envois vers Orange Money, Moov Money… (mot de passe d'API du compte) */
    cinetpayTransfer: {
      apiKey: process.env.CINETPAY_API_KEY,
      password: process.env.CINETPAY_TRANSFER_PASSWORD,
      baseUrl: process.env.CINETPAY_TRANSFER_URL ?? 'https://client.cinetpay.com/v1',
    },
    /** Plafonds des envois automatiques (au-delà : validation par l'équipe) */
    autoPayoutMax: parseInt(process.env.AUTO_PAYOUT_MAX ?? '250000', 10),
    /**
     * Paiement à la livraison : argent encaissé non encore reversé qu'un livreur peut porter. Au-delà,
     * il ne peut plus accepter de colis à encaisser avant d'avoir reversé (borne la perte en cas de fraude).
     */
    codDriverMaxExposure: parseInt(process.env.COD_DRIVER_MAX_EXPOSURE ?? '300000', 10),
    autoPayoutDailyMax: parseInt(process.env.AUTO_PAYOUT_DAILY_MAX ?? '1000000', 10),
    /**
     * Marques autorisées à utiliser les clés de paiement de CE fichier (la marque de la plateforme) :
     * une autre marque doit connecter ses propres comptes, sinon elle encaisserait — ou ferait des
     * envois — sur le compte marchand de la plateforme. Liste de slugs séparés par des virgules.
     */
    envTenants: (process.env.PAYMENTS_ENV_TENANTS ?? 'taago-ml').split(',').map((s) => s.trim()).filter(Boolean),
    /** Permet de tester tout le parcours sans compte marchand */
    mockEnabled: process.env.PAYMENTS_MOCK === 'true',
  },
  /** Récompenses : envoi automatique de crédit téléphonique et de forfaits internet */
  airtime: {
    provider: process.env.AIRTIME_PROVIDER ?? 'none', // reloadly | none
    reloadly: { clientId: process.env.RELOADLY_CLIENT_ID, clientSecret: process.env.RELOADLY_CLIENT_SECRET, sandbox: process.env.RELOADLY_SANDBOX !== 'false' },
  },
});
