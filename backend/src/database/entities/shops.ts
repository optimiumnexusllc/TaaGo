import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Longueurs des colonnes texte */
const LEN_SHORT = 16;
const LEN_STATUS = 20;
const LEN_METHOD = 32;
const LEN_SECTION = 60;
const LEN_BUYER = 80;
const LEN_NAME = 120;
const LEN_ADDRESS = 200;
const LEN_TEXT = 300;
const LEN_DESCRIPTION = 600;
/** Temps de préparation par défaut, en minutes */
const DEFAULT_PREP_MINUTES = 20;
const LEN = { kind: LEN_SHORT, name: LEN_NAME, description: LEN_DESCRIPTION, category: LEN_SECTION, address: LEN_ADDRESS, landmark: LEN_TEXT, url: LEN_TEXT, status: LEN_STATUS, section: LEN_SECTION, note: LEN_TEXT, reason: LEN_ADDRESS, method: LEN_METHOD, buyer: LEN_BUYER } as const;

/** Restaurants (repas préparés) et boutiques (épicerie, pharmacie de quartier, quincaillerie…) */
export const SHOP_KINDS = ['restaurant', 'boutique'] as const;
export type ShopKind = (typeof SHOP_KINDS)[number];

/** brouillon : créé à la validation d'une candidature, à compléter ; actif : visible dans la vitrine */
export const SHOP_STATUSES = ['draft', 'active', 'suspended'] as const;
export type ShopStatus = (typeof SHOP_STATUSES)[number];

/**
 * Commande : passée → acceptée (préparation) → course en création (« dispatching ») → livraison lancée ; ou refusée, annulée, expirée
 * (sans réponse du commerce), échec de lancement (aucun livreur après plusieurs essais).
 */
export const SHOP_ORDER_STATUSES = ['placed', 'accepted', 'dispatching', 'dispatched', 'rejected', 'cancelled', 'expired', 'dispatch_failed'] as const;
export type ShopOrderStatus = (typeof SHOP_ORDER_STATUSES)[number];

/** Plages d'ouverture par jour de la semaine (0 = dimanche) : [["08:00","14:00"],["18:00","23:30"]] */
export type OpeningHours = Partial<Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', readonly (readonly [string, string])[]>>;

/** Choix d'une option (« Grand », « Avec frites ») et son supplément en francs */
export interface OptionChoice {
  readonly id: string;
  readonly name: string;
  readonly price: number;
}

/** Groupe d'options d'un plat (« Taille », « Accompagnement ») */
export interface OptionGroup {
  readonly id: string;
  readonly name: string;
  readonly required: boolean;
  readonly multiple: boolean;
  readonly choices: readonly OptionChoice[];
}

/** Ligne de commande figée au moment de la commande (le menu peut changer ensuite) */
export interface OrderLine {
  readonly productId: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly options: readonly string[];
  readonly lineTotal: number;
}

/**
 * Restaurant ou boutique de la vitrine. Le propriétaire (un compte de l'app) reçoit les commandes,
 * les accepte et gère son menu ; l'équipe de la marque active, suspend et peut tout corriger.
 */
@Entity('shops')
export class Shop {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Column({ type: 'uuid', nullable: true }) cityId?: string | null;
  @Index() @Column('uuid') ownerUserId!: string;
  @Column({ type: 'varchar', length: LEN.kind }) kind!: ShopKind;
  @Column({ type: 'varchar', length: LEN.name }) name!: string;
  @Column({ type: 'varchar', length: LEN.description, nullable: true }) description?: string | null;
  /** Spécialité affichée et filtrable : « grillades », « fast-food », « épicerie »… */
  @Column({ type: 'varchar', length: LEN.category, default: 'autre' }) category!: string;
  @Column({ type: 'varchar', length: LEN.url, nullable: true }) imageUrl?: string | null;
  @Column('double precision') lat!: number;
  @Column('double precision') lng!: number;
  @Column({ type: 'varchar', length: LEN.address, nullable: true }) address?: string | null;
  /** Repère pour le livreur (« face à la pharmacie ») */
  @Column({ type: 'varchar', length: LEN.landmark, nullable: true }) landmark?: string | null;
  @Column('jsonb', { default: {} }) openingHours!: OpeningHours;
  /** « Fermé maintenant » : plus de commande jusqu'à cette heure */
  @Column({ type: 'timestamptz', nullable: true }) pausedUntil?: Date | null;
  /** Temps de préparation habituel, proposé à chaque acceptation */
  @Column({ type: 'int', default: DEFAULT_PREP_MINUTES }) prepMinutes!: number;
  /** Montant minimum de marchandise */
  @Column({ type: 'int', default: 0 }) minOrder!: number;
  @Index() @Column({ type: 'varchar', length: LEN.status, default: 'draft' }) status!: ShopStatus;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
  @Column({ type: 'int', default: 0 }) ordersCount!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/** Plat d'un menu ou article d'une boutique */
@Entity('shop_products')
export class ShopProduct {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') shopId!: string;
  /** Rubrique du menu : « Plats », « Boissons », « Desserts » */
  @Column({ type: 'varchar', length: LEN.section, default: 'Menu' }) section!: string;
  @Column({ type: 'varchar', length: LEN.name }) name!: string;
  @Column({ type: 'varchar', length: LEN.description, nullable: true }) description?: string | null;
  @Column('int') price!: number;
  @Column({ type: 'varchar', length: LEN.url, nullable: true }) imageUrl?: string | null;
  @Column('jsonb', { default: [] }) options!: OptionGroup[];
  /** Plat du jour épuisé : masqué sans être supprimé */
  @Column({ default: true }) available!: boolean;
  /** Stock suivi (boutiques) ; vide = non suivi */
  @Column({ type: 'int', nullable: true }) stock?: number | null;
  @Column({ type: 'int', default: 0 }) sortOrder!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/** Commande passée depuis la vitrine : la marchandise est réglée au livreur, la course par le client */
@Entity('shop_orders')
export class ShopOrder {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column('uuid') tenantId!: string;
  @Index() @Column('uuid') shopId!: string;
  @Index() @Column('uuid') customerId!: string;
  /** Numéro court lu au comptoir par le livreur (« #4821 ») */
  @Column({ type: 'varchar', length: LEN.kind }) number!: string;
  @Column('jsonb') items!: OrderLine[];
  @Column('int') goodsAmount!: number;
  /** Estimation de la course montrée au client à la commande */
  @Column({ type: 'int', default: 0 }) deliveryEstimate!: number;
  @Column({ type: 'varchar', length: LEN.method }) paymentMethod!: string;
  @Column('double precision') dropoffLat!: number;
  @Column('double precision') dropoffLng!: number;
  @Column({ type: 'varchar', length: LEN.address, nullable: true }) dropoffAddress?: string | null;
  @Column({ type: 'varchar', length: LEN.landmark, nullable: true }) dropoffLandmark?: string | null;
  /** Consigne pour la cuisine (« sans piment ») */
  @Column({ type: 'varchar', length: LEN.note, nullable: true }) note?: string | null;
  @Index() @Column({ type: 'varchar', length: LEN.status, default: 'placed' }) status!: ShopOrderStatus;
  @Column({ type: 'int', nullable: true }) prepMinutes?: number | null;
  @Column({ type: 'timestamptz', nullable: true }) acceptedAt?: Date | null;
  /** Heure à laquelle la course est lancée, pour que le livreur arrive quand c'est prêt */
  @Index() @Column({ type: 'timestamptz', nullable: true }) dispatchAt?: Date | null;
  @Column({ type: 'int', default: 0 }) dispatchAttempts!: number;
  @Column({ type: 'uuid', nullable: true }) rideId?: string | null;
  @Column({ type: 'varchar', length: LEN.reason, nullable: true }) reason?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

export const SHOP_ENTITIES = [Shop, ShopProduct, ShopOrder];
