import { timingSafeEqual } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { CallLog, Driver, Ride, RideStatus, User } from '../../database/entities';
import { InjectRedis } from '../geo/redis.provider';
import { TenantsService } from '../tenants/tenants.service';

export type CallTarget = 'driver' | 'passenger' | 'rider' | 'recipient';

const LIVE = [RideStatus.ACCEPTED, RideStatus.ARRIVED, RideStatus.IN_PROGRESS];

/**
 * Appels masqués (« mise en relation ») : ni le passager ni le chauffeur ne voient
 * le numéro de l'autre. La plateforme appelle d'abord l'appelant depuis son propre
 * numéro, puis compose le numéro du correspondant quand il décroche. Les deux
 * parties ne voient que le numéro de la plateforme.
 *
 * Fournisseurs : twilio (API Calls + TwiML), africastalking (Voice API + URL de
 * rappel), mock (développement et tests). Les numéros ne sont jamais renvoyés à
 * l'app ni stockés dans le journal des appels.
 */
@Injectable()
export class CallsService {
  private readonly log = new Logger('Calls');

  constructor(
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(CallLog) private readonly logs: Repository<CallLog>,
    @InjectRedis() private readonly redis: Redis,
    private readonly cfg: ConfigService,
    private readonly tenants: TenantsService,
  ) {}

  /** Cibles qu'un participant peut appeler sur cette course (affichage des boutons) */
  targetsFor(ride: Ride, user: AuthUser): CallTarget[] {
    if (ride.passengerId === user.sub) return ride.driverId ? ['driver'] : [];
    if (user.driverId && ride.driverId === user.driverId) {
      const t: CallTarget[] = ['passenger'];
      if (ride.riderPhone) t.push('rider');
      if (ride.recipientPhone) t.push('recipient');
      return t;
    }
    return [];
  }

  async call(user: AuthUser, rideId: string, target: CallTarget) {
    const ride = await this.rides.findOne({ where: { id: rideId } });
    if (!ride) throw new NotFoundException('Course introuvable');
    const tenant = await this.tenants.byId(ride.tenantId);
    if (!TenantsService.features(tenant).maskedCalls) throw new BadRequestException('Appels non disponibles pour cette marque');
    const allowed = this.targetsFor(ride, user);
    if (!allowed.length) throw new ForbiddenException();
    if (!allowed.includes(target)) throw new BadRequestException('Correspondant non disponible');

    // fenêtre d'appel : course en cours, ou peu après la fin (objet oublié)
    const after = this.cfg.get<number>('calls.afterRideMinutes')! * 60_000;
    const recentlyDone = ride.status === RideStatus.COMPLETED && ride.completedAt && Date.now() - ride.completedAt.getTime() < after;
    if (!LIVE.includes(ride.status) && !recentlyDone) {
      throw new ForbiddenException({ message: 'Appel impossible : passez par l’assistance', code: 'CALL_WINDOW_CLOSED' });
    }
    // anti-harcèlement : nombre d'appels limité par course et par personne
    const key = `calls:${ride.id}:${user.sub}`;
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, 6 * 3600);
    if (n > 8) throw new ForbiddenException({ message: 'Trop d’appels pour cette course : utilisez la messagerie', code: 'CALL_LIMIT' });

    const caller = await this.users.findOneBy({ id: user.sub });
    const callee = await this.calleePhone(ride, target);
    if (!caller?.phone || !callee) throw new BadRequestException('Numéro indisponible');

    const provider = this.cfg.get<string>('calls.provider')!;
    const entry = await this.logs.save(
      this.logs.create({ tenantId: ride.tenantId, rideId: ride.id, callerUserId: user.sub, callerRole: ride.passengerId === user.sub ? 'passenger' : 'driver', target, provider }),
    );
    try {
      entry.providerRef = await this.bridge(provider, caller.phone, callee, entry.id);
      entry.status = 'connecting';
    } catch (e) {
      entry.status = 'failed';
      await this.logs.save(entry);
      this.log.error(`Mise en relation échouée (${provider}) : ${(e as Error).message}`);
      throw new ServiceUnavailableException('Appel momentanément indisponible : utilisez la messagerie');
    }
    await this.logs.save(entry);
    return {
      status: 'connecting',
      callId: entry.id,
      // l'appelant reçoit l'appel de ce numéro : c'est le seul numéro affiché
      platformNumber: this.cfg.get<string>('calls.fromNumber') ?? null,
      message: 'Vous allez recevoir un appel : décrochez pour être mis en relation.',
    };
  }

  private async calleePhone(ride: Ride, target: CallTarget) {
    if (target === 'rider') return ride.riderPhone;
    if (target === 'recipient') return ride.recipientPhone;
    if (target === 'passenger') return (await this.users.findOneBy({ id: ride.passengerId }))?.phone;
    const d = await this.drivers.findOne({ where: { id: ride.driverId! }, relations: { user: true } });
    return d?.user?.phone;
  }

  private async bridge(provider: string, callerPhone: string, calleePhone: string, callId: string): Promise<string> {
    const from = this.cfg.get<string>('calls.fromNumber');
    const maxS = this.cfg.get<number>('calls.maxDurationS')!;
    switch (provider) {
      case 'twilio': {
        const c = this.cfg.get('sms.twilio');
        const twiml =
          `<Response><Say language="fr-FR">Mise en relation, veuillez patienter.</Say>` +
          `<Dial callerId="${from}" timeLimit="${maxS}"><Number>${calleePhone}</Number></Dial></Response>`;
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.accountSid}/Calls.json`, {
          method: 'POST',
          headers: {
            Authorization: 'Basic ' + Buffer.from(`${c.accountSid}:${c.authToken}`).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ To: callerPhone, From: from!, Twiml: twiml }),
        });
        const j: any = await res.json();
        if (!res.ok) throw new Error(`Twilio ${res.status} ${j.message ?? ''}`);
        return j.sid;
      }
      case 'africastalking': {
        const c = this.cfg.get('sms.africastalking');
        const res = await fetch('https://voice.africastalking.com/call', {
          method: 'POST',
          headers: { apiKey: c.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ username: c.username, from: from!, to: callerPhone }),
        });
        const j: any = await res.json();
        const sessionId = j.entries?.[0]?.sessionId;
        if (!res.ok || !sessionId || sessionId === 'None') throw new Error(`Africa's Talking ${res.status} ${j.errorMessage ?? ''}`);
        // l'URL de rappel recevra ce sessionId quand l'appelant décroche
        await this.redis.set(`callsess:${sessionId}`, JSON.stringify({ callee: calleePhone, callId }), 'EX', 600);
        return sessionId;
      }
      case 'mock':
        this.log.log(`[Appel simulé] ${callId} : mise en relation (numéros masqués)`);
        await this.redis.set(`mockcall:${callId}`, '1', 'EX', 600);
        return `mock-${callId}`;
      default:
        throw new Error('Aucun fournisseur d’appels configuré');
    }
  }

  /** URL de rappel Africa's Talking : instructions XML quand l'appelant décroche, puis statut final */
  async atCallback(token: string, body: Record<string, string>): Promise<string> {
    const expected = this.cfg.get<string>('calls.callbackToken');
    // comparaison à temps constant (le jeton ne se devine pas caractère par caractère)
    const a = Buffer.from(String(token ?? '')), b = Buffer.from(expected ?? '');
    if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException();
    const sessionId = body.sessionId;
    const raw = sessionId ? await this.redis.get(`callsess:${sessionId}`) : null;
    if (body.isActive === '0') {
      if (raw) {
        const { callId } = JSON.parse(raw);
        await this.logs.update({ id: callId }, { status: body.status === 'Success' ? 'completed' : 'not_answered' });
        await this.redis.del(`callsess:${sessionId}`);
      }
      return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
    }
    if (!raw) return '<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>';
    const { callee } = JSON.parse(raw);
    const from = this.cfg.get<string>('calls.fromNumber');
    const maxS = this.cfg.get<number>('calls.maxDurationS')!;
    return (
      '<?xml version="1.0" encoding="UTF-8"?><Response>' +
      '<Say voice="woman">Mise en relation, veuillez patienter.</Say>' +
      `<Dial phoneNumbers="${callee}" callerId="${from}" maxDuration="${maxS}" record="false"/>` +
      '</Response>'
    );
  }
}
