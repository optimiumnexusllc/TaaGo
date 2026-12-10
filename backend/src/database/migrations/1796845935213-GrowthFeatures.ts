import { MigrationInterface, QueryRunner } from "typeorm";

export class GrowthFeatures1796845935213 implements MigrationInterface {
    name = 'GrowthFeatures1796845935213'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "ride_bids" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "rideId" uuid NOT NULL, "driverId" uuid NOT NULL, "amount" integer NOT NULL, "distanceToPickupM" integer NOT NULL DEFAULT '0', "status" character varying NOT NULL DEFAULT 'pending', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_36e99f977aea71b41b48cb7afd0" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_7bd7d1f7b651f548d3cfeba8e5" ON "ride_bids" ("rideId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_31014482df8bae0486bdc6e5fd" ON "ride_bids" ("rideId", "driverId") `);
        await queryRunner.query(`CREATE TABLE "ride_messages" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "rideId" uuid NOT NULL, "senderId" uuid NOT NULL, "senderRole" character varying NOT NULL, "text" character varying(500) NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_dce168fa95676ac8d450db4ab53" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_757b8e8872a22bc245e475173e" ON "ride_messages" ("rideId") `);
        await queryRunner.query(`CREATE TABLE "saved_places" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "kind" character varying NOT NULL DEFAULT 'other', "label" character varying NOT NULL, "address" character varying NOT NULL DEFAULT '', "lat" double precision NOT NULL, "lng" double precision NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_2fe824e346daa89e58c9b09b0a3" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_a1e112b4bac732b399021dc60e" ON "saved_places" ("userId") `);
        await queryRunner.query(`CREATE TABLE "subscription_plans" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "name" character varying NOT NULL, "durationHours" integer NOT NULL, "price" integer NOT NULL, "sortOrder" integer NOT NULL DEFAULT '0', "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_9ab8fe6918451ab3d0a4fb6bb0c" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_6a4ed888b0ea18e598658a7779" ON "subscription_plans" ("tenantId") `);
        await queryRunner.query(`CREATE TABLE "incentive_programs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "cityId" uuid, "name" character varying NOT NULL, "description" character varying, "ridesTarget" integer NOT NULL, "bonus" integer NOT NULL, "startsAt" TIMESTAMP WITH TIME ZONE NOT NULL, "endsAt" TIMESTAMP WITH TIME ZONE NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_7e497284b3881dbd1dc25598f39" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_b5e2923c9a90bcc23468bc8fb6" ON "incentive_programs" ("tenantId") `);
        await queryRunner.query(`CREATE TABLE "incentive_payouts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "programId" uuid NOT NULL, "driverId" uuid NOT NULL, "amount" integer NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_8c1bb2b3cfe989f64e5e94a08ea" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_7ab1967d88877b0069694929ee" ON "incentive_payouts" ("programId", "driverId") `);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "features" jsonb NOT NULL DEFAULT '{"negotiation":true,"delivery":true,"scheduled":true,"multiStop":true,"driverSubscriptions":true,"tips":true,"chat":true}'`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "negotiationMinPct" integer NOT NULL DEFAULT '70'`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "referralRewardPassenger" integer NOT NULL DEFAULT '500'`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "referralRewardDriver" integer NOT NULL DEFAULT '5000'`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "referralDriverRides" integer NOT NULL DEFAULT '20'`);
        await queryRunner.query(`ALTER TABLE "users" ADD "referralCode" character varying`);
        await queryRunner.query(`ALTER TABLE "users" ADD "referredById" uuid`);
        await queryRunner.query(`ALTER TABLE "users" ADD "referralRewarded" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "users" ADD "creditBalance" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "subscriptionUntil" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "serviceType" character varying NOT NULL DEFAULT 'ride'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "pricingMode" character varying NOT NULL DEFAULT 'fixed'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "offeredFare" integer`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "recommendedFare" integer`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "stops" jsonb NOT NULL DEFAULT '[]'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "scheduledAt" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "riderName" character varying`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "riderPhone" character varying`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "recipientName" character varying`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "recipientPhone" character varying`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "packageDescription" character varying`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "deliveryCode" character varying(4)`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "tip" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "creditUsed" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "sos_alerts" ADD "type" character varying NOT NULL DEFAULT 'sos'`);
        await queryRunner.query(`DROP INDEX "public"."IDX_acd3c11839399dc81e37df7092"`);
        await queryRunner.query(`ALTER TYPE "public"."rides_status_enum" RENAME TO "rides_status_enum_old"`);
        await queryRunner.query(`CREATE TYPE "public"."rides_status_enum" AS ENUM('scheduled', 'searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled_by_passenger', 'cancelled_by_driver', 'cancelled_by_admin', 'no_driver')`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" DROP DEFAULT`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" TYPE "public"."rides_status_enum" USING "status"::"text"::"public"."rides_status_enum"`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" SET DEFAULT 'searching'`);
        await queryRunner.query(`DROP TYPE "public"."rides_status_enum_old"`);
        await queryRunner.query(`ALTER TYPE "public"."wallet_transactions_type_enum" RENAME TO "wallet_transactions_type_enum_old"`);
        await queryRunner.query(`CREATE TYPE "public"."wallet_transactions_type_enum" AS ENUM('ride_earning', 'commission', 'fleet_share', 'topup', 'payout', 'bonus', 'tip', 'subscription', 'incentive', 'referral', 'adjustment')`);
        await queryRunner.query(`ALTER TABLE "wallet_transactions" ALTER COLUMN "type" TYPE "public"."wallet_transactions_type_enum" USING "type"::"text"::"public"."wallet_transactions_type_enum"`);
        await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum_old"`);
        await queryRunner.query(`CREATE INDEX "IDX_b7f8278f4e89249bb75c9a1589" ON "users" ("referralCode") `);
        await queryRunner.query(`CREATE INDEX "IDX_c3cb22e489d262957af84080d7" ON "rides" ("scheduledAt") `);
        await queryRunner.query(`CREATE INDEX "IDX_acd3c11839399dc81e37df7092" ON "rides" ("tenantId", "status") `);
        await queryRunner.query(`ALTER TABLE "ride_bids" ADD CONSTRAINT "FK_202cb78f580d5874277765dccc9" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ride_bids" DROP CONSTRAINT "FK_202cb78f580d5874277765dccc9"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_acd3c11839399dc81e37df7092"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_c3cb22e489d262957af84080d7"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b7f8278f4e89249bb75c9a1589"`);
        await queryRunner.query(`CREATE TYPE "public"."wallet_transactions_type_enum_old" AS ENUM('ride_earning', 'commission', 'fleet_share', 'topup', 'payout', 'bonus', 'adjustment')`);
        await queryRunner.query(`ALTER TABLE "wallet_transactions" ALTER COLUMN "type" TYPE "public"."wallet_transactions_type_enum_old" USING "type"::"text"::"public"."wallet_transactions_type_enum_old"`);
        await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum"`);
        await queryRunner.query(`ALTER TYPE "public"."wallet_transactions_type_enum_old" RENAME TO "wallet_transactions_type_enum"`);
        await queryRunner.query(`CREATE TYPE "public"."rides_status_enum_old" AS ENUM('searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled_by_passenger', 'cancelled_by_driver', 'cancelled_by_admin', 'no_driver')`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" DROP DEFAULT`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" TYPE "public"."rides_status_enum_old" USING "status"::"text"::"public"."rides_status_enum_old"`);
        await queryRunner.query(`ALTER TABLE "rides" ALTER COLUMN "status" SET DEFAULT 'searching'`);
        await queryRunner.query(`DROP TYPE "public"."rides_status_enum"`);
        await queryRunner.query(`ALTER TYPE "public"."rides_status_enum_old" RENAME TO "rides_status_enum"`);
        await queryRunner.query(`CREATE INDEX "IDX_acd3c11839399dc81e37df7092" ON "rides" ("tenantId", "status") `);
        await queryRunner.query(`ALTER TABLE "sos_alerts" DROP COLUMN "type"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "creditUsed"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "tip"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "deliveryCode"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "packageDescription"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "recipientPhone"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "recipientName"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "riderPhone"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "riderName"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "scheduledAt"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "stops"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "recommendedFare"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "offeredFare"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "pricingMode"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "serviceType"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "subscriptionUntil"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditBalance"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "referralRewarded"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "referredById"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "referralCode"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "referralDriverRides"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "referralRewardDriver"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "referralRewardPassenger"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "negotiationMinPct"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "features"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_7ab1967d88877b0069694929ee"`);
        await queryRunner.query(`DROP TABLE "incentive_payouts"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b5e2923c9a90bcc23468bc8fb6"`);
        await queryRunner.query(`DROP TABLE "incentive_programs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6a4ed888b0ea18e598658a7779"`);
        await queryRunner.query(`DROP TABLE "subscription_plans"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_a1e112b4bac732b399021dc60e"`);
        await queryRunner.query(`DROP TABLE "saved_places"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_757b8e8872a22bc245e475173e"`);
        await queryRunner.query(`DROP TABLE "ride_messages"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_31014482df8bae0486bdc6e5fd"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_7bd7d1f7b651f548d3cfeba8e5"`);
        await queryRunner.query(`DROP TABLE "ride_bids"`);
    }

}
