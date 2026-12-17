/* Rôles et permissions de l'équipe : rôles personnalisés par marque, permissions appliquées à chaque route,
 * refus par défaut, pas d'escalade de droits, cloisonnement entre marques, changements immédiats,
 * blocage, réinitialisations, journal sans mot de passe, création concurrente.
 * Lancer avec scripts/test-all.sh (API locale, base de test).
 */
const { Client } = require('pg');
const { randomUUID } = require('node:crypto');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
async function call(method, p, body, token) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
/** Statut HTTP d'un appel : 200 pour toute réussite */
const status = async (f) => (await fails(f))?.status ?? 200;
const login = async (email, password) => (await call('POST', '/auth/admin/login', { email, password })).accessToken;

(async () => {
  const sfx = String(Date.now()).slice(-7);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const pw = 'MotDePasseSolide2026!';
  const mail = (who) => `${who}.${sfx}@rbac.test`;
  const superadmin = await login(ADMIN_EMAIL, 'ChangezMoi2026!');
  const tenants = await call('GET', '/admin/tenants', null, superadmin);
  const ml = tenants.find((t) => t.slug === TENANT);
  const other = tenants.find((t) => t.slug !== TENANT);
  let e;

  // ---------- catalogue et rôles intégrés
  const catalog = await call('GET', '/admin/permissions', null, superadmin);
  const codes = catalog.flatMap((g) => g.items.map((i) => i.code));
  ok(catalog.length >= 8 && codes.includes('team.manage') && codes.includes('rides.cancel'), `catalogue des permissions : ${codes.length} permissions en ${catalog.length} groupes`);
  const sys = await call('GET', `/admin/roles?tenantId=${ml.id}`, null, superadmin);
  ok(sys.find((r) => r.id === 'admin' && r.system && r.permissions.length === codes.length) && sys.find((r) => r.id === 'support' && r.system), 'rôles intégrés Administrateur et Support présents');

  // ---------- administrateurs des deux marques
  const created = await call('POST', '/admin/team', { email: mail('admin'), password: pw, firstName: 'Awa', access: 'admin', tenantId: ml.id }, superadmin);
  ok(created.access === 'admin' && created.accessName === 'Administrateur' && created.tenantId === ml.id, 'super-administrateur : ajout d’un administrateur de marque');
  await call('POST', '/admin/team', { email: mail('autre'), password: pw, access: 'admin', tenantId: other.id }, superadmin);
  const A = await login(mail('admin'), pw);
  const O = await login(mail('autre'), pw);
  const meA = await call('GET', '/admin/me/access', null, A);
  ok(!meA.superadmin && meA.permissions.length === codes.length && meA.roleName === 'Administrateur', 'administrateur intégré : toutes les permissions de sa marque');

  // ---------- rôle personnalisé
  const op = await call('POST', '/admin/roles', { name: `Opérateur courses ${sfx}`, description: 'Suivi des courses', permissions: ['dashboard.read', 'rides.read', 'rides.cancel', 'team.read'] }, A);
  ok(op.tenantId === ml.id && op.permissions.length === 4, 'administrateur : création d’un rôle personnalisé dans sa marque');
  e = await fails(() => call('POST', '/admin/roles', { name: `Inconnu ${sfx}`, permissions: ['rides.read', 'tout.faire'] }, A));
  ok(e?.status === 400 && /inconnues/.test(e.body), 'permission inconnue refusée');
  e = await fails(() => call('POST', '/admin/roles', { name: `OPÉRATEUR COURSES ${sfx}`, permissions: ['rides.read'] }, A));
  ok(e?.status === 409, 'nom de rôle unique dans la marque (sans tenir compte des majuscules)');

  await call('POST', '/admin/team', { email: mail('operateur'), password: pw, firstName: 'Moussa', access: op.id }, A);
  let M = await login(mail('operateur'), pw);
  const meM = await call('GET', '/admin/me/access', null, M);
  ok(meM.roleId === op.id && meM.roleName === op.name && [...meM.permissions].sort().join() === 'dashboard.read,rides.cancel,rides.read,team.read', 'membre au rôle personnalisé : exactement les permissions du rôle');
  ok((await status(() => call('GET', '/admin/rides', null, M))) === 200 && (await status(() => call('GET', '/admin/dashboard', null, M))) === 200, 'route permise : courses et tableau de bord accessibles');
  e = await fails(() => call('GET', '/admin/drivers', null, M));
  ok(e?.status === 403 && /PERMISSION_REQUIRED/.test(e.body) && /drivers\.read/.test(e.body), 'route non permise : 403 avec la permission manquante');
  const denied = await Promise.all(['/admin/payment-settings', '/admin/merchant-payouts', '/admin/shops', '/admin/roles', '/admin/audit'].map((p) => status(() => call('GET', p, null, M))));
  ok(denied.every((s) => s === 403), 'paiements, reversements, commerces, rôles, journal : refusés au rôle courses');
  ok((await status(() => call('POST', '/admin/v9/scheduler/run', null, M))) === 403, 'route sans permission déclarée : refusée à un rôle personnalisé');
  ok((await status(() => call('POST', '/admin/team', { email: mail('x'), password: pw, access: 'support' }, M))) === 403, 'ajout d’un membre refusé sans team.manage');
  ok((await status(() => call('GET', '/admin/team', null, M))) === 200, 'liste de l’équipe permise avec team.read');

  // ---------- changement de rôle : effet immédiat
  const fakeRide = randomUUID();
  ok((await status(() => call('POST', `/admin/rides/${fakeRide}/cancel`, { reason: 'test' }, M))) !== 403, 'annulation de course permise avant le changement de rôle');
  await call('PATCH', `/admin/roles/${op.id}`, { permissions: ['dashboard.read', 'rides.read', 'team.read'] }, A);
  e = await fails(() => call('POST', `/admin/rides/${fakeRide}/cancel`, { reason: 'test' }, M));
  ok(e?.status === 403 && /rides\.cancel/.test(e.body), 'permission retirée du rôle : refus immédiat, sans reconnexion');

  // ---------- pas d'escalade
  const chef = await call('POST', '/admin/roles', { name: `Chef d’équipe ${sfx}`, permissions: ['team.read', 'team.manage', 'rides.read', 'roles.read'] }, A);
  await call('POST', '/admin/team', { email: mail('chef'), password: pw, access: chef.id }, A);
  const L = await login(mail('chef'), pw);
  e = await fails(() => call('POST', '/admin/team', { email: mail('admin2'), password: pw, access: 'admin' }, L));
  ok(e?.status === 403 && /que vous n'avez pas/.test(e.body), 'chef d’équipe : ne peut pas nommer un administrateur complet');
  ok((await status(() => call('POST', '/admin/team', { email: mail('op2'), password: pw, access: op.id }, L))) === 403, 'chef d’équipe : ne peut pas donner un rôle qui a des permissions qu’il n’a pas');
  ok((await status(() => call('POST', '/admin/staff', { email: mail('sup2'), password: pw, role: 'support' }, L))) === 403, 'création historique (POST /admin/staff) : même interdiction d’escalade');
  const peer = await call('POST', '/admin/team', { email: mail('pair'), password: pw, access: chef.id }, L);
  ok(peer.access === chef.id, 'chef d’équipe : peut ajouter un membre de même rôle');
  ok((await status(() => call('PATCH', `/admin/team/${created.id}`, { access: 'support' }, L))) === 403, 'impossible de modifier un membre plus puissant que soi');
  ok((await status(() => call('POST', '/admin/roles', { name: `Escalade ${sfx}`, permissions: ['rides.read'] }, L))) === 403, 'création de rôle refusée sans roles.manage');
  ok((await status(() => call('PATCH', `/admin/team/${peer.id}`, { firstName: 'Pair' }, L))) === 200, 'modification d’un membre de même niveau permise');
  const selfId = (await db.query('select id from users where lower(email) = $1', [mail('chef')])).rows[0].id;
  ok((await status(() => call('PATCH', `/admin/team/${selfId}`, { access: chef.id }, L))) === 403, 'modifier son propre accès est refusé');
  ok((await status(() => call('POST', '/admin/team', { email: mail('sa'), password: pw, access: 'superadmin' }, A))) === 403, 'seul un super-administrateur nomme un super-administrateur');
  // blocage par la liste des clients : un membre de l'équipe reste protégé par les règles de l'équipe
  const blocker = await call('POST', '/admin/roles', { name: `Modération ${sfx}`, permissions: ['users.read', 'users.block'] }, A);
  await call('POST', '/admin/team', { email: mail('moderation'), password: pw, access: blocker.id }, A);
  const B = await login(mail('moderation'), pw);
  e = await fails(() => call('POST', `/admin/users/${created.id}/block`, { blocked: true }, B));
  ok(e?.status === 403 && /team\.manage/.test(e.body), 'blocage d’un administrateur par la liste des clients : refusé sans team.manage');

  // ---------- cloisonnement entre marques
  const listO = await call('GET', `/admin/roles?tenantId=${ml.id}`, null, O);
  ok(!listO.some((r) => r.id === op.id || r.id === chef.id), 'rôles d’une autre marque invisibles');
  ok((await status(() => call('PATCH', `/admin/roles/${op.id}`, { name: 'Piraté' }, O))) === 403, 'rôle d’une autre marque : modification refusée');
  e = await fails(() => call('POST', '/admin/team', { email: mail('intrus'), password: pw, access: op.id }, O));
  ok(e?.status === 400, 'rôle d’une autre marque : attribution refusée');
  const teamO = await call('GET', `/admin/team?tenantId=${ml.id}`, null, O);
  ok(!teamO.some((m) => m.id === created.id), 'équipe d’une autre marque invisible');
  ok((await status(() => call('POST', `/admin/team/${created.id}/block`, { blocked: true }, O))) === 403, 'membre d’une autre marque : blocage refusé');

  // ---------- suppression d'un rôle attribué, retour au support intégré
  e = await fails(() => call('DELETE', `/admin/roles/${op.id}`, null, A));
  ok(e?.status === 409 && /attribué à 1/.test(e.body), 'rôle encore attribué : suppression refusée');
  const mId = (await db.query('select id from users where lower(email) = $1', [mail('operateur')])).rows[0].id;
  const toSupport = await call('PATCH', `/admin/team/${mId}`, { access: 'support' }, A);
  ok(toSupport.access === 'support' && toSupport.roleId === null, 'membre passé au rôle intégré Support');
  ok((await status(() => call('GET', '/admin/rides', null, M))) === 401, 'changement d’accès : le membre se reconnecte avec son nouveau profil');
  M = await login(mail('operateur'), pw);
  ok((await status(() => call('GET', '/admin/drivers', null, M))) === 200 && (await status(() => call('POST', `/admin/rides/${fakeRide}/cancel`, { reason: 't' }, M))) === 403, 'support intégré : lectures permises, annulation refusée (accès historique)');
  ok((await call('DELETE', `/admin/roles/${op.id}`, null, A)).deleted === true, 'rôle libéré : suppression permise');

  // ---------- blocage, double authentification, mot de passe
  ok((await status(() => call('POST', `/admin/team/${created.id}/block`, { blocked: true }, A))) === 403, 'se bloquer soi-même est refusé');
  await call('POST', `/admin/team/${mId}/block`, { blocked: true }, A);
  ok((await status(() => call('GET', '/admin/rides', null, M))) === 401, 'membre bloqué : session coupée immédiatement');
  await call('POST', `/admin/team/${mId}/block`, { blocked: false }, A);
  M = await login(mail('operateur'), pw);
  await call('POST', `/admin/team/${mId}/reset-mfa`, null, A);
  ok((await status(() => call('GET', '/admin/rides', null, M))) === 401, 'double authentification réinitialisée : sessions coupées');
  const pw2 = 'NouveauMotDePasse2026!';
  e = await fails(() => call('POST', `/admin/team/${mId}/password`, { password: 'court' }, A));
  ok(e?.status === 400, 'mot de passe trop court refusé');
  await call('POST', `/admin/team/${mId}/password`, { password: pw2 }, A);
  ok((await status(() => login(mail('operateur'), pw))) === 401 && !!(await login(mail('operateur'), pw2)), 'nouveau mot de passe : l’ancien ne fonctionne plus');

  // ---------- super-administrateurs
  const sa2 = await call('POST', '/admin/team', { email: mail('sa2'), password: pw, access: 'superadmin' }, superadmin);
  ok(sa2.tenantId === null && sa2.access === 'superadmin', 'super-administrateur : ajout d’un autre super-administrateur');
  await call('POST', `/admin/team/${sa2.id}/block`, { blocked: true }, superadmin);
  const blockedNow = (await db.query('select blocked from users where id = $1', [sa2.id])).rows[0].blocked;
  await call('POST', `/admin/team/${sa2.id}/block`, { blocked: false }, superadmin);
  ok(blockedNow === true, 'blocage d’un super-administrateur permis quand un autre reste actif');

  // ---------- journal d'audit sans mot de passe
  const logs = (await db.query(`select data::text as d from audit_logs where entity like 'team%' and "createdAt" > now() - interval '10 minutes'`)).rows;
  ok(logs.length >= 5 && logs.every((r) => !r.d.includes(pw) && !r.d.includes(pw2)), `journal : ${logs.length} actions sur l’équipe tracées, aucun mot de passe en clair`);

  // ---------- création concurrente
  const name = `Concurrent ${sfx}`;
  const results = await Promise.all(Array.from({ length: 5 }, () => status(() => call('POST', '/admin/roles', { name, permissions: ['rides.read'] }, A))));
  const rows = (await db.query('select count(*)::int as c from staff_roles where "tenantId" = $1 and lower(name) = lower($2)', [ml.id, name])).rows[0].c;
  ok(results.filter((s) => s === 200).length === 1 && results.filter((s) => s === 409).length === 4 && rows === 1, '5 créations simultanées du même rôle : une seule réussit, une seule ligne en base');

  await db.end();
  console.log(`\n${n} vérifications des rôles et permissions réussies`);
})().catch((err) => { console.error(err); process.exit(1); });
