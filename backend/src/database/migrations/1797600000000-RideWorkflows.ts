import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Parcours de course :
 * - attente au point de départ : minutes gratuites et prix de la minute par catégorie, montant facturé par course ;
 * - heure d'arrivée au client annoncée à l'acceptation (pas de frais d'annulation si le chauffeur est très en retard).
 */
export class RideWorkflows1797600000000 implements MigrationInterface {
  name = 'RideWorkflows1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD COLUMN IF NOT EXISTS "freeWaitMinutes" integer NOT NULL DEFAULT 3`);
    await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD COLUMN IF NOT EXISTS "waitPerMinute" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "rides" ADD COLUMN IF NOT EXISTS "waitingFee" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "rides" ADD COLUMN IF NOT EXISTS "pickupEtaAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN IF EXISTS "pickupEtaAt"`);
    await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN IF EXISTS "waitingFee"`);
    await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN IF EXISTS "waitPerMinute"`);
    await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN IF EXISTS "freeWaitMinutes"`);
  }
}
