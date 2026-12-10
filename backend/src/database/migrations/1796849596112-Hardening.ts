import { MigrationInterface, QueryRunner } from "typeorm";

export class Hardening1796849596112 implements MigrationInterface {
    name = 'Hardening1796849596112'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD "tokenVersion" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "users" ADD "deletedAt" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "cancellations" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`CREATE INDEX "IDX_ee7ac07de96d522b10e148c57e" ON "rides" ("tenantId", "createdAt") `);
        await queryRunner.query(`CREATE INDEX "IDX_e374074f388aebbcf7a72535d6" ON "rides" ("passengerId", "status") `);
        await queryRunner.query(`CREATE INDEX "IDX_5033f2353411e9914122c0eb52" ON "rides" ("driverId", "status") `);
        await queryRunner.query(`CREATE INDEX "IDX_3cc6f3e2f26955eaa64fd7f9ea" ON "payments" ("status", "createdAt") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_3cc6f3e2f26955eaa64fd7f9ea"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_5033f2353411e9914122c0eb52"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_e374074f388aebbcf7a72535d6"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ee7ac07de96d522b10e148c57e"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "cancellations"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "deletedAt"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "tokenVersion"`);
    }

}
