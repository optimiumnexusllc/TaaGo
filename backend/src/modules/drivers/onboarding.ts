import { Driver, DriverDocument, DriverStatus, VehicleClass } from '../../database/entities';

/**
 * Dossier d'un chauffeur, livreur ou camionneur : ce qui est fait, ce qui manque, et qui doit agir.
 * Le même calcul sert l'app chauffeur (« Mon dossier ») et le back-office (fiche et file de validation),
 * pour que les deux voient exactement la même chose.
 */
export type StepOwner = 'driver' | 'team';

export interface OnboardingStep {
  readonly key: string;
  readonly label: string;
  readonly done: boolean;
  readonly owner: StepOwner;
  /** Ce qu'il faut faire, quand l'étape n'est pas faite */
  readonly hint?: string;
}

export interface OnboardingChecklist {
  readonly steps: readonly OnboardingStep[];
  /** Tout ce qui dépend du chauffeur est fait : le dossier peut être examiné */
  readonly readyForReview: boolean;
  /** Le dossier peut être validé (étapes du chauffeur et de l'équipe, hors validation elle-même) */
  readonly readyToApprove: boolean;
  readonly percent: number;
  readonly status: DriverStatus;
  readonly rejectionReason: string | null;
}

/** Pièces exigées de tout conducteur (la carte VTC reste facultative) */
const REQUIRED_DOCS: readonly (readonly [DriverDocument['type'], string])[] = [
  ['id_card', 'Pièce d’identité'],
  ['driving_license', 'Permis de conduire'],
  ['vehicle_registration', 'Carte grise'],
  ['insurance', 'Attestation d’assurance'],
  ['photo', 'Photo du conducteur'],
];

const PERCENT = 100;
const isMoto = (code: string): boolean => code === 'moto' || code.startsWith('moto_');
/** Longueur d'une date ISO « AAAA-MM-JJ » */
const ISO_DATE_LENGTH = 10;
const today = (): string => new Date().toISOString().slice(0, ISO_DATE_LENGTH);
// Séparateurs entre catégories de permis : « B, C ; CE/D » donne B, C, CE, D ; « BC » reste une seule valeur.
// Essai : https://regex101.com/?regex=%5B%5Cs%2C%3B%2F%5D%2B&testString=B%2C%20C%20%3B%20CE%2FD
const CATEGORY_SEPARATORS = /[\s,;/]+/;
const heldCategories = (d: Driver): string[] => (d.licenseCategory ?? '').toUpperCase().split(CATEGORY_SEPARATORS).filter(Boolean);

export const onboardingChecklist = (
  d: Driver,
  classes: readonly Pick<VehicleClass, 'code' | 'name' | 'licenseCategories'>[],
  opts: { readonly licenseCheck: boolean; readonly firstName?: string | null },
): OnboardingChecklist => {
  const chosen = classes.filter((c) => d.vehicleClassCodes.includes(c.code));
  const missingCategory = chosen.find((c) => c.licenseCategories?.length && !c.licenseCategories.some((x) => heldCategories(d).includes(x.toUpperCase())));
  const docOk = (type: DriverDocument['type']): boolean => d.documents.some((x) => x.type === type && x.status !== 'rejected');
  const docRejected = d.documents.filter((x) => x.status === 'rejected').map((x) => x.type);

  const driverSteps: OnboardingStep[] = [
    { key: 'identity', label: 'Nom et prénom', done: !!opts.firstName, owner: 'driver' },
    { key: 'city', label: 'Ville d’activité', done: !!d.cityId, owner: 'driver' },
    { key: 'classes', label: 'Catégorie de véhicule (moto, voiture, camion…)', done: d.vehicleClassCodes.length > 0, owner: 'driver' },
    { key: 'vehicle', label: 'Véhicule : marque, modèle, immatriculation', done: !!(d.vehicleMake && d.vehicleModel && d.vehiclePlate), owner: 'driver' },
    ...(d.vehicleClassCodes.some(isMoto)
      ? [{ key: 'engine', label: 'Cylindrée de la moto (cm³)', done: d.vehicleEngineCc != null, owner: 'driver' as const, hint: 'Indiquée sur la carte grise' }]
      : []),
    { key: 'license', label: 'Permis : numéro, catégorie, date de fin', done: !!(d.licenseNumber && d.licenseCategory && d.licenseExpiry && d.licenseExpiry >= today()), owner: 'driver', hint: d.licenseExpiry && d.licenseExpiry < today() ? 'Permis expiré' : undefined },
    {
      key: 'license-category',
      label: 'Catégorie de permis adaptée au véhicule',
      done: !missingCategory,
      owner: 'driver',
      hint: missingCategory ? `${missingCategory.name} : permis ${missingCategory.licenseCategories.join(' ou ')} requis` : undefined,
    },
    { key: 'insurance', label: 'Assurance en cours de validité', done: !!(d.insuranceExpiry && d.insuranceExpiry >= today()), owner: 'driver' },
    ...REQUIRED_DOCS.map(([type, label]): OnboardingStep => ({
      key: `doc-${type}`,
      label,
      done: docOk(type),
      owner: 'driver',
      hint: docRejected.includes(type) ? 'Pièce refusée : envoyez-en une nouvelle' : 'Photo lisible, les quatre coins visibles',
    })),
    { key: 'payout', label: 'Numéro mobile money pour les retraits', done: !!d.payoutPhone, owner: 'driver' },
  ];
  const teamSteps: OnboardingStep[] = [
    ...(opts.licenseCheck
      ? [{ key: 'license-verified', label: 'Permis vérifié auprès de l’autorité', done: d.licenseVerification === 'verified', owner: 'team' as const, hint: d.licenseVerification === 'rejected' ? 'Permis non reconnu par l’autorité' : undefined }]
      : []),
    { key: 'approved', label: 'Dossier validé par l’équipe', done: d.status === DriverStatus.APPROVED, owner: 'team' },
  ];
  const steps = [...driverSteps, ...teamSteps];
  const readyForReview = driverSteps.every((s) => s.done);
  return {
    steps,
    readyForReview,
    readyToApprove: readyForReview && teamSteps.filter((s) => s.key !== 'approved').every((s) => s.done),
    percent: Math.round((steps.filter((s) => s.done).length / steps.length) * PERCENT),
    status: d.status,
    rejectionReason: d.status === DriverStatus.REJECTED ? d.rejectionReason ?? null : null,
  };
};

/** Catégorie de véhicule que le permis déclaré ne couvre pas (ex. semi-remorque sans permis CE), sinon null */
export const licenseCategoryProblem = (
  licenseCategory: string | null | undefined,
  classes: readonly Pick<VehicleClass, 'name' | 'licenseCategories'>[],
): string | null => {
  const held = (licenseCategory ?? '').toUpperCase().split(CATEGORY_SEPARATORS).filter(Boolean);
  const bad = classes.find((c) => c.licenseCategories?.length && !c.licenseCategories.some((x) => held.includes(x.toUpperCase())));
  return bad ? `${bad.name} : permis ${bad.licenseCategories.join(' ou ')} requis (déclaré : ${licenseCategory || 'aucun'})` : null;
};
