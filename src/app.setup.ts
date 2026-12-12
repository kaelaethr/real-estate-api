import { INestApplication, ValidationPipe } from '@nestjs/common';

// App-wide settings, shared by main.ts and the end-to-end tests so the tests
// run against exactly the same configuration as the real server.
export function configureApp(app: INestApplication): void {
  // Every route lives under /api (e.g. POST /api/auth/login)
  app.setGlobalPrefix('api');

  // Every request body is checked against its DTO before a controller sees it
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties the DTO doesn't declare...
      forbidNonWhitelisted: true, // ...and reject the request instead (400), so `"role": "ADMIN"` can't slip through
      transform: true, // give controllers real DTO instances with converted types
    }),
  );

  // Lets onModuleDestroy hooks run on SIGTERM/SIGINT (e.g. to close the DB pool)
  app.enableShutdownHooks();
}
