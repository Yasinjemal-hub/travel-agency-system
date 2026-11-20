import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { assertSecureConfig, parseTrustProxy } from './common/config/secure-config';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { PrismaService } from './prisma/prisma.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  // Refuse to run in production with a guessable JWT secret, a default database password, an http front end...
  // (elsewhere the same problems are only reported). Reads the merged environment: process env + .env.
  const insecure = assertSecureConfig({
    NODE_ENV: config.get('NODE_ENV'),
    JWT_SECRET: config.get('JWT_SECRET'),
    DATABASE_URL: config.get('DATABASE_URL'),
    FRONTEND_URL: config.get('FRONTEND_URL'),
    JWT_ACCESS_EXPIRY: config.get('JWT_ACCESS_EXPIRY'),
  });
  for (const p of insecure) console.warn(`⚠ configuration: ${p.setting} ${p.problem}`);

  // request.ip must be the real client (rate limiting, audit log) when a reverse proxy is in front: say how many hops.
  const trustProxy = parseTrustProxy(config.get('TRUST_PROXY'));
  if (trustProxy !== false) (app as any).set('trust proxy', trustProxy);

  // Security headers (SEC-04)
  app.use(helmet());

  // Cookie parsing middleware for refresh tokens (SEC-02)
  app.use((req: any, _res: any, next: any) => {
    req.cookies = req.cookies || {};
    if (req.headers.cookie) {
      req.headers.cookie.split(';').forEach((cookie: string) => {
        const [name, ...rest] = cookie.trim().split('=');
        if (name) {
          try {
            req.cookies[name] = decodeURIComponent(rest.join('='));
          } catch {
            // a malformed %-sequence in a cookie we do not control must not crash the request: ignore that cookie
          }
        }
      });
    }
    next();
  });

  // CORS - limited to portal domain (SEC-04)
  app.enableCors({
    origin: config.get('FRONTEND_URL', 'http://localhost:5173'),
    credentials: true,
  });

  // Global prefix: /api/v1
  app.setGlobalPrefix(config.get('API_PREFIX', 'api/v1'));

  // Global validation pipe with Zod/class-validator validation (SEC-06)
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Global exception filter for consistent error JSON (SRS §5.2)
  app.useGlobalFilters(new HttpExceptionFilter());

  // Swagger/OpenAPI (non-production)
  if (config.get('NODE_ENV') !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Travel Agency CMS API')
      .setDescription('REST API for Travel Agency Customer Management System')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  // Prisma shutdown hook
  const prismaService = app.get(PrismaService);
  await prismaService.enableShutdownHooks(app);

  const port = config.get('PORT', 3000);
  await app.listen(port);
  console.log(`🚀 Travel Agency CMS API running on http://localhost:${port}`);
  console.log(`📚 API docs: http://localhost:${port}/api/docs`);
}
bootstrap();
