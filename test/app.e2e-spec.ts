import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { IsEmail } from 'class-validator';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';
import { Public } from './../src/common/decorators/public.decorator.js';

// A throwaway route, only in this test, to prove the global validation pipe works
class EchoDto {
  @IsEmail()
  email!: string;
}

@Controller('test-echo')
class EchoController {
  @Public()
  @Post()
  echo(@Body() body: EchoDto) {
    return body;
  }
}

describe('App setup (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [EchoController],
    })
      // Rate limits are tested on their own in auth-rate-limits.e2e-spec.ts
      .overrideProvider(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves routes under /api', async () => {
    await request(app.getHttpServer())
      .get('/api')
      .expect(200)
      .expect('Hello World!');
    await request(app.getHttpServer()).get('/').expect(404);
  });

  it('accepts a valid body', async () => {
    await request(app.getHttpServer())
      .post('/api/test-echo')
      .send({ email: 'a@example.com' })
      .expect(201, { email: 'a@example.com' });
  });

  it('rejects invalid input with 400', async () => {
    await request(app.getHttpServer())
      .post('/api/test-echo')
      .send({ email: 'not-an-email' })
      .expect(400);
  });

  it('rejects fields the DTO does not declare with 400', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/test-echo')
      .send({ email: 'a@example.com', role: 'ADMIN' })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain(
      'property role should not exist',
    );
  });
});
