import { MigrationInterface, QueryRunner } from "typeorm";

export class TrustSafety1796871737543 implements MigrationInterface {
    name = 'TrustSafety1796871737543'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "selfie_checks" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "userId" uuid NOT NULL, "driverId" uuid, "subject" character varying NOT NULL, "file" character varying NOT NULL, "challenge" character varying NOT NULL, "status" character varying NOT NULL, "score" double precision, "provider" character varying NOT NULL, "note" character varying, "reviewedBy" uuid, "reviewedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_c2a62ad49092c19465e519a2a58" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_1c3ceeacc08b47f7d327d75991" ON "selfie_checks" ("userId") `);
        await queryRunner.query(`CREATE INDEX "IDX_1a8becd3a9b35e34a994133dba" ON "selfie_checks" ("tenantId", "status", "createdAt") `);
        await queryRunner.query(`CREATE TABLE "call_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "rideId" uuid NOT NULL, "callerUserId" uuid NOT NULL, "callerRole" character varying NOT NULL, "target" character varying NOT NULL, "provider" character varying NOT NULL, "providerRef" character varying, "status" character varying NOT NULL DEFAULT 'initiated', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_aa08476bcc13bfdf394261761e9" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_4761f9a6517d95273ede4151e7" ON "call_logs" ("rideId") `);
        await queryRunner.query(`CREATE TABLE "disputes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "tenantId" uuid NOT NULL, "userId" uuid NOT NULL, "role" character varying NOT NULL, "rideId" uuid, "walletTransactionId" uuid, "category" character varying NOT NULL, "message" text NOT NULL, "status" character varying NOT NULL DEFAULT 'open', "refundAmount" integer NOT NULL DEFAULT '0', "resolution" text, "resolvedBy" uuid, "resolvedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_3c97580d01c1a4b0b345c42a107" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_f49c7610167b5a0754f72ab5e3" ON "disputes" ("userId") `);
        await queryRunner.query(`CREATE INDEX "IDX_395720394b2b78fafdb879bd6b" ON "disputes" ("tenantId", "status", "createdAt") `);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "legalName" character varying`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "operatorLicenseRef" character varying`);
        await queryRunner.query(`ALTER TABLE "tenants" ADD "selfieValidityHours" integer NOT NULL DEFAULT '12'`);
        await queryRunner.query(`ALTER TABLE "users" ADD "selfieVerifiedAt" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseExpiry" date`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseCategory" character varying`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "insuranceExpiry" date`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseVerification" character varying NOT NULL DEFAULT 'unverified'`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseVerifiedAt" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseVerifiedRef" character varying`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "licenseVerifiedBy" uuid`);
        await queryRunner.query(`ALTER TABLE "drivers" ADD "selfieCheckedAt" TIMESTAMP WITH TIME ZONE`);
        // marques existantes : nouvelles options ajoutées avec leur valeur par défaut, sans écraser les choix déjà faits
        await queryRunner.query(`UPDATE "tenants" SET "features" = '{"maskedCalls":true,"driverSelfie":true,"riderSelfie":false,"licenseCheck":true}'::jsonb || "features"`);
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"negotiation":true,"delivery":true,"scheduled":true,"multiStop":true,"driverSubscriptions":true,"tips":true,"chat":true,"maskedCalls":true,"driverSelfie":true,"riderSelfie":false,"licenseCheck":true}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"chat": true, "tips": true, "delivery": true, "multiStop": true, "scheduled": true, "negotiation": true, "driverSubscriptions": true}'`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "selfieCheckedAt"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseVerifiedBy"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseVerifiedRef"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseVerifiedAt"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseVerification"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "insuranceExpiry"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseCategory"`);
        await queryRunner.query(`ALTER TABLE "drivers" DROP COLUMN "licenseExpiry"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "selfieVerifiedAt"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "selfieValidityHours"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "operatorLicenseRef"`);
        await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN "legalName"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_395720394b2b78fafdb879bd6b"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_f49c7610167b5a0754f72ab5e3"`);
        await queryRunner.query(`DROP TABLE "disputes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_4761f9a6517d95273ede4151e7"`);
        await queryRunner.query(`DROP TABLE "call_logs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1a8becd3a9b35e34a994133dba"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1c3ceeacc08b47f7d327d75991"`);
        await queryRunner.query(`DROP TABLE "selfie_checks"`);
    }

}
