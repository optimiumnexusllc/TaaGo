import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Convention monétaire : tous les montants sont des ENTIERS en unités mineures
 * de la devise du tenant (XOF/XAF n'ont pas de décimales : 1 = 1 FCFA ;
 * GHS/NGN/KES : 1 = 1 pesewa/kobo/cent). Voir Tenant.currencyDecimals.
 */

export enum UserRole {
  PASSENGER = 'passenger',
  DRIVER = 'driver',
  FLEET_MANAGER = 'fleet_manager',
  ADMIN = 'admin', // administrateur d'une marque / d'un pays
  SUPPORT = 'support',
  SUPERADMIN = 'superadmin', // opérateur de la plateforme (toutes marques)
}

export enum DriverStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  SUSPENDED = 'suspended',
}

export enum RideStatus {
  SCHEDULED = 'scheduled',
  SEARCHING = 'searching',
  ACCEPTED = 'accepted',
  ARRIVED = 'arrived',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED_BY_PASSENGER = 'cancelled_by_passenger',
  CANCELLED_BY_DRIVER = 'cancelled_by_driver',
  CANCELLED_BY_ADMIN = 'cancelled_by_admin',
  NO_DRIVER = 'no_driver',
}

export const ACTIVE_RIDE_STATUSES = [
  RideStatus.SEARCHING,
  RideStatus.ACCEPTED,
  RideStatus.ARRIVED,
  RideStatus.IN_PROGRESS,
];

export enum PaymentMethod {
  CASH = 'cash',
  ORANGE_MONEY = 'orange_money',
  MOOV_MONEY = 'moov_money',
  WAVE = 'wave',
  MTN_MOMO = 'mtn_momo',
  AIRTEL_MONEY = 'airtel_money',
  ZAMANI_CASH = 'zamani_cash',
  SAMA_MONEY = 'sama_money',
  CORIS_MONEY = 'coris_money',
  WIZALL = 'wizall',
  MPESA = 'mpesa',
  CARD = 'card',
  WALLET = 'wallet',
}

export enum PaymentStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  REFUNDED = 'refunded',
}

export enum WalletTxType {
  RIDE_EARNING = 'ride_earning', // part chauffeur d'une course payée électroniquement
  COMMISSION = 'commission', // commission plateforme (débit)
  FLEET_SHARE = 'fleet_share', // part reversée au gestionnaire de parc
  TOPUP = 'topup', // rechargement par le chauffeur
  PAYOUT = 'payout', // retrait vers mobile money
  BONUS = 'bonus',
  TIP = 'tip', // pourboire (100 % au chauffeur)
  SUBSCRIPTION = 'subscription', // achat d'un forfait sans commission
  INCENTIVE = 'incentive', // prime d'objectif
  REFERRAL = 'referral', // prime de parrainage
  ADJUSTMENT = 'adjustment',
  /** contre-remboursement encaissé en espèces par le livreur (débit : il le doit au commerçant) */
  COD_COLLECTED = 'cod_collected',
  /** tontine entre chauffeurs : cotisation (débit) et cagnotte reçue (crédit) */
  TONTINE_CONTRIBUTION = 'tontine_contribution',
  TONTINE_PAYOUT = 'tontine_payout',
  /** location-vente : échéance journalière du véhicule */
  LEASE_INSTALLMENT = 'lease_installment',
  /** partage des bénéfices avec les chauffeurs associés */
  PROFIT_SHARE = 'profit_share',
  /** fret longue distance et lignes à places : commission prélevée */
  FREIGHT_COMMISSION = 'freight_commission',
  SEAT_COMMISSION = 'seat_commission',
  /** transport scolaire : abonnement mensuel reversé au chauffeur de la ligne */
  SCHOOL_EARNING = 'school_earning',
}

// ---------------------------------------------------------------------------
// White label : une "marque" (tenant) = un pays / un partenaire
// ---------------------------------------------------------------------------
export interface Branding {
  appName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor?: string;
  logoUrl?: string;
  iconUrl?: string;
  splashUrl?: string;
  fontFamily?: string;
  website?: string;
  legalName?: string;
  termsUrl?: string;
  privacyUrl?: string;
  /** Téléchargement de l'app chauffeur (Play Store ou page de la marque), ouvert depuis l'app client */
  driverAppUrl?: string;
  /** Lien de téléchargement de l'app client (invitations des partenaires) */
  passengerAppUrl?: string;
}

/** Fonctionnalités activables par marque */
export interface TenantFeatures {
  negotiation: boolean; // le passager propose son prix, les chauffeurs font des offres
  delivery: boolean; // envoi de colis
  scheduled: boolean; // réservation à l'avance
  multiStop: boolean; // arrêts intermédiaires
  driverSubscriptions: boolean; // forfaits chauffeur sans commission
  tips: boolean;
  chat: boolean;
  /** Appels passager/chauffeur via la plateforme, numéros jamais révélés */
  maskedCalls: boolean;
  /** Selfie de contrôle du chauffeur avant de passer en ligne */
  driverSelfie: boolean;
  /** Selfie du passager avant sa première course (friction : désactivé par défaut) */
  riderSelfie: boolean;
  /** Permis vérifié auprès de l'autorité obligatoire pour valider un chauffeur */
  licenseCheck: boolean;
  /** Déménagement (camionnette, camion, déménageurs) */
  moving: boolean;
  /** Fret : camions porteurs et semi-remorques */
  freight: boolean;
  /** Paiement à la livraison : le livreur encaisse le prix de l'article pour l'expéditeur */
  cashOnDelivery: boolean;
  /** --- version 9 --- */
  /** Liens de vente WhatsApp / Facebook et avances commerçants */
  saleLinks: boolean;
  /** Commande sans smartphone : USSD, SMS */
  ussd: boolean;
  /** Points relais de quartier pour les colis */
  relayPoints: boolean;
  /** Transport scolaire par abonnement */
  school: boolean;
  /** Offres de saison et convois */
  seasonal: boolean;
  /** Tontine, location-vente, partage des bénéfices (chauffeurs) */
  driverFinance: boolean;
  /** Récompenses en crédit téléphonique / data */
  rewards: boolean;
  /** Lignes à places : cars, sotrama, taxi collectif, colis par car */
  lines: boolean;
  /** Bourse de fret longue distance, corridors, suivi hors réseau */
  freightExchange: boolean;
  /** Catalogue du quotidien : gaz, eau */
  catalog: boolean;
  /** Validation d'un chauffeur seulement quand son dossier est complet (pièces, assurance, numéro de retrait) */
  strictOnboarding: boolean;
  /** Commandes en chaîne : une course proposée au chauffeur qui termine la sienne tout près */
  chainOrders: boolean;
  /** Attente payante au point de départ, après les minutes gratuites de la catégorie */
  paidWaiting: boolean;
  /** Restauration : menus, commandes acceptées par le restaurant, livraison à l'heure de fin de préparation */
  restaurants: boolean;
  /** Vitrine des boutiques de quartier dans l'app passager */
  shops: boolean;
}

/** Services proposés par la plateforme */
export type ServiceType = 'ride' | 'delivery' | 'moving' | 'freight';
export const SERVICE_TYPES: ServiceType[] = ['ride', 'delivery', 'moving', 'freight'];

/** Chargement (déménagement, fret, gros colis) décrit par le client */
export interface Cargo {
  description: string;
  /** general | fragile | palettes | materiaux | vehicule | conteneur | refrigere */
  cargoType?: string;
  weightKg?: number;
  volumeM3?: number;
  /** Déménageurs / manutentionnaires demandés */
  helpers?: number;
  /** Étages à monter/descendre (0 = rez-de-chaussée) et présence d'un ascenseur */
  floorsPickup?: number;
  elevatorPickup?: boolean;
  floorsDropoff?: number;
  elevatorDropoff?: boolean;
  /** Valeur déclarée (assurance facultative, en unités de la devise) */
  declaredValue?: number;
  /** Offre de saison : unités transportées (moutons…) et prix unitaire fixé par le serveur */
  units?: number;
  unitFee?: number;
  unitLabel?: string;
}

/** Détail des suppléments facturés (en unités de la devise) */
export interface CargoExtras {
  helpers: number;
  floors: number;
  insurance: number;
  /** Offre de saison (unités × prix unitaire) */
  season?: number;
  /** Supplément carburant (pourcentage du trajet fixé par la marque) */
  fuel?: number;
  total: number;
}

/** Photo preuve (chargement au départ, livraison à l'arrivée) */
export interface ProofPhoto {
  stage: 'pickup' | 'dropoff';
  file: string;
  at: string;
}

export const DEFAULT_FEATURES: TenantFeatures = {
  negotiation: true,
  delivery: true,
  scheduled: true,
  multiStop: true,
  driverSubscriptions: true,
  tips: true,
  chat: true,
  maskedCalls: true,
  driverSelfie: true,
  riderSelfie: false,
  licenseCheck: true,
  moving: true,
  freight: true,
  cashOnDelivery: true,
  saleLinks: true,
  ussd: true,
  relayPoints: true,
  school: true,
  seasonal: true,
  driverFinance: true,
  rewards: true,
  lines: true,
  freightExchange: true,
  catalog: true,
  strictOnboarding: true,
  chainOrders: true,
  paidWaiting: true,
  restaurants: true,
  shops: true,
};

export interface PaymentProviderConfig {
  method: PaymentMethod;
  provider: string; // 'cash' | 'cinetpay' | 'wave' | 'orange_money' | 'moneroo' | 'merchant_code' | 'mock' ...
  enabled: boolean;
  label?: string;
  /** Fournisseur de secours si le principal est injoignable ou non configuré */
  fallbackProvider?: string | null;
  /** Montants acceptés pour ce moyen (au-delà : refus avant tout appel à l'opérateur) */
  minAmount?: number | null;
  maxAmount?: number | null;
  /** Ordre d'affichage dans les apps */
  sortOrder?: number;
}

@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index({ unique: true }) @Column() slug!: string;
  @Column() name!: string;
  @Column({ length: 2 }) countryCode!: string; // ISO 3166-1 alpha-2 (ML, CI, SN...)
  @Column({ length: 3 }) currency!: string; // XOF, XAF, GHS, NGN...
  @Column({ type: 'int', default: 0 }) currencyDecimals!: number;
  @Column({ default: 'fr' }) defaultLocale!: string;
  @Column('text', { array: true, default: '{fr}' }) locales!: string[];
  @Column({ default: 'Africa/Bamako' }) timezone!: string;
  @Column({ default: '+223' }) phonePrefix!: string;
  @Column('jsonb') branding!: Branding;
  @Column('jsonb', { default: [] }) paymentProviders!: PaymentProviderConfig[];
  /** Commission plateforme en points de base (2000 = 20 %) */
  @Column({ type: 'int', default: 1500 }) commissionBps!: number;
  /** Frais de contre-remboursement retenus au commerçant (points de base : 100 = 1 %) et minimum */
  @Column({ type: 'int', default: 100 }) codFeeBps!: number;
  @Column({ type: 'int', default: 100 }) codFeeMin!: number;
  /** Avance commerçant : frais (points de base) et part maximale des montants en route */
  @Column({ type: 'int', default: 200 }) advanceFeeBps!: number;
  @Column({ type: 'int', default: 5000 }) advanceMaxBps!: number;
  /** Commission sur le fret longue distance et sur les places vendues (lignes) */
  @Column({ type: 'int', default: 500 }) freightCommissionBps!: number;
  @Column({ type: 'int', default: 1000 }) seatCommissionBps!: number;
  /** Points de fidélité gagnés pour 1 000 unités de course payées */
  @Column({ type: 'int', default: 10 }) loyaltyPointsPer1000!: number;
  /** Code USSD affiché aux clients (ex. *123*45#) */
  @Column({ type: 'varchar', length: 30, nullable: true }) ussdCode?: string | null;
  /** Solde mini du portefeuille chauffeur pour rester en ligne (négatif autorisé) */
  @Column({ type: 'int', default: -5000 }) driverMinBalance!: number;
  @Column('jsonb', { default: DEFAULT_FEATURES }) features!: TenantFeatures;
  /** Prix minimum qu'un passager peut proposer, en % du prix recommandé */
  @Column({ type: 'int', default: 70 }) negotiationMinPct!: number;
  /** Supplément carburant (%), affiché à part dans le devis : périodes de pénurie, 0 = aucun */
  @Column({ type: 'int', default: 0 }) fuelSurchargePct!: number;
  /** Crédit offert au parrain quand son filleul termine sa 1re course */
  @Column({ type: 'int', default: 500 }) referralRewardPassenger!: number;
  /** Prime au chauffeur parrain quand le filleul chauffeur atteint N courses */
  @Column({ type: 'int', default: 5000 }) referralRewardDriver!: number;
  @Column({ type: 'int', default: 20 }) referralDriverRides!: number;
  @Column({ nullable: true }) supportPhone?: string;
  @Column({ nullable: true }) supportWhatsapp?: string;
  @Column({ nullable: true }) supportEmail?: string;
  /** Conformité : raison sociale et numéro d'autorisation d'exploiter (affichés aux usagers) */
  @Column({ nullable: true }) legalName?: string;
  @Column({ nullable: true }) operatorLicenseRef?: string;
  /** Durée de validité d'un selfie chauffeur, en heures */
  @Column({ type: 'int', default: 12 }) selfieValidityHours!: number;
  @Column({ default: true }) active!: boolean;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('cities')
export class City {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'tenantId' }) tenant?: Tenant;
  @Column() name!: string;
  @Column('double precision') centerLat!: number;
  @Column('double precision') centerLng!: number;
  @Column('double precision', { default: 30 }) radiusKm!: number;
  @Column({ default: true }) active!: boolean;
}

/** Catégorie de service : moto-taxi, tricycle, éco, confort, van… avec sa grille tarifaire */
@Entity('vehicle_classes')
@Index(['tenantId', 'cityId', 'code'], { unique: true })
export class VehicleClass {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column('uuid') cityId!: string;
  @ManyToOne(() => City, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'cityId' }) city?: City;
  @Column() code!: string; // moto, tricycle, eco, confort, van
  @Column() name!: string;
  @Column({ nullable: true }) description?: string;
  @Column({ nullable: true }) iconUrl?: string;
  @Column({ type: 'int', default: 4 }) seats!: number;
  @Column({ type: 'int' }) baseFare!: number;
  @Column({ type: 'int' }) perKm!: number;
  @Column({ type: 'int' }) perMinute!: number;
  @Column({ type: 'int' }) minimumFare!: number;
  @Column({ type: 'int', default: 0 }) bookingFee!: number;
  @Column({ type: 'int', default: 0 }) cancellationFee!: number;
  /** Arrondi du prix affiché (ex. 25 ou 50 FCFA) */
  @Column({ type: 'int', default: 50 }) roundTo!: number;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
  @Column({ default: true }) active!: boolean;
  /** Services assurés par cette catégorie (ride, delivery, moving, freight) */
  @Column('text', { array: true, default: '{ride,delivery}' }) services!: ServiceType[];
  /** Charge utile et volume (véhicules utilitaires) : au-delà, la catégorie n'est pas proposée */
  @Column({ type: 'int', nullable: true }) capacityKg?: number | null;
  @Column({ type: 'double precision', nullable: true }) volumeM3?: number | null;
  /** Déménageurs : nombre maximum et prix par personne */
  @Column({ type: 'int', default: 0 }) maxHelpers!: number;
  @Column({ type: 'int', default: 0 }) helperFee!: number;
  /** Supplément par étage sans ascenseur (départ + arrivée) */
  @Column({ type: 'int', default: 0 }) floorFee!: number;
  /** Assurance facultative : taux en points de base de la valeur déclarée (100 = 1 %) */
  @Column({ type: 'int', default: 0 }) insuranceRateBps!: number;
  /** Catégories de permis acceptées (ex. {C,CE}) ; vide = toutes */
  @Column('text', { array: true, default: '{}' }) licenseCategories!: string[];
  /** Minutes d'attente gratuites au point de départ */
  @Column({ type: 'int', default: 3 }) freeWaitMinutes!: number;
  /** Prix d'une minute d'attente au-delà (0 : prix à la minute de la catégorie) */
  @Column({ type: 'int', default: 0 }) waitPerMinute!: number;
}

/** Majoration (heures de pointe, pluie, évènement) par ville et catégorie */
@Entity('surge_rules')
export class SurgeRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid') cityId!: string;
  @Column({ nullable: true }) vehicleClassCode?: string;
  @Column() label!: string;
  @Column('double precision') multiplier!: number;
  /** Jours ISO 1 (lundi) → 7 (dimanche). Vide = tous les jours */
  @Column('int', { array: true, default: '{}' }) daysOfWeek!: number[];
  @Column({ nullable: true }) startTime?: string; // "07:00"
  @Column({ nullable: true }) endTime?: string; // "09:30"
  @Column({ default: true }) active!: boolean;
}

@Entity('users')
@Index(['tenantId', 'phone'], { unique: true })
export class User {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid', { nullable: true }) tenantId?: string | null; // null = superadmin
  @Column({ nullable: true }) phone?: string;
  @Column({ nullable: true }) email?: string;
  @Column({ nullable: true, select: false }) passwordHash?: string;
  @Column({ default: '' }) firstName!: string;
  @Column({ default: '' }) lastName!: string;
  @Column({ type: 'enum', enum: UserRole, default: UserRole.PASSENGER }) role!: UserRole;
  /** Rôle personnalisé de l'équipe (staff_roles) ; vide : rôle intégré selon « role » */
  @Column('uuid', { nullable: true }) roleId?: string | null;
  @Column({ default: 'fr' }) locale!: string;
  @Column('double precision', { default: 5 }) rating!: number;
  @Column({ type: 'int', default: 0 }) ratingCount!: number;
  @Column({ nullable: true }) avatarUrl?: string;
  @Column({ nullable: true }) pushToken?: string;
  /** Chauffeur qui utilise aussi l'app client : jeton de notification de cette app (les offres restent dans l'app chauffeur) */
  @Column({ type: 'varchar', nullable: true }) passengerPushToken?: string | null;
  @Column({ nullable: true }) emergencyContactPhone?: string;
  @Column({ default: false }) blocked!: boolean;
  /** Incrémentée à chaque déconnexion globale, blocage ou suppression : invalide tous les jetons émis avant */
  @Column({ type: 'int', default: 0 }) tokenVersion!: number;
  /** Double authentification du back-office (secret TOTP chiffré au repos) */
  @Column({ type: 'varchar', nullable: true, select: false }) totpSecret?: string | null;
  @Column({ default: false }) totpEnabled!: boolean;
  @Column({ type: 'timestamptz', nullable: true }) deletedAt?: Date | null;
  @Index() @Column({ nullable: true }) referralCode?: string;
  @Column('uuid', { nullable: true }) referredById?: string | null;
  @Column({ default: false }) referralRewarded!: boolean;
  /** Crédit passager (parrainage, gestes commerciaux), déduit automatiquement de la course suivante */
  @Column({ type: 'int', default: 0 }) creditBalance!: number;
  /** Solde commerçant : contre-remboursements encaissés, moins frais et reversements */
  @Column({ type: 'int', default: 0 }) merchantBalance!: number;
  /** Points de fidélité (échangeables contre crédit téléphonique ou data) */
  @Column({ type: 'int', default: 0 }) loyaltyPoints!: number;
  /** Identité vérifiée par selfie (passager) */
  @Column({ type: 'timestamptz', nullable: true }) selfieVerifiedAt?: Date | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('otp_codes')
export class OtpCode {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() phone!: string;
  @Column('uuid') tenantId!: string;
  @Column() codeHash!: string;
  @Column({ type: 'int', default: 0 }) attempts!: number;
  @Column({ type: 'timestamptz' }) expiresAt!: Date;
  @Column({ default: false }) used!: boolean;
  @CreateDateColumn() createdAt!: Date;
}

/** Parc / flotte partenaire (propriétaire de plusieurs véhicules et chauffeurs) */
@Entity('fleets')
export class Fleet {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column() name!: string;
  @Column('uuid', { nullable: true }) managerUserId?: string;
  @Column({ nullable: true }) phone?: string;
  /** Part du revenu chauffeur reversée au parc, en points de base */
  @Column({ type: 'int', default: 0 }) shareBps!: number;
  @Column({ type: 'int', default: 0 }) walletBalance!: number;
  @Column({ default: true }) active!: boolean;
  /** Code que les chauffeurs du parc saisissent dans l'app pour s'y rattacher (unique dans la marque) */
  @Column({ type: 'varchar', length: 12, nullable: true }) inviteCode?: string | null;
  @CreateDateColumn() createdAt!: Date;
}

export interface DriverDocument {
  type: 'id_card' | 'driving_license' | 'vehicle_registration' | 'insurance' | 'vtc_permit' | 'photo' | 'other';
  url: string;
  expiresAt?: string;
  status: 'pending' | 'approved' | 'rejected';
  note?: string;
}

@Entity('drivers')
export class Driver {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index({ unique: true }) @Column('uuid') userId!: string;
  @OneToOne(() => User) @JoinColumn({ name: 'userId' }) user?: User;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid', { nullable: true }) cityId?: string;
  @Column('uuid', { nullable: true }) fleetId?: string | null;
  @ManyToOne(() => Fleet, { nullable: true }) @JoinColumn({ name: 'fleetId' }) fleet?: Fleet;
  @Column({ type: 'enum', enum: DriverStatus, default: DriverStatus.PENDING }) status!: DriverStatus;
  @Column({ default: false }) online!: boolean;
  @Column('text', { array: true, default: '{}' }) vehicleClassCodes!: string[];
  @Column({ nullable: true }) licenseNumber?: string;
  @Column({ nullable: true }) vehicleMake?: string;
  @Column({ nullable: true }) vehicleModel?: string;
  @Column({ nullable: true }) vehicleColor?: string;
  @Column({ nullable: true }) vehiclePlate?: string;
  @Column({ type: 'int', nullable: true }) vehicleYear?: number;
  /** Cylindrée de la moto (cm³) : au Mali, 125 cm³ et plus interdits hors des grandes agglomérations */
  @Column({ type: 'int', nullable: true }) vehicleEngineCc?: number | null;
  @Column('jsonb', { default: [] }) documents!: DriverDocument[];
  @Column({ type: 'int', default: 0 }) walletBalance!: number;
  /** Forfait sans commission actif jusqu'à cette date */
  @Column({ type: 'timestamptz', nullable: true }) subscriptionUntil?: Date | null;
  @Column({ nullable: true }) payoutPhone?: string;
  @Column({ type: 'enum', enum: PaymentMethod, nullable: true }) payoutMethod?: PaymentMethod;
  @Column('double precision', { nullable: true }) lastLat?: number;
  @Column('double precision', { nullable: true }) lastLng?: number;
  @Column({ type: 'timestamptz', nullable: true }) lastSeenAt?: Date;
  @Column({ type: 'int', default: 0 }) completedRides!: number;
  @Column({ type: 'int', default: 0 }) offersReceived!: number;
  @Column({ type: 'int', default: 0 }) offersAccepted!: number;
  /** Courses acceptées puis annulées par le chauffeur (fiabilité) */
  @Column({ type: 'int', default: 0 }) cancellations!: number;
  @Column({ nullable: true }) rejectionReason?: string;
  /** Conformité : échéances du permis et de l'assurance */
  @Column({ type: 'date', nullable: true }) licenseExpiry?: string | null;
  @Column({ type: 'varchar', nullable: true }) licenseCategory?: string | null;
  @Column({ type: 'date', nullable: true }) insuranceExpiry?: string | null;
  /** Vérification du permis auprès de l'autorité (DNTTMF au Mali, DVLA au Ghana…) */
  @Column({ default: 'unverified' }) licenseVerification!: 'unverified' | 'verified' | 'rejected';
  @Column({ type: 'timestamptz', nullable: true }) licenseVerifiedAt?: Date | null;
  /** Référence de la vérification (n° de réponse de l'autorité, identifiant de registre) */
  @Column({ type: 'varchar', nullable: true }) licenseVerifiedRef?: string | null;
  @Column('uuid', { nullable: true }) licenseVerifiedBy?: string | null;
  /** Dernier selfie de contrôle validé (ou en revue) */
  @Column({ type: 'timestamptz', nullable: true }) selfieCheckedAt?: Date | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('rides')
@Index(['tenantId', 'status'])
@Index(['driverId', 'status'])
@Index(['passengerId', 'status'])
@Index(['tenantId', 'createdAt'])
export class Ride {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid') cityId!: string;
  @Index() @Column('uuid') passengerId!: string;
  @ManyToOne(() => User) @JoinColumn({ name: 'passengerId' }) passenger?: User;
  @Index() @Column('uuid', { nullable: true }) driverId?: string | null;
  @ManyToOne(() => Driver, { nullable: true }) @JoinColumn({ name: 'driverId' }) driver?: Driver;
  @Column() vehicleClassCode!: string;
  @Column({ type: 'enum', enum: RideStatus, default: RideStatus.SEARCHING }) status!: RideStatus;
  /** ride = transport de personnes ; delivery = colis */
  @Column({ default: 'ride' }) serviceType!: ServiceType;
  /** Chargement (déménagement, fret) et suppléments facturés */
  @Column('jsonb', { nullable: true }) cargo?: Cargo | null;
  @Column('jsonb', { nullable: true }) extras?: CargoExtras | null;
  /** Contre-remboursement : montant à encaisser auprès du destinataire, et date d'encaissement */
  @Column({ type: 'int', nullable: true }) codAmount?: number | null;
  @Column({ type: 'timestamptz', nullable: true }) codCollectedAt?: Date | null;
  /** Commerçant crédité du contre-remboursement s'il n'est pas le donneur d'ordre (catalogue, lien de vente) */
  @Column({ type: 'uuid', nullable: true }) merchantId?: string | null;
  /** Origine de la commande : app | ussd | sms | link | catalog | convoy */
  @Column({ default: 'app' }) source!: string;
  /** Repère décrit pour l'arrivée et message vocal chiffré */
  @Column({ type: 'varchar', length: 300, nullable: true }) dropoffLandmark?: string | null;
  @Column({ type: 'varchar', nullable: true }) dropoffVoiceFile?: string | null;
  /** Colis déposé dans un point relais */
  @Column({ type: 'uuid', nullable: true }) relayPointId?: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) offerCode?: string | null;
  @Column({ type: 'uuid', nullable: true }) convoyId?: string | null;
  /** Photos preuves (chargement, livraison) : fichiers chiffrés */
  @Column('jsonb', { default: [] }) proofPhotos!: ProofPhoto[];
  /** fixed = prix calculé ; offer = prix proposé par le passager et négocié */
  @Column({ default: 'fixed' }) pricingMode!: 'fixed' | 'offer';
  @Column({ type: 'int', nullable: true }) offeredFare?: number | null;
  @Column({ type: 'int', nullable: true }) recommendedFare?: number | null;
  @Column('jsonb', { default: [] }) stops!: { lat: number; lng: number; address?: string }[];
  @Index() @Column({ type: 'timestamptz', nullable: true }) scheduledAt?: Date | null;
  /** Course commandée pour un proche */
  @Column({ nullable: true }) riderName?: string;
  @Column({ nullable: true }) riderPhone?: string;
  /** Colis */
  @Column({ nullable: true }) recipientName?: string;
  @Column({ nullable: true }) recipientPhone?: string;
  @Column({ nullable: true }) packageDescription?: string;
  @Column({ length: 4, nullable: true }) deliveryCode?: string;
  @Column({ type: 'int', default: 0 }) tip!: number;
  @Column({ type: 'int', default: 0 }) creditUsed!: number;
  /** Signaux de fraude ou d'anomalie relevés automatiquement (revue par le support) */
  @Column('text', { array: true, default: '{}' }) flags!: string[];

  @Column('double precision') pickupLat!: number;
  @Column('double precision') pickupLng!: number;
  @Column({ default: '' }) pickupAddress!: string;
  @Column('double precision') dropoffLat!: number;
  @Column('double precision') dropoffLng!: number;
  @Column({ default: '' }) dropoffAddress!: string;
  @Column({ nullable: true }) passengerNote?: string;

  @Column({ type: 'int' }) estimatedDistanceM!: number;
  @Column({ type: 'int' }) estimatedDurationS!: number;
  @Column({ type: 'int' }) estimatedFare!: number;
  @Column({ type: 'int', nullable: true }) finalFare?: number;
  @Column({ type: 'int', nullable: true }) actualDistanceM?: number;
  @Column('double precision', { default: 1 }) surgeMultiplier!: number;
  @Column({ nullable: true }) promoCode?: string;
  @Column({ type: 'int', default: 0 }) discount!: number;
  @Column({ type: 'int', nullable: true }) commission?: number;
  @Column({ type: 'int', nullable: true }) fleetShare?: number;
  @Column({ type: 'int', nullable: true }) driverEarning?: number;
  @Column({ length: 3 }) currency!: string;

  @Column({ type: 'enum', enum: PaymentMethod, default: PaymentMethod.CASH }) paymentMethod!: PaymentMethod;
  @Column({ type: 'enum', enum: PaymentStatus, default: PaymentStatus.PENDING }) paymentStatus!: PaymentStatus;

  /** Code à 4 chiffres donné par le passager au chauffeur pour démarrer (sécurité) */
  @Column({ length: 4 }) startPin!: string;
  /** Lien de partage du trajet (suivi par un proche) */
  @Index({ unique: true }) @Column() shareToken!: string;

  @Column({ type: 'int', nullable: true }) passengerRating?: number; // note donnée AU chauffeur
  @Column({ nullable: true }) passengerComment?: string;
  @Column({ type: 'int', nullable: true }) driverRating?: number; // note donnée AU passager
  @Column({ nullable: true }) cancelReason?: string;
  @Column({ type: 'int', default: 0 }) cancellationFeeCharged!: number;
  /** Attente payante facturée au départ (au-delà des minutes gratuites) */
  @Column({ type: 'int', default: 0 }) waitingFee!: number;
  /** Heure d'arrivée au client annoncée à l'acceptation */
  @Column({ type: 'timestamptz', nullable: true }) pickupEtaAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true }) acceptedAt?: Date;
  @Column({ type: 'timestamptz', nullable: true }) arrivedAt?: Date;
  @Column({ type: 'timestamptz', nullable: true }) startedAt?: Date;
  @Column({ type: 'timestamptz', nullable: true }) completedAt?: Date;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt?: Date;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('payments')
@Index(['status', 'createdAt'])
export class Payment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid', { nullable: true }) rideId?: string | null;
  @Column('uuid') userId!: string;
  /** ride | driver_topup | driver_payout */
  @Column({ default: 'ride' }) purpose!: string;
  /** Objet payé hors course (abonnement scolaire, billet…) */
  @Column({ type: 'uuid', nullable: true }) refId?: string | null;
  @Column({ type: 'enum', enum: PaymentMethod }) method!: PaymentMethod;
  @Column() provider!: string;
  @Column({ type: 'int' }) amount!: number;
  @Column({ length: 3 }) currency!: string;
  @Column({ type: 'enum', enum: PaymentStatus, default: PaymentStatus.PENDING }) status!: PaymentStatus;
  @Index({ unique: true }) @Column() reference!: string; // notre référence unique
  @Column({ nullable: true }) providerRef?: string;
  @Column({ nullable: true }) checkoutUrl?: string;
  @Column({ nullable: true }) payerPhone?: string;
  @Column({ nullable: true }) failureReason?: string;
  @Column('jsonb', { default: {} }) raw!: Record<string, unknown>;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('wallet_transactions')
export class WalletTransaction {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid', { nullable: true }) driverId?: string | null;
  @Column('uuid', { nullable: true }) fleetId?: string | null;
  @Column({ type: 'enum', enum: WalletTxType }) type!: WalletTxType;
  /** Montant signé : positif = crédit, négatif = débit */
  @Column({ type: 'int' }) amount!: number;
  @Column({ type: 'int' }) balanceAfter!: number;
  @Column('uuid', { nullable: true }) rideId?: string | null;
  @Column('uuid', { nullable: true }) paymentId?: string | null;
  @Column({ nullable: true }) note?: string;
  @Column('uuid', { nullable: true }) createdBy?: string | null;
  @CreateDateColumn() createdAt!: Date;
}

@Entity('promo_codes')
@Index(['tenantId', 'code'], { unique: true })
export class PromoCode {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column() code!: string;
  @Column({ type: 'int', default: 0 }) percentOff!: number; // 0-100
  @Column({ type: 'int', default: 0 }) amountOff!: number;
  @Column({ type: 'int', nullable: true }) maxDiscount?: number;
  @Column({ type: 'int', nullable: true }) maxUses?: number;
  @Column({ type: 'int', default: 1 }) maxUsesPerUser!: number;
  @Column({ type: 'int', default: 0 }) usedCount!: number;
  @Column({ type: 'timestamptz', nullable: true }) validUntil?: Date;
  @Column({ default: true }) active!: boolean;
}

/** Alerte SOS déclenchée pendant une course */
@Entity('sos_alerts')
export class SosAlert {
  @PrimaryGeneratedColumn('uuid') id!: string;
  /** sos = déclenché par un utilisateur ; long_stop = arrêt anormal détecté */
  @Column({ default: 'sos' }) type!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid') rideId!: string;
  @Column('uuid') userId!: string;
  @Column('double precision', { nullable: true }) lat?: number;
  @Column('double precision', { nullable: true }) lng?: number;
  @Column({ default: false }) resolved!: boolean;
  @Column({ nullable: true }) resolutionNote?: string;
  @CreateDateColumn() createdAt!: Date;
}

/** Journal d'audit des actions du back-office */
@Entity('audit_logs')
export class AuditLog {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid', { nullable: true }) tenantId?: string | null;
  @Column('uuid') actorId!: string;
  @Column() action!: string;
  @Column({ nullable: true }) entity?: string;
  @Column({ nullable: true }) entityId?: string;
  @Column('jsonb', { default: {} }) data!: Record<string, unknown>;
  @CreateDateColumn() createdAt!: Date;
}

/** Offre d'un chauffeur sur une course à prix proposé */
@Entity('ride_bids')
@Index(['rideId', 'driverId'], { unique: true })
export class RideBid {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') rideId!: string;
  @Column('uuid') driverId!: string;
  @ManyToOne(() => Driver) @JoinColumn({ name: 'driverId' }) driver?: Driver;
  @Column({ type: 'int' }) amount!: number;
  @Column({ type: 'int', default: 0 }) distanceToPickupM!: number;
  @Column({ default: 'pending' }) status!: 'pending' | 'accepted' | 'rejected' | 'withdrawn';
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

@Entity('ride_messages')
export class RideMessage {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') rideId!: string;
  @Column('uuid') senderId!: string;
  @Column() senderRole!: 'passenger' | 'driver' | 'support';
  @Column({ length: 500 }) text!: string;
  @CreateDateColumn() createdAt!: Date;
}

@Entity('saved_places')
export class SavedPlace {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') userId!: string;
  @Column({ default: 'other' }) kind!: 'home' | 'work' | 'other';
  @Column() label!: string;
  @Column({ default: '' }) address!: string;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @CreateDateColumn() createdAt!: Date;
}

/** Forfait chauffeur : 0 % de commission pendant la durée achetée */
@Entity('subscription_plans')
export class SubscriptionPlan {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column() name!: string;
  @Column({ type: 'int' }) durationHours!: number;
  @Column({ type: 'int' }) price!: number;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
  @Column({ default: true }) active!: boolean;
}

/** Objectif chauffeur : X courses sur une période = prime */
@Entity('incentive_programs')
export class IncentiveProgram {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid', { nullable: true }) cityId?: string | null;
  @Column() name!: string;
  @Column({ nullable: true }) description?: string;
  @Column({ type: 'int' }) ridesTarget!: number;
  @Column({ type: 'int' }) bonus!: number;
  @Column({ type: 'timestamptz' }) startsAt!: Date;
  @Column({ type: 'timestamptz' }) endsAt!: Date;
  @Column({ default: true }) active!: boolean;
}

@Entity('incentive_payouts')
@Index(['programId', 'driverId'], { unique: true })
export class IncentivePayout {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') programId!: string;
  @Column('uuid') driverId!: string;
  @Column({ type: 'int' }) amount!: number;
  @CreateDateColumn() createdAt!: Date;
}

/** Selfie de contrôle (chauffeur avant service, passager avant 1re course) */
@Entity('selfie_checks')
@Index(['tenantId', 'status', 'createdAt'])
export class SelfieCheck {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column('uuid', { nullable: true }) driverId?: string | null;
  @Column() subject!: 'driver' | 'passenger';
  /** Fichier chiffré (nom interne) */
  @Column() file!: string;
  /** Geste demandé, anti-rejeu (photo ancienne ou volée) */
  @Column() challenge!: string;
  /** passed = validé automatiquement ; review = à contrôler ; failed = refusé */
  @Column() status!: 'passed' | 'review' | 'failed';
  @Column('double precision', { nullable: true }) score?: number | null;
  @Column() provider!: string;
  @Column({ type: 'varchar', nullable: true }) note?: string | null;
  @Column('uuid', { nullable: true }) reviewedBy?: string | null;
  @Column({ type: 'timestamptz', nullable: true }) reviewedAt?: Date | null;
  @CreateDateColumn() createdAt!: Date;
}

/** Journal des appels masqués : aucun numéro n'y est stocké */
@Entity('call_logs')
export class CallLog {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') rideId!: string;
  @Column('uuid') callerUserId!: string;
  @Column() callerRole!: 'passenger' | 'driver';
  @Column() target!: 'driver' | 'passenger' | 'rider' | 'recipient';
  @Column() provider!: string;
  @Column({ type: 'varchar', nullable: true }) providerRef?: string | null;
  @Column({ default: 'initiated' }) status!: string;
  @CreateDateColumn() createdAt!: Date;
}

/** Contestation (chauffeur ou passager) : frais, note, signalement, pénalité… */
@Entity('disputes')
@Index(['tenantId', 'status', 'createdAt'])
export class Dispute {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column() role!: 'driver' | 'passenger';
  @Column('uuid', { nullable: true }) rideId?: string | null;
  @Column('uuid', { nullable: true }) walletTransactionId?: string | null;
  @Column() category!: 'fare' | 'commission' | 'cancellation' | 'rating' | 'penalty' | 'passenger_behaviour' | 'other';
  @Column('text') message!: string;
  @Column({ default: 'open' }) status!: 'open' | 'accepted' | 'rejected';
  /** Montant remboursé/crédité si la contestation est acceptée */
  @Column({ type: 'int', default: 0 }) refundAmount!: number;
  @Column({ type: 'text', nullable: true }) resolution?: string | null;
  @Column('uuid', { nullable: true }) resolvedBy?: string | null;
  @Column({ type: 'timestamptz', nullable: true }) resolvedAt?: Date | null;
  @CreateDateColumn() createdAt!: Date;
}

/** Journal du solde commerçant (contre-remboursements) : chaque mouvement, signé */
@Entity('merchant_transactions')
@Index(['userId', 'createdAt'])
export class MerchantTransaction {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column('uuid') userId!: string;
  @Column('uuid', { nullable: true }) rideId?: string | null;
  @Column('uuid', { nullable: true }) payoutId?: string | null;
  @Column() type!: 'cod' | 'fee' | 'payout' | 'payout_reversal' | 'adjustment' | 'relay_fee' | 'advance' | 'advance_fee' | 'advance_repay' | 'catalog';
  @Column({ type: 'int' }) amount!: number;
  @Column({ type: 'int' }) balanceAfter!: number;
  @Column({ type: 'varchar', nullable: true }) note?: string | null;
  @CreateDateColumn() createdAt!: Date;
}

/** Demande de reversement du solde commerçant vers mobile money */
@Entity('merchant_payouts')
@Index(['tenantId', 'status', 'createdAt'])
export class MerchantPayout {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column({ type: 'int' }) amount!: number;
  @Column() method!: string;
  @Column() phone!: string;
  /** pending = à traiter par l'équipe ; processing = envoi automatique en cours de confirmation */
  @Column({ default: 'pending' }) status!: 'pending' | 'processing' | 'paid' | 'rejected';
  /** Référence de la transaction mobile money (ou motif du refus) */
  @Column({ type: 'varchar', nullable: true }) reference?: string | null;
  /** Envoi automatique : canal utilisé et raison d'un éventuel renvoi vers l'équipe */
  @Column({ default: false }) auto!: boolean;
  @Column({ type: 'varchar', nullable: true }) provider?: string | null;
  /** Identifiant de l'envoi chez l'opérateur (rapprochement d'un envoi « en cours ») */
  @Column({ type: 'varchar', length: 120, nullable: true }) providerRef?: string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) failureReason?: string | null;
  @Column({ type: 'int', default: 0 }) attempts!: number;
  @Column('uuid', { nullable: true }) processedBy?: string | null;
  @Column({ type: 'timestamptz', nullable: true }) processedAt?: Date | null;
  @CreateDateColumn() createdAt!: Date;
}

/**
 * Connexion d'une marque à un fournisseur de paiement : identifiants propres à la marque,
 * mode test ou production. Les valeurs secrètes sont chiffrées (AES-256-GCM, même clé que
 * les pièces d'identité) et ne sont jamais renvoyées au back-office.
 */
@Entity('payment_connections')
@Index('IDX_payment_connections_tenant_provider', ['tenantId', 'provider'], { unique: true })
export class PaymentConnection {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index('IDX_payment_connections_tenant') @Column('uuid') tenantId!: string;
  @Column({ length: 40 }) provider!: string;
  @Column({ length: 8, default: 'test' }) mode!: 'test' | 'live';
  @Column({ default: true }) enabled!: boolean;
  /** Réglages non secrets (Site ID, client ID, numéros marchands…) */
  @Column('jsonb', { default: {} }) settings!: Record<string, string>;
  /** Valeurs secrètes, JSON chiffré */
  @Column('text', { default: '' }) secrets!: string;
  @Column({ type: 'timestamptz', nullable: true }) lastTestAt?: Date | null;
  @Column({ type: 'boolean', nullable: true }) lastTestOk?: boolean | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) lastTestMessage?: string | null;
  @Column('uuid', { nullable: true }) updatedBy?: string | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

export * from './v9';
import { V9_ENTITIES } from './v9';
export * from './partners';
export * from './shops';
export * from './access';
import { SHOP_ENTITIES } from './shops';
import { ACCESS_ENTITIES } from './access';
import { PartnerApplication, PartnerWebhook, Prospect, ProspectOptOut, VehicleOffer, VehicleOfferRequest } from './partners';

export const ALL_ENTITIES = [
  ...SHOP_ENTITIES,
  ...ACCESS_ENTITIES,
  PaymentConnection,
  PartnerApplication,
  PartnerWebhook,
  Prospect,
  ProspectOptOut,
  VehicleOffer,
  VehicleOfferRequest,
  ...V9_ENTITIES,
  MerchantTransaction,
  MerchantPayout,
  SelfieCheck,
  CallLog,
  Dispute,
  RideBid,
  RideMessage,
  SavedPlace,
  SubscriptionPlan,
  IncentiveProgram,
  IncentivePayout,
  Tenant,
  City,
  VehicleClass,
  SurgeRule,
  User,
  OtpCode,
  Fleet,
  Driver,
  Ride,
  Payment,
  WalletTransaction,
  PromoCode,
  SosAlert,
  AuditLog,
];
