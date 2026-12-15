import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outils d'intégration des partenaires : code d'invitation des parcs, prospects suivis par l'équipe,
 * offres des vendeurs de véhicules et demandes des chauffeurs, opérateur d'une ligne, offre d'un contrat.
 * Ajouts seulement : compatible avec la version précédente.
 */
export class PartnerTools1797900000000 implements MigrationInterface {
  name = 'PartnerTools1797900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fleets" ADD COLUMN IF NOT EXISTS "inviteCode" character varying(12)`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_fleets_tenant_invite" ON "fleets" ("tenantId", "inviteCode") WHERE "inviteCode" IS NOT NULL`);
    await q.query(`ALTER TABLE "lines" ADD COLUMN IF NOT EXISTS "operatorUserId" uuid`);
    await q.query(`ALTER TABLE "lease_contracts" ADD COLUMN IF NOT EXISTS "offerId" uuid`);
    await q.query(`ALTER TABLE "lease_contracts" ADD COLUMN IF NOT EXISTS "dealerUserId" uuid`);
    await q.query(`CREATE TABLE IF NOT EXISTS "prospects" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "kind" character varying(32) NOT NULL,
      "businessName" character varying(120) NOT NULL,
      "contactName" character varying(120),
      "phone" character varying(20) NOT NULL,
      "category" character varying(60),
      "district" character varying(60),
      "status" character varying(16) NOT NULL DEFAULT 'to_contact',
      "notes" character varying(1000),
      "ownerId" uuid,
      "userId" uuid,
      "applicationId" uuid,
      "inviteCount" integer NOT NULL DEFAULT 0,
      "invitedAt" TIMESTAMP WITH TIME ZONE,
      "optOut" boolean NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_prospects" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_prospects_tenant_phone" UNIQUE ("tenantId", "phone"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_prospects_tenant" ON "prospects" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_prospects_status" ON "prospects" ("status")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "vehicle_offers" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "dealerUserId" uuid NOT NULL,
      "dealerName" character varying(120) NOT NULL,
      "label" character varying(120) NOT NULL,
      "vehicleClassCode" character varying(32) NOT NULL,
      "totalPrice" integer NOT NULL,
      "deposit" integer NOT NULL DEFAULT 0,
      "dailyInstallment" integer NOT NULL,
      "stock" integer,
      "description" character varying(300),
      "active" boolean NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_vehicle_offers" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vehicle_offers_tenant" ON "vehicle_offers" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vehicle_offers_dealer" ON "vehicle_offers" ("dealerUserId")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "vehicle_offer_requests" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "offerId" uuid NOT NULL,
      "driverId" uuid NOT NULL,
      "status" character varying(16) NOT NULL DEFAULT 'pending',
      "leaseContractId" uuid,
      "note" character varying(300),
      "decisionNote" character varying(300),
      "totalPrice" integer NOT NULL,
      "deposit" integer NOT NULL,
      "dailyInstallment" integer NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_vehicle_offer_requests" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vor_tenant" ON "vehicle_offer_requests" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vor_offer" ON "vehicle_offer_requests" ("offerId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vor_driver" ON "vehicle_offer_requests" ("driverId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vor_status" ON "vehicle_offer_requests" ("status")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "prospect_opt_outs" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "phone" character varying(20) NOT NULL,
      "source" character varying(16) NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_prospect_opt_outs" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_prospect_opt_outs_tenant_phone" UNIQUE ("tenantId", "phone"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_prospect_opt_outs_tenant" ON "prospect_opt_outs" ("tenantId")`);
    // une seule demande en attente par chauffeur et par offre, même sous des requêtes simultanées
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vor_pending" ON "vehicle_offer_requests" ("offerId", "driverId") WHERE "status" = 'pending'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "vehicle_offer_requests"`);
    await q.query(`DROP TABLE IF EXISTS "vehicle_offers"`);
    await q.query(`DROP TABLE IF EXISTS "prospect_opt_outs"`);
    await q.query(`DROP TABLE IF EXISTS "prospects"`);
    await q.query(`ALTER TABLE "lease_contracts" DROP COLUMN IF EXISTS "dealerUserId"`);
    await q.query(`ALTER TABLE "lease_contracts" DROP COLUMN IF EXISTS "offerId"`);
    await q.query(`ALTER TABLE "lines" DROP COLUMN IF EXISTS "operatorUserId"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_fleets_tenant_invite"`);
    await q.query(`ALTER TABLE "fleets" DROP COLUMN IF EXISTS "inviteCode"`);
  }
}
