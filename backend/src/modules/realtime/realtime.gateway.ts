import { Inject, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SessionsService } from '../../common/sessions.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { verifyJwt } from '../../common/jwt-keys';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuthUser, PERMISSION_RESOLVER, PermissionResolver } from '../../common/auth';
import { Ride, UserRole } from '../../database/entities';

/**
 * Canal temps réel (Socket.IO, namespace /rt). Authentification par le même JWT
 * que l'API : io(url + '/rt', { auth: { token } }).
 * Salles : user:{userId}, driver:{driverId}, ride:{rideId}, admin:{tenantId}, admin:all
 */
@WebSocketGateway({ namespace: '/rt', cors: { origin: '*' } })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly log = new Logger('Realtime');
  @WebSocketServer() server!: Server;
  /** Branché par DriversService pour éviter une dépendance circulaire */
  onDriverLocation?: (user: AuthUser, p: { lat: number; lng: number; heading?: number }) => Promise<void>;

  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: SessionsService,
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(PERMISSION_RESOLVER) private readonly access: PermissionResolver,
    private readonly cfg: ConfigService,
  ) {
    this.sessions.onRevoke = (userId) => this.server?.in(`user:${userId}`).disconnectSockets(true);
  }

  /** Un chauffeur qui se désiste ne suit plus la course (positions du chauffeur suivant) */
  leaveRide(driverId: string, rideId: string) {
    this.server?.in(`driver:${driverId}`).socketsLeave(`ride:${rideId}`);
  }

  async handleConnection(socket: Socket) {
    try {
      // jeton uniquement dans le message d'ouverture : jamais dans l'adresse, qui finit dans les journaux
      const token = String(socket.handshake.auth?.token ?? '');
      const user = verifyJwt<AuthUser & { typ: string }>(this.jwt, this.cfg, token);
      if (user.typ !== 'access') throw new Error();
      if (!(await this.sessions.isValid(user.sub, user.tv))) throw new Error('session révoquée');
      if (user.enr) throw new Error('double authentification à activer');
      socket.data.user = user;
      socket.join(`user:${user.sub}`);
      if (user.driverId) socket.join(`driver:${user.driverId}`);
      // flux en direct de la marque : réservé à l'équipe qui a accès au tableau de bord
      if ([UserRole.ADMIN, UserRole.SUPPORT].includes(user.role) && user.tenantId && (await this.access.permissionsOf(user)).has('dashboard.read')) socket.join(`admin:${user.tenantId}`);
      if (user.role === UserRole.SUPERADMIN) socket.join('admin:all');
    } catch {
      socket.emit('error', { message: 'unauthorized' });
      socket.disconnect(true);
    }
  }

  /** Suivi en direct d'une course : réservé au passager, au chauffeur et au support de la marque */
  @SubscribeMessage('ride:watch')
  async watch(@ConnectedSocket() s: Socket, @MessageBody() body: { rideId: string }) {
    const user: AuthUser = s.data.user;
    const id = String(body?.rideId ?? '');
    if (!user || !/^[0-9a-f-]{36}$/i.test(id)) return { ok: false };
    const ride = await this.ds.getRepository(Ride).findOne({ where: { id }, select: ['id', 'tenantId', 'passengerId', 'driverId'] });
    const staff = user.role === UserRole.SUPERADMIN || ([UserRole.ADMIN, UserRole.SUPPORT].includes(user.role) && user.tenantId === ride?.tenantId && (await this.access.permissionsOf(user)).has('rides.read'));
    const allowed = !!ride && (ride.passengerId === user.sub || (!!user.driverId && ride.driverId === user.driverId) || staff);
    if (!allowed) return { ok: false, error: 'forbidden' };
    s.join(`ride:${id}`);
    return { ok: true };
  }

  @SubscribeMessage('driver:location')
  async location(@ConnectedSocket() s: Socket, @MessageBody() body: { lat: number; lng: number; heading?: number }) {
    const user: AuthUser = s.data.user;
    if (!user?.driverId || typeof body?.lat !== 'number' || typeof body?.lng !== 'number') return { ok: false };
    await this.onDriverLocation?.(user, body);
    return { ok: true };
  }

  toUser(userId: string, event: string, data: unknown) {
    this.server.to(`user:${userId}`).emit(event, data);
  }
  toDriver(driverId: string, event: string, data: unknown) {
    this.server.to(`driver:${driverId}`).emit(event, data);
  }
  toRide(rideId: string, event: string, data: unknown) {
    this.server.to(`ride:${rideId}`).emit(event, data);
  }
  toAdmins(tenantId: string, event: string, data: unknown) {
    this.server.to(`admin:${tenantId}`).to('admin:all').emit(event, data);
  }
}
