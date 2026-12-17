/* Chargé avant chaque suite de bout en bout (NODE_OPTIONS=--require, voir scripts/test-all.sh) :
 * comme les vraies apps, chaque requête porte l'en-tête « X-Client: passenger/1.0.0 (android) »
 * (ou « driver/… » pour un jeton ou une demande de code du chauffeur). Une suite qui fixe
 * elle-même X-Client garde sa valeur : c'est ainsi que e2e-acces.js teste les refus (426).
 * Sans effet sur l'API elle-même (seuls les scripts de test/ sont concernés).
 */
const VERSION = process.env.E2E_APP_VERSION || '1.0.0';
const active = /[\\/]test[\\/]/.test(process.argv[1] || '');

function roleOf(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).role;
  } catch {
    return undefined;
  }
}

function appFor(headers, body) {
  const auth = headers.authorization || headers.Authorization;
  if (auth && roleOf(String(auth).replace(/^Bearer /, '')) === 'driver') return 'driver';
  if (typeof body === 'string') {
    try {
      const b = JSON.parse(body);
      if (b && b.app === 'driver') return 'driver';
      if (b && b.refreshToken && roleOf(b.refreshToken) === 'driver') return 'driver';
    } catch {
      /* corps non JSON */
    }
  }
  return 'passenger';
}

const lower = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), v]));

if (active) {
  const original = globalThis.fetch;
  globalThis.fetch = (url, init = {}) => {
    const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : { ...(init.headers || {}) };
    if (!('x-client' in lower(headers))) headers['X-Client'] = `${appFor(lower(headers), init.body)}/${VERSION} (android)`;
    return original(url, { ...init, headers });
  };
}
