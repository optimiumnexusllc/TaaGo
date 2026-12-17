import { Logger, ValidationPipe, RequestMethod } from '@nestjs/common';
import { checkDisabled } from './common/client-version';
import { invalidReviewEntries } from './common/review-accounts';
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
  if (cfg.get('env') === 'production') {
    // garde-fous de production : refus de démarrer plutôt que de tourner en mode dangereux
    const secret = String(cfg.get('jwt.secret') ?? '');
    if (!secret || secret === 'change-me-in-production' || secret.length < 32) throw new Error('JWT_SECRET (32 caractères minimum) doit être défini en production');
    const previous = cfg.get<string>('jwt.previousSecret');
    if (previous && (previous.length < 32 || previous === secret)) throw new Error('JWT_SECRET_PREVIOUS doit être l\'ancienne clé (32 caractères minimum), différente de JWT_SECRET');
    if (cfg.get('payments.mockEnabled')) throw new Error('PAYMENTS_MOCK=true est interdit en production : les paiements seraient simulés');
    if (cfg.get<string[]>('corsOrigins')?.includes('*')) throw new Error('CORS_ORIGINS doit lister les domaines autorisés en production (pas « * »)');
  }
  if (checkDisabled(cfg)) new Logger('Auth').warn('CLIENT_CHECK=off : les versions des apps mobiles ne sont plus contrôlées');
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
  app.setGlobalPrefix('api/v1', { exclude: [{ path: '/', method: RequestMethod.GET }, 'health', 'health/ready', 't/:token', 's/:code', 'c/:rideId'] });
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
  // documentation de l'API : hors production, ou sur demande explicite (API_DOCS=true)
  if (cfg.get('env') !== 'production' || process.env.API_DOCS === 'true') SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));

  const port = cfg.get<number>('port')!;
  // comptes d'examen des boutiques mal saisis : prévenir plutôt qu'ignorer en silence
  const badReview = invalidReviewEntries(process.env.STORE_REVIEW_ACCOUNTS);
  if (badReview) new Logger('Auth').warn(`STORE_REVIEW_ACCOUNTS : ${badReview} entrée(s) ignorée(s) (format « +22790000001:739214 », code de 6 chiffres non évident)`);
  await app.listen(port, '0.0.0.0');
  Logger.log(`API prête sur :${port}`, 'Bootstrap');
}
bootstrap();
