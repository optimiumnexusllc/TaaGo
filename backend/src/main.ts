import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { RedisIoAdapter } from './common/redis-io.adapter';
import { randomUUID } from 'crypto';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const cfg = app.get(ConfigService);
  if (cfg.get('env') === 'production' && cfg.get('jwt.secret') === 'change-me-in-production') {
    throw new Error('JWT_SECRET doit être défini en production');
  }
  app.set('trust proxy', 1);
  const io = new RedisIoAdapter(app, cfg.get<string>('redisUrl')!);
  await io.connect();
  app.useWebSocketAdapter(io);
  // identifiant de requête + journal d'accès (méthode, chemin, statut, durée)
  const http = new Logger('HTTP');
  app.use((req: any, res: any, next: () => void) => {
    const id = (req.headers['x-request-id'] as string) || randomUUID();
    const t = Date.now();
    res.setHeader('X-Request-Id', id);
    res.on('finish', () => {
      if (req.path?.startsWith('/health')) return;
      const line = `${req.method} ${req.originalUrl?.split('?')[0]} ${res.statusCode} ${Date.now() - t}ms id=${id}`;
      if (res.statusCode >= 500) http.error(line);
      else if (res.statusCode >= 400) http.warn(line);
      else if (cfg.get('env') !== 'production') http.debug(line);
    });
    next();
  });
  app.use(helmet({ contentSecurityPolicy: false }));
  const origins = cfg.get<string[]>('corsOrigins')!;
  app.enableCors({ origin: origins.includes('*') ? true : origins, credentials: true });
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready', 't/:token', 's/:code'] });
  // fichiers publics de la marque (logo, icônes, image de partage)
  app.useStaticAssets(require('path').join(process.cwd(), 'public'), { maxAge: '7d' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();

  const doc = new DocumentBuilder()
    .setTitle('API Taago')
    .setDescription('Plateforme VTC multi-marque (white label). En-tête X-Tenant requis pour l’authentification mobile.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));

  const port = cfg.get<number>('port')!;
  await app.listen(port, '0.0.0.0');
  Logger.log(`API prête sur :${port} — documentation sur /docs`, 'Bootstrap');
}
bootstrap();
