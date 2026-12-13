import type { OpenAPIObject } from '@nestjs/swagger';
import { setupSwagger } from './../src/swagger.js';
import { createTestApp } from './helpers.js';

describe('Swagger docs and the error format (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let document: OpenAPIObject;

  beforeAll(async () => {
    t = await createTestApp();
    document = setupSwagger(t.app);
  });
  afterAll(() => t.close());

  it('documents every route of the API', async () => {
    const documented = new Set<string>();
    for (const [path, item] of Object.entries(document.paths))
      for (const method of Object.keys(item))
        documented.add(`${method} ${path}`);

    // Every route Express knows about must be in the document
    const router = t.app.getHttpAdapter().getInstance().router;
    const routes: string[] = router.stack
      .filter((layer: any) => layer.route?.path?.startsWith('/api'))
      .flatMap((layer: any) =>
        Object.keys(layer.route.methods).map(
          (method) =>
            `${method} ${layer.route.path.replace(/:(\w+)/g, '{$1}')}`,
        ),
      )
      .filter((route: string) => !route.includes('/api/docs'));
    expect(routes.length).toBeGreaterThan(50);
    expect(routes.filter((route) => !documented.has(route))).toEqual([]);
  });

  it('every error has the same shape', async () => {
    const cases = [
      [await t.http().get('/api/auth/me'), 401],
      [await t.http().get('/api/properties/not-a-number'), 400],
      [await t.http().get('/api/properties/999999999'), 404],
      // Too big for an INTEGER id: 400, not a database error (500)
      [await t.http().get('/api/properties/99999999999'), 400],
      [await t.http().get('/api/properties/0'), 400],
      [await t.http().post('/api/auth/login').send({ email: 'x' }), 400],
    ] as const;
    for (const [res, status] of cases) {
      expect(res.status).toBe(status);
      expect(res.body).toEqual(
        expect.objectContaining({
          statusCode: status,
          error: expect.any(String),
          message: expect.anything(),
          path: expect.stringMatching(/^\/api\//),
          timestamp: expect.any(String),
        }),
      );
    }
    // Validation errors list every problem
    // The login case (last) is a validation error
    expect(Array.isArray(cases[cases.length - 1][0].body.message)).toBe(true);
  });
});
