import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Restauration et vitrine des commerces : fiches des restaurants et boutiques, menus avec options,
 * commandes acceptées par le commerce puis livrées. Ajouts seulement : compatible avec la version précédente.
 */
export class ShopsAndFood1798100000000 implements MigrationInterface {
  name = 'ShopsAndFood1798100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "shops" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "cityId" uuid,
      "ownerUserId" uuid NOT NULL,
      "kind" character varying(16) NOT NULL,
      "name" character varying(120) NOT NULL,
      "description" character varying(600),
      "category" character varying(60) NOT NULL DEFAULT 'autre',
      "imageUrl" character varying(300),
      "lat" double precision NOT NULL,
      "lng" double precision NOT NULL,
      "address" character varying(200),
      "landmark" character varying(300),
      "openingHours" jsonb NOT NULL DEFAULT '{}',
      "pausedUntil" TIMESTAMP WITH TIME ZONE,
      "prepMinutes" integer NOT NULL DEFAULT 20,
      "minOrder" integer NOT NULL DEFAULT 0,
      "status" character varying(20) NOT NULL DEFAULT 'draft',
      "sortOrder" integer NOT NULL DEFAULT 0,
      "ordersCount" integer NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_shops" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_shops_kind" CHECK ("kind" IN ('restaurant', 'boutique')),
      CONSTRAINT "CHK_shops_amounts" CHECK ("prepMinutes" >= 0 AND "minOrder" >= 0))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shops_tenant" ON "shops" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shops_owner" ON "shops" ("ownerUserId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shops_status" ON "shops" ("status")`);

    await q.query(`CREATE TABLE IF NOT EXISTS "shop_products" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "shopId" uuid NOT NULL,
      "section" character varying(60) NOT NULL DEFAULT 'Menu',
      "name" character varying(120) NOT NULL,
      "description" character varying(600),
      "price" integer NOT NULL,
      "imageUrl" character varying(300),
      "options" jsonb NOT NULL DEFAULT '[]',
      "available" boolean NOT NULL DEFAULT true,
      "stock" integer,
      "sortOrder" integer NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_shop_products" PRIMARY KEY ("id"),
      CONSTRAINT "FK_shop_products_shop" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE,
      CONSTRAINT "CHK_shop_products_amounts" CHECK ("price" > 0 AND ("stock" IS NULL OR "stock" >= 0)))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_products_tenant" ON "shop_products" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_products_shop" ON "shop_products" ("shopId")`);

    await q.query(`CREATE TABLE IF NOT EXISTS "shop_orders" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "shopId" uuid NOT NULL,
      "customerId" uuid NOT NULL,
      "number" character varying(16) NOT NULL,
      "items" jsonb NOT NULL,
      "goodsAmount" integer NOT NULL,
      "deliveryEstimate" integer NOT NULL DEFAULT 0,
      "paymentMethod" character varying(32) NOT NULL,
      "dropoffLat" double precision NOT NULL,
      "dropoffLng" double precision NOT NULL,
      "dropoffAddress" character varying(200),
      "dropoffLandmark" character varying(300),
      "note" character varying(300),
      "status" character varying(20) NOT NULL DEFAULT 'placed',
      "prepMinutes" integer,
      "acceptedAt" TIMESTAMP WITH TIME ZONE,
      "dispatchAt" TIMESTAMP WITH TIME ZONE,
      "dispatchAttempts" integer NOT NULL DEFAULT 0,
      "rideId" uuid,
      "reason" character varying(200),
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_shop_orders" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_shop_orders_ride" UNIQUE ("rideId"),
      CONSTRAINT "CHK_shop_orders_amount" CHECK ("goodsAmount" > 0))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_orders_tenant" ON "shop_orders" ("tenantId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_orders_shop" ON "shop_orders" ("shopId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_orders_customer" ON "shop_orders" ("customerId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_orders_status" ON "shop_orders" ("status")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_shop_orders_dispatch" ON "shop_orders" ("dispatchAt")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "shop_orders"`);
    await q.query(`DROP TABLE IF EXISTS "shop_products"`);
    await q.query(`DROP TABLE IF EXISTS "shops"`);
  }
}
