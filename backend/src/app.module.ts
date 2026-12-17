import { Controller, Get, Inject, Logger, Module, Res } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Response } from 'express';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { REDIS } from './modules/geo/redis.provider';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AdminAuditInterceptor } from './common/admin-audit.interceptor';
import { JwtModule } from '@nestjs/jwt';
import { JWT_ALGORITHM, JWT_ISSUER } from './common/jwt-keys';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, Public } from './common/auth';
import { SessionsModule } from './common/sessions.service';
import { RedisThrottlerStorage } from './common/redis-throttler.storage';
import configuration from './config/configuration';
import { ALL_ENTITIES } from './database/entities';
import { AccessModule } from './modules/access/access.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { FilesModule } from './modules/files/files.module';
import { GrowthModule } from './modules/growth/growth.module';
import { GeoModule } from './modules/geo/geo.module';
import { RedisModule } from './modules/geo/redis.provider';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { RidesModule } from './modules/rides/rides.module';
import { RoutingModule } from './modules/routing/routing.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { TrustModule } from './modules/trust/trust.module';
import { MerchantModule } from './modules/merchant/merchant.module';
import { PartnersModule } from './modules/partners/partners.module';
import { ShopsModule } from './modules/shops/shops.module';
import { RideExtensionsModule } from './modules/v9/ride-extensions.service';
import { V9Module } from './modules/v9/v9.module';

@Controller()
class HealthController {
  constructor(@InjectDataSource() private readonly ds: DataSource, @Inject(REDIS) private readonly redis: Redis) {}

  /** Racine de l'API : une page qui répond, pour les navigateurs et la supervision (rien de sensible) */
  @Public() @Get() root() {
    return { service: 'API', statut: 'en ligne', version: process.env.APP_VERSION ?? 'dev', sante: '/health', routes: '/api/v1' };
  }

  /** Vivacité : le processus répond (sonde « liveness ») */
  @Public() @Get('health') health() {
    return { status: 'ok', time: new Date().toISOString() };
  }

  /** Disponibilité : base et Redis joignables (sonde « readiness », supervision) */
  @Public() @Get('health/ready') async ready(@Res() res: Response) {
    const check = async (f: () => Promise<unknown>) => {
      const t = Date.now();
      try {
        await Promise.race([f(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 2000))]);
        return { ok: true, ms: Date.now() - t };
      } catch (e) {
        // le détail (hôtes, erreurs d'authentification) reste dans les journaux, pas sur une sonde publique
        new Logger('Health').warn((e as Error).message);
        return { ok: false, error: 'indisponible' };
      }
    };
    const [database, redis] = await Promise.all([check(() => this.ds.query('select 1')), check(() => this.redis.ping())]);
    const ok = database.ok && redis.ok;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', database, redis, dataRegion: process.env.DATA_REGION ?? null, version: process.env.APP_VERSION ?? 'dev', uptimeS: Math.round(process.uptime()) });
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        type: 'postgres',
        url: cfg.get<string>('database.url'),
        ssl: cfg.get<boolean>('database.ssl') ? { rejectUnauthorized: false } : false,
        entities: ALL_ENTITIES,
        migrations: [__dirname + '/database/migrations/*.js'],
        migrationsRun: true,
        synchronize: false,
      }),
    }),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        secret: cfg.get<string>('jwt.secret'),
        signOptions: { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER },
        verifyOptions: { algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER },
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [REDIS],
      useFactory: (redis: Redis) => ({ throttlers: [{ ttl: 60_000, limit: 300 }], storage: new RedisThrottlerStorage(redis) }),
    }),
    RedisModule,
    SessionsModule,
    GeoModule,
    RealtimeModule,
    NotificationsModule,
    RoutingModule,
    TenantsModule,
    PricingModule,
    WalletModule,
    GrowthModule,
    AuthModule,
    DispatchModule,
    PaymentsModule,
    RidesModule,
    DriversModule,
    AccessModule,
    AdminModule,
    FilesModule,
    TrustModule,
    MerchantModule,
    PartnersModule,
    ShopsModule,
    RideExtensionsModule,
    V9Module,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
  ],
})
export class AppModule {}
