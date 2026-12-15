import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, HttpException, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Query,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { timingSafeEqual } from 'crypto';
import { DataSource, In } from 'typeorm';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth';
import { haversineMeters } from '../../common/geo';
import { normalizePhone } from '../../common/util';
import { ACTIVE_RIDE_STATUSES, City, Landmark, PaymentMethod, RelayPoint, Ride, RideStatus, Tenant, User, UserRole } from '../../database/entities';
import { FilesService } from '../files/files.service';
import { METHOD_LABELS } from '../payments/catalog';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PartnerToolsService } from '../partners/partner-tools.service';
import { recipientKey } from './ride-extensions.service';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';
import { RideExtensionsService } from './ride-extensions.service';
import { normalize, USSD_TEXT, UssdLang } from './ussd-texts';

const PAGE = 8;

/**
 * Accès pour tous :
 * - USSD (format Africa's Talking, repris par la plupart des passerelles) et SMS entrants :
 *   commander une moto, un taxi ou un colis depuis n'importe quel téléphone, sans Internet ; paiement en espèces si la marque les accepte, sinon
 *   par le mobile money choisi dans le menu ;
 * - repères de quartier, adresse mémorisée par le destinataire, message vocal pour le livreur ;
 * - points relais de quartier.
 */
@Injectable()
export class AccessService {
  private readonly log = new Logger('Access');
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly rides: RidesService,
    private readonly ext: RideExtensionsService,
    private readonly notifications: NotificationsService,
    private readonly files: FilesService,
    private readonly payments: PaymentsService,
    private readonly partnerTools: PartnerToolsService,
  ) {}

  /** Passerelle protégée par un secret partagé (USSD_WEBHOOK_SECRET) */
  checkSecret(key?: string) {
    const expected = process.env.USSD_WEBHOOK_SECRET;
    if (!expected) {
      if (process.env.NODE_ENV === 'production') throw new ForbiddenException('USSD_WEBHOOK_SECRET non configuré');
      return;
    }
    const a = Buffer.from(String(key ?? ''));
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException();
  }

  private async userFor(tenant: Tenant, rawPhone: string) {
    const phone = normalizePhone(rawPhone, tenant.phonePrefix);
    const repo = this.ds.getRepository(User);
    let u = await repo.findOneBy({ tenantId: tenant.id, phone });
    if (!u) u = await repo.save(repo.create({ tenantId: tenant.id, phone, role: UserRole.PASSENGER, locale: tenant.defaultLocale }));
    if (u.blocked) throw new ForbiddenException('Compte suspendu');
    return u;
  }

  async landmarks(tenantId: string, cityId?: string) {
    return this.ds.getRepository(Landmark).find({
      where: { tenantId, active: true, ...(cityId && { cityId }) },
      order: { sortOrder: 'ASC', name: 'ASC' },
    });
  }

  private async mainCity(tenantId: string) {
    const cities = await this.ds.getRepository(City).find({ where: { tenantId, active: true }, order: { name: 'ASC' } });
    for (const c of cities) if (await this.ds.getRepository(Landmark).count({ where: { cityId: c.id, active: true } })) return c;
    return cities[0];
  }

  /** Recherche tolérante d'un repère dans un SMS (« Hamdallaye ACI », « grand marche ») */
  private match(list: Landmark[], q: string) {
    const n = normalize(q);
    if (!n) return null;
    return (
      list.find((l) => normalize(l.name) === n || l.aliases.includes(n)) ??
      list.find((l) => normalize(l.name).includes(n) || n.includes(normalize(l.name)) || l.aliases.some((a) => n.includes(a)))
    ) ?? null;
  }

  private async book(tenant: Tenant, user: User, from: Landmark, to: Landmark, kind: 'moto' | 'taxi' | 'colis', recipient?: string, source = 'ussd', method?: PaymentMethod) {
    const auth: AuthUser = { sub: user.id, role: UserRole.PASSENGER, tenantId: tenant.id };
    const service = kind === 'colis' ? 'delivery' : 'ride';
    const trip = { pickupLat: from.lat, pickupLng: from.lng, dropoffLat: to.lat, dropoffLng: to.lng, serviceType: service };
    const q = await this.rides.quote(auth, trip as any);
    const sorted = [...q.quotes].sort((a, b) => a.fare - b.fare);
    // moto et colis = le moins cher ; taxi = la moins chère des catégories voiture (4 places et plus)
    const pick = kind === 'taxi' ? sorted.find((x) => (x.seats ?? 0) >= 3) ?? sorted[0] : sorted[0];
    if (!pick) throw new BadRequestException('Aucun véhicule disponible');
    return this.rides.create(auth, {
      ...trip,
      vehicleClassCode: pick.vehicleClassCode,
      paymentMethod: method ?? PaymentsService.defaultMethod(tenant),
      pickupAddress: from.name,
      dropoffAddress: to.name,
      ...(service === 'delivery' && { recipientName: 'Destinataire', recipientPhone: recipient, packageDescription: 'Colis' }),
    } as any, { source }) as Promise<any>;
  }

  // ------------------------------------------------------------------ USSD
  /**
   * Menu USSD sans état : la passerelle renvoie à chaque étape tout le chemin saisi (« 1*3*5 »).
   * Réponse : « CON … » (le menu continue) ou « END … » (fin de session).
   */
  async ussd(slug: string, body: { sessionId?: string; phoneNumber?: string; text?: string }) {
    // la passerelle attend toujours « CON … » ou « END … », jamais une erreur JSON
    let tenant: Tenant;
    let user: User;
    try {
      tenant = await this.tenants.bySlug(slug);
      if (!TenantsService.features(tenant).ussd) return 'END Service indisponible';
      user = await this.userFor(tenant, String(body.phoneNumber ?? ''));
    } catch (e) {
      return `END ${AccessService.publicMessage(e, 'Service indisponible')}`.slice(0, 160);
    }
    const parts = String(body.text ?? '').split('*').filter((x) => x !== '');
    // la langue choisie est mémorisée sur le compte
    let lang = (USSD_TEXT[user.locale as UssdLang] ? user.locale : 'fr') as UssdLang;
    const T = () => USSD_TEXT[lang];
    const app = tenant.branding.appName;
    try {
      if (!parts.length) return `CON ${app}\n${T().menu}`;
      const [choice, ...rest] = parts;
      if (choice === '5') {
        const langs = Object.keys(USSD_TEXT).filter((k) => (tenant.locales ?? ['fr']).includes(k) || k === 'fr') as UssdLang[];
        if (!rest.length) return `CON ${langs.map((l, i) => `${i + 1}. ${USSD_TEXT[l].name}`).join('\n')}`;
        const picked = langs[Number(rest[0]) - 1];
        if (!picked) return `END ${T().invalid}`;
        await this.ds.getRepository(User).update({ id: user.id }, { locale: picked });
        lang = picked;
        return `END ${T().langSaved}`;
      }
      if (choice === '3' || choice === '4') {
        const ride = await this.ds.getRepository(Ride).findOne({ where: { passengerId: user.id, status: In(ACTIVE_RIDE_STATUSES) }, order: { createdAt: 'DESC' } });
        if (!ride) return `END ${T().noRide}`;
        if (choice === '4') {
          await this.rides.cancelByPassenger({ sub: user.id, role: UserRole.PASSENGER, tenantId: tenant.id }, ride.id, 'Annulée par USSD');
          return `END ${T().cancelled}`;
        }
        return `END ${T().status[ride.status] ?? ride.status}${ride.status !== RideStatus.SEARCHING ? `\n${T().pin}: ${ride.startPin}` : ''}`;
      }
      if (!['1', '2'].includes(choice)) return `END ${T().invalid}`;
      const kind: 'moto' | 'colis' = choice === '1' ? 'moto' : 'colis';
      const city = await this.mainCity(tenant.id);
      const list = city ? await this.landmarks(tenant.id, city.id) : [];
      if (!list.length) return `END ${T().noPlaces}`;
      // sélection paginée : « 0 » = page suivante
      const pickFrom = (inputs: string[]): { lm?: Landmark; consumed: number; menu?: string } => {
        let page = 0;
        let i = 0;
        while (i < inputs.length && inputs[i] === '0') { page++; i++; }
        const slice = list.slice(page * PAGE, page * PAGE + PAGE);
        if (i >= inputs.length) {
          const more = list.length > (page + 1) * PAGE ? `\n0. ${T().more}` : '';
          return { consumed: i, menu: slice.map((l, k) => `${k + 1}. ${l.name}`).join('\n') + more };
        }
        const lm = slice[Number(inputs[i]) - 1];
        return { lm, consumed: i + 1 };
      };
      const a = pickFrom(rest);
      if (a.menu) return `CON ${T().from}\n${a.menu}`;
      if (!a.lm) return `END ${T().invalid}`;
      const b = pickFrom(rest.slice(a.consumed));
      if (b.menu) return `CON ${T().to}\n${b.menu}`;
      if (!b.lm) return `END ${T().invalid}`;
      if (b.lm.id === a.lm.id) return `END ${T().same}`;
      let after = rest.slice(a.consumed + b.consumed);
      let recipient: string | undefined;
      if (kind === 'colis') {
        if (!after.length) return `CON ${T().recipient}`;
        try {
          recipient = normalizePhone(after[0], tenant.phonePrefix);
        } catch {
          return `END ${T().badPhone}`;
        }
        after = after.slice(1);
      }
      // sans espèces : le client choisit son mobile money (la demande de paiement arrive sur son téléphone)
      let method: PaymentMethod | undefined;
      if (!PaymentsService.cashAllowed(tenant)) {
        const methods = await this.payments.usableMobileMethods(tenant);
        if (!after.length) return `CON ${T().payWith}\n${methods.map((m, i) => `${i + 1}. ${METHOD_LABELS[m] ?? m}`).join('\n')}`;
        method = methods[Number(after[0]) - 1];
        if (!method) return `END ${T().invalid}`;
        after = after.slice(1);
      }
      const km = (haversineMeters(a.lm.lat, a.lm.lng, b.lm.lat, b.lm.lng) / 1000).toFixed(1);
      if (!after.length) return `CON ${a.lm.name} → ${b.lm.name} (~${km} km)\n1. ${T().confirm}\n2. ${T().abort}`;
      if (after[0] !== '1') return `END ${T().aborted}`;
      const ride = await this.book(tenant, user, a.lm, b.lm, kind, recipient, 'ussd', method);
      return `END ${T().booked} ${ride.estimatedFare} ${tenant.currency}.\n${T().pin}: ${ride.startPin}. ${T().sms}`;
    } catch (e: any) {
      this.log.warn(`USSD ${tenant.slug}: ${e?.message}`);
      return `END ${AccessService.publicMessage(e, 'Erreur, réessayez plus tard')}`.slice(0, 160);
    }
  }

  /**
   * Message montrable sur un téléphone : celui d'une erreur métier (400, 403, 404…), jamais le
   * texte d'une erreur interne (base de données, réseau) qui pourrait révéler le fonctionnement.
   */
  static publicMessage(e: any, fallback: string) {
    if (e instanceof HttpException && e.getStatus() < 500) {
      const r: any = e.getResponse();
      const m = typeof r === 'string' ? r : r?.message;
      return String(Array.isArray(m) ? m[0] : m ?? fallback);
    }
    return fallback;
  }

  // ------------------------------------------------------------------- SMS
  /**
   * SMS entrant. Commandes :
   *   MOTO Badalabougou > Hamdallaye     TAXI … > …     COLIS … > … 76123456
   *   (+ ORANGE, MOOV, WAVE, SAMA… en dernier mot pour choisir le paiement)
   *   STATUT      ANNULER      AIDE
   */
  async smsIn(slug: string, body: { from?: string; text?: string }) {
    const tenant = await this.tenants.bySlug(slug);
    const from = String(body.from ?? '');
    const reply = (t: string) => this.notifications.sendSms(from, `${tenant.branding.appName} : ${t}`).catch(() => undefined);
    // STOP d'une entreprise démarchée : plus d'invitation, sans créer de compte.
    // Sans course en cours seulement : sinon STOP garde son sens « annuler la course ».
    // « STOP », « stop. », « Stop svp » : premier mot seulement
    if (normalize(String(body.text ?? '').trim()).split(' ')[0] === 'stop') {
      const phone = (() => {
        try {
          return normalizePhone(from, tenant.phonePrefix);
        } catch {
          return null;
        }
      })();
      // l'opposition est toujours enregistrée ; avec une course en cours, STOP l'annule aussi (plus bas)
      const optedOut = phone ? await this.partnerTools.optOutPhone(tenant.id, phone) : false;
      if (optedOut && !(await this.partnerTools.hasActiveRide(tenant.id, phone!))) {
        await reply('vous ne recevrez plus nos invitations.');
        return { ok: true, optOut: true };
      }
    }
    if (!TenantsService.features(tenant).ussd) return { ok: false };
    let user: User;
    try {
      user = await this.userFor(tenant, from);
    } catch {
      return { ok: false };
    }
    const text = String(body.text ?? '').trim();
    const [cmdRaw, ...restWords] = text.split(/\s+/);
    const cmd = normalize(cmdRaw ?? '');
    const auth: AuthUser = { sub: user.id, role: UserRole.PASSENGER, tenantId: tenant.id };
    try {
      if (['statut', 'status', 'etat'].includes(cmd)) {
        const r = await this.ds.getRepository(Ride).findOne({ where: { passengerId: user.id, status: In(ACTIVE_RIDE_STATUSES) }, order: { createdAt: 'DESC' } });
        await reply(r ? `${USSD_TEXT.fr.status[r.status] ?? r.status}. Code de démarrage : ${r.startPin}` : 'aucune course en cours.');
        return { ok: true };
      }
      if (['annuler', 'stop'].includes(cmd)) {
        const r = await this.ds.getRepository(Ride).findOne({ where: { passengerId: user.id, status: In(ACTIVE_RIDE_STATUSES) }, order: { createdAt: 'DESC' } });
        if (r) await this.rides.cancelByPassenger(auth, r.id, 'Annulée par SMS');
        await reply(r ? 'course annulée.' : 'aucune course en cours.');
        return { ok: true };
      }
      if (!['moto', 'taxi', 'colis'].includes(cmd)) {
        await reply(`envoyez « MOTO départ > arrivée », « TAXI départ > arrivée » ou « COLIS départ > arrivée numéro ». Ex. MOTO Badalabougou > Hamdallaye ORANGE. STATUT pour suivre, ANNULER pour annuler.`);
        return { ok: true, help: true };
      }
      // moyen de paiement facultatif en dernier mot (« … ORANGE ») ; sinon espèces si acceptées, ou le premier activé
      const methodWord = normalize(restWords[restWords.length - 1] ?? '');
      const all = await this.landmarks(tenant.id);
      // « … > Agence Orange » : le mot appartient au nom du lieu, ce n'est pas un moyen de paiement
      const lastPlace = restWords.join(' ').split(/\s*(?:->|>)\s*/).pop() ?? '';
      const owner = this.match(all, lastPlace);
      const placeOwnsWord = !!owner && normalize(owner.name).split(/\s+/).includes(methodWord);
      const picked = placeOwnsWord ? undefined : AccessService.methodFromWord(tenant, methodWord);
      if (picked === null) {
        const possible = [...PaymentsService.mobileMethods(tenant).map((m) => METHOD_LABELS[m] ?? m), ...(PaymentsService.cashAllowed(tenant) ? ['Espèces'] : [])];
        await reply(`moyen de paiement non proposé. Possibles : ${possible.join(', ')}.`);
        return { ok: false, method: methodWord };
      }
      const method = picked;
      const rest = (method ? restWords.slice(0, -1) : restWords).join(' ');
      const [fromTxt, toTxtRaw] = rest.split(/\s*(?:->|>)\s*|\s+(?:à|a)\s+/i).map((x) => x.trim());
      if (!fromTxt || !toTxtRaw) {
        await reply('indiquez le départ et l’arrivée séparés par « > ».');
        return { ok: false };
      }
      let recipient: string | undefined;
      let toTxt = toTxtRaw;
      if (cmd === 'colis') {
        const m = toTxtRaw.match(/(\+?\d[\d\s]{6,})$/);
        if (!m) {
          await reply('ajoutez le numéro du destinataire à la fin.');
          return { ok: false };
        }
        recipient = normalizePhone(m[1].replace(/\s/g, ''), tenant.phonePrefix);
        toTxt = toTxtRaw.slice(0, m.index).trim();
      }
      const a = this.match(all, fromTxt);
      const b = this.match(all, toTxt);
      if (!a || !b) {
        const sample = all.slice(0, 6).map((l) => l.name).join(', ');
        await reply(`lieu inconnu : ${!a ? fromTxt : toTxt}. Exemples : ${sample}.`);
        return { ok: false, unknown: !a ? fromTxt : toTxt };
      }
      const ride = await this.book(tenant, user, a, b, cmd as 'moto' | 'taxi' | 'colis', recipient, 'sms', method);
      await reply(`${cmd === 'colis' ? 'livraison' : 'course'} ${a.name} → ${b.name} demandée, environ ${ride.estimatedFare} ${tenant.currency}. Code de démarrage : ${ride.startPin}.${ride.paymentMethod !== PaymentMethod.CASH ? ` Paiement : ${METHOD_LABELS[ride.paymentMethod as PaymentMethod] ?? ride.paymentMethod}.` : ''} Vous recevrez un SMS dès qu’un chauffeur accepte.`);
      return { ok: true, rideId: ride.id };
    } catch (e: any) {
      this.log.warn(`SMS entrant : ${e?.message}`);
      await reply(AccessService.publicMessage(e, 'erreur, réessayez plus tard.'));
      return { ok: false };
    }
  }

  /** « airtel », « nita », « amana »… → moyen activé correspondant (ou rien) */
  static methodFromWord(tenant: Tenant, word: string): PaymentMethod | null | undefined {
    // undefined : ce n'est pas un moyen de paiement ; null : moyen connu mais non proposé par la marque
    if (!word) return undefined;
    const aliases: Record<string, PaymentMethod> = {
      orange: PaymentMethod.ORANGE_MONEY, om: PaymentMethod.ORANGE_MONEY, moov: PaymentMethod.MOOV_MONEY, mobicash: PaymentMethod.MOOV_MONEY,
      wave: PaymentMethod.WAVE, sama: PaymentMethod.SAMA_MONEY, coris: PaymentMethod.CORIS_MONEY, wizall: PaymentMethod.WIZALL,
      especes: PaymentMethod.CASH, cash: PaymentMethod.CASH,
    };

    const m = aliases[word];
    if (!m) return undefined;
    const allowed = m === PaymentMethod.CASH ? PaymentsService.cashAllowed(tenant) : PaymentsService.mobileMethods(tenant).includes(m);
    return allowed ? m : null;
  }

  // ------------------------------------------------ adresses et repères
  async knownStatus(user: AuthUser, phoneRaw: string) {
    const tenant = await this.tenants.byId(user.tenantId!);
    let phone: string;
    try {
      phone = normalizePhone(phoneRaw, tenant.phonePrefix);
    } catch {
      throw new BadRequestException('Numéro de téléphone invalide');
    }
    const known = await this.ext.knownFor(tenant.id, user.sub, phone);
    // jamais de coordonnées : seulement l'existence et le repère écrit par le destinataire
    return { known: !!known, landmark: known?.landmark ?? null, hasVoice: !!known?.voiceFile };
  }

  private async rideByToken(token: string) {
    const ride = await this.ds.getRepository(Ride).findOneBy({ shareToken: token });
    if (!ride) throw new NotFoundException();
    return ride;
  }
  /** Réservé au destinataire : sa clé (lien reçu par SMS) est exigée, pas seulement le lien partagé */
  private async recipientRide(token: string, key?: string) {
    const ride = await this.rideByToken(token);
    const expected = recipientKey(ride.id);
    const given = String(key ?? '');
    if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      throw new ForbiddenException('Seul le destinataire peut mémoriser ou effacer son adresse (lien reçu par SMS)');
    }
    return ride;
  }
  async remember(token: string, landmark?: string, key?: string) {
    return this.ext.remember(await this.recipientRide(token, key), landmark);
  }
  async forget(token: string, key?: string) {
    return this.ext.forget(await this.recipientRide(token, key));
  }

  /** Message vocal du repère, enregistré par l'expéditeur pour le livreur (1 Mo maximum) */
  async voiceNote(user: AuthUser, rideId: string, file?: Express.Multer.File) {
    const ride = await this.ds.getRepository(Ride).findOneBy({ id: rideId, passengerId: user.sub });
    if (!ride) throw new NotFoundException();
    if (!ACTIVE_RIDE_STATUSES.includes(ride.status) && ride.status !== RideStatus.SCHEDULED) throw new BadRequestException('Course terminée');
    if (!file) throw new BadRequestException('Message vocal manquant');
    if (!/^audio\//.test(file.mimetype)) throw new BadRequestException('Un fichier audio est attendu');
    if (ride.dropoffVoiceFile) await this.files.remove(ride.dropoffVoiceFile).catch(() => undefined);
    const name = await this.files.save(file.buffer, file.mimetype);
    await this.ds.getRepository(Ride).update({ id: ride.id }, { dropoffVoiceFile: name });
    return { saved: true };
  }

  // ------------------------------------------------------------- relais
  async relayPoints(tenantId: string, lat?: number, lng?: number) {
    const all = await this.ds.getRepository(RelayPoint).find({ where: { tenantId, active: true } });
    const list = all.map((r) => ({ id: r.id, name: r.name, address: r.address, hours: r.hours, lat: r.lat, lng: r.lng, distanceM: lat != null && lng != null ? Math.round(haversineMeters(lat, lng, r.lat, r.lng)) : null }));
    return lat != null ? list.sort((a, b) => a.distanceM! - b.distanceM!).slice(0, 20) : list;
  }
}

@ApiTags('access')
@Controller()
export class AccessController {
  constructor(private readonly svc: AccessService, private readonly ext: RideExtensionsService) {}

  /** Passerelle USSD (Africa's Talking et compatibles) : réponse en texte brut CON/END */
  @Public() @Post('ussd/:slug') @HttpCode(200) @Header('Content-Type', 'text/plain; charset=utf-8')
  ussd(@Param('slug') slug: string, @Query('key') key: string, @Body() body: any) {
    this.svc.checkSecret(key);
    return this.svc.ussd(slug, body);
  }
  @Public() @Post('sms/inbound/:slug') @HttpCode(200)
  sms(@Param('slug') slug: string, @Query('key') key: string, @Body() body: any) {
    this.svc.checkSecret(key);
    return this.svc.smsIn(slug, body);
  }
  @ApiBearerAuth() @Get('landmarks') landmarks(@CurrentUser() u: AuthUser, @Query('cityId') cityId?: string) {
    return this.svc.landmarks(u.tenantId!, cityId);
  }
  @ApiBearerAuth() @Get('addresses/known') known(@CurrentUser() u: AuthUser, @Query('phone') phone: string) {
    return this.svc.knownStatus(u, phone);
  }
  @Public() @Post('public/track/:token/remember') remember(@Param('token') token: string, @Body() body: { landmark?: string; key?: string }) {
    return this.svc.remember(token, body?.landmark, body?.key);
  }
  @Public() @Post('public/track/:token/forget') forget(@Param('token') token: string, @Body() body: { key?: string }) {
    return this.svc.forget(token, body?.key);
  }
  @ApiBearerAuth() @Roles(UserRole.PASSENGER) @Post('rides/:id/voice') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024 } }))
  voice(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    return this.svc.voiceNote(u, id, file);
  }
  @ApiBearerAuth() @Get('relay-points') relays(@CurrentUser() u: AuthUser, @Query('lat') lat?: string, @Query('lng') lng?: string) {
    return this.svc.relayPoints(u.tenantId!, lat ? Number(lat) : undefined, lng ? Number(lng) : undefined);
  }
  @ApiBearerAuth() @Get('me/relay') inbox(@CurrentUser() u: AuthUser) {
    return this.ext.relayInbox(u);
  }
  @ApiBearerAuth() @Post('me/relay/:rideId/handover') handover(@CurrentUser() u: AuthUser, @Param('rideId', ParseUUIDPipe) rideId: string, @Body() body: { code: string }) {
    return this.ext.relayHandover(u, rideId, String(body?.code ?? ''));
  }
}
