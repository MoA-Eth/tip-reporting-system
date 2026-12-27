import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AuthService } from './auth/auth.service.js';
import { readCookie, SESSION_COOKIE } from './auth/session-token.js';
import { createValidationPipe } from './common/validation.js';
import type { Env } from './config/env.js';

/** Shared by main.ts and the e2e tests so both run the same configuration. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.set('trust proxy', config.get('TRUST_PROXY'));
  app.disable('x-powered-by');
  app.use(helmet());
  app.useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  app.useGlobalPipes(createValidationPipe());

  const swaggerEnabled = config.get('SWAGGER_ENABLED') ?? config.get('APP_ENV') !== 'prod';
  if (swaggerEnabled) {
    // Outside local development the API docs are for signed-in administrators only; everyone
    // else gets a plain 404, as if there were no docs. Registered before the docs' own routes.
    if (config.get('APP_ENV') !== 'dev') {
      const auth = app.get(AuthService);
      const isAdmin = async (req: Request): Promise<boolean> => {
        const token = readCookie(req, SESSION_COOKIE);
        const staff = token ? await auth.resolveSession(token, false) : null;
        return staff?.role === 'ADMIN' && !staff.mustChangePassword;
      };
      app.use(
        ['/api/docs', '/api/docs-json', '/api/docs-yaml'],
        async (req: Request, res: Response, next: NextFunction) => {
          let allowed = false;
          try {
            allowed = await isAdmin(req);
          } catch (error) {
            next(error);
            return;
          }
          if (allowed) next();
          else res.status(404).json({ statusCode: 404, message: 'Not Found' });
        },
      );
    }
    const document = new DocumentBuilder()
      .setTitle('Tip Reporting System API')
      .setDescription('Complaint collection, routing and tracking (SMS and Web channels)')
      .setVersion(config.get('APP_VERSION'))
      .addCookieAuth(SESSION_COOKIE)
      .build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, document));
  }
}
