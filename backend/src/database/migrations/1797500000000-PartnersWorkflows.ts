import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Candidatures des partenaires (point relais, vendeur, parc, ligne, scolaire, transporteur, commerçant)
 * et webhooks sortants signés vers le système d'un partenaire.
 */
export class PartnersWorkflows1797500000000 implements MigrationInterface {
  name = 'PartnersWorkflows1797500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "partner_applications" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "userId" uuid NOT NULL,
      "kind" character varying(32) NOT NULL,
      "businessName" character varying(120) NOT NULL,
      "contactName" character varying(120),
      "cityId" uuid,
      "address" character varying(200),
      "lat" double precision,
      "lng" double precision,
      "details" jsonb NOT NULL DEFAULT '{}',
      "status" character varying(16) NOT NULL DEFAULT 'pending',
      "reviewNote" character varying(300),
      "reviewedBy" uuid,
      "reviewedAt" TIMESTAMP WITH TIME ZONE,
      "resourceType" character varying(40),
      "resourceId" uuid,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_partner_applications" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_applications_tenant" ON "partner_applications" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_applications_user" ON "partner_applications" ("userId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_applications_status" ON "partner_applications" ("status")`);

    await q.query(`CREATE TABLE IF NOT EXISTS "partner_webhooks" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "userId" uuid NOT NULL,
      "url" character varying(300) NOT NULL,
      "secretSealed" text NOT NULL,
      "events" text array NOT NULL,
      "active" boolean NOT NULL DEFAULT true,
      "consecutiveFailures" integer NOT NULL DEFAULT 0,
      "lastDeliveryAt" TIMESTAMP WITH TIME ZONE,
      "lastResult" character varying(120),
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_partner_webhooks" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_webhooks_tenant" ON "partner_webhooks" ("tenantId")`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_partner_webhooks_user" ON "partner_webhooks" ("userId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "partner_webhooks"`);
    await q.query(`DROP TABLE IF EXISTS "partner_applications"`);
  }
}
