import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

/** Longueurs des colonnes texte */
const LEN = { kind: 32, name: 120, address: 200, status: 16, note: 300, resource: 40, url: 300, result: 120, phone: 20, category: 60, notes: 1000 } as const;

/** Types de partenaires qui peuvent candidater depuis l'app */
export const PARTNER_KINDS = ['relay_point', 'vendor', 'fleet', 'line_operator', 'school_transport', 'carrier_company', 'merchant', 'vehicle_dealer', 'restaurant', 'boutique'] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];
export type PartnerApplicationStatus = 'pending' | 'approved' | 'rejected';

/**
 * Candidature d'un partenaire (point relais, vendeur, gestionnaire de parc, opérateur de ligne,
 * transport scolaire, société de transport, commerçant). Déposée depuis l'app, examinée dans le
 * back-office ; une validation crée ce qui peut l'être (point relais, parc) et prévient le candidat.
 */
@Entity('partner_applications')
export class PartnerApplication {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') userId!: string;
  @Column({ type: 'varchar', length: LEN.kind }) kind!: PartnerKind;
  @Column({ type: 'varchar', length: LEN.name }) businessName!: string;
  @Column({ type: 'varchar', length: LEN.name, nullable: true }) contactName?: string | null;
  @Column({ type: 'uuid', nullable: true }) cityId?: string | null;
  @Column({ type: 'varchar', length: LEN.address, nullable: true }) address?: string | null;
  @Column({ type: 'double precision', nullable: true }) lat?: number | null;
  @Column({ type: 'double precision', nullable: true }) lng?: number | null;
  /** Informations propres au type (horaires, capacité, taille du parc, lignes, écoles…) */
  @Column('jsonb', { default: {} }) details!: Record<string, string | number | boolean>;
  @Index() @Column({ type: 'varchar', length: LEN.status, default: 'pending' }) status!: PartnerApplicationStatus;
  /** Motif d'un refus ou note de validation, envoyé au candidat */
  @Column({ type: 'varchar', length: LEN.note, nullable: true }) reviewNote?: string | null;
  @Column({ type: 'uuid', nullable: true }) reviewedBy?: string | null;
  @Column({ type: 'timestamptz', nullable: true }) reviewedAt?: Date | null;
  /** Ce que la validation a créé (point relais, parc…) */
  @Column({ type: 'varchar', length: LEN.resource, nullable: true }) resourceType?: string | null;
  @Column({ type: 'uuid', nullable: true }) resourceId?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/** Événements qu'un partenaire peut recevoir sur son propre système */
export const WEBHOOK_EVENTS = ['ride.accepted', 'ride.started', 'ride.completed', 'ride.cancelled', 'cod.paid', 'sale_order.created'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/**
 * Webhook sortant d'un partenaire (commerçant, vendeur, société de transport) : TaaGo lui envoie,
 * signés, les événements de ses propres livraisons. Secret chiffré au repos.
 */
@Entity('partner_webhooks')
export class PartnerWebhook {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index({ unique: true }) @Column('uuid') userId!: string;
  @Column({ type: 'varchar', length: LEN.url }) url!: string;
  /** Secret de signature, chiffré (crypto-box) */
  @Column({ type: 'text' }) secretSealed!: string;
  @Column('text', { array: true }) events!: WebhookEvent[];
  @Column({ default: true }) active!: boolean;
  @Column({ type: 'int', default: 0 }) consecutiveFailures!: number;
  @Column({ type: 'timestamptz', nullable: true }) lastDeliveryAt?: Date | null;
  @Column({ type: 'varchar', length: LEN.result, nullable: true }) lastResult?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Étapes du démarchage d'un futur partenaire */
export const PROSPECT_STATUSES = ['to_contact', 'contacted', 'visited', 'signed_up', 'active', 'refused'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

/**
 * Prospect : entreprise que l'équipe démarche (parc, boutique, compagnie de cars…), importée en liste.
 * Rattaché automatiquement au compte et à la candidature qui arrivent avec le même numéro.
 * Données d'entreprise ; le numéro peut être celui d'une personne : supprimable, jamais montré hors console.
 */
@Entity('prospects')
@Unique(['tenantId', 'phone'])
export class Prospect {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'varchar', length: LEN.kind }) kind!: PartnerKind;
  @Column({ type: 'varchar', length: LEN.name }) businessName!: string;
  @Column({ type: 'varchar', length: LEN.name, nullable: true }) contactName?: string | null;
  /** Numéro au format international, propre au pays de la marque */
  @Column({ type: 'varchar', length: LEN.phone }) phone!: string;
  /** Secteur (mode, beauté, téléphones…) et quartier, pour organiser les tournées */
  @Column({ type: 'varchar', length: LEN.category, nullable: true }) category?: string | null;
  @Column({ type: 'varchar', length: LEN.category, nullable: true }) district?: string | null;
  @Index() @Column({ type: 'varchar', length: LEN.status, default: 'to_contact' }) status!: ProspectStatus;
  @Column({ type: 'varchar', length: LEN.notes, nullable: true }) notes?: string | null;
  /** Membre de l'équipe qui suit le prospect */
  @Column({ type: 'uuid', nullable: true }) ownerId?: string | null;
  /** Compte et candidature arrivés avec ce numéro */
  @Column({ type: 'uuid', nullable: true }) userId?: string | null;
  @Column({ type: 'uuid', nullable: true }) applicationId?: string | null;
  @Column({ type: 'int', default: 0 }) inviteCount!: number;
  @Column({ type: 'timestamptz', nullable: true }) invitedAt?: Date | null;
  /** A demandé à ne plus être contacté (réponse STOP ou demande à l'équipe) : plus aucune invitation */
  @Column({ default: false }) optOut!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/**
 * Offre d'un vendeur de véhicules (concessionnaire) : moto, tricycle ou voiture proposé en location-vente
 * aux chauffeurs. L'équipe crée le contrat à partir de l'offre ; le prix reste celui de l'offre.
 */
@Entity('vehicle_offers')
export class VehicleOffer {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') dealerUserId!: string;
  @Column({ type: 'varchar', length: LEN.name }) dealerName!: string;
  /** Ex. « Haojue HJ125, neuve » */
  @Column({ type: 'varchar', length: LEN.name }) label!: string;
  /** Catégorie de véhicule de la marque (moto, tricycle, eco…) */
  @Column({ type: 'varchar', length: LEN.kind }) vehicleClassCode!: string;
  @Column('int') totalPrice!: number;
  @Column({ type: 'int', default: 0 }) deposit!: number;
  @Column('int') dailyInstallment!: number;
  @Column({ type: 'int', nullable: true }) stock?: number | null;
  @Column({ type: 'varchar', length: LEN.note, nullable: true }) description?: string | null;
  @Column({ default: true }) active!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/**
 * Numéros qui ont demandé à ne plus être démarchés (réponse STOP ou demande à l'équipe).
 * Gardé même si le prospect est supprimé : un nouvel import ne le réinvite pas.
 */
@Entity('prospect_opt_outs')
@Unique(['tenantId', 'phone'])
export class ProspectOptOut {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'varchar', length: LEN.phone }) phone!: string;
  /** sms (réponse STOP) | team (demande transmise à l'équipe) */
  @Column({ type: 'varchar', length: LEN.status }) source!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

export type VehicleRequestStatus = 'pending' | 'contracted' | 'declined';

/** Demande d'un chauffeur pour une offre ; l'équipe la transforme en contrat de location-vente */
@Entity('vehicle_offer_requests')
export class VehicleOfferRequest {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') offerId!: string;
  @Index() @Column('uuid') driverId!: string;
  @Index() @Column({ type: 'varchar', length: LEN.status, default: 'pending' }) status!: VehicleRequestStatus;
  @Column({ type: 'uuid', nullable: true }) leaseContractId?: string | null;
  /** Message du chauffeur */
  @Column({ type: 'varchar', length: LEN.note, nullable: true }) note?: string | null;
  /** Motif du refus, écrit par l'équipe */
  @Column({ type: 'varchar', length: LEN.note, nullable: true }) decisionNote?: string | null;
  /** Montants vus par le chauffeur au moment de sa demande : le contrat les reprend tels quels */
  @Column('int') totalPrice!: number;
  @Column('int') deposit!: number;
  @Column('int') dailyInstallment!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}
