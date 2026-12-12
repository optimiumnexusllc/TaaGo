import { MigrationInterface, QueryRunner } from "typeorm";

export class AutoPayouts1797114500422 implements MigrationInterface {
    name = 'AutoPayouts1797114500422'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "merchant_payouts" ADD "auto" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" ADD "provider" character varying`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" ADD "failureReason" character varying(300)`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" ADD "attempts" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "reward_items" ADD "providerProductId" character varying(40)`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" ADD "auto" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" ADD "failureReason" character varying(300)`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" ADD "attempts" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "freight_loads" ADD "driverRemindedAt" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "freight_loads" ADD "shipperAlertedAt" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "freight_loads" DROP COLUMN "shipperAlertedAt"`);
        await queryRunner.query(`ALTER TABLE "freight_loads" DROP COLUMN "driverRemindedAt"`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" DROP COLUMN "attempts"`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" DROP COLUMN "failureReason"`);
        await queryRunner.query(`ALTER TABLE "reward_redemptions" DROP COLUMN "auto"`);
        await queryRunner.query(`ALTER TABLE "reward_items" DROP COLUMN "providerProductId"`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" DROP COLUMN "attempts"`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" DROP COLUMN "failureReason"`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" DROP COLUMN "provider"`);
        await queryRunner.query(`ALTER TABLE "merchant_payouts" DROP COLUMN "auto"`);
    }

}
