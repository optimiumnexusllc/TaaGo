import { MigrationInterface, QueryRunner } from "typeorm";

export class SecurityTotp1796869253454 implements MigrationInterface {
    name = 'SecurityTotp1796869253454'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD "totpSecret" character varying`);
        await queryRunner.query(`ALTER TABLE "users" ADD "totpEnabled" boolean NOT NULL DEFAULT false`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "totpEnabled"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "totpSecret"`);
    }

}
