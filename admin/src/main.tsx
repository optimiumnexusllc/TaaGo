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
import Users from './pages/Users';
import Partners from './pages/Partners';
import Prospects from './pages/Prospects';
import VehicleOffers from './pages/VehicleOffers';
import Shops from './pages/Shops';
import FleetPortal from './pages/FleetPortal';
import { AppProvider, useApp } from './store';
import './styles.css';


const NAV: [string, IconName, string, string?][] = [
  ['/', 'dashboard', 'Tableau de bord', 'Pilotage'],
  ['/map', 'map', 'Carte en direct'],
  ['/rides', 'rides', 'Courses'],
  ['/drivers', 'drivers', 'Chauffeurs', 'Communauté'],
  ['/users', 'users', 'Passagers'],
  ['/safety', 'shield', 'Sécurité / SOS'],
  ['/trust', 'lock', 'Confiance & conformité'],
  ['/payments', 'card', 'Paiements', 'Business'],
  ['/payment-settings', 'plug', 'Moyens de paiement'],
  ['/merchant-payouts', 'coin', 'Reversements commerçants'],
  ['/prospects', 'users', 'Prospects partenaires'],
  ['/partners', 'check', 'Candidatures partenaires'],
  ['/vehicle-offers', 'tag', 'Location-vente'],
  ['/shops', 'store', 'Restaurants & boutiques'],
  ['/services', 'bolt', 'Services de proximité'],
  ['/pricing', 'tag', 'Villes & tarifs'],
  ['/promos', 'gift', 'Codes promo'],
  ['/growth', 'rocket', 'Croissance'],
  ['/brands', 'palette', 'Marques (white label)', 'Plateforme'],
  ['/staff', 'lock', 'Équipe & audit'],
];

/** Gestionnaire de parc : son espace seulement (le reste du back-office lui est fermé par l'API) */
const FLEET_NAV: [string, IconName, string, string?][] = [['/', 'drivers', 'Mon parc', 'Parc']];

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
  const { user, tenants, tenantId } = useApp();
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
          {(user?.role === 'fleet_manager' ? FLEET_NAV : NAV).map(([to, icon, label, section]) => {
            const Icon = I[icon];
            return (
              <div key={to}>
                {section && <div className="section">{section}</div>}
                <NavLink to={to} end={to === '/'}><Icon />{label}</NavLink>
              </div>
            );
          })}
          <div className="grow" />
          <div className="me">
            <span className="avatar">{initials}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.email}</div>
              <div className="muted" style={{ fontSize: 11.5 }}>{user?.role}</div>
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
                <Route path="/" element={<Dashboard />} />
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
