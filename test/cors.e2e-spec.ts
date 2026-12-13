import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';

// CORS as a browser sees it: the Origin header in, the
// Access-Control-Allow-Origin header out. Nothing here touches the database.
const FRONTEND = 'https://kayahomes.example.com';
const SECOND = 'http://localhost:5173';
const OTHER = 'https://evil.example.com';

async function startApp(env: { NODE_ENV: string; FRONTEND_URL: string }) {
  vi.stubEnv('NODE_ENV', env.NODE_ENV);
  vi.stubEnv('FRONTEND_URL', env.FRONTEND_URL);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RateLimitGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

describe('CORS (e2e)', () => {
  afterEach(() => vi.unstubAllEnvs());

  describe('production: only the FRONTEND_URL origins', () => {
    let app: INestApplication;
    const http = () => request(app.getHttpServer());

    beforeAll(async () => {
      app = await startApp({
        NODE_ENV: 'production',
        FRONTEND_URL: `${FRONTEND}/, ${SECOND}`,
      });
    });
    afterAll(() => app.close());

    it.each([[FRONTEND], [SECOND]])('allows %s', async (origin) => {
      const res = await http()
        .get('/api/property-types')
        .set('Origin', origin)
        .expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      expect(res.headers['access-control-expose-headers']).toBe('Retry-After');
    });

    it('answers the preflight for an allowed origin', async () => {
      const res = await http()
        .options('/api/auth/login')
        .set('Origin', FRONTEND)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type,authorization')
        .expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
      expect(res.headers['access-control-allow-methods']).toContain('POST');
      expect(res.headers['access-control-allow-headers']).toBe(
        'content-type,authorization',
      );
    });

    it('gives no CORS headers to any other origin', async () => {
      const res = await http().get('/api/property-types').set('Origin', OTHER);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      const preflight = await http()
        .options('/api/auth/login')
        .set('Origin', OTHER)
        .set('Access-Control-Request-Method', 'POST');
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('still serves requests without an Origin (Postman, curl)', async () => {
      const res = await http().get('/api/property-types').expect(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('development: any origin', () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await startApp({ NODE_ENV: 'development', FRONTEND_URL: '' });
    });
    afterAll(() => app.close());

    it('allows an origin that is not in FRONTEND_URL', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/property-types')
        .set('Origin', OTHER)
        .expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(OTHER);
    });
  });
});
