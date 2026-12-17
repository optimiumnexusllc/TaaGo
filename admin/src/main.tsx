import { I, IconName } from './components/icons';
import { Aurora } from './components/motion';
import { useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { closeRealtime, saveSession, session } from './api';
import Brands from './pages/Brands';
import Dashboard from './pages/Dashboard';
import DriverDetail from './pages/DriverDetail';
import Drivers from './pages/Drivers';
import Growth from './pages/Growth';
import Login from './pages/Login';
import LiveMap from './pages/LiveMap';
import Payments from './pages/Payments';
import MerchantPayouts from './pages/MerchantPayouts';
import PaymentSettings from './pages/PaymentSettings';
import Services from './pages/Services';
import Pricing from './pages/Pricing';
import Promos from './pages/Promos';
import RideDetail from './pages/RideDetail';
import Rides from './pages/Rides';
import Safety from './pages/Safety';
import Trust from './pages/Trust';
import Staff from './pages/Staff';
import Team from './pages/Team';
import Users from './pages/Users';
import Partners from './pages/Partners';
import Prospects from './pages/Prospects';
import VehicleOffers from './pages/VehicleOffers';
import Shops from './pages/Shops';
import FleetPortal from './pages/FleetPortal';
import { AppProvider, useApp } from './store';
import './styles.css';


/** Menu : [adresse, icône, libellé, section, permissions dont une suffit pour voir l'entrée] */
const NAV: [string, IconName, string, string | undefined, string[]][] = [
  ['/', 'dashboard', 'Tableau de bord', 'Pilotage', ['dashboard.read']],
  ['/map', 'map', 'Carte en direct', undefined, ['dashboard.read']],
  ['/rides', 'rides', 'Courses', undefined, ['rides.read']],
  ['/drivers', 'drivers', 'Chauffeurs', 'Communauté', ['drivers.read']],
  ['/users', 'users', 'Passagers', undefined, ['users.read']],
  ['/safety', 'shield', 'Sécurité / SOS', undefined, ['sos.read']],
  ['/trust', 'lock', 'Confiance & conformité', undefined, ['drivers.read', 'disputes.read']],
  ['/payments', 'card', 'Paiements', 'Business', ['payments.read']],
  ['/payment-settings', 'plug', 'Moyens de paiement', undefined, ['payments.read']],
  ['/merchant-payouts', 'coin', 'Reversements commerçants', undefined, ['payouts.read']],
  ['/prospects', 'users', 'Prospects partenaires', undefined, ['prospects.read']],
  ['/partners', 'check', 'Candidatures partenaires', undefined, ['partners.read']],
  ['/vehicle-offers', 'tag', 'Location-vente', undefined, ['vehicles.read']],
  ['/shops', 'store', 'Restaurants & boutiques', undefined, ['shops.read']],
  ['/services', 'bolt', 'Services de proximité', undefined, ['services.read']],
  ['/pricing', 'tag', 'Villes & tarifs', undefined, ['pricing.read']],
  ['/promos', 'gift', 'Codes promo', undefined, ['promos.read']],
  ['/growth', 'rocket', 'Croissance', undefined, ['promos.read']],
  ['/brands', 'palette', 'Marques (white label)', 'Plateforme', ['brand.read']],
  ['/team', 'users', 'Équipe, rôles & accès', undefined, ['team.read', 'roles.read']],
  ['/staff', 'lock', 'Parcs, audit & sécurité', undefined, ['fleets.read', 'audit.read']],
];
// chaque entrée connaît sa section : le titre reste affiché même si la première entrée est masquée
let currentSection: string | undefined;
const NAV_WITH_SECTIONS = NAV.map(([to, icon, label, section, need]) => {
  currentSection = section ?? currentSection;
  return [to, icon, label, currentSection, need] as (typeof NAV)[number];
});

/** Gestionnaire de parc : son espace seulement (le reste du back-office lui est fermé par l'API) */
const FLEET_NAV: [string, IconName, string, string | undefined, string[]][] = [['/', 'drivers', 'Mon parc', 'Parc', []]];

function useTheme() {
  const read = () => {
    try { return localStorage.getItem('taago_theme') ?? 'dark'; } catch { return 'dark'; }
  };
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('taago_theme', theme); } catch { /* indisponible */ }
  }, [theme]);
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')] as const;
}


function TenantPicker() {
  const { tenants, tenantId, setTenantId, isSuper } = useApp();
  if (!isSuper) return <span className="badge info">{tenants[0]?.name}</span>;
  return (
    <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} style={{ width: 240 }}>
      {tenants.map((t) => (
        <option key={t.id} value={t.id}>{t.name}</option>
      ))}
    </select>
  );
}

function Shell() {
  const nav = useNavigate();
  const loc = useLocation();
  const [theme, toggle] = useTheme();
  const { user, tenants, tenantId, can, access } = useApp();
  const menu = user?.role === 'fleet_manager' ? FLEET_NAV : NAV_WITH_SECTIONS.filter(([, , , , need]) => can(...need));
  // première page permise : un rôle sans tableau de bord arrive directement sur son espace
  const home = menu[0]?.[0] ?? '/team';
  const brand = tenants.find((t) => t.id === tenantId)?.branding as any;
  const isTaago = !brand || brand.appName === 'Taago';
  useEffect(() => {
    // couleurs de la marque (white label) ; Taago garde son dégradé signature
    const root = document.documentElement.style;
    if (brand && !isTaago) {
      root.setProperty('--brand', brand.primaryColor);
      root.setProperty('--brand-2', brand.secondaryColor);
    } else {
      root.removeProperty('--brand');
      root.removeProperty('--brand-2');
    }
  }, [brand, isTaago]);
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || 'A';
  return (
    <>
      <Aurora />
      <div className="shell">
        <aside className="side">
          <div className="logo">
            {isTaago ? (
              <><img className="mark" src="/taago-mark.svg" alt="" /><img className="word" src="/taago-wordmark.svg" alt="Taago" /></>
            ) : (
              <>{brand?.logoUrl ? <img className="mark" src={brand.logoUrl} alt="" /> : <span className="avatar">{brand?.appName?.[0]}</span>}<span>{brand?.appName}</span></>
            )}
          </div>
          {menu.map(([to, icon, label, section], i) => {
            const Icon = I[icon];
            return (
              <div key={to}>
                {section && (i === 0 || menu[i - 1][3] !== section) && <div className="section">{section}</div>}
                <NavLink to={to} end={to === '/'}><Icon />{label}</NavLink>
              </div>
            );
          })}
          <div className="grow" />
          <div className="me">
            <span className="avatar">{initials}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.email}</div>
              <div className="muted" style={{ fontSize: 11.5 }}>{access.roleName ?? user?.role}</div>
            </div>
            <button className="ghost theme-toggle" title="Se déconnecter" onClick={() => { saveSession(null); closeRealtime(); nav('/login'); }}><I.logout className="icon-xs" /></button>
          </div>
        </aside>
        <main className="main">
          <div className="topbar">
            <span className="live">Temps réel</span>
            <TenantPicker />
            <button className="theme-toggle" onClick={toggle} title={theme === 'dark' ? 'Thème clair' : 'Thème sombre'}>
              {theme === 'dark' ? <I.sun className="icon-xs" /> : <I.moon className="icon-xs" />}
            </button>
          </div>
          {user?.role === 'fleet_manager' ? (
            <Routes><Route path="*" element={<FleetPortal />} /></Routes>
          ) : tenantId ? (
            <div key={loc.pathname}>
              <Routes>
                <Route path="/" element={can('dashboard.read') || !access.loaded ? <Dashboard /> : <Navigate to={home} />} />
                <Route path="/map" element={<LiveMap />} />
                <Route path="/rides" element={<Rides />} />
                <Route path="/rides/:id" element={<RideDetail />} />
                <Route path="/drivers" element={<Drivers />} />
                <Route path="/drivers/:id" element={<DriverDetail />} />
                <Route path="/users" element={<Users />} />
                <Route path="/payments" element={<Payments />} />
                <Route path="/payment-settings" element={<PaymentSettings />} />
                <Route path="/merchant-payouts" element={<MerchantPayouts />} />
                <Route path="/partners" element={<Partners />} />
                <Route path="/prospects" element={<Prospects />} />
                <Route path="/vehicle-offers" element={<VehicleOffers />} />
                <Route path="/shops" element={<Shops />} />
                <Route path="/services" element={<Services />} />
                <Route path="/pricing" element={<Pricing />} />
                <Route path="/promos" element={<Promos />} />
                <Route path="/growth" element={<Growth />} />
                <Route path="/safety" element={<Safety />} />
                <Route path="/trust" element={<Trust />} />
                <Route path="/brands" element={<Brands />} />
                <Route path="/staff" element={<Staff />} />
                <Route path="/team" element={<Team />} />
                <Route path="*" element={<Navigate to="/" />} />
              </Routes>
            </div>
          ) : (
            <p className="muted">Chargement…</p>
          )}
        </main>
      </div>
    </>
  );
}

function Root() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/*" element={session() ? <AppProvider><Shell /></AppProvider> : <Navigate to="/login" />} />
      </Routes>
    </HashRouter>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
