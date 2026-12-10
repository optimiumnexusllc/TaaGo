import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { readFileSync } from 'fs';

/**
 * Chiffrement au repos (AES-256-GCM) des données les plus sensibles : pièces
 * d'identité et permis des chauffeurs, secrets de double authentification.
 * Clé de 32 octets : FILES_ENCRYPTION_KEY_FILE (secret Docker, recommandé) ou
 * FILES_ENCRYPTION_KEY (hex ou base64). Générer : openssl rand -hex 32
 */
const MAGIC = Buffer.from('TGE1');
let cached: Buffer | null | undefined;

export function encryptionKey(): Buffer | null {
  if (cached !== undefined) return cached;
  const raw = process.env.FILES_ENCRYPTION_KEY_FILE
    ? readFileSync(process.env.FILES_ENCRYPTION_KEY_FILE, 'utf8').trim()
    : process.env.FILES_ENCRYPTION_KEY?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') throw new Error('FILES_ENCRYPTION_KEY_FILE est obligatoire en production');
    return (cached = null);
  }
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('La clé de chiffrement doit faire 32 octets');
  return (cached = key);
}

export function seal(plain: Buffer): Buffer {
  const key = encryptionKey();
  if (!key) return plain;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

export function open(data: Buffer): Buffer {
  if (!data.subarray(0, 4).equals(MAGIC)) return data; // fichier antérieur au chiffrement
  const key = encryptionKey();
  if (!key) throw new Error('Fichier chiffré mais aucune clé configurée');
  const d = createDecipheriv('aes-256-gcm', key, data.subarray(4, 16));
  d.setAuthTag(data.subarray(16, 32));
  return Buffer.concat([d.update(data.subarray(32)), d.final()]);
}

export const sealText = (s: string) => seal(Buffer.from(s, 'utf8')).toString('base64');
export const openText = (s: string) => {
  const b = Buffer.from(s, 'base64');
  return b.subarray(0, 4).equals(MAGIC) ? open(b).toString('utf8') : s;
};
