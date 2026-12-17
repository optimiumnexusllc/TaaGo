import { io, Socket } from 'socket.io-client';

/**
 * URL de l'API, lue au DÉMARRAGE du conteneur (public/config.js, réécrit par
 * l'image Docker depuis la variable API_URL) : une même image sert la
 * préproduction et la production. Repli : VITE_API_URL, puis même origine.
 */
export const API_URL: string = ((window as any).__APP_CONFIG__?.apiUrl || (import.meta as any).env?.VITE_API_URL || '').replace(/\/$/, '');

type Tokens = { accessToken: string; refreshToken: string };
const KEY = 'taago_admin_session';

export function session(): (Tokens & { user: any }) | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}
export function saveSession(s: (Tokens & { user: any }) | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* stockage indisponible */
  }
}

/** Marque posée quand la session de l'équipe arrive à son terme (lue par l'écran de connexion) */
export const SESSION_END_KEY = 'taago_session_end';

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const s = session();
  if (!s) return false;
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: s.refreshToken }),
  })
    .then(async (r) => {
      if (!r.ok) {
        // session de l'équipe bornée (12 h par défaut) : l'écran de connexion explique pourquoi
        const d = await r.json().catch(() => null);
        if (d?.code === 'SESSION_MAX') sessionStorage.setItem(SESSION_END_KEY, '1');
        return false;
      }
      const t = await r.json();
      saveSession({ ...s, ...t });
      return true;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, any> } = {}, retry = true): Promise<T> {
  const qs = opts.query
    ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, String(v)]))
    : '';
  const s = session();
  const res = await fetch(`${API_URL}/api/v1${path}${qs}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(s && { Authorization: `Bearer ${s.accessToken}` }) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && path.startsWith('/auth/admin/login')) {
    const d = await res.json().catch(() => ({}));
    throw new ApiError(401, d?.message ?? 'Identifiants invalides', d?.code);
  }
  if (res.status === 401 && retry && (await refresh())) return api(path, opts, false);
  if (res.status === 401) {
    saveSession(null);
    location.hash = '#/login';
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  // double authentification imposée mais pas encore activée : retour à l'écran d'activation
  if (res.status === 403 && data?.code === 'MFA_ENROLL_REQUIRED' && !location.hash.startsWith('#/login')) location.hash = '#/login';
  if (!res.ok) throw new ApiError(res.status, Array.isArray(data?.message) ? data.message.join(', ') : data?.message ?? res.statusText, data?.code);
  return data as T;
}

let socket: Socket | null = null;
export function realtime(): Socket | null {
  const s = session();
  if (!s) return null;
  if (!socket) socket = io(`${API_URL}/rt`, { auth: { token: s.accessToken }, transports: ['websocket'] });
  return socket;
}
export function closeRealtime() {
  socket?.close();
  socket = null;
}

/** Lien sûr pour un href/src fourni par un utilisateur : jamais de javascript:, data: ou autre schéma */
export const safeUrl = (u?: string | null) => (u && /^(https?:\/\/|blob:|\/(?!\/))/i.test(u.trim()) ? u : undefined);

export const money = (v: number | null | undefined, currency = 'XOF') =>
  v == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(v);
export const dt = (v?: string | null) => (v ? new Date(v).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
