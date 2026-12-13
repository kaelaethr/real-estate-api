// Load .env first, before any module reads process.env. On Render there is no
// .env file and the real environment variables are used instead.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { validateEnv } from './config/env.js';
import { setupSwagger } from './swagger.js';

async function bootstrap() {
  validateEnv();
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  setupSwagger(app);
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
