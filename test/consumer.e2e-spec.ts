import { createTestApp, type TestAccount } from './helpers.js';

const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

// Every test makes its own consumer, so no test depends on the strike
// points another test left behind (each one passes when run on its own)
describe('Favorites, inquiries, viewings and strikes (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let pro: TestAccount;
  let other: TestAccount;
  let listing: number;
  let n = 0;

  beforeAll(async () => {
    t = await createTestApp();
    [pro, other] = await Promise.all([
      t.verifiedPro('pro'),
      t.verifiedPro('other'),
    ]);
    listing = await t.activeListing(pro);
  });
  afterAll(() => t.close());

  const newConsumer = () =>
    t.account(`consumer${++n}`, 'CONSUMER', { phone: '09181234567' });
  const book = (who: TestAccount, hours: number, property = listing) =>
    t
      .http()
      .post(`/api/properties/${property}/viewings`)
      .set(t.auth(who))
      .send({ scheduledAt: inHours(hours) });
  const act = (who: TestAccount, id: number, action: string, body = {}) =>
    t.http().post(`/api/viewings/${id}/${action}`).set(t.auth(who)).send(body);
  // Move a viewing's timestamps, keeping the 3-hour CHECK (scheduled_at is
  // at least 3 hours after created_at)
  const setTimes = (
    id: number,
    times: {
      bookedHoursAgo: number;
      inHours: number;
      confirmedHoursAgo?: number;
    },
  ) =>
    t.prisma.viewing.update({
      where: { id },
      data: {
        createdAt: new Date(Date.now() - times.bookedHoursAgo * HOUR),
        scheduledAt: new Date(Date.now() + times.inHours * HOUR),
        ...(times.confirmedHoursAgo !== undefined && {
          confirmedAt: new Date(Date.now() - times.confirmedHoursAgo * HOUR),
        }),
      },
    });
  const strikesOf = (userId: number) =>
    t.prisma.strike.findMany({ where: { userId } });
  // A CONFIRMED viewing whose timestamps are then set as given
  async function confirmedViewing(
    consumer: TestAccount,
    times: Parameters<typeof setTimes>[1],
    property = listing,
  ) {
    const res = await book(consumer, 72, property).expect(201);
    await act(pro, res.body.id, 'confirm').expect(200);
    await setTimes(res.body.id, times);
    return res.body.id as number;
  }

  describe('favorites', () => {
    it('adds, lists and removes a favorite', async () => {
      const consumer = await newConsumer();
      const add = () =>
        t.http().post(`/api/favorites/${listing}`).set(t.auth(consumer));
      await add().expect(201);
      await add().expect(409);
      const list = await t
        .http()
        .get('/api/favorites')
        .set(t.auth(consumer))
        .expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.data[0].property.id).toBe(listing);
      const remove = () =>
        t.http().delete(`/api/favorites/${listing}`).set(t.auth(consumer));
      await remove().expect(204);
      await remove().expect(404);
      await t
        .http()
        .post(`/api/favorites/${listing}`)
        .set(t.auth(pro))
        .expect(403);
    });
  });

  describe('inquiries', () => {
    it('a consumer asks, and only the owner can update the status', async () => {
      const consumer = await newConsumer();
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
        .query({ limit: 100 })
        .set(t.auth(pro))
        .expect(200);
      const mineReceived = received.body.data.find(
        (i: { id: number }) => i.id === created.body.id,
      );
      expect(mineReceived.user.email).toBe(consumer.email); // kept visible
      const setStatus = (who: TestAccount) =>
        t
          .http()
          .patch(`/api/inquiries/${created.body.id}/status`)
          .set(t.auth(who))
          .send({ status: 'RESPONDED' });
      await setStatus(other).expect(403);
      await setStatus(pro).expect(200);
      const mine = await t
        .http()
        .get('/api/inquiries/mine')
        .set(t.auth(consumer))
        .expect(200);
      expect(mine.body.data[0].inquiryStatus).toBe('RESPONDED');
    });
  });

  describe('booking', () => {
    it('needs a phone number, 3 hours notice and a time zone', async () => {
      const noPhone = await t.account(`nophone${++n}`);
      await book(noPhone, 24).expect(403);
      await t
        .http()
        .patch('/api/users/me')
        .set(t.auth(noPhone))
        .send({ phone: 'abc' })
        .expect(400);

      const consumer = await newConsumer();
      await book(consumer, 2).expect(400);
      for (const scheduledAt of ['2027-01-15T14:00:00', '2027-01-15']) {
        const res = await t
          .http()
          .post(`/api/properties/${listing}/viewings`)
          .set(t.auth(consumer))
          .send({ scheduledAt })
          .expect(400);
        expect(String(res.body.message)).toMatch(/time zone/);
      }
    });

    it('accepts a booking just over 3 hours ahead (one clock for both checks)', async () => {
      const consumer = await newConsumer();
      const res = await t
        .http()
        .post(`/api/properties/${listing}/viewings`)
        .set(t.auth(consumer))
        .send({
          scheduledAt: new Date(Date.now() + 3 * HOUR + 2000).toISOString(),
        })
        .expect(201);
      expect(res.body.status).toBe('REQUESTED');
    });

    it('two bookings sent at once make only one open viewing', async () => {
      const consumer = await newConsumer();
      const results = await Promise.all([
        book(consumer, 30),
        book(consumer, 40),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });
  });

  describe('confirming and contact details', () => {
    it('phones stay hidden from both sides until the professional confirms', async () => {
      const consumer = await newConsumer();
      const res = await book(consumer, 72).expect(201);
      expect(res.body.professional.phone).toBeNull();
      const before = await t
        .http()
        .get('/api/viewings/received')
        .query({ limit: 100 })
        .set(t.auth(pro))
        .expect(200);
      const requested = before.body.data.find(
        (v: { id: number }) => v.id === res.body.id,
      );
      expect(requested.consumer.phone).toBeNull();

      await act(other, res.body.id, 'confirm').expect(403);
      const confirmed = await act(pro, res.body.id, 'confirm').expect(200);
      expect(confirmed.body.professional.phone).toBe('09171234567');
      expect(confirmed.body.consumer.phone).toBe('09181234567');
    });
  });

  describe('cancellation policy', () => {
    it('cancelling a request that was never confirmed is free, even late', async () => {
      const consumer = await newConsumer();
      const res = await book(consumer, 10).expect(201);
      await setTimes(res.body.id, { bookedHoursAgo: 5, inHours: 1 }); // last minute
      const cancelled = await act(consumer, res.body.id, 'cancel').expect(200);
      expect(cancelled.body.strike).toBeNull();
      expect(await strikesOf(consumer.id)).toHaveLength(0);
    });

    it('a request nobody answered can be cancelled after its time, so the consumer can book again', async () => {
      const consumer = await newConsumer();
      const res = await book(consumer, 10).expect(201);
      await setTimes(res.body.id, { bookedHoursAgo: 10, inHours: -2 });
      await book(consumer, 20).expect(409); // still open
      await act(consumer, res.body.id, 'cancel').expect(200);
      await book(consumer, 20).expect(201);
    });

    it('a confirmed viewing: free more than 48 hours before', async () => {
      const consumer = await newConsumer();
      const id = await confirmedViewing(consumer, {
        bookedHoursAgo: 2,
        inHours: 60,
      });
      expect(
        (await act(consumer, id, 'cancel').expect(200)).body.strike,
      ).toBeNull();
    });

    it('a confirmed viewing: 1 point between 2 and 48 hours before', async () => {
      const consumer = await newConsumer();
      const id = await confirmedViewing(consumer, {
        bookedHoursAgo: 2,
        inHours: 10,
      });
      const res = await act(consumer, id, 'cancel', { reason: 'Busy' }).expect(
        200,
      );
      expect(res.body.strike).toMatchObject({
        strike: { reason: 'LATE_CANCEL', points: 1 },
        activePoints: 1,
      });
    });

    it('a confirmed viewing: 2 points less than 2 hours before', async () => {
      const consumer = await newConsumer();
      const id = await confirmedViewing(consumer, {
        bookedHoursAgo: 5,
        inHours: 1.5,
      });
      const res = await act(consumer, id, 'cancel').expect(200);
      expect(res.body.strike).toMatchObject({
        strike: { reason: 'LAST_MINUTE_CANCEL', points: 2 },
      });
    });

    it('cancelling twice at the same moment gives one strike, not two', async () => {
      const consumer = await newConsumer();
      const id = await confirmedViewing(consumer, {
        bookedHoursAgo: 2,
        inHours: 10,
      });
      const results = await Promise.all([
        act(consumer, id, 'cancel'),
        act(consumer, id, 'cancel'),
      ]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await strikesOf(consumer.id)).toHaveLength(1);
    });

    it("a professional's cancellation counts from the confirmation", async () => {
      const consumer = await newConsumer();
      const res = await book(consumer, 30).expect(201);
      await act(pro, res.body.id, 'cancel').expect(400); // decline a request instead
      await act(pro, res.body.id, 'confirm').expect(200);
      await setTimes(res.body.id, {
        bookedHoursAgo: 3,
        inHours: 10,
        confirmedHoursAgo: 2,
      });
      const cancelled = await act(pro, res.body.id, 'cancel').expect(200);
      expect(cancelled.body.strike).toMatchObject({
        strike: { reason: 'LATE_CANCEL', points: 1, userId: pro.id },
      });
      await t.prisma.strike.deleteMany({ where: { userId: pro.id } });
    });
  });

  describe('no-shows, bans and disputes', () => {
    it('a no-show gives 2 points; with 1 point already, the consumer is banned', async () => {
      const consumer = await newConsumer();
      const late = await confirmedViewing(consumer, {
        bookedHoursAgo: 2,
        inHours: 10,
      });
      await act(consumer, late, 'cancel').expect(200); // 1 point

      const id = await confirmedViewing(
        consumer,
        { bookedHoursAgo: 4, inHours: 1 },
        await t.activeListing(pro),
      );
      await act(pro, id, 'no-show').expect(400); // not yet
      await setTimes(id, { bookedHoursAgo: 10, inHours: -1 });
      const noShow = await act(pro, id, 'no-show').expect(200);
      // The professional gets the viewing back, not the consumer's record
      expect(noShow.body.status).toBe('NO_SHOW');
      expect(noShow.body).not.toHaveProperty('strike');
      expect(noShow.body).not.toHaveProperty('activePoints');

      await book(consumer, 24).expect(403); // banned for 30 days
      const mine = await t
        .http()
        .get('/api/strikes/mine')
        .set(t.auth(consumer))
        .expect(200);
      expect(mine.body.standing).toMatchObject({
        activePoints: 3,
        consequence: 'booking-ban',
      });
      expect(mine.body.standing.bookingBannedUntil).toBeTruthy();
      // No admin ids in the user's own view
      for (const strike of mine.body.data) {
        expect(strike).not.toHaveProperty('issuedById');
        expect(strike).not.toHaveProperty('waivedById');
      }

      const strikeId = mine.body.data.find(
        (s: { reason: string }) => s.reason === 'NO_SHOW',
      ).id;
      const dispute = (who: TestAccount, reason: string) =>
        t
          .http()
          .post(`/api/strikes/${strikeId}/dispute`)
          .set(t.auth(who))
          .send({ reason });
      await dispute(pro, 'Not mine to dispute.').expect(403);
      const disputed = await dispute(
        consumer,
        'I was there; the agent was late.',
      ).expect(200);
      expect(disputed.body.disputedAt).toBeTruthy();
      await dispute(consumer, 'Disputing it twice.').expect(409);
    });

    it('a no-show can only be marked within 48 hours after the viewing', async () => {
      const consumer = await newConsumer();
      const id = await confirmedViewing(consumer, {
        bookedHoursAgo: 60,
        inHours: -50,
      });
      await act(pro, id, 'no-show').expect(400);
      await act(pro, id, 'complete').expect(400);
    });
  });

  describe('closing a listing', () => {
    it('declines its requests, and waits for confirmed viewings ahead', async () => {
      const closing = await t.activeListing(pro);
      const [a, b] = [await newConsumer(), await newConsumer()];
      const requested = await book(a, 30, closing).expect(201);
      const confirmed = await book(b, 30, closing).expect(201);
      await act(pro, confirmed.body.id, 'confirm').expect(200);

      const close = () =>
        t
          .http()
          .post(`/api/properties/${closing}/close`)
          .set(t.auth(pro))
          .send({ status: 'SOLD' });
      await close().expect(409);
      await act(pro, confirmed.body.id, 'cancel').expect(200); // within grace
      await close().expect(200);

      const declined = await t.prisma.viewing.findUniqueOrThrow({
        where: { id: requested.body.id },
      });
      expect(declined.status).toBe('DECLINED');
      // Nothing left to cancel, so no points for the consumer
      await act(a, requested.body.id, 'cancel').expect(400);
      expect(await strikesOf(a.id)).toHaveLength(0);
    });
  });

  describe("a suspended professional's listings", () => {
    it('disappear from search and booking until the suspension ends', async () => {
      const suspended = await t.verifiedPro(`suspended${++n}`);
      const hidden = await t.activeListing(suspended);
      await t.http().get(`/api/properties/${hidden}`).expect(200);
      await t.prisma.user.update({
        where: { id: suspended.id },
        data: { accountStatus: 'SUSPENDED' },
      });
      await t.http().get(`/api/properties/${hidden}`).expect(404);
      const search = await t
        .http()
        .get('/api/properties')
        .query({ limit: 100 })
        .expect(200);
      expect(search.body.data.map((p: { id: number }) => p.id)).not.toContain(
        hidden,
      );
      await book(await newConsumer(), 24, hidden).expect(404);
    });
  });
});
