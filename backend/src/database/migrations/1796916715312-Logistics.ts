import { MigrationInterface, QueryRunner } from "typeorm";

export class Logistics1796916715312 implements MigrationInterface {
    name = 'Logistics1796916715312'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "services" text array NOT NULL DEFAULT '{ride,delivery}'`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "capacityKg" integer`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "volumeM3" double precision`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "maxHelpers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "helperFee" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "floorFee" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "insuranceRateBps" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" ADD "licenseCategories" text array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "cargo" jsonb`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "extras" jsonb`);
        await queryRunner.query(`ALTER TABLE "rides" ADD "proofPhotos" jsonb NOT NULL DEFAULT '[]'`);
        // marques existantes : déménagement et fret activés, sans écraser les choix déjà faits
        await queryRunner.query(`UPDATE "tenants" SET "features" = '{"moving":true,"freight":true}'::jsonb || "features"`);
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"negotiation":true,"delivery":true,"scheduled":true,"multiStop":true,"driverSubscriptions":true,"tips":true,"chat":true,"maskedCalls":true,"driverSelfie":true,"riderSelfie":false,"licenseCheck":true,"moving":true,"freight":true}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "tenants" ALTER COLUMN "features" SET DEFAULT '{"chat": true, "tips": true, "delivery": true, "multiStop": true, "scheduled": true, "maskedCalls": true, "negotiation": true, "riderSelfie": false, "driverSelfie": true, "licenseCheck": true, "driverSubscriptions": true}'`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "proofPhotos"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "extras"`);
        await queryRunner.query(`ALTER TABLE "rides" DROP COLUMN "cargo"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "licenseCategories"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "insuranceRateBps"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "floorFee"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "helperFee"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "maxHelpers"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "volumeM3"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "capacityKg"`);
        await queryRunner.query(`ALTER TABLE "vehicle_classes" DROP COLUMN "services"`);
    }

}
