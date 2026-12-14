import { createHmac, randomUUID } from 'crypto';
import { lookup as dnsLookup, LookupAddress, LookupOptions } from 'dns';
import { request } from 'https';
import { BlockList, isIP } from 'net';

/**
 * Envoi d'un webhook vers le système d'un partenaire, sans ouvrir de brèche (SSRF) :
 * - https uniquement, port 443, pas de redirection suivie ;
 * - l'adresse IP est contrôlée AU MOMENT DE LA CONNEXION (option `lookup`), ce qui couvre aussi le
 *   changement d'adresse DNS entre le contrôle et l'appel : aucune adresse privée, locale ou de
 *   métadonnées cloud n'est jamais jointe ;
 * - délai court, réponse lue sur quelques octets seulement.
 * Signature : en-tête X-Signature « t=<secondes>,v1=<HMAC-SHA256 hex de "t.corps"> », comme Stripe.
 */

const TIMEOUT_MS = 5000;
const MAX_RESPONSE_BYTES = 2048;
const HTTPS_PORT = 443;
const MS_PER_S = 1000;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;
const URL_MAX = 300;
// Crochets d'une adresse IPv6 dans une URL : « [::1] » devient « ::1 », « exemple.ml » est inchangé.
// Essai : https://regex101.com/?regex=%5E%5C%5B%7C%5C%5D%24&testString=%5B%3A%3A1%5D
const IPV6_BRACKETS = /^\[|\]$/g;

/** Plages jamais jointes : privées, boucle locale, liaison locale (dont 169.254.169.254), partagées, multidiffusion */
const BLOCKED_V4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4'];
// ::/96 (IPv4 « compatible »), 2002::/16 (6to4), 2001::/32 (Teredo), 100::/64 (rejet) : routes de transition vers des IPv4 internes
const BLOCKED_V6 = ['::/96', '2002::/16', '2001::/32', '100::/64', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8', '64:ff9b::/96'];
const IPV4 = 4;
const V4_MAPPED_PREFIX = '::ffff:';
// Deux listes séparées : une liste IPv6 qui contiendrait ::ffff:0:0/96 bloquerait aussi toute adresse IPv4.
const BLOCKED4 = new BlockList();
const BLOCKED6 = new BlockList();
const addCidr = (list: BlockList, cidr: string, type: 'ipv4' | 'ipv6'): void => {
  const [net, prefix] = cidr.split('/');
  list.addSubnet(net, Number(prefix), type);
};
BLOCKED_V4.forEach((c) => addCidr(BLOCKED4, c, 'ipv4'));
BLOCKED_V6.forEach((c) => addCidr(BLOCKED6, c, 'ipv6'));

export const isPublicAddress = (ip: string): boolean => {
  const family = isIP(ip);
  if (!family) return false;
  if (family === IPV4) return !BLOCKED4.check(ip, 'ipv4');
  // IPv4 écrite en IPv6 (« ::ffff:127.0.0.1 ») : jugée comme l'IPv4 qu'elle désigne
  const lower = ip.toLowerCase();
  if (lower.startsWith(V4_MAPPED_PREFIX) && isIP(lower.slice(V4_MAPPED_PREFIX.length)) === IPV4) return !BLOCKED4.check(lower.slice(V4_MAPPED_PREFIX.length), 'ipv4');
  if (lower.startsWith(V4_MAPPED_PREFIX)) return false;
  return !BLOCKED6.check(ip, 'ipv6');
};

/** URL acceptable pour un webhook partenaire (contrôle de forme ; l'adresse est revérifiée à la connexion) */
export const webhookUrlProblem = (raw: string): string | null => {
  if (raw.length > URL_MAX) return 'Adresse trop longue';
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'Adresse invalide';
  }
  if (u.protocol !== 'https:') return 'Adresse en https:// obligatoire';
  if (u.port && Number(u.port) !== HTTPS_PORT) return 'Port 443 uniquement';
  if (u.username || u.password) return 'Identifiants interdits dans l’adresse';
  if (isIP(u.hostname.replace(IPV6_BRACKETS, ''))) return 'Nom de domaine obligatoire (pas d’adresse IP)';
  if (!u.hostname.includes('.') || u.hostname.endsWith('.local') || u.hostname.endsWith('.internal')) return 'Nom de domaine public obligatoire';
  return null;
};

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** Résolution DNS qui refuse toute adresse non publique, appelée par la connexion elle-même */
const safeLookup = (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, []);
    const bad = addresses.find((a) => !isPublicAddress(a.address));
    if (bad || !addresses.length) return callback(Object.assign(new Error('Adresse non publique refusée'), { code: 'EADDRBLOCKED' }), []);
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

export const signPayload = (secret: string, timestamp: number, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

export interface DeliveryResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly detail: string;
}

export const deliverWebhook = (url: string, secret: string, event: string, payload: Record<string, unknown>): Promise<DeliveryResult> => {
  const problem = webhookUrlProblem(url);
  if (problem) return Promise.resolve({ ok: false, status: null, detail: problem });
  const u = new URL(url);
  const id = randomUUID();
  const body = JSON.stringify({ id, event, createdAt: new Date().toISOString(), data: payload });
  const t = Math.floor(Date.now() / MS_PER_S);
  return new Promise((resolve) => {
    const req = request(
      {
        hostname: u.hostname,
        port: HTTPS_PORT,
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        lookup: safeLookup,
        timeout: TIMEOUT_MS,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': 'TaaGo-Webhooks/1.0',
          'X-Event': event,
          'X-Delivery-Id': id,
          'X-Signature': `t=${t},v1=${signPayload(secret, t, body)}`,
        },
      },
      (res) => {
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) res.destroy();
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          resolve({ ok: status >= HTTP_OK_MIN && status <= HTTP_OK_MAX, status, detail: `HTTP ${status}` });
        });
        res.on('error', () => resolve({ ok: false, status: res.statusCode ?? null, detail: 'Réponse interrompue' }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
    req.on('error', (e: NodeJS.ErrnoException) => resolve({ ok: false, status: null, detail: e.code === 'EADDRBLOCKED' ? 'Adresse non publique refusée' : e.message.slice(0, URL_MAX) }));
    req.end(body);
  });
};
