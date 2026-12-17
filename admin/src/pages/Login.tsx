import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SESSION_END_KEY, api, saveSession, session } from '../api';
import { Aurora } from '../components/motion';
import { TwoFactor } from './Staff';

/** Écran de connexion : itinéraires lumineux animés en arrière-plan */
export default function Login() {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState(() => {
    const ended = sessionStorage.getItem(SESSION_END_KEY);
    sessionStorage.removeItem(SESSION_END_KEY);
    return ended ? 'Votre session a pris fin (durée maximale atteinte) : reconnectez-vous.' : '';
  });
  const [busy, setBusy] = useState(false);
  // double authentification imposée (ADMIN_2FA_REQUIRED) et pas encore activée sur ce compte
  const [enroll, setEnroll] = useState<boolean>(!!(session() as any)?.mustEnroll2fa);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/auth/admin/login', { method: 'POST', body: { email, password, ...(needTotp && { totp }) } });
      saveSession(r);
      if (r.mustEnroll2fa) {
        setEnroll(true);
        return;
      }
      nav('/');
      location.reload();
    } catch (err: any) {
      if (err.code === 'TOTP_REQUIRED') {
        setNeedTotp(true);
        setError('');
        return;
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Aurora />
      <div className="login">
        <svg className="routes" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <defs>
            <linearGradient id="r1" x1="0" x2="1"><stop offset="0" stopColor="#00f5a8" /><stop offset="1" stopColor="#22d3ee" /></linearGradient>
            <linearGradient id="r2" x1="0" x2="1"><stop offset="0" stopColor="#7c5cff" /><stop offset="1" stopColor="#ffc53d" /></linearGradient>
          </defs>
          <path d="M-40 720 C 260 600, 420 820, 720 660 S 1180 420, 1500 520" stroke="url(#r1)" opacity=".55" />
          <path d="M-40 180 C 300 300, 520 80, 860 220 S 1260 360, 1500 160" stroke="url(#r2)" opacity=".45" style={{ animationDuration: '24s' }} />
          <path d="M200 960 C 320 700, 640 640, 760 420 S 980 60, 1200 -40" stroke="url(#r1)" opacity=".25" style={{ animationDuration: '30s' }} />
          <g className="dot"><circle cx="720" cy="660" r="7" fill="#ffc53d" /><circle cx="720" cy="660" r="16" fill="none" stroke="#ffc53d" opacity=".35" /></g>
          <g className="dot" style={{ animationDelay: '-2s' }}><circle cx="860" cy="220" r="6" fill="#00f5a8" /><circle cx="860" cy="220" r="14" fill="none" stroke="#00f5a8" opacity=".35" /></g>
        </svg>
        {enroll ? (
          <div className="card" style={{ maxWidth: 560, animation: 'pop .6s var(--ease) both' }}>
            <h1 style={{ fontSize: 22 }}>Double authentification obligatoire</h1>
            <p className="sub">Votre plateforme exige un code à 6 chiffres pour accéder au back-office. Activez-la maintenant, puis reconnectez-vous avec votre code.</p>
            <TwoFactor onDone={() => { saveSession(null); setEnroll(false); setNeedTotp(true); setError('Double authentification activée : reconnectez-vous avec votre code.'); }} />
            <button className="ghost" style={{ marginTop: 10 }} onClick={() => { saveSession(null); setEnroll(false); }}>Annuler</button>
          </div>
        ) : (
        <form className="card" onSubmit={submit} style={{ display: 'grid', gap: 16, animation: 'pop .6s var(--ease) both' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img src="/taago-mark.svg" alt="" style={{ width: 46, filter: 'drop-shadow(0 6px 20px rgba(0,245,168,.45))' }} />
            <img src="/taago-wordmark.svg" alt="Taago" style={{ height: 34 }} />
          </div>
          <div>
            <h1 style={{ fontSize: 24 }}>Pilotez votre <span>mobilité</span></h1>
            <p className="sub">Back-office de la plateforme</p>
          </div>
          <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <label>Mot de passe<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {needTotp && (
            <label style={{ animation: 'rise .4s var(--ease) both' }}>Code de votre application d’authentification
              <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} autoFocus style={{ letterSpacing: 8, fontSize: 20, textAlign: 'center' }} />
            </label>
          )}
          {error && <div className="err">{error}</div>}
          <button className="primary" disabled={busy} style={{ padding: 12 }}>{busy ? 'Connexion…' : 'Se connecter'}</button>
        </form>
        )}
      </div>
    </>
  );
}
