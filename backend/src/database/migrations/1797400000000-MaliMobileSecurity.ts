import { MigrationInterface, QueryRunner } from 'typeorm';

interface MethodConf {
  readonly method: string;
  readonly provider: string;
  readonly enabled: boolean;
  readonly label?: string;
  readonly sortOrder?: number;
}

const ENUM_TYPES = ['drivers_payoutmethod_enum', 'payments_method_enum', 'rides_paymentmethod_enum'] as const;
const NEW_METHODS = ['coris_money', 'wizall'] as const;

/** Portefeuilles maliens ajoutés s'ils manquent (code marchand : activés par l'équipe une fois les numéros saisis) */
const MALI_WALLETS: readonly (readonly [string, string])[] = [
  ['coris_money', 'Coris Money'],
  ['wizall', 'Wizall Money'],
];

// non exportée : TypeORM prend chaque export d'un fichier de migration pour une migration
function maliMethods(current: readonly MethodConf[]): MethodConf[] {
  const added = MALI_WALLETS.filter(([method]) => !current.some((p) => p.method === method)).map(
    ([method, label], i): MethodConf => ({ method, provider: 'merchant_code', enabled: false, label, sortOrder: current.length + i }),
  );
  return [...current, ...added];
}

/**
 * Mali :
 *  - Coris Money et Wizall Money (partenariats banque-opérateur listés par la BCEAO) ;
 *  - cylindrée de la moto du chauffeur : depuis l'arrêté du 3 juin 2026, les motos de 125 cm³ et
 *    plus ne circulent plus hors des grandes agglomérations ;
 *  - supplément carburant (pourcentage affiché à part dans le devis), pour les périodes de pénurie.
 */
export class MaliMobileSecurity1797400000000 implements MigrationInterface {
  name = 'MaliMobileSecurity1797400000000';

  public async up(q: QueryRunner): Promise<void> {
    // Postgres 12+ accepte ADD VALUE dans une transaction (image Docker : Postgres 16)
    const enumValues = ENUM_TYPES.flatMap((t) => NEW_METHODS.map((v) => `ALTER TYPE "public"."${t}" ADD VALUE IF NOT EXISTS '${v}'`));
    await enumValues.reduce<Promise<unknown>>((prev, sql) => prev.then(() => q.query(sql)), Promise.resolve());
    await q.query(`ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "vehicleEngineCc" integer`);
    await q.query(`ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "fuelSurchargePct" integer NOT NULL DEFAULT 0`);

    const mali = (await q.query(`SELECT id, "paymentProviders" FROM tenants WHERE "countryCode" = 'ML'`)) as { id: string; paymentProviders: MethodConf[] | null }[];
    await mali.reduce<Promise<unknown>>(
      (prev, t) => prev.then(() => q.query(`UPDATE tenants SET "paymentProviders" = $2::jsonb WHERE id = $1`, [t.id, JSON.stringify(maliMethods(t.paymentProviders ?? []))])),
      Promise.resolve(),
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // les valeurs d'un type énuméré ne se retirent pas, ni les portefeuilles ajoutés (désactivés)
    await q.query(`ALTER TABLE "tenants" DROP COLUMN IF EXISTS "fuelSurchargePct"`);
    await q.query(`ALTER TABLE "drivers" DROP COLUMN IF EXISTS "vehicleEngineCc"`);
  }
}
