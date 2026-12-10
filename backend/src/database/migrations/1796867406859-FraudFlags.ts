import { MigrationInterface, QueryRunner } from "typeorm";

export class FraudFlags1796867406859 implements MigrationInterface {
    name = 'FraudFlags1796867406859'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "rides" ADD "flags" text array NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "flags"`);
    }

}
