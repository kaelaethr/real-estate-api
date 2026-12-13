import { createTestApp, JPEG, PDF, type TestAccount } from './helpers.js';

describe('Admin: professionals, documents, listings, accounts, strikes (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let admin: TestAccount;
  let pro: TestAccount;
  let consumer: TestAccount;

  beforeAll(async () => {
    t = await createTestApp();
    [admin, pro, consumer] = await Promise.all([
      t.admin('admin'),
      t.account('pro', 'PROFESSIONAL'),
      t.account('consumer'),
    ]);
  });
  afterAll(() => t.close());

  const upload = (documentType: string, file: Buffer, name: string) =>
    t
      .http()
      .post('/api/professionals/me/documents')
      .set(t.auth(pro))
      .field('documentType', documentType)
      .attach('file', file, name);

  it('admin routes are admin-only', async () => {
    await t.http().get('/api/admin/professionals').set(t.auth(pro)).expect(403);
    await t.http().get('/api/admin/users').set(t.auth(consumer)).expect(403);
    await t.http().get('/api/admin/strikes').expect(401);
  });

  it('verifies a professional after both documents are approved', async () => {
    await upload('PRC_ID', Buffer.from('plain text'), 'id.txt').expect(400);
    await upload('PASSPORT', PDF, 'id.pdf').expect(400);
    const prc = await upload('PRC_ID', PDF, 'prc.pdf').expect(201);
    const govId = await upload('GOVERNMENT_ID', JPEG, 'id.jpg').expect(201);
    // The file reference is never shown to the professional
    expect(prc.body).not.toHaveProperty('fileUrl');

    const profile = await t.prisma.professionalProfile.findUniqueOrThrow({
      where: { userId: pro.id },
    });
    const queue = await t
      .http()
      .get('/api/admin/professionals')
      .query({ status: 'PENDING', limit: 100 })
      .set(t.auth(admin))
      .expect(200);
    expect(queue.body.data.map((p: { id: number }) => p.id)).toContain(
      profile.id,
    );

    const link = await t
      .http()
      .get(`/api/admin/documents/${prc.body.id}/file`)
      .set(t.auth(admin))
      .expect(200);
    expect(link.body.url).toBeTruthy();

    // Can't verify the professional before the documents
    await t
      .http()
      .patch(`/api/admin/professionals/${profile.id}/verification`)
      .set(t.auth(admin))
      .send({ status: 'VERIFIED' })
      .expect(400);
    // Rejecting needs a reason
    await t
      .http()
      .patch(`/api/admin/documents/${prc.body.id}`)
      .set(t.auth(admin))
      .send({ status: 'REJECTED' })
      .expect(400);
    for (const id of [prc.body.id, govId.body.id]) {
      await t
        .http()
        .patch(`/api/admin/documents/${id}`)
        .set(t.auth(admin))
        .send({ status: 'VERIFIED' })
        .expect(200);
    }
    const verified = await t
      .http()
      .patch(`/api/admin/professionals/${profile.id}/verification`)
      .set(t.auth(admin))
      .send({ status: 'VERIFIED' })
      .expect(200);
    expect(verified.body.verificationStatus).toBe('VERIFIED');
    const reviewed = await t.prisma.verificationDocument.findUniqueOrThrow({
      where: { id: prc.body.id },
    });
    expect(reviewed.reviewedById).toBe(admin.id);
    // A verified document type can't be replaced
    await upload('PRC_ID', PDF, 'prc2.pdf').expect(409);
  });

  it('approves and rejects listings in review', async () => {
    const pending = await t.prisma.listingStatus.findUniqueOrThrow({
      where: { code: 'PENDING_REVIEW' },
    });
    const ids: number[] = [];
    for (let i = 0; i < 2; i++) {
      const res = await t
        .http()
        .post('/api/properties')
        .set(t.auth(pro))
        .send(await t.listingBody())
        .expect(201);
      await t.prisma.property.update({
        where: { id: res.body.id },
        data: { listingStatusId: pending.id },
      });
      ids.push(res.body.id);
    }
    const queue = await t
      .http()
      .get('/api/admin/properties')
      .query({ limit: 100 })
      .set(t.auth(admin))
      .expect(200);
    expect(queue.body.data.map((p: { id: number }) => p.id)).toEqual(
      expect.arrayContaining(ids),
    );

    const approved = await t
      .http()
      .post(`/api/admin/properties/${ids[0]}/approve`)
      .set(t.auth(admin))
      .expect(200);
    expect(approved.body.typeAndStatus.listingStatus.code).toBe('ACTIVE');
    await t
      .http()
      .post(`/api/admin/properties/${ids[0]}/approve`)
      .set(t.auth(admin))
      .expect(400);

    const rejected = await t
      .http()
      .post(`/api/admin/properties/${ids[1]}/reject`)
      .set(t.auth(admin))
      .send({ reason: 'Photos do not match the description.' })
      .expect(200);
    expect(rejected.body).toMatchObject({
      rejectionReason: 'Photos do not match the description.',
      typeAndStatus: { listingStatus: { code: 'REJECTED' } },
    });
  });

  it('suspending an account blocks it at once; admins are protected', async () => {
    await t.http().get('/api/auth/me').set(t.auth(consumer)).expect(200);
    await t
      .http()
      .patch(`/api/admin/users/${consumer.id}/status`)
      .set(t.auth(admin))
      .send({ accountStatus: 'SUSPENDED' })
      .expect(200);
    await t.http().get('/api/auth/me').set(t.auth(consumer)).expect(403);
    await t
      .http()
      .patch(`/api/admin/users/${consumer.id}/status`)
      .set(t.auth(admin))
      .send({ accountStatus: 'ACTIVE' })
      .expect(200);
    await t
      .http()
      .patch(`/api/admin/users/${admin.id}/status`)
      .set(t.auth(admin))
      .send({ accountStatus: 'DISABLED' })
      .expect(403);
  });

  it('issues manual strikes, bans at 3 points, and a waive lifts the ban', async () => {
    const issue = (points: number) =>
      t
        .http()
        .post('/api/admin/strikes')
        .set(t.auth(admin))
        .send({ userId: consumer.id, reason: 'MISCONDUCT', points });
    await issue(3).expect(400);
    const first = await issue(2).expect(201);
    expect(first.body).toMatchObject({ activePoints: 2, consequence: null });
    expect(first.body.strike.issuedById).toBe(admin.id);
    const second = await issue(1).expect(201);
    expect(second.body).toMatchObject({
      activePoints: 3,
      consequence: 'booking-ban',
    });
    let user = await t.prisma.user.findUniqueOrThrow({
      where: { id: consumer.id },
    });
    expect(user.bookingBannedUntil!.getTime()).toBeGreaterThan(
      Date.now() + 29 * 86_400_000,
    );

    const waived = await t
      .http()
      .post(`/api/admin/strikes/${second.body.strike.id}/waive`)
      .set(t.auth(admin))
      .send({ reason: 'Family emergency, confirmed.' })
      .expect(200);
    expect(waived.body.activePoints).toBe(2);
    user = await t.prisma.user.findUniqueOrThrow({
      where: { id: consumer.id },
    });
    expect(user.bookingBannedUntil).toBeNull();
    await t
      .http()
      .post(`/api/admin/strikes/${second.body.strike.id}/waive`)
      .set(t.auth(admin))
      .send({ reason: 'Again, by mistake.' })
      .expect(409);

    const list = await t
      .http()
      .get('/api/admin/strikes')
      .query({ userId: consumer.id })
      .set(t.auth(admin))
      .expect(200);
    expect(list.body.total).toBe(2);
  });
});
