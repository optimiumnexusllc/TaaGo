import { MigrationInterface, QueryRunner } from 'typeorm';

/** Connexions de paiement par marque (identifiants chiffrés) ; Sama Money (Mali) et Zamani Cash (Niger) */
export class PaymentConnections1797200000000 implements MigrationInterface {
  name = 'PaymentConnections1797200000000';

  public async up(q: QueryRunner): Promise<void> {
    // Postgres 12+ accepte ADD VALUE dans une transaction (image Docker : Postgres 16)
    for (const t of ['drivers_payoutmethod_enum', 'payments_method_enum', 'rides_paymentmethod_enum']) {
      await q.query(`ALTER TYPE "public"."${t}" ADD VALUE IF NOT EXISTS 'zamani_cash' AFTER 'airtel_money'`);
      await q.query(`ALTER TYPE "public"."${t}" ADD VALUE IF NOT EXISTS 'sama_money' AFTER 'zamani_cash'`);
    }
    await q.query(`CREATE TABLE IF NOT EXISTS "payment_connections" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "provider" character varying(40) NOT NULL,
      "mode" character varying(8) NOT NULL DEFAULT 'test',
      "enabled" boolean NOT NULL DEFAULT true,
      "settings" jsonb NOT NULL DEFAULT '{}',
      "secrets" text NOT NULL DEFAULT '',
      "lastTestAt" TIMESTAMP WITH TIME ZONE,
      "lastTestOk" boolean,
      "lastTestMessage" character varying(300),
      "updatedBy" uuid,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_payment_connections" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_payment_connections_tenant" ON "payment_connections" ("tenantId")`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_payment_connections_tenant_provider" ON "payment_connections" ("tenantId", "provider")`);
    // recherche d'un paiement par la référence du fournisseur (webhooks des agrégateurs)
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_payments_provider_ref" ON "payments" ("provider", "providerRef")`);
    // une référence de transaction déclarée (code marchand) ne sert qu'une fois par marque
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_payments_declared_tx" ON "payments" ("tenantId", (raw->>'declaredTxId')) WHERE provider = 'merchant_code' AND raw ? 'declaredTxId' AND status <> 'failed'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_payments_declared_tx"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_payments_provider_ref"`);
    await q.query(`DROP TABLE IF EXISTS "payment_connections"`);
    // Postgres ne sait pas retirer une valeur d'un type enum
  }
}
