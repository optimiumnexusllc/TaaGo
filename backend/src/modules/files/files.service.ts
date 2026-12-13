import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { mkdir, readFile, unlink, writeFile } from 'fs/promises';
import { open as openBox, seal } from '../../common/crypto-box';
import { join } from 'path';

/**
 * Stockage des documents chauffeurs (pièces d'identité, permis…). Ce sont des
 * données sensibles : les fichiers ne sont JAMAIS publics. Ils sont servis via
 * des liens signés et expirants, générés uniquement pour le back-office.
 * Stockage disque local (UPLOAD_DIR, à monter sur un volume sauvegardé) ; pour
 * plusieurs serveurs, remplacez save()/path() par un stockage objet (S3, R2…).
 */
@Injectable()
export class FilesService {
  private readonly dir: string;
  constructor(private readonly cfg: ConfigService) {
    this.dir = process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads');
  }

  async save(buffer: Buffer, mime: string): Promise<string> {
    const ext = ({
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
      // messages vocaux (repère d'adresse) : formats des enregistreurs Android et iOS
      'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/3gpp': '3gp', 'audio/amr': 'amr',
    } as Record<string, string>)[mime];
    if (!ext) throw new BadRequestException('Format accepté : JPG, PNG, WEBP, PDF ou message vocal');
    await mkdir(this.dir, { recursive: true });
    const name = `${randomBytes(18).toString('hex')}.${ext}`;
    // pièces d'identité chiffrées au repos (AES-256-GCM) : un vol du disque ou d'une
    // sauvegarde n'expose pas les documents des chauffeurs
    await writeFile(join(this.dir, name), seal(buffer));
    return name;
  }

  path(name: string) {
    if (!/^[a-f0-9]{36}\.(jpg|png|webp|pdf|mp3|m4a|aac|ogg|webm|wav|3gp|amr)$/.test(name)) throw new BadRequestException();
    return join(this.dir, name);
  }

  async read(name: string): Promise<Buffer> {
    return openBox(await readFile(this.path(name)));
  }

  async remove(name: string) {
    await unlink(this.path(name)).catch(() => undefined);
  }

  private sig(name: string, exp: number) {
    return createHmac('sha256', this.cfg.get<string>('jwt.secret')!).update(`${name}.${exp}`).digest('hex');
  }

  /** Lien valable 30 minutes */
  signedUrl(name: string) {
    const exp = Math.floor(Date.now() / 1000) + 1800;
    return `${this.cfg.get('publicUrl')}/api/v1/files/${name}?exp=${exp}&sig=${this.sig(name, exp)}`;
  }

  verify(name: string, exp: string, sig: string) {
    const e = Number(exp);
    if (!e || e < Date.now() / 1000 || !sig) return false;
    const expected = this.sig(name, e);
    return expected.length === sig.length && timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  }
}
