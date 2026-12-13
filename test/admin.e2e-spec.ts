import { MaintenanceService } from './../src/maintenance/maintenance.service.js';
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
    expect(verified.body).toMatchObject({
      verificationStatus: 'VERIFIED',
      reviewedById: admin.id,
    });
    expect(verified.body.reviewedAt).toBeTruthy();
    const reviewed = await t.prisma.verificationDocument.findUniqueOrThrow({
      where: { id: prc.body.id },
    });
    expect(reviewed.reviewedById).toBe(admin.id);
    // A verified document type can't be replaced
    await upload('PRC_ID', PDF, 'prc2.pdf').expect(409);
  });

  it('approves and rejects listings in review, recording the admin', async () => {
    const lister = await t.verifiedPro('lister');
    const pending = await t.prisma.listingStatus.findUniqueOrThrow({
      where: { code: 'PENDING_REVIEW' },
    });
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await t
        .http()
        .post('/api/properties')
        .set(t.auth(lister))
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
    const record = await t.prisma.property.findUniqueOrThrow({
      where: { id: ids[0] },
    });
    expect(record.reviewedById).toBe(admin.id);
    expect(record.reviewedAt).toBeTruthy();
    // No longer PENDING_REVIEW
    await t
      .http()
      .post(`/api/admin/properties/${ids[0]}/approve`)
      .set(t.auth(admin))
      .expect(409);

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

    // An approve and a reject at the same moment: only one wins
    const results = await Promise.all([
      t
        .http()
        .post(`/api/admin/properties/${ids[2]}/approve`)
        .set(t.auth(admin)),
      t
        .http()
        .post(`/api/admin/properties/${ids[2]}/reject`)
        .set(t.auth(admin))
        .send({ reason: 'Rejected at the same moment.' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('suspending an account blocks it at once; admins are protected', async () => {
    const consumer = await t.account('suspendme');
    await t.http().get('/api/auth/me').set(t.auth(consumer)).expect(200);
    await t
      .http()
      .patch(`/api/admin/users/${consumer.id}/status`)
      .set(t.auth(admin))
      .send({ accountStatus: 'SUSPENDED' })
      .expect(200);
    await t.http().get('/api/auth/me').set(t.auth(consumer)).expect(403);
    const changed = await t.prisma.user.findUniqueOrThrow({
      where: { id: consumer.id },
    });
    expect(changed.accountStatusChangedById).toBe(admin.id);
    expect(changed.accountStatusChangedAt).toBeTruthy();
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
    const consumer = await t.account('striked');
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

  it('a professional: warning at 3, 30-day suspension at 5 that ends by itself, verification lost at 7', async () => {
    const strikedPro = await t.verifiedPro('strikedpro');
    const issue = (points: number) =>
      t
        .http()
        .post('/api/admin/strikes')
        .set(t.auth(admin))
        .send({ userId: strikedPro.id, reason: 'FAKE_LISTING', points })
        .expect(201);

    await issue(2);
    await issue(1);
    const warned = await t
      .http()
      .get('/api/strikes/mine')
      .set(t.auth(strikedPro))
      .expect(200);
    expect(warned.body.standing).toMatchObject({
      activePoints: 3,
      consequence: 'warning',
    });
    expect(warned.body.standing.message).toMatch(/^Warning/);

    const suspended = await issue(2);
    expect(suspended.body.consequence).toBe('suspended');
    let user = await t.prisma.user.findUniqueOrThrow({
      where: { id: strikedPro.id },
    });
    expect(user.accountStatus).toBe('SUSPENDED');
    const days = (user.suspendedUntil!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
    const blocked = await t
      .http()
      .get('/api/auth/me')
      .set(t.auth(strikedPro))
      .expect(403);
    expect(blocked.body.message).toMatch(/suspended until/);

    // 30 days later (moved back in time here), the next request lets them in
    await t.prisma.user.update({
      where: { id: strikedPro.id },
      data: { suspendedUntil: new Date(Date.now() - 1000) },
    });
    await t.http().get('/api/auth/me').set(t.auth(strikedPro)).expect(200);
    user = await t.prisma.user.findUniqueOrThrow({
      where: { id: strikedPro.id },
    });
    expect(user).toMatchObject({
      accountStatus: 'ACTIVE',
      suspendedUntil: null,
    });

    const removed = await issue(2);
    expect(removed.body).toMatchObject({
      activePoints: 7,
      consequence: 'verification-removed',
    });
    const profile = await t.prisma.professionalProfile.findUniqueOrThrow({
      where: { userId: strikedPro.id },
    });
    expect(profile.verificationStatus).toBe('REJECTED');
  });

  it('deletes ID document files 30 days after the final decision', async () => {
    const owner = await t.account('retention', 'PROFESSIONAL');
    const doc = await t
      .http()
      .post('/api/professionals/me/documents')
      .set(t.auth(owner))
      .field('documentType', 'PRC_ID')
      .attach('file', PDF, 'prc.pdf')
      .expect(201);
    // Uploaded 40 days ago, before the decision (a document uploaded after
    // a decision belongs to a new review and is kept)
    await t.prisma.verificationDocument.update({
      where: { id: doc.body.id },
      data: { createdAt: new Date(Date.now() - 40 * 86_400_000) },
    });
    const profile = await t.prisma.professionalProfile.update({
      where: { userId: owner.id },
      data: {
        verificationStatus: 'REJECTED',
        rejectionReason: 'Blurry ID photo.',
        reviewedById: admin.id,
        reviewedAt: new Date(Date.now() - 29 * 86_400_000),
      },
    });
    const maintenance = t.app.get(MaintenanceService);

    // 29 days after the decision: kept
    await maintenance.runDaily();
    expect(
      (
        await t.prisma.verificationDocument.findUniqueOrThrow({
          where: { id: doc.body.id },
        })
      ).fileUrl,
    ).not.toBeNull();

    // 31 days after: the file is deleted, the record of the review stays
    await t.prisma.professionalProfile.update({
      where: { id: profile.id },
      data: { reviewedAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    const results = await maintenance.runDaily();
    expect(results.deletedDocumentFiles).toBeGreaterThanOrEqual(1);
    const after = await t.prisma.verificationDocument.findUniqueOrThrow({
      where: { id: doc.body.id },
    });
    expect(after.fileUrl).toBeNull();
    expect(after.fileDeletedAt).toBeTruthy();
    await t
      .http()
      .get(`/api/admin/documents/${doc.body.id}/file`)
      .set(t.auth(admin))
      .expect(410);
  });
});
