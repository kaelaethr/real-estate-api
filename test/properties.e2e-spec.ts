import { createTestApp, JPEG, type TestAccount } from './helpers.js';

describe('Lookups, locations, properties and images (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let pro: TestAccount;
  let unverified: TestAccount;
  let consumer: TestAccount;
  let admin: TestAccount;

  beforeAll(async () => {
    t = await createTestApp();
    [pro, unverified, consumer, admin] = await Promise.all([
      t.verifiedPro('pro'),
      t.account('unverified', 'PROFESSIONAL'),
      t.account('consumer'),
      t.admin('admin'),
    ]);
  });
  afterAll(() => t.close());

  describe('lookups and locations', () => {
    it('are public', async () => {
      const types = await t.http().get('/api/property-types').expect(200);
      expect(types.body.map((x: { code: string }) => x.code)).toContain(
        'HOUSE',
      );
      const listingTypes = await t.http().get('/api/listing-types').expect(200);
      const sale = listingTypes.body.find(
        (x: { code: string }) => x.code === 'SALE',
      );
      expect(
        sale.allowedStatuses.map((s: any) => s.listingStatus.code),
      ).toContain('SOLD');
      await t.http().get('/api/listing-statuses').expect(200);

      const provinces = await t
        .http()
        .get('/api/locations/provinces')
        .expect(200);
      expect(provinces.body).toHaveLength(5);
      const cities = await t
        .http()
        .get(`/api/locations/provinces/${provinces.body[0].id}/cities`)
        .expect(200);
      expect(cities.body.length).toBeGreaterThan(0);
    });

    it('only admins can add a property type', async () => {
      const body = { code: 'E2E_TYPE', name: 'E2E type' };
      await t
        .http()
        .post('/api/property-types')
        .set(t.auth(pro))
        .send(body)
        .expect(403);
      const created = await t
        .http()
        .post('/api/property-types')
        .set(t.auth(admin))
        .send(body)
        .expect(201);
      await t
        .http()
        .post('/api/property-types')
        .set(t.auth(admin))
        .send(body)
        .expect(409);
      await t
        .http()
        .patch(`/api/property-types/${created.body.id}`)
        .set(t.auth(admin))
        .send({ isActive: false })
        .expect(200);
      await t.prisma.propertyType.delete({ where: { id: created.body.id } });
    });
  });

  describe('listing lifecycle', () => {
    let id: number;

    it('creates a DRAFT, with money kept exact as a Decimal string', async () => {
      const res = await t
        .http()
        .post('/api/properties')
        .set(t.auth(pro))
        .send(await t.listingBody())
        .expect(201);
      id = res.body.id;
      expect(res.body.typeAndStatus.listingStatus.code).toBe('DRAFT');
      expect(res.body.price).toBe('4500000');
      expect(res.body.floorArea).toBe('120.5');
    });

    it('rejects bad input and other roles', async () => {
      await t
        .http()
        .post('/api/properties')
        .set(t.auth(pro))
        .send({ ...(await t.listingBody()), price: '-5' })
        .expect(400);
      await t
        .http()
        .post('/api/properties')
        .set(t.auth(consumer))
        .send(await t.listingBody())
        .expect(403);
      await t
        .http()
        .post('/api/properties')
        .send(await t.listingBody())
        .expect(401);
    });

    it("a draft isn't public, but its owner sees it", async () => {
      await t.http().get(`/api/properties/${id}`).expect(404);
      await t
        .http()
        .get(`/api/properties/mine/${id}`)
        .set(t.auth(pro))
        .expect(200);
      await t
        .http()
        .get(`/api/properties/mine/${id}`)
        .set(t.auth(unverified))
        .expect(403);
    });

    it('the checklist blocks submitting with fewer than 3 photos', async () => {
      const res = await t
        .http()
        .post(`/api/properties/${id}/submit`)
        .set(t.auth(pro))
        .expect(400);
      expect(res.body.problems).toEqual([
        'Add at least 3 photos (this listing has 0).',
      ]);
    });

    it('uploads photos, refusing files that are not images', async () => {
      await t
        .http()
        .post(`/api/properties/${id}/images`)
        .set(t.auth(pro))
        .attach('file', Buffer.from('not an image'), 'fake.jpg')
        .expect(400);
      for (const order of [1, 2, 3]) {
        const res = await t
          .http()
          .post(`/api/properties/${id}/images`)
          .set(t.auth(pro))
          .attach('file', JPEG, 'photo.jpg')
          .expect(201);
        expect(res.body.displayOrder).toBe(order);
      }
    });

    it('submits for review, then the listing is locked', async () => {
      const res = await t
        .http()
        .post(`/api/properties/${id}/submit`)
        .set(t.auth(pro))
        .expect(200);
      expect(res.body.typeAndStatus.listingStatus.code).toBe('PENDING_REVIEW');
      await t
        .http()
        .patch(`/api/properties/${id}`)
        .set(t.auth(pro))
        .send({ title: 'Changed title here' })
        .expect(400);
    });

    it('an unverified professional fails the checklist', async () => {
      const draft = await t
        .http()
        .post('/api/properties')
        .set(t.auth(unverified))
        .send(await t.listingBody())
        .expect(201);
      const res = await t
        .http()
        .post(`/api/properties/${draft.body.id}/submit`)
        .set(t.auth(unverified))
        .expect(400);
      expect(res.body.problems).toContain(
        'Your professional account must be verified by an admin first.',
      );
      await t
        .http()
        .delete(`/api/properties/${draft.body.id}`)
        .set(t.auth(unverified))
        .expect(204);
    });

    it('a RENT listing can be marked RENTED but not SOLD', async () => {
      const rent = await t.activeListing(pro, 'RENT');
      await t
        .http()
        .post(`/api/properties/${rent}/close`)
        .set(t.auth(pro))
        .send({ status: 'SOLD' })
        .expect(400);
      const res = await t
        .http()
        .post(`/api/properties/${rent}/close`)
        .set(t.auth(pro))
        .send({ status: 'RENTED' })
        .expect(200);
      expect(res.body.typeAndStatus.listingStatus.code).toBe('RENTED');
    });
  });

  describe('ownership', () => {
    it("another professional can't change, delete, close or add photos to a listing", async () => {
      const draft = await t
        .http()
        .post('/api/properties')
        .set(t.auth(pro))
        .send(await t.listingBody())
        .expect(201);
      const image = await t
        .http()
        .post(`/api/properties/${draft.body.id}/images`)
        .set(t.auth(pro))
        .attach('file', JPEG, 'photo.jpg')
        .expect(201);
      const active = await t.activeListing(pro);
      const stranger = unverified; // a different professional

      await t
        .http()
        .patch(`/api/properties/${draft.body.id}`)
        .set(t.auth(stranger))
        .send({ title: 'Not my listing at all' })
        .expect(403);
      await t
        .http()
        .delete(`/api/properties/${draft.body.id}`)
        .set(t.auth(stranger))
        .expect(403);
      await t
        .http()
        .post(`/api/properties/${draft.body.id}/submit`)
        .set(t.auth(stranger))
        .expect(403);
      await t
        .http()
        .post(`/api/properties/${active}/close`)
        .set(t.auth(stranger))
        .send({ status: 'INACTIVE' })
        .expect(403);
      await t
        .http()
        .post(`/api/properties/${draft.body.id}/images`)
        .set(t.auth(stranger))
        .attach('file', JPEG, 'photo.jpg')
        .expect(403);
      await t
        .http()
        .delete(`/api/properties/${draft.body.id}/images/${image.body.id}`)
        .set(t.auth(stranger))
        .expect(403);
    });
  });

  describe('search', () => {
    it('shows only ACTIVE listings, with filters and pagination', async () => {
      const active = await t.activeListing(pro);
      const res = await t
        .http()
        .get('/api/properties')
        .query({
          listingType: 'sale',
          propertyType: 'HOUSE',
          minPrice: '4000000',
          limit: 100,
        })
        .expect(200);
      expect(res.body).toMatchObject({ page: 1, limit: 100 });
      expect(res.body.total).toBeGreaterThanOrEqual(1);
      const ids = res.body.data.map((x: { id: number }) => x.id);
      expect(ids).toContain(active);
      for (const listing of res.body.data)
        expect(listing.typeAndStatus.listingStatus.code).toBe('ACTIVE');

      const none = await t
        .http()
        .get('/api/properties')
        .query({ maxPrice: '1' })
        .expect(200);
      expect(none.body.data.map((x: { id: number }) => x.id)).not.toContain(
        active,
      );
      await t.http().get('/api/properties').query({ limit: 101 }).expect(400);
      await t.http().get(`/api/properties/${active}`).expect(200);
    });
  });
});
