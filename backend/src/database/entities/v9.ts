/**
 * Version 9 : services de proximité qui n'existent pas chez les plateformes généralistes.
 * - commerce : liens de vente WhatsApp, avances commerçants, catalogue du quotidien (gaz, eau)
 * - accès : commande par USSD/SMS, repères de quartier, adresses mémorisées avec accord, points relais
 * - scolaire, offres de saison, convois
 * - chauffeurs : tontine, location-vente, partage des bénéfices ; clients : récompenses en crédit/data
 * - lignes à places (cars intervilles, sotrama, taxi collectif) et colis par car
 * - bourse de fret, corridors, suivi des camions hors réseau
 * Les montants sont des entiers dans la devise de la marque.
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

// ------------------------------------------------------------------ commerce
/** Lien de vente partageable sur WhatsApp / Facebook : l'acheteur commande, le livreur encaisse */
@Entity('sale_links')
export class SaleLink {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') merchantId!: string;
  @Index({ unique: true }) @Column({ length: 12 }) code!: string;
  @Column({ length: 120 }) title!: string;
  @Column({ type: 'varchar', length: 600, nullable: true }) description?: string | null;
  @Column('int') price!: number;
  @Column({ type: 'int', nullable: true }) stock?: number | null;
  /** L'acheteur paie aussi la livraison (ajoutée au montant encaissé) */
  @Column({ default: true }) buyerPaysDelivery!: boolean;
  /** Forfait livraison affiché à l'acheteur (estimation de la course) */
  @Column({ type: 'int', default: 1000 }) deliveryFee!: number;
  @Column({ default: false }) autoDispatch!: boolean;
  @Column('double precision') pickupLat!: number;
  @Column('double precision') pickupLng!: number;
  @Column({ type: 'varchar', length: 200, nullable: true }) pickupAddress?: string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) imageUrl?: string | null;
  @Column({ default: true }) active!: boolean;
  @Column({ type: 'int', default: 0 }) ordersCount!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('sale_orders')
@Index(['merchantId', 'createdAt'])
export class SaleOrder {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') linkId!: string;
  @Column('uuid') merchantId!: string;
  @Column({ length: 80 }) buyerName!: string;
  @Column({ length: 20 }) buyerPhone!: string;
  @Column('double precision') dropoffLat!: number;
  @Column('double precision') dropoffLng!: number;
  @Column({ type: 'varchar', length: 200, nullable: true }) dropoffAddress?: string | null;
  /** Repère décrit par l'acheteur (« derrière la mosquée, portail vert ») */
  @Column({ type: 'varchar', length: 300, nullable: true }) landmark?: string | null;
  @Column('int') quantity!: number;
  /** Marchandise (prix × quantité) */
  @Column('int') goodsAmount!: number;
  @Column('int') deliveryFee!: number;
  /** Montant que le livreur encaisse auprès de l'acheteur */
  @Column('int') codAmount!: number;
  @Column({ type: 'uuid', nullable: true }) rideId?: string | null;
  /** pending | dispatched | delivered | cancelled */
  @Column({ default: 'pending' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Avance de trésorerie sur les contre-remboursements en route */
@Entity('merchant_advances')
export class MerchantAdvance {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') merchantId!: string;
  @Column('int') amount!: number;
  @Column('int') fee!: number;
  /** Reste à rembourser, prélevé sur les encaissements suivants */
  @Column('int') outstanding!: number;
  @Column('uuid', { array: true, default: '{}' }) rideIds!: string[];
  /** open | settled */
  @Column({ default: 'open' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) settledAt?: Date | null;
}

/** Catalogue du quotidien : bonbonnes de gaz, eau, produits de dépôt livrés à domicile */
@Entity('catalog_items')
export class CatalogItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'uuid', nullable: true }) cityId?: string | null;
  /** gaz | eau | autre */
  @Column({ default: 'autre' }) category!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) description?: string | null;
  @Column('int') unitPrice!: number;
  /** Échange de bouteille vide demandé (gaz) */
  @Column({ default: false }) requiresEmptyReturn!: boolean;
  /** Dépôt vendeur (crédité des encaissements) */
  @Column({ type: 'uuid', nullable: true }) vendorUserId?: string | null;
  @Column({ length: 120, default: '' }) vendorName!: string;
  @Column('double precision') pickupLat!: number;
  @Column('double precision') pickupLng!: number;
  @Column({ type: 'varchar', length: 200, nullable: true }) pickupAddress?: string | null;
  @Column({ type: 'int', nullable: true }) stock?: number | null;
  @Column({ default: true }) active!: boolean;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
}

// ------------------------------------------------------------------- accès
/** Quartiers et repères connus (commande USSD/SMS, saisie rapide sans carte) */
@Entity('landmarks')
export class Landmark {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') cityId!: string;
  @Column({ length: 80 }) name!: string;
  /** Autres noms (minuscules, sans accents) pour la recherche SMS */
  @Column('text', { array: true, default: '{}' }) aliases!: string[];
  /** quartier | marche | gare | hopital | ecole | repere */
  @Column({ default: 'quartier' }) kind!: string;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
  @Column({ default: true }) active!: boolean;
}

/**
 * Adresse mémorisée d'un destinataire, enregistrée UNIQUEMENT avec son accord
 * (depuis sa page de suivi). Les expéditeurs ne voient jamais les coordonnées :
 * ils savent seulement qu'une adresse existe, le livreur la reçoit pour la course.
 */
@Entity('known_addresses')
@Unique(['tenantId', 'phoneHash'])
export class KnownAddress {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column({ length: 64 }) phoneHash!: string;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @Column({ type: 'varchar', length: 300, nullable: true }) landmark?: string | null;
  /** Message vocal du repère (fichier chiffré) */
  @Column({ type: 'varchar', nullable: true }) voiceFile?: string | null;
  @Column({ type: 'int', default: 0 }) uses!: number;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/** Boutique de quartier qui reçoit les colis et les remet contre un code */
@Entity('relay_points')
export class RelayPoint {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'uuid', nullable: true }) cityId?: string | null;
  @Index() @Column('uuid') ownerUserId!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) address?: string | null;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @Column({ length: 120, default: '8h-20h' }) hours!: string;
  /** Rémunération du relais par colis remis */
  @Column({ type: 'int', default: 200 }) feePerParcel!: number;
  @Column({ type: 'int', default: 50 }) capacity!: number;
  @Column({ default: true }) active!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('relay_parcels')
export class RelayParcel {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index({ unique: true }) @Column('uuid') rideId!: string;
  @Index() @Column('uuid') relayPointId!: string;
  @Column({ length: 20 }) recipientPhone!: string;
  @Column({ length: 6 }) pickupCode!: string;
  /** awaiting | at_relay | collected | returned */
  @Column({ default: 'awaiting' }) status!: string;
  @Column({ type: 'timestamptz', nullable: true }) arrivedAt?: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) collectedAt?: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

// ----------------------------------------------------------------- scolaire
@Entity('school_routes')
export class SchoolRoute {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid') cityId!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ length: 120 }) schoolName!: string;
  @Column('double precision') schoolLat!: number;
  @Column('double precision') schoolLng!: number;
  @Index() @Column({ type: 'uuid', nullable: true }) driverId?: string | null;
  @Column({ length: 5, default: '06:45' }) morningTime!: string;
  @Column({ length: 5, default: '17:00' }) afternoonTime!: string;
  /** 1 = lundi … 7 = dimanche */
  @Column('int', { array: true, default: '{1,2,3,4,5}' }) days!: number[];
  @Column('int') monthlyPrice!: number;
  @Column({ type: 'int', default: 12 }) seats!: number;
  @Column({ default: true }) active!: boolean;
}

@Entity('school_subscriptions')
export class SchoolSubscription {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') routeId!: string;
  @Index() @Column('uuid') parentId!: string;
  @Column({ length: 80 }) childName!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) childClass?: string | null;
  @Column('double precision') pickupLat!: number;
  @Column('double precision') pickupLng!: number;
  @Column({ type: 'varchar', length: 200, nullable: true }) pickupAddress?: string | null;
  /** Contact supplémentaire prévenu par SMS (autre parent, tuteur) */
  @Column({ type: 'varchar', length: 20, nullable: true }) guardianPhone?: string | null;
  /** pending | active | suspended | cancelled */
  @Column({ default: 'pending' }) status!: string;
  @Column({ type: 'date', nullable: true }) paidUntil?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('school_events')
@Index(['subscriptionId', 'at'])
export class SchoolEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column('uuid') subscriptionId!: string;
  @Column('uuid') routeId!: string;
  @Column('uuid') driverId!: string;
  /** boarded | at_school | boarded_return | at_home | absent */
  @Column() type!: string;
  @Column('double precision', { nullable: true }) lat?: number | null;
  @Column('double precision', { nullable: true }) lng?: number | null;
  @CreateDateColumn({ type: 'timestamptz' }) at!: Date;
}

// ------------------------------------------------------- saisons et convois
/** Offre de saison : moutons de Tabaski, navettes de Ramadan, rentrée… */
@Entity('seasonal_offers')
@Unique(['tenantId', 'code'])
export class SeasonalOffer {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column({ length: 40 }) code!: string;
  @Column({ length: 120 }) title!: string;
  @Column({ type: 'varchar', length: 400, nullable: true }) description?: string | null;
  /** delivery | moving | freight | ride */
  @Column({ default: 'delivery' }) serviceType!: string;
  @Column('text', { array: true, default: '{}' }) vehicleClassCodes!: string[];
  /** Unité facturée (mouton, sac, passager…) */
  @Column({ length: 30, default: 'unité' }) unitLabel!: string;
  @Column({ type: 'int', default: 0 }) unitFee!: number;
  @Column({ type: 'int', default: 10 }) maxUnits!: number;
  @Column({ type: 'timestamptz' }) startsAt!: Date;
  @Column({ type: 'timestamptz' }) endsAt!: Date;
  @Column({ default: true }) active!: boolean;
}

/** Convoi : plusieurs véhicules réservés ensemble (mariage, baptême, funérailles, délégation) */
@Entity('convoys')
export class Convoy {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') organizerId!: string;
  @Column({ length: 120 }) title!: string;
  /** mariage | bapteme | funerailles | delegation | autre */
  @Column({ default: 'autre' }) eventType!: string;
  @Column({ length: 40 }) vehicleClassCode!: string;
  @Column('int') vehicles!: number;
  @Column({ type: 'timestamptz' }) scheduledAt!: Date;
  @Column({ type: 'varchar', length: 200, nullable: true }) pickupAddress?: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) dropoffAddress?: string | null;
  @Column('uuid', { array: true, default: '{}' }) rideIds!: string[];
  /** Remise de groupe appliquée à chaque véhicule (points de base) */
  @Column({ type: 'int', default: 0 }) discountBps!: number;
  /** booked | cancelled */
  @Column({ default: 'booked' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

// --------------------------------------------------------------- chauffeurs
@Entity('tontines')
export class Tontine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ length: 80 }) name!: string;
  @Column('int') contribution!: number;
  @Column({ type: 'int', default: 7 }) periodDays!: number;
  @Column({ type: 'int', default: 10 }) maxMembers!: number;
  /** forming | active | completed */
  @Column({ default: 'forming' }) status!: string;
  @Column({ type: 'int', default: 0 }) currentRound!: number;
  @Column({ type: 'timestamptz', nullable: true }) nextRoundAt?: Date | null;
  @Column('uuid') createdByDriverId!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('tontine_members')
@Unique(['tontineId', 'driverId'])
export class TontineMember {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tontineId!: string;
  @Index() @Column('uuid') driverId!: string;
  /** Ordre de passage, tiré au sort au démarrage */
  @Column({ type: 'int', nullable: true }) position?: number | null;
  @Column({ type: 'timestamptz', nullable: true }) receivedAt?: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) joinedAt!: Date;
}

@Entity('tontine_rounds')
@Unique(['tontineId', 'round'])
export class TontineRound {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tontineId!: string;
  @Column('int') round!: number;
  @Column('uuid') beneficiaryDriverId!: string;
  @Column('int') collected!: number;
  @CreateDateColumn({ type: 'timestamptz' }) paidAt!: Date;
}

/** Location-vente : la moto ou le tricycle est payé chaque jour sur le portefeuille */
@Entity('lease_contracts')
export class LeaseContract {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') driverId!: string;
  @Column({ length: 120 }) vehicleLabel!: string;
  @Column({ type: 'varchar', length: 20, nullable: true }) plate?: string | null;
  @Column('int') totalPrice!: number;
  @Column({ type: 'int', default: 0 }) deposit!: number;
  @Column('int') dailyInstallment!: number;
  @Column({ type: 'int', default: 0 }) paidAmount!: number;
  /** Jours sans prélèvement possible (dimanche par défaut) */
  @Column('int', { array: true, default: '{7}' }) restDays!: number[];
  @Column({ type: 'int', default: 0 }) overdueDays!: number;
  /** Au-delà, le chauffeur ne peut plus passer en ligne avec ce véhicule */
  @Column({ type: 'int', default: 3 }) graceDays!: number;
  @Column({ type: 'date', nullable: true }) lastChargedOn?: string | null;
  /** active | completed | defaulted | cancelled */
  @Column({ default: 'active' }) status!: string;
  /** Offre du vendeur de véhicules dont vient le contrat (prix repris de l'offre) */
  @Column({ type: 'uuid', nullable: true }) offerId?: string | null;
  @Column({ type: 'uuid', nullable: true }) dealerUserId?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Récompense en crédit téléphonique ou forfait data */
@Entity('reward_items')
export class RewardItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ length: 80 }) label!: string;
  /** airtime | data */
  @Column({ default: 'airtime' }) kind!: string;
  @Column({ length: 30 }) operator!: string;
  @Column('int') pointsCost!: number;
  /** Valeur faciale (pour le pilotage du coût) */
  @Column('int') value!: number;
  /** Identifiant de l'opérateur ou du forfait chez le fournisseur (Reloadly) ; vide = détection depuis le numéro */
  @Column({ type: 'varchar', length: 40, nullable: true }) providerProductId?: string | null;
  @Column({ default: true }) active!: boolean;
}

@Entity('reward_redemptions')
export class RewardRedemption {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column('uuid') itemId!: string;
  @Column({ length: 80 }) label!: string;
  @Column({ length: 20 }) phone!: string;
  @Column('int') points!: number;
  /** processing = envoi automatique en cours | sent | pending = à traiter par l'équipe | rejected */
  @Column({ default: 'pending' }) status!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) reference?: string | null;
  @Column({ default: false }) auto!: boolean;
  @Column({ type: 'varchar', length: 300, nullable: true }) failureReason?: string | null;
  @Column({ type: 'int', default: 0 }) attempts!: number;
  @Column({ type: 'timestamptz', nullable: true }) processedAt?: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Partage des bénéfices avec les chauffeurs associés */
@Entity('profit_share_runs')
export class ProfitShareRun {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'date' }) periodStart!: string;
  @Column({ type: 'date' }) periodEnd!: string;
  @Column('int') pool!: number;
  @Column({ type: 'int', default: 20 }) minRides!: number;
  /** preview | distributed */
  @Column({ default: 'preview' }) status!: string;
  @Column('jsonb', { default: [] }) allocations!: { driverId: string; name: string; rides: number; rating: number; score: number; amount: number }[];
  @Column('uuid') createdBy!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) distributedAt?: Date | null;
}

// -------------------------------------------------------- lignes à places
/** Ligne : car interurbain (Bamako–Ségou), sotrama, taxi collectif (Niamey) */
@Entity('lines')
@Unique(['tenantId', 'code'])
export class Line {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column({ type: 'uuid', nullable: true }) cityId?: string | null;
  /** intercity | urban */
  @Column({ default: 'intercity' }) kind!: string;
  @Column({ length: 30 }) code!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ length: 120, default: '' }) operatorName!: string;
  /** Compte de l'opérateur (candidature acceptée) : il voit ses lignes et ses départs */
  @Column({ type: 'uuid', nullable: true }) operatorUserId?: string | null;
  @Column({ length: 80 }) origin!: string;
  @Column({ length: 80 }) destination!: string;
  @Column('jsonb', { default: [] }) stops!: { name: string; lat?: number; lng?: number; minutes?: number }[];
  @Column('int') seatPrice!: number;
  /** Colis par car : forfait + prix au kilo */
  @Column({ type: 'int', default: 1000 }) parcelBaseFee!: number;
  @Column({ type: 'int', default: 100 }) parcelPerKg!: number;
  @Column({ type: 'int', default: 0 }) durationMinutes!: number;
  @Column({ default: true }) active!: boolean;
}

@Entity('departures')
@Index(['lineId', 'departsAt'])
export class Departure {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column('uuid') lineId!: string;
  @Column({ type: 'timestamptz' }) departsAt!: Date;
  @Column({ type: 'uuid', nullable: true }) driverId?: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) vehiclePlate?: string | null;
  @Column('int') seats!: number;
  @Column({ type: 'int', default: 0 }) seatsSold!: number;
  /** scheduled | boarding | departed | arrived | cancelled */
  @Column({ default: 'scheduled' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('seat_bookings')
export class SeatBooking {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') departureId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column('int') seats!: number;
  @Column('int', { array: true, default: '{}' }) seatNumbers!: number[];
  @Column({ type: 'varchar', length: 80, nullable: true }) fromStop?: string | null;
  @Column({ type: 'varchar', length: 80, nullable: true }) toStop?: string | null;
  @Column('int') amount!: number;
  @Column({ default: 'cash' }) paymentMethod!: string;
  /** pending | paid (mobile money) ; cash = réglé à la montée */
  @Column({ default: 'pending' }) paymentStatus!: string;
  @Index({ unique: true }) @Column({ length: 8 }) ticketCode!: string;
  /** booked | boarded | cancelled | no_show */
  @Column({ default: 'booked' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Colis confié à un car : dépôt en gare, chargement, arrivée, retrait contre code */
@Entity('bus_parcels')
export class BusParcel {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') lineId!: string;
  @Index() @Column({ type: 'uuid', nullable: true }) departureId?: string | null;
  @Index() @Column('uuid') senderId!: string;
  @Column({ length: 80 }) recipientName!: string;
  @Column({ length: 20 }) recipientPhone!: string;
  @Column({ length: 200 }) description!: string;
  @Column('double precision', { default: 1 }) weightKg!: number;
  @Column({ type: 'int', default: 0 }) declaredValue!: number;
  @Column('int') fee!: number;
  @Index({ unique: true }) @Column({ length: 10 }) trackingCode!: string;
  @Column({ length: 6 }) pickupCode!: string;
  /** registered | deposited | loaded | arrived | collected | cancelled */
  @Column({ default: 'registered' }) status!: string;
  @Column('jsonb', { default: [] }) events!: { status: string; at: string; by?: string }[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

// -------------------------------------------------------------------- fret
/** Corridor routier : Dakar–Bamako, Abidjan–Bamako, Cotonou–Niamey, Niamey–Agadez… */
@Entity('corridors')
@Unique(['tenantId', 'code'])
export class Corridor {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column({ length: 30 }) code!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ length: 80 }) origin!: string;
  @Column({ length: 80 }) destination!: string;
  @Column('text', { array: true, default: '{}' }) borderPoints!: string[];
  @Column({ type: 'int', default: 0 }) distanceKm!: number;
  @Column({ type: 'int', default: 1 }) typicalDays!: number;
  /** Documents exigés (lettre de voiture, facture, déclaration en douane…) */
  @Column('text', { array: true, default: '{}' }) requiredDocs!: string[];
  /** Zones sans réseau connues (positions envoyées en différé) */
  @Column('text', { array: true, default: '{}' }) blackSpots!: string[];
  @Column({ default: true }) active!: boolean;
}

@Entity('freight_loads')
@Index(['tenantId', 'status', 'pickupDate'])
export class FreightLoad {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') shipperId!: string;
  @Column({ type: 'uuid', nullable: true }) corridorId?: string | null;
  @Column({ length: 80 }) originCity!: string;
  @Column({ length: 80 }) destCity!: string;
  @Column('double precision', { nullable: true }) originLat?: number | null;
  @Column('double precision', { nullable: true }) originLng?: number | null;
  @Column('double precision', { nullable: true }) destLat?: number | null;
  @Column('double precision', { nullable: true }) destLng?: number | null;
  @Column({ length: 200 }) description!: string;
  @Column({ default: 'general' }) cargoType!: string;
  @Column('int') weightKg!: number;
  @Column('double precision', { nullable: true }) volumeM3?: number | null;
  /** porteur | semi | plateau | citerne | frigo | benne */
  @Column({ default: 'semi' }) truckType!: string;
  @Column({ type: 'date' }) pickupDate!: string;
  @Column({ type: 'int', nullable: true }) budget?: number | null;
  /** open | assigned | in_transit | delivered | cancelled */
  @Column({ default: 'open' }) status!: string;
  @Index() @Column({ type: 'uuid', nullable: true }) driverId?: string | null;
  @Column({ type: 'int', nullable: true }) agreedPrice?: number | null;
  @Column({ type: 'int', default: 0 }) commission!: number;
  @Column({ length: 6 }) deliveryCode!: string;
  @Index({ unique: true }) @Column({ length: 24 }) trackingToken!: string;
  @Column('jsonb', { default: [] }) documents!: { kind: string; file: string; at: string; by: string }[];
  @Column({ type: 'timestamptz', nullable: true }) lastSeenAt?: Date | null;
  /** Alertes de silence : rappel au chauffeur, puis information de l'expéditeur */
  @Column({ type: 'timestamptz', nullable: true }) driverRemindedAt?: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) shipperAlertedAt?: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) deliveredAt?: Date | null;
}

@Entity('freight_bids')
@Unique(['loadId', 'driverId'])
export class FreightBid {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') loadId!: string;
  @Index() @Column('uuid') driverId!: string;
  @Column('int') price!: number;
  @Column({ type: 'varchar', length: 300, nullable: true }) message?: string | null;
  /** pending | accepted | rejected | withdrawn */
  @Column({ default: 'pending' }) status!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** « Je rentre à vide de Dakar à Bamako le 15 » : sert au retour à vide */
@Entity('truck_availabilities')
export class TruckAvailability {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') driverId!: string;
  @Column({ length: 80 }) fromCity!: string;
  @Column({ length: 80 }) toCity!: string;
  @Column({ type: 'date' }) availableFrom!: string;
  @Column('int') capacityKg!: number;
  @Column({ default: 'semi' }) truckType!: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) note?: string | null;
  @Column({ default: true }) active!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Position d'un camion ; `recordedAt` = heure du téléphone (envoi différé hors réseau) */
@Entity('freight_tracks')
@Unique(['loadId', 'recordedAt'])
export class FreightTrack {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') loadId!: string;
  @Column('uuid') driverId!: string;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @Column({ type: 'timestamptz' }) recordedAt!: Date;
  @CreateDateColumn({ type: 'timestamptz' }) receivedAt!: Date;
  /** position | checkpoint | incident */
  @Column({ default: 'position' }) kind!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) label?: string | null;
  /** Reçue avec plus de 5 minutes de retard (zone sans réseau) */
  @Column({ default: false }) buffered!: boolean;
}

export const V9_ENTITIES = [
  SaleLink, SaleOrder, MerchantAdvance, CatalogItem,
  Landmark, KnownAddress, RelayPoint, RelayParcel,
  SchoolRoute, SchoolSubscription, SchoolEvent,
  SeasonalOffer, Convoy,
  Tontine, TontineMember, TontineRound, LeaseContract, RewardItem, RewardRedemption, ProfitShareRun,
  Line, Departure, SeatBooking, BusParcel,
  Corridor, FreightLoad, FreightBid, TruckAvailability, FreightTrack,
];
