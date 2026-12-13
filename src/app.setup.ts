import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { corsOptions } from './config/cors.js';

// App-wide settings, shared by main.ts and the end-to-end tests so the tests
// run against exactly the same configuration as the real server.
export function configureApp(app: INestApplication): void {
  // Every route lives under /api (e.g. POST /api/auth/login)
  app.setGlobalPrefix('api');

  // Browsers: only the frontend's origins (FRONTEND_URL); any in development
  app.enableCors(corsOptions());

  // Every request body is checked against its DTO before a controller sees it
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties the DTO doesn't declare...
      forbidNonWhitelisted: true, // ...and reject the request instead (400), so `"role": "ADMIN"` can't slip through
      transform: true, // give controllers real DTO instances with converted types
    }),
  );

  // One error format for every error, including unexpected ones
  app.useGlobalFilters(new AllExceptionsFilter());

  // Lets onModuleDestroy hooks run on SIGTERM/SIGINT (e.g. to close the DB pool)
  app.enableShutdownHooks();

  // On Render, requests arrive through one proxy that puts the real client IP
  // in X-Forwarded-For. Trusting that one hop gives rate limits each user's
  // own IP instead of the proxy's (which would make everyone share one
  // limit). Off elsewhere: without a proxy, a client could fake the header.
  // TRUST_PROXY_HOPS (optional) changes the number of hops if the check in
  // docs/deploy.md shows Render needs another value.
  if (process.env.NODE_ENV === 'production') {
    app
      .getHttpAdapter()
      .getInstance()
      .set('trust proxy', trustProxyHops(process.env.TRUST_PROXY_HOPS));
  }
}

// A whole number from 0 to 5; anything else falls back to 1
export function trustProxyHops(value: string | undefined): number {
  const hops = Number(value);
  return Number.isInteger(hops) && hops >= 0 && hops <= 5 && value?.trim()
    ? hops
    : 1;
}
