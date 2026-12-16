/**
 * Restaurants et boutiques de DÉMONSTRATION (jamais en production), lancés par `npm run seed:demo` :
 * commerces fictifs avec menus, options et horaires (seed-shops-demo.json), pour les présentations et les captures.
 * Idempotent : un commerce déjà présent (même nom) n'est pas recréé ; `--clear` les retire.
 */
import { DataSource } from 'typeorm';
import { OpeningHours, OptionGroup, Shop, ShopKind, ShopProduct, Tenant, User, UserRole } from './entities';
import demo from './seed-shops-demo.json';

interface DemoProduct {
  readonly section: string;
  readonly name: string;
  readonly price: number;
  readonly description?: string;
  /** Clés de `optionGroups` */
  readonly options?: readonly string[];
  readonly stock?: number;
}

interface DemoShop {
  readonly kind: string;
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly lat: number;
  readonly lng: number;
  readonly address: string;
  readonly landmark: string;
  readonly prepMinutes: number;
  readonly hours: Record<string, string[][]>;
  readonly ownerPhone: string;
  readonly products: readonly DemoProduct[];
}

/** Marque des commerces de démonstration (pour les retrouver et les retirer) */
const DEMO_SUFFIX = ' (démo)';
const GROUPS = demo.optionGroups as Record<string, OptionGroup>;
const SHOPS = demo.shops as Record<string, readonly DemoShop[]>;

/** Commerces de démonstration de la marque, actifs, avec leur menu ; renvoie le nombre créé (ou retiré) */
export async function seedShopsDemo(ds: DataSource, tenant: Tenant, clear = false): Promise<number> {
  const shops = ds.getRepository(Shop);
  if (clear) {
    const res = await shops.createQueryBuilder().delete().where('"tenantId" = :t AND name LIKE :n', { t: tenant.id, n: `%${DEMO_SUFFIX}` }).execute();
    return res.affected ?? 0;
  }
  const users = ds.getRepository(User);
  const list = SHOPS[tenant.countryCode] ?? [];
  return list.reduce<Promise<number>>(async (prev, s) => {
    const count = await prev;
    const name = `${s.name}${DEMO_SUFFIX}`;
    if (await shops.exist({ where: { tenantId: tenant.id, name } })) return count;
    const phone = `${tenant.phonePrefix}${s.ownerPhone}`;
    const owner = (await users.findOneBy({ tenantId: tenant.id, phone })) ?? (await users.save(users.create({ tenantId: tenant.id, phone, role: UserRole.PASSENGER, firstName: s.name })));
    const shop = await shops.save(shops.create({
      tenantId: tenant.id, ownerUserId: owner.id, kind: s.kind as ShopKind, name, category: s.category, description: s.description, lat: s.lat, lng: s.lng,
      address: s.address, landmark: s.landmark, prepMinutes: s.prepMinutes, openingHours: s.hours as unknown as OpeningHours, status: 'active',
    }));
    await ds.getRepository(ShopProduct).save(s.products.map((p, i) => ({
      tenantId: tenant.id, shopId: shop.id, section: p.section, name: p.name, price: p.price, description: p.description ?? null,
      options: (p.options ?? []).map((k) => GROUPS[k]), stock: p.stock ?? null, sortOrder: i,
    })));
    return count + 1;
  }, Promise.resolve(0));
}
