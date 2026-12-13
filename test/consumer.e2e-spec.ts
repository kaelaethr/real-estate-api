import { createTestApp, type TestAccount } from './helpers.js';

const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

describe('Favorites, inquiries, viewings and strikes (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let pro: TestAccount;
  let other: TestAccount;
  let consumer: TestAccount;
  let noPhone: TestAccount;
  let listing: number;

  beforeAll(async () => {
    t = await createTestApp();
    [pro, other, consumer, noPhone] = await Promise.all([
      t.verifiedPro('pro'),
      t.verifiedPro('other'),
      t.account('consumer', 'CONSUMER', { phone: '09181234567' }),
      t.account('nophone'),
    ]);
    listing = await t.activeListing(pro);
  });
  afterAll(() => t.close());

  const book = (who: TestAccount, hours: number, property = listing) =>
    t
      .http()
      .post(`/api/properties/${property}/viewings`)
      .set(t.auth(who))
      .send({ scheduledAt: inHours(hours) });
  const act = (who: TestAccount, id: number, action: string, body = {}) =>
    t.http().post(`/api/viewings/${id}/${action}`).set(t.auth(who)).send(body);
  // Move a viewing's timestamps into the past, keeping the 3-hour CHECK
  const backdate = (
    id: number,
    createdHoursAgo: number,
    scheduledInHours: number,
  ) =>
    t.prisma.viewing.update({
      where: { id },
      data: {
        createdAt: new Date(Date.now() - createdHoursAgo * HOUR),
        scheduledAt: new Date(Date.now() + scheduledInHours * HOUR),
      },
    });

  describe('favorites', () => {
    it('adds, lists and removes a favorite', async () => {
      await t
        .http()
        .post(`/api/favorites/${listing}`)
        .set(t.auth(consumer))
        .expect(201);
      await t
        .http()
        .post(`/api/favorites/${listing}`)
        .set(t.auth(consumer))
        .expect(409);
      const list = await t
        .http()
        .get('/api/favorites')
        .set(t.auth(consumer))
        .expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.data[0].property.id).toBe(listing);
      await t
        .http()
        .delete(`/api/favorites/${listing}`)
        .set(t.auth(consumer))
        .expect(204);
      await t
        .http()
        .delete(`/api/favorites/${listing}`)
        .set(t.auth(consumer))
        .expect(404);
      await t
        .http()
        .post(`/api/favorites/${listing}`)
        .set(t.auth(pro))
        .expect(403);
    });
  });

  describe('inquiries', () => {
    it('a consumer asks, and only the owner can update the status', async () => {
      const created = await t
        .http()
        .post(`/api/properties/${listing}/inquiries`)
        .set(t.auth(consumer))
        .send({ message: 'Is the price negotiable?' })
        .expect(201);
      expect(created.body.inquiryStatus).toBe('NEW');
      const received = await t
        .http()
        .get('/api/inquiries/received')
        .set(t.auth(pro))
        .expect(200);
      expect(received.body.data[0].user.email).toBe(consumer.email);
      await t
        .http()
        .patch(`/api/inquiries/${created.body.id}/status`)
        .set(t.auth(other))
        .send({ status: 'READ' })
        .expect(403);
      await t
        .http()
        .patch(`/api/inquiries/${created.body.id}/status`)
        .set(t.auth(pro))
        .send({ status: 'RESPONDED' })
        .expect(200);
      const mine = await t
        .http()
        .get('/api/inquiries/mine')
        .set(t.auth(consumer))
        .expect(200);
      expect(mine.body.data[0].inquiryStatus).toBe('RESPONDED');
    });
  });

  describe('viewings', () => {
    it('needs a phone number and 3 hours notice', async () => {
      await book(noPhone, 24).expect(403);
      await t
        .http()
        .patch('/api/users/me')
        .set(t.auth(noPhone))
        .send({ phone: 'abc' })
        .expect(400);
      await book(consumer, 2).expect(400);
    });

    it('shares phone numbers only after the professional confirms', async () => {
      const res = await book(consumer, 72).expect(201);
      expect(res.body.status).toBe('REQUESTED');
      expect(res.body.professional.phone).toBeNull();
      await book(consumer, 80).expect(409); // one open viewing per listing
      await act(other, res.body.id, 'confirm').expect(403);
      const confirmed = await act(pro, res.body.id, 'confirm').expect(200);
      expect(confirmed.body.status).toBe('CONFIRMED');
      expect(confirmed.body.professional.phone).toBe('09171234567');
      expect(confirmed.body.consumer.phone).toBe('09181234567');
      // More than 48 hours before: a free cancellation
      const cancelled = await act(consumer, res.body.id, 'cancel').expect(200);
      expect(cancelled.body.strike).toBeNull();
    });

    it('a late cancellation gives 1 point; within the grace hour gives none', async () => {
      const grace = await book(consumer, 10).expect(201);
      expect(
        (await act(consumer, grace.body.id, 'cancel').expect(200)).body.strike,
      ).toBeNull();

      const late = await book(consumer, 10).expect(201);
      await backdate(late.body.id, 2, 10); // booked 2 hours ago
      const res = await act(consumer, late.body.id, 'cancel', {
        reason: 'Busy',
      }).expect(200);
      expect(res.body.strike).toMatchObject({
        strike: { reason: 'LATE_CANCEL', points: 1 },
        activePoints: 1,
      });
    });

    it('a no-show gives 2 points and the consumer is banned at 3; they can dispute it', async () => {
      const res = await book(consumer, 10).expect(201);
      await act(pro, res.body.id, 'confirm').expect(200);
      await act(pro, res.body.id, 'no-show').expect(400); // not yet
      await backdate(res.body.id, 10, -1); // the viewing was an hour ago
      const noShow = await act(pro, res.body.id, 'no-show').expect(200);
      expect(noShow.body.strike).toMatchObject({
        strike: { reason: 'NO_SHOW', points: 2 },
        activePoints: 3,
        consequence: 'booking-ban',
      });
      await book(consumer, 24).expect(403); // banned for 30 days

      const strikeId = noShow.body.strike.strike.id;
      await t
        .http()
        .post(`/api/strikes/${strikeId}/dispute`)
        .set(t.auth(pro))
        .send({ reason: 'Not mine to dispute.' })
        .expect(403);
      const disputed = await t
        .http()
        .post(`/api/strikes/${strikeId}/dispute`)
        .set(t.auth(consumer))
        .send({ reason: 'I was there; the agent was late.' })
        .expect(200);
      expect(disputed.body.disputedAt).toBeTruthy();
      await t
        .http()
        .post(`/api/strikes/${strikeId}/dispute`)
        .set(t.auth(consumer))
        .send({ reason: 'Disputing it twice.' })
        .expect(409);
      const mine = await t
        .http()
        .get('/api/strikes/mine')
        .set(t.auth(consumer))
        .expect(200);
      expect(mine.body.activePoints).toBe(3);
    });

    it("a professional's cancellation counts from the confirmation", async () => {
      const second = await t.activeListing(pro);
      const fresh = await t.account('fresh', 'CONSUMER', {
        phone: '09191234567',
      });
      const res = await book(fresh, 10, second).expect(201);
      await act(pro, res.body.id, 'cancel').expect(400); // decline a request instead
      await act(pro, res.body.id, 'confirm').expect(200);
      await t.prisma.viewing.update({
        where: { id: res.body.id },
        data: { confirmedAt: new Date(Date.now() - 2 * HOUR) },
      });
      const cancelled = await act(pro, res.body.id, 'cancel').expect(200);
      expect(cancelled.body.strike).toMatchObject({
        strike: { reason: 'LATE_CANCEL', points: 1, userId: pro.id },
      });
    });
  });
});
