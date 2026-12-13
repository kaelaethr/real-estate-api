import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// What Render relies on: the health check, and the real client IP behind its
// proxy. The app runs as in production (NODE_ENV=production) with the real
// rate limits; nothing here creates accounts.
const nobody = `e2e-${randomUUID().slice(0, 8)}-nobody@example.test`;

describe('Deployment (e2e)', () => {
  let app: INestApplication;

  const http = () => request(app.getHttpServer());
  const login = (forwardedFor: string) =>
    http()
      .post('/api/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ email: nobody, password: 'wrong-password' });
  const statuses = async (n: number, send: () => request.Test) => {
    const result: number[] = [];
    for (let i = 0; i < n; i++) result.push((await send()).status);
    return result;
  };

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TRUST_PROXY_HOPS', '');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ sendOtpEmail: async () => {} })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('GET /api/health answers without a token and checks the database', async () => {
    const res = await http().get('/api/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'up' });
  });

  it('the health check is never rate limited', async () => {
    const results = await statuses(110, () => http().get('/api/health'));
    expect(results.every((s) => s === 200)).toBe(true);
  });

  it('answers 503 when the database is unreachable', async () => {
    const prisma = app.get(PrismaService);
    const spy = vi
      .spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('connection refused'));
    const res = await http().get('/api/health').expect(503);
    expect(res.body.message).toBe('The database is not reachable.');
    expect(JSON.stringify(res.body)).not.toContain('connection refused');
    spy.mockRestore();
  });

  it('counts rate limits per client IP from the proxy header', async () => {
    // Client A uses up its 5 logins a minute...
    expect(await statuses(5, () => login('203.0.113.10'))).toEqual([
      401, 401, 401, 401, 401,
    ]);
    await login('203.0.113.10').expect(429);
    // ...which doesn't block client B behind the same proxy
    await login('203.0.113.20').expect(401);
  });

  it('a client cannot dodge the limit by faking X-Forwarded-For', async () => {
    // The proxy appends the real IP last; whatever the client wrote in front
    // of it is ignored, so a new fake value each time doesn't reset the count
    const fake = (i: number) => `198.51.100.${i}, 203.0.113.30`;
    let i = 0;
    expect(await statuses(5, () => login(fake(i++)))).toEqual([
      401, 401, 401, 401, 401,
    ]);
    await login(fake(i++)).expect(429);
  });
});
