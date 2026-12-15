import { MigrationInterface, QueryRunner } from 'typeorm';

/** Un chauffeur qui utilise aussi l'app client garde un jeton de notification par app */
export class ClientDriverAccount1797700000000 implements MigrationInterface {
  name = 'ClientDriverAccount1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passengerPushToken" character varying`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "passengerPushToken"`);
  }
}
