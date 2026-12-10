import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1796844715389 implements MigrationInterface {
    name = "InitialSchema1796844715389"

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "tenants" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "slug" character varying NOT NULL, "name" character varying NOT NULL, "countryCode" character varying(2) NOT NULL, "currency" character varying(3) NOT NULL, "currencyDecimals" integer NOT NULL DEFAULT '0', "defaultLocale" character varying NOT NULL DEFAULT 'fr', "locales" text array NOT NULL DEFAULT '{fr}', "timezone" character varying NOT NULL DEFAULT 'Africa/Bamako', "phonePrefix" character varying NOT NULL DEFAULT '+223', "branding" jsonb NOT NULL, "paymentProviders" jsonb NOT NULL DEFAULT '[]', "commissionBps" integer NOT NULL DEFAULT '1500', "driverMinBalance" integer NOT NULL DEFAULT '-5000', "supportPhone" character varying, "supportWhatsapp" character varying, "supportEmail" character varying, "active" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_53be67a04681c66b87ee27c9321" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_2310ecc5cb8be427097154b18f" ON "tenants" ("slug") `);
        await queryRunner.query(`CREATE TABLE "cities" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "name" character varying NOT NULL, "centerLat" double precision NOT NULL, "centerLng" double precision NOT NULL, "radiusKm" double precision NOT NULL DEFAULT '30', "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_4762ffb6e5d198cfec5606bc11e" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_44dfee119b7062a886585ec92d" ON "cities" ("tenantId") `);
        await queryRunner.query(`CREATE TABLE "vehicle_classes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "cityId" uuid NOT NULL, "code" character varying NOT NULL, "name" character varying NOT NULL, "description" character varying, "iconUrl" character varying, "seats" integer NOT NULL DEFAULT '4', "baseFare" integer NOT NULL, "perKm" integer NOT NULL, "perMinute" integer NOT NULL, "minimumFare" integer NOT NULL, "bookingFee" integer NOT NULL DEFAULT '0', "cancellationFee" integer NOT NULL DEFAULT '0', "roundTo" integer NOT NULL DEFAULT '50', "sortOrder" integer NOT NULL DEFAULT '0', "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_680f665729da54e963a2c3497e2" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_48f0b9e70b7b759bd95c6e0c11" ON "vehicle_classes" ("tenantId", "cityId", "code") `);
        await queryRunner.query(`CREATE TABLE "surge_rules" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "cityId" uuid NOT NULL, "vehicleClassCode" character varying, "label" character varying NOT NULL, "multiplier" double precision NOT NULL, "daysOfWeek" integer array NOT NULL DEFAULT '{}', "startTime" character varying, "endTime" character varying, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_9e78655cc79f5e24c0ce081a56a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_491de2390fe4b769fb2f20cea2" ON "surge_rules" ("tenantId") `);
        await queryRunner.query(`CREATE TYPE "public"."users_role_enum" AS ENUM('passenger', 'driver', 'fleet_manager', 'admin', 'support', 'superadmin')`);
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid, "phone" character varying, "email" character varying, "passwordHash" character varying, "firstName" character varying NOT NULL DEFAULT '', "lastName" character varying NOT NULL DEFAULT '', "role" "public"."users_role_enum" NOT NULL DEFAULT 'passenger', "locale" character varying NOT NULL DEFAULT 'fr', "rating" double precision NOT NULL DEFAULT '5', "ratingCount" integer NOT NULL DEFAULT '0', "avatarUrl" character varying, "pushToken" character varying, "emergencyContactPhone" character varying, "blocked" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_1c69564085d6d2b4a6c08e196d" ON "users" ("tenantId", "phone") `);
        await queryRunner.query(`CREATE TABLE "otp_codes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "phone" character varying NOT NULL, "tenantId" uuid NOT NULL, "codeHash" character varying NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "used" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_9d0487965ac1837d57fec4d6a26" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_da14d5fd28d202557193fb3fdf" ON "otp_codes" ("phone") `);
        await queryRunner.query(`CREATE TABLE "fleets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "name" character varying NOT NULL, "managerUserId" uuid, "phone" character varying, "shareBps" integer NOT NULL DEFAULT '0', "walletBalance" integer NOT NULL DEFAULT '0', "active" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_18a71e919faac62c1da6b5f8754" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_c84c2114a4da3237abeaa4bc68" ON "fleets" ("tenantId") `);
        await queryRunner.query(`CREATE TYPE "public"."drivers_status_enum" AS ENUM('pending', 'approved', 'rejected', 'suspended')`);
        await queryRunner.query(`CREATE TYPE "public"."drivers_payoutmethod_enum" AS ENUM('cash', 'orange_money', 'moov_money', 'wave', 'mtn_momo', 'airtel_money', 'mpesa', 'card', 'wallet')`);
        await queryRunner.query(`CREATE TABLE "drivers" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "tenantId" uuid NOT NULL, "cityId" uuid, "fleetId" uuid, "status" "public"."drivers_status_enum" NOT NULL DEFAULT 'pending', "online" boolean NOT NULL DEFAULT false, "vehicleClassCodes" text array NOT NULL DEFAULT '{}', "licenseNumber" character varying, "vehicleMake" character varying, "vehicleModel" character varying, "vehicleColor" character varying, "vehiclePlate" character varying, "vehicleYear" integer, "documents" jsonb NOT NULL DEFAULT '[]', "walletBalance" integer NOT NULL DEFAULT '0', "payoutPhone" character varying, "payoutMethod" "public"."drivers_payoutmethod_enum", "lastLat" double precision, "lastLng" double precision, "lastSeenAt" TIMESTAMP WITH TIME ZONE, "completedRides" integer NOT NULL DEFAULT '0', "offersReceived" integer NOT NULL DEFAULT '0', "offersAccepted" integer NOT NULL DEFAULT '0', "rejectionReason" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "REL_57d866371f392f459cd9ee46f6" UNIQUE ("userId"), CONSTRAINT "PK_92ab3fb69e566d3eb0cae896047" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_57d866371f392f459cd9ee46f6" ON "drivers" ("userId") `);
        await queryRunner.query(`CREATE INDEX "IDX_2bd42825c6937732c84f0ecc3d" ON "drivers" ("tenantId") `);
        await queryRunner.query(`CREATE TYPE "public"."rides_status_enum" AS ENUM('searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled_by_passenger', 'cancelled_by_driver', 'cancelled_by_admin', 'no_driver')`);
        await queryRunner.query(`CREATE TYPE "public"."rides_paymentmethod_enum" AS ENUM('cash', 'orange_money', 'moov_money', 'wave', 'mtn_momo', 'airtel_money', 'mpesa', 'card', 'wallet')`);
        await queryRunner.query(`CREATE TYPE "public"."rides_paymentstatus_enum" AS ENUM('pending', 'processing', 'succeeded', 'failed', 'cancelled', 'refunded')`);
        await queryRunner.query(`CREATE TABLE "rides" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "cityId" uuid NOT NULL, "passengerId" uuid NOT NULL, "driverId" uuid, "vehicleClassCode" character varying NOT NULL, "status" "public"."rides_status_enum" NOT NULL DEFAULT 'searching', "pickupLat" double precision NOT NULL, "pickupLng" double precision NOT NULL, "pickupAddress" character varying NOT NULL DEFAULT '', "dropoffLat" double precision NOT NULL, "dropoffLng" double precision NOT NULL, "dropoffAddress" character varying NOT NULL DEFAULT '', "passengerNote" character varying, "estimatedDistanceM" integer NOT NULL, "estimatedDurationS" integer NOT NULL, "estimatedFare" integer NOT NULL, "finalFare" integer, "actualDistanceM" integer, "surgeMultiplier" double precision NOT NULL DEFAULT '1', "promoCode" character varying, "discount" integer NOT NULL DEFAULT '0', "commission" integer, "fleetShare" integer, "driverEarning" integer, "currency" character varying(3) NOT NULL, "paymentMethod" "public"."rides_paymentmethod_enum" NOT NULL DEFAULT 'cash', "paymentStatus" "public"."rides_paymentstatus_enum" NOT NULL DEFAULT 'pending', "startPin" character varying(4) NOT NULL, "shareToken" character varying NOT NULL, "passengerRating" integer, "passengerComment" character varying, "driverRating" integer, "cancelReason" character varying, "cancellationFeeCharged" integer NOT NULL DEFAULT '0', "acceptedAt" TIMESTAMP WITH TIME ZONE, "arrivedAt" TIMESTAMP WITH TIME ZONE, "startedAt" TIMESTAMP WITH TIME ZONE, "completedAt" TIMESTAMP WITH TIME ZONE, "cancelledAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_ca6f62fc1e999b139c7f28f07fd" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_5c09831e5c5a6e3f834ceffd07" ON "rides" ("tenantId") `);
        await queryRunner.query(`CREATE INDEX "IDX_6bf2d633c1f19708b7998b9e6d" ON "rides" ("passengerId") `);
        await queryRunner.query(`CREATE INDEX "IDX_0adda088d567495e71d21b6c69" ON "rides" ("driverId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_49627df8943e627218a15a647d" ON "rides" ("shareToken") `);
        await queryRunner.query(`CREATE INDEX "IDX_acd3c11839399dc81e37df7092" ON "rides" ("tenantId", "status") `);
        await queryRunner.query(`CREATE TYPE "public"."payments_method_enum" AS ENUM('cash', 'orange_money', 'moov_money', 'wave', 'mtn_momo', 'airtel_money', 'mpesa', 'card', 'wallet')`);
        await queryRunner.query(`CREATE TYPE "public"."payments_status_enum" AS ENUM('pending', 'processing', 'succeeded', 'failed', 'cancelled', 'refunded')`);
        await queryRunner.query(`CREATE TABLE "payments" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "rideId" uuid, "userId" uuid NOT NULL, "purpose" character varying NOT NULL DEFAULT 'ride', "method" "public"."payments_method_enum" NOT NULL, "provider" character varying NOT NULL, "amount" integer NOT NULL, "currency" character varying(3) NOT NULL, "status" "public"."payments_status_enum" NOT NULL DEFAULT 'pending', "reference" character varying NOT NULL, "providerRef" character varying, "checkoutUrl" character varying, "payerPhone" character varying, "failureReason" character varying, "raw" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_98a04cdcbac4f6a2c55c7d1935" ON "payments" ("tenantId") `);
        await queryRunner.query(`CREATE INDEX "IDX_e979c43b9a5f2bcfb69ee795a6" ON "payments" ("rideId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_866ddee0e17d9385b4e3b86851" ON "payments" ("reference") `);
        await queryRunner.query(`CREATE TYPE "public"."wallet_transactions_type_enum" AS ENUM('ride_earning', 'commission', 'fleet_share', 'topup', 'payout', 'bonus', 'adjustment')`);
        await queryRunner.query(`CREATE TABLE "wallet_transactions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "driverId" uuid, "fleetId" uuid, "type" "public"."wallet_transactions_type_enum" NOT NULL, "amount" integer NOT NULL, "balanceAfter" integer NOT NULL, "rideId" uuid, "paymentId" uuid, "note" character varying, "createdBy" uuid, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_5120f131bde2cda940ec1a621db" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_ddd42848b6c3297f404062f158" ON "wallet_transactions" ("tenantId") `);
        await queryRunner.query(`CREATE INDEX "IDX_ca1f5da18d92655666b87c9fcb" ON "wallet_transactions" ("driverId") `);
        await queryRunner.query(`CREATE TABLE "promo_codes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "code" character varying NOT NULL, "percentOff" integer NOT NULL DEFAULT '0', "amountOff" integer NOT NULL DEFAULT '0', "maxDiscount" integer, "maxUses" integer, "maxUsesPerUser" integer NOT NULL DEFAULT '1', "usedCount" integer NOT NULL DEFAULT '0', "validUntil" TIMESTAMP WITH TIME ZONE, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_c7b4f01710fda5afa056a2b4a35" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_4e963fd30909643ff3b8153ec0" ON "promo_codes" ("tenantId", "code") `);
        await queryRunner.query(`CREATE TABLE "sos_alerts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "rideId" uuid NOT NULL, "userId" uuid NOT NULL, "lat" double precision, "lng" double precision, "resolved" boolean NOT NULL DEFAULT false, "resolutionNote" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_5c6f2f5f40ab2224315e007b9c4" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_842e78996e06ec70538a870014" ON "sos_alerts" ("tenantId") `);
        await queryRunner.query(`CREATE TABLE "audit_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid, "actorId" uuid NOT NULL, "action" character varying NOT NULL, "entity" character varying, "entityId" character varying, "data" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_889633a4291bcb0bf4680fff23" ON "audit_logs" ("tenantId") `);
        await queryRunner.query(`ALTER TABLE "cities" ADD CONSTRAINT "FK_44dfee119b7062a886585ec92de" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD CONSTRAINT "FK_940645077ab1cddfde1efcb9ece" FOREIGN KEY ("cityId") REFERENCES "cities"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD CONSTRAINT "FK_57d866371f392f459cd9ee46f6a" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD CONSTRAINT "FK_720d669777408ef0fbce9b647ff" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "rides" ADD CONSTRAINT "FK_6bf2d633c1f19708b7998b9e6da" FOREIGN KEY ("passengerId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "rides" ADD CONSTRAINT "FK_0adda088d567495e71d21b6c691" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "rides" DROP CONSTRAINT "FK_0adda088d567495e71d21b6c691"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP CONSTRAINT "FK_6bf2d633c1f19708b7998b9e6da"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP CONSTRAINT "FK_720d669777408ef0fbce9b647ff"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP CONSTRAINT "FK_57d866371f392f459cd9ee46f6a"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP CONSTRAINT "FK_940645077ab1cddfde1efcb9ece"`);
        await queryRunner.query(`ALTER TABLE "cities" DROP CONSTRAINT "FK_44dfee119b7062a886585ec92de"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_889633a4291bcb0bf4680fff23"`);
        await queryRunner.query(`DROP TABLE "audit_logs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_842e78996e06ec70538a870014"`);
        await queryRunner.query(`DROP TABLE "sos_alerts"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_4e963fd30909643ff3b8153ec0"`);
        await queryRunner.query(`DROP TABLE "promo_codes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ca1f5da18d92655666b87c9fcb"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ddd42848b6c3297f404062f158"`);
        await queryRunner.query(`DROP TABLE "wallet_transactions"`);
        await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_866ddee0e17d9385b4e3b86851"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_e979c43b9a5f2bcfb69ee795a6"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_98a04cdcbac4f6a2c55c7d1935"`);
        await queryRunner.query(`DROP TABLE "payments"`);
        await queryRunner.query(`DROP TYPE "public"."payments_status_enum"`);
        await queryRunner.query(`DROP TYPE "public"."payments_method_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_acd3c11839399dc81e37df7092"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_49627df8943e627218a15a647d"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_0adda088d567495e71d21b6c69"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6bf2d633c1f19708b7998b9e6d"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_5c09831e5c5a6e3f834ceffd07"`);
        await queryRunner.query(`DROP TABLE "rides"`);
        await queryRunner.query(`DROP TYPE "public"."rides_paymentstatus_enum"`);
        await queryRunner.query(`DROP TYPE "public"."rides_paymentmethod_enum"`);
        await queryRunner.query(`DROP TYPE "public"."rides_status_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_2bd42825c6937732c84f0ecc3d"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_57d866371f392f459cd9ee46f6"`);
        await queryRunner.query(`DROP TABLE "drivers"`);
        await queryRunner.query(`DROP TYPE "public"."drivers_payoutmethod_enum"`);
        await queryRunner.query(`DROP TYPE "public"."drivers_status_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_c84c2114a4da3237abeaa4bc68"`);
        await queryRunner.query(`DROP TABLE "fleets"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_da14d5fd28d202557193fb3fdf"`);
        await queryRunner.query(`DROP TABLE "otp_codes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1c69564085d6d2b4a6c08e196d"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_491de2390fe4b769fb2f20cea2"`);
        await queryRunner.query(`DROP TABLE "surge_rules"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_48f0b9e70b7b759bd95c6e0c11"`);
        await queryRunner.query(`DROP TABLE "vehicle_classes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_44dfee119b7062a886585ec92d"`);
        await queryRunner.query(`DROP TABLE "cities"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_2310ecc5cb8be427097154b18f"`);
        await queryRunner.query(`DROP TABLE "tenants"`);
    }

}
