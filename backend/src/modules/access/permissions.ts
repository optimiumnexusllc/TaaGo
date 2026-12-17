/**
 * Catalogue des permissions du back-office. Chaque route de l'équipe (sous /admin) déclare la permission
 * qu'elle exige avec @Permissions ; un rôle est une liste de ces codes.
 *
 * - Le super-administrateur a tout, toutes marques confondues.
 * - Un administrateur de marque sans rôle personnalisé a toutes les permissions de sa marque.
 * - Un membre du support sans rôle personnalisé a toutes les lectures et la résolution des alertes SOS
 *   (même accès qu'avant l'arrivée des rôles).
 * - Un rôle personnalisé est propre à une marque et ne donne que ce qu'il liste.
 */

/** Niveau affiché dans la console : lecture, modification, ou action sensible (argent, accès) */
export type PermissionLevel = 'read' | 'write' | 'sensitive';

export interface PermissionDef {
  readonly code: string;
  readonly group: string;
  readonly label: string;
  readonly level: PermissionLevel;
}

const def = (group: string, code: string, label: string, level: PermissionLevel): PermissionDef => ({ code, group, label, level });

export const PERMISSIONS: readonly PermissionDef[] = [
  def('Pilotage', 'dashboard.read', 'Tableau de bord et carte en direct', 'read'),
  def('Pilotage', 'audit.read', "Journal des actions de l'équipe", 'read'),

  def('Courses', 'rides.read', 'Consulter les courses et livraisons', 'read'),
  def('Courses', 'rides.cancel', 'Annuler une course', 'write'),
  def('Courses', 'sos.read', 'Voir les alertes SOS', 'read'),
  def('Courses', 'sos.resolve', 'Clore une alerte SOS', 'write'),

  def('Chauffeurs', 'drivers.read', 'Consulter les chauffeurs, leurs documents et la conformité', 'read'),
  def('Chauffeurs', 'drivers.write', 'Modifier une fiche chauffeur, vérifier permis et selfies', 'write'),
  def('Chauffeurs', 'drivers.status', 'Valider, suspendre ou refuser un chauffeur', 'sensitive'),
  def('Chauffeurs', 'drivers.wallet', 'Créditer ou débiter le portefeuille d’un chauffeur', 'sensitive'),
  def('Chauffeurs', 'fleets.read', 'Consulter les flottes', 'read'),
  def('Chauffeurs', 'fleets.manage', 'Gérer les flottes, codes d’invitation et reversements', 'sensitive'),

  def('Clients', 'users.read', 'Consulter les clients', 'read'),
  def('Clients', 'users.block', 'Bloquer ou débloquer un compte', 'sensitive'),
  def('Clients', 'disputes.read', 'Consulter les réclamations', 'read'),
  def('Clients', 'disputes.resolve', 'Traiter une réclamation (remboursement, geste)', 'sensitive'),

  def('Paiements', 'payments.read', 'Consulter les paiements et la santé des moyens de paiement', 'read'),
  def('Paiements', 'payments.configure', 'Configurer les moyens et connexions de paiement', 'sensitive'),
  def('Paiements', 'payments.review', 'Valider ou refuser un paiement à vérifier', 'sensitive'),
  def('Paiements', 'payouts.read', 'Consulter les reversements et récompenses', 'read'),
  def('Paiements', 'payouts.process', 'Effectuer ou relancer un reversement, une récompense', 'sensitive'),
  def('Paiements', 'profitshares.manage', 'Préparer et distribuer les partages de bénéfices', 'sensitive'),

  def('Commerces et partenaires', 'shops.read', 'Consulter restaurants, boutiques et commandes', 'read'),
  def('Commerces et partenaires', 'shops.manage', 'Créer et modifier commerces et produits, annuler une commande', 'write'),
  def('Commerces et partenaires', 'partners.read', 'Consulter les demandes de partenariat', 'read'),
  def('Commerces et partenaires', 'partners.decide', 'Accepter ou refuser un partenaire', 'write'),
  def('Commerces et partenaires', 'prospects.read', 'Consulter les prospects', 'read'),
  def('Commerces et partenaires', 'prospects.manage', 'Importer, inviter et modifier des prospects', 'write'),
  def('Commerces et partenaires', 'vehicles.read', 'Consulter les offres de location-vente', 'read'),
  def('Commerces et partenaires', 'vehicles.manage', 'Signer ou décliner une demande de location-vente', 'sensitive'),

  def('Offre et tarifs', 'pricing.read', 'Consulter villes, catégories de véhicules et majorations', 'read'),
  def('Offre et tarifs', 'pricing.manage', 'Modifier villes, tarifs et majorations', 'sensitive'),
  def('Offre et tarifs', 'promos.read', 'Consulter promotions, abonnements et primes', 'read'),
  def('Offre et tarifs', 'promos.manage', 'Créer et modifier promotions, abonnements et primes', 'write'),
  def('Offre et tarifs', 'services.read', 'Consulter les services de proximité (lignes, fret, convois…)', 'read'),
  def('Offre et tarifs', 'services.manage', 'Gérer les services de proximité et leurs opérations', 'write'),

  def('Marque', 'brand.read', 'Consulter la marque', 'read'),
  def('Marque', 'brand.manage', 'Modifier la marque (nom, couleurs, liens, contacts)', 'sensitive'),

  def('Équipe et accès', 'team.read', 'Consulter les membres de l’équipe', 'read'),
  def('Équipe et accès', 'team.manage', 'Ajouter, modifier, bloquer un membre ; réinitialiser son accès', 'sensitive'),
  def('Équipe et accès', 'roles.read', 'Consulter les rôles et permissions', 'read'),
  def('Équipe et accès', 'roles.manage', 'Créer, modifier et supprimer des rôles', 'sensitive'),
];

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

export const ALL_PERMISSION_CODES: readonly string[] = PERMISSIONS.map((p) => p.code);
const KNOWN = new Set(ALL_PERMISSION_CODES);

/** Code présent dans le catalogue */
export const isPermission = (code: string): boolean => KNOWN.has(code);

/** Administrateur de marque : tout ce qui concerne sa marque */
export const DEFAULT_ADMIN_PERMISSIONS: readonly string[] = ALL_PERMISSION_CODES;

/** Support : toutes les lectures et la clôture des alertes SOS, comme avant l'arrivée des rôles */
export const DEFAULT_SUPPORT_PERMISSIONS: readonly string[] = PERMISSIONS.filter((p) => p.level === 'read')
  .map((p) => p.code)
  .concat(['sos.resolve']);

/** Rôles intégrés, non modifiables : ils correspondent aux rôles historiques du back-office */
export const SYSTEM_ROLES = [
  { id: 'admin', name: 'Administrateur', description: 'Toutes les permissions de la marque', permissions: DEFAULT_ADMIN_PERMISSIONS },
  { id: 'support', name: 'Support', description: 'Lecture de tout, clôture des alertes SOS', permissions: DEFAULT_SUPPORT_PERMISSIONS },
] as const;

export type SystemRoleId = (typeof SYSTEM_ROLES)[number]['id'];
