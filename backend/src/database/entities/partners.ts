import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Longueurs des colonnes texte */
const LEN = { kind: 32, name: 120, address: 200, status: 16, note: 300, resource: 40, url: 300, result: 120 } as const;

/** Types de partenaires qui peuvent candidater depuis l'app */
export const PARTNER_KINDS = ['relay_point', 'vendor', 'fleet', 'line_operator', 'school_transport', 'carrier_company', 'merchant'] as const;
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
