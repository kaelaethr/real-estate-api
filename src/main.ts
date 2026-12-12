// Load .env first, before any module reads process.env. On Render there is no
// .env file and the real environment variables are used instead.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Lets onModuleDestroy hooks run on SIGTERM/SIGINT (e.g. to close the DB pool)
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
