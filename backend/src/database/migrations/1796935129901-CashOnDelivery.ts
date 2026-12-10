import { MigrationInterface, QueryRunner } from "typeorm";

export class CashOnDelivery1796935129901 implements MigrationInterface {
    name = 'CashOnDelivery1796935129901'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "merchant_transactions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "userId" uuid NOT NULL, "rideId" uuid, "payoutId" uuid, "type" character varying NOT NULL, "amount" integer NOT NULL, "balanceAfter" integer NOT NULL, "note" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_60e6cdf2842f5b35df9012ee126" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_b72f943f0dc7dadec11a3b2128" ON "merchant_transactions" ("userId", "createdAt") `);
        await queryRunner.query(`CREATE TABLE "merchant_payouts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "userId" uuid NOT NULL, "amount" integer NOT NULL, "method" character varying NOT NULL, "phone" character varying NOT NULL, "status" character varying NOT NULL DEFAULT 'pending', "reference" character varying, "processedBy" uuid, "processedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_38cc9ba814a006ed6534888717b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_55d90c6fa4413c2b93432a71a1" ON "merchant_payouts" ("userId") `);
        await queryRunner.query(`CREATE INDEX "IDX_0c6124f7a2e15971d237568fee" ON "merchant_payouts" ("tenantId", "status", "createdAt") `);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "codFeeBps" integer NOT NULL DEFAULT '100'`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "codFeeMin" integer NOT NULL DEFAULT '100'`);
        await queryRunner.query(`ALTER TABLE "users" ADD "merchantBalance" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "codAmount" integer`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "codCollectedAt" TIMESTAMP WITH TIME ZONE`);
        // marques existantes : paiement à la livraison activé, sans écraser les choix déjà faits
        await queryRunner.query(`UPDATE "tenants" SET "features" = '{"cashOnDelivery":true}'::jsonb || "features"`);
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"negotiation":true,"delivery":true,"scheduled":true,"multiStop":true,"driverSubscriptions":true,"tips":true,"chat":true,"maskedCalls":true,"driverSelfie":true,"riderSelfie":false,"licenseCheck":true,"moving":true,"freight":true,"cashOnDelivery":true}'`);
        await queryRunner.query(`ALTER TYPE "public"."wallet_transactions_type_enum" RENAME TO "wallet_transactions_type_enum_old"`);
        await queryRunner.query(`CREATE TYPE "public"."wallet_transactions_type_enum" AS ENUM('ride_earning', 'commission', 'fleet_share', 'topup', 'payout', 'bonus', 'tip', 'subscription', 'incentive', 'referral', 'adjustment', 'cod_collected')`);
        await queryRunner.query(`ALTER TABLE "wallet_transactions" ALTER COLUMN "type" TYPE "public"."wallet_transactions_type_enum" USING "type"::"text"::"public"."wallet_transactions_type_enum"`);
        await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum_old"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."wallet_transactions_type_enum_old" AS ENUM('ride_earning', 'commission', 'fleet_share', 'topup', 'payout', 'bonus', 'tip', 'subscription', 'incentive', 'referral', 'adjustment')`);
        await queryRunner.query(`ALTER TABLE "wallet_transactions" ALTER COLUMN "type" TYPE "public"."wallet_transactions_type_enum_old" USING "type"::"text"::"public"."wallet_transactions_type_enum_old"`);
        await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum"`);
        await queryRunner.query(`ALTER TYPE "public"."wallet_transactions_type_enum_old" RENAME TO "wallet_transactions_type_enum"`);
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"chat": true, "tips": true, "moving": true, "freight": true, "delivery": true, "multiStop": true, "scheduled": true, "maskedCalls": true, "negotiation": true, "riderSelfie": false, "driverSelfie": true, "licenseCheck": true, "driverSubscriptions": true}'`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "codCollectedAt"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "codAmount"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "merchantBalance"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "codFeeMin"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "codFeeBps"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_0c6124f7a2e15971d237568fee"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_55d90c6fa4413c2b93432a71a1"`);
        await queryRunner.query(`DROP TABLE "merchant_payouts"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b72f943f0dc7dadec11a3b2128"`);
        await queryRunner.query(`DROP TABLE "merchant_transactions"`);
    }

}
