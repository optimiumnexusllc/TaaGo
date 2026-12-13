import { MigrationInterface, QueryRunner } from 'typeorm';

/** Audit : référence de l'opérateur pour les reversements commerçants restés « en cours » */
export class AuditFixes1797300000000 implements MigrationInterface {
  name = 'AuditFixes1797300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "merchant_payouts" ADD COLUMN IF NOT EXISTS "providerRef" character varying(120)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "merchant_payouts" DROP COLUMN IF EXISTS "providerRef"`);
  }
}
