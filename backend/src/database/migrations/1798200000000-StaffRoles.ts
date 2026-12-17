import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rôles et permissions de l'équipe : rôles personnalisés par marque et rôle attribué à chaque membre.
 * Ajouts seulement : compatible avec la version précédente (sans rôle personnalisé, rien ne change).
 */
export class StaffRoles1798200000000 implements MigrationInterface {
  name = 'StaffRoles1798200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "staff_roles" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "tenantId" uuid NOT NULL,
      "name" character varying(60) NOT NULL,
      "description" character varying(300),
      "permissions" jsonb NOT NULL DEFAULT '[]',
      "createdById" uuid,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_staff_roles" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_staff_roles_permissions" CHECK (jsonb_typeof("permissions") = 'array'))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_staff_roles_tenant" ON "staff_roles" ("tenantId")`);
    // un nom de rôle unique par marque, sans tenir compte des majuscules
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_staff_roles_tenant_name" ON "staff_roles" ("tenantId", lower("name"))`);
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "roleId" uuid`);
    // un rôle encore attribué ne peut pas disparaître : son membre deviendrait administrateur complet
    await q.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_users_staff_role') THEN
        ALTER TABLE "users" ADD CONSTRAINT "FK_users_staff_role" FOREIGN KEY ("roleId") REFERENCES "staff_roles"("id") ON DELETE RESTRICT;
      END IF;
    END $$`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_users_role_id" ON "users" ("roleId") WHERE "roleId" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "FK_users_staff_role"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_users_role_id"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "roleId"`);
    await q.query(`DROP TABLE IF EXISTS "staff_roles"`);
  }
}
