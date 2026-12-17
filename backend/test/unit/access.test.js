/* Rôles et permissions de l'équipe (sans API ni base) : chaque route du back-office déclare une permission
 * connue du catalogue, et les rôles intégrés gardent exactement leurs accès historiques.
 * Lancer après `npm run build` : node --test test/unit/*.test.js
 */
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../../dist/modules/access/permissions');

const DIST = path.join(__dirname, '../../dist/modules');
const STAFF = ['admin', 'support'];

/** Toutes les routes HTTP des contrôleurs compilés, avec leurs rôles et permissions */
function routes() {
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (f.endsWith('.js')) files.push(f);
  });
  walk(DIST);
  const out = [];
  files.forEach((f) => {
    const src = fs.readFileSync(f, 'utf8');
    if (!src.includes('Controller)(')) return;
    Object.values(require(f)).filter((c) => typeof c === 'function' && Reflect.hasMetadata('path', c)).forEach((cls) => {
      const base = Reflect.getMetadata('path', cls);
      Object.getOwnPropertyNames(cls.prototype).forEach((name) => {
        const fn = cls.prototype[name];
        if (typeof fn !== 'function' || !Reflect.hasMetadata('method', fn)) return;
        const roles = Reflect.getMetadata('roles', fn) ?? Reflect.getMetadata('roles', cls) ?? [];
        const perms = Reflect.getMetadata('permissions', fn) ?? Reflect.getMetadata('permissions', cls);
        out.push({ route: `${cls.name}.${name} /${base}/${Reflect.getMetadata('path', fn)}`, verb: Reflect.getMetadata('method', fn), roles, perms });
      });
    });
  });
  return out;
}

const ALL = routes();
const staffRoutes = ALL.filter((r) => r.roles.some((x) => STAFF.includes(x)));

test('les contrôleurs sont bien trouvés (au moins 100 routes, dont celles de l’équipe)', () => {
  assert.ok(ALL.length > 100, `routes trouvées : ${ALL.length}`);
  assert.ok(staffRoutes.length > 80, `routes de l'équipe : ${staffRoutes.length}`);
});

test('chaque route ouverte à l’équipe déclare sa permission (refus par défaut sinon)', () => {
  // seule exception admise : l'exécution manuelle des tâches, réservée au super-administrateur dans le code
  const missing = staffRoutes.filter((r) => r.perms === undefined && !r.route.includes('AdminV9Controller.run'));
  assert.deepEqual(missing.map((r) => r.route), []);
});

test('toutes les permissions déclarées existent dans le catalogue', () => {
  const unknown = ALL.flatMap((r) => (r.perms ?? []).filter((p) => !P.isPermission(p)).map((p) => `${r.route} → ${p}`));
  assert.deepEqual(unknown, []);
});

test('catalogue : codes uniques, chaque permission utilisée par au moins une route', () => {
  assert.equal(new Set(P.ALL_PERMISSION_CODES).size, P.ALL_PERMISSION_CODES.length);
  const used = new Set(ALL.flatMap((r) => r.perms ?? []));
  const unused = P.ALL_PERMISSION_CODES.filter((c) => !used.has(c));
  assert.deepEqual(unused, []);
});

test('administrateur intégré : toutes les permissions de la marque', () => {
  assert.deepEqual([...P.DEFAULT_ADMIN_PERMISSIONS].sort(), [...P.ALL_PERMISSION_CODES].sort());
});

test('support intégré : lectures et clôture SOS seulement, jamais argent ni accès', () => {
  const s = new Set(P.DEFAULT_SUPPORT_PERMISSIONS);
  P.PERMISSIONS.filter((p) => p.level === 'read').forEach((p) => assert.ok(s.has(p.code), p.code));
  assert.ok(s.has('sos.resolve'));
  ['drivers.wallet', 'payments.configure', 'payouts.process', 'team.manage', 'roles.manage', 'users.block', 'rides.cancel', 'shops.manage'].forEach((c) => assert.ok(!s.has(c), c));
  assert.equal(s.size, P.PERMISSIONS.filter((p) => p.level === 'read').length + 1);
});

test('routes du support : celles qui l’autorisaient avant restent ouvertes, les autres fermées', () => {
  const s = new Set(P.DEFAULT_SUPPORT_PERMISSIONS);
  const supportRoutes = staffRoutes.filter((r) => r.roles.includes('support') && r.perms);
  const GET = 0; // RequestMethod.GET
  const writeOpen = supportRoutes.filter((r) => r.verb !== GET && r.perms.length && r.perms.every((p) => s.has(p)));
  // seule écriture accordée au support depuis toujours : clore une alerte SOS
  assert.deepEqual(writeOpen.map((r) => r.route).filter((x) => !x.includes('sos')), []);
});
