import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// Interactive API docs at /api/docs (JSON at /api/docs-json). Every
// controller route appears automatically; request bodies come from the DTOs
// (the @nestjs/swagger build plugin in nest-cli.json reads their types).
export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('KayaHomes API')
    .setDescription(
      [
        'Philippine real estate listings (ITE 18 Final, backend track).',
        '',
        'Log in with POST /api/auth/login and use the accessToken with **Authorize**.',
        'Admins get a 2FA token first: finish with POST /api/auth/2fa/verify.',
        '',
        'Lists take `page` and `limit` (max 100) and return `{ data, total, page, limit }`.',
        'Every error has the shape `{ statusCode, error, message, path, timestamp }`.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: 'api/docs-json',
    swaggerOptions: { persistAuthorization: true },
  });
  return document;
}
