# KayaHomes Backend: Handoff for the Final

**Project:** KayaHomes, a Philippine real estate listing platform (ITE 18, backend track)
**Team:** Khaiel Aldren A. Nasani (Kael), Daryle John Ruta
**Instructor:** Ms. Glaicel Araneta
**Stack:** NestJS 12 + Prisma 7 + PostgreSQL (TypeScript, ESM), Vitest for tests
**Repo:** github.com/kaelaethr/real-estate-api
**Deployment plan:** API on Render, database on Neon

> **For the agent reading this:** **Kael builds the code with Claude Code**; **Daryle reviews** the plan and the decisions in section 7, so both of them can defend it at the Q&A. The **decisions** in sections 3 and 4 are already agreed; question them only if you find a real problem, and say why.

---

## 1. Where things stand

| Item | Status |
|---|---|
| Midterm (design document + defense) | Done |
| Instructor's new requirements interpreted and decided | Done (section 3) |
| Final ERD (20 tables) | Done, `KayaHomes_ERD_Final.drawio` |
| **Phase 1: Database** (schema, first migration with CHECK constraints, seed, PrismaService) | **Done, merged into `main`** (PR #1) |
| **Phase 2: Auth** (register, email OTP, login/JWT, guards and roles, admin 2FA with backup codes, rate limits, tests) | **Done, merged into `main`** (PR #2) |
| **Phases 3–6** (properties, admin, consumer features, exception filter, Swagger) | **Done, merged into `main`** (PR #3) |
| Phase 6 leftovers: Postman collection, deployment prep | **Done on `feature/deploy-and-postman`, not merged yet.** Health check, build scripts, `docs/deploy.md`, `docs/postman/`. 75 unit tests and 125 end-to-end tests pass |
| Deployment to Render + Neon | Not done yet: Kael follows `docs/deploy.md` |
| Final document | Not started; the Final instructions PDF hasn't been seen yet |
| Final deadline | Not announced yet |

**First thing to do:** check that `feature/deploy-and-postman` has been merged into `main`, then deploy by following `docs/deploy.md` step by step, and run the Postman **Demo story** (`docs/postman/`) against the live URL.

### 1.1 Known limitations (to mention at the Q&A)

From Phases 3–6:
- **Rate limits, 2FA replay protection and the daily job run inside one server.** With several servers, each would keep its own counters and run the job (the job is safe to run twice).
- **The daily job runs at 3:00 AM Philippine time.** Between runs, a viewing whose 48-hour window has closed stays CONFIRMED (it can't be marked any more), and a suspended professional's listings stay hidden until their next login or the next run, even if the 30 days are over.
- **A consumer can't report a professional's no-show.** Professionals only get strikes for their own late cancellations and from admins (FAKE_LISTING, MISCONDUCT).
- **The 3-point warning is shown, not sent:** it appears in `GET /api/strikes/mine` and in the admin's response, but nobody is emailed.
- **A professional suspended by an admin stays suspended** until an admin lifts it (no end date). Only the automatic 5-point suspension ends by itself after 30 days.
- **ID document files are deleted 30 days after the admin's final decision**, but the download link an admin opened earlier works for its 5 minutes, and Cloudinary may keep its own backups.
- **Photos can't be reordered**, and deleting one leaves a gap in the display order.
- **Search matches words in the title only.** Uploads are limited to 5 MB, and 20 photos a listing.
- **The partial unique index on open viewings is written by hand in the migration SQL** (Prisma can't express it). Prisma's drift check doesn't try to drop it, but future migrations must keep it.
- **Swagger request schemas come from the `nest build` plugin:** they appear with `npm run start:dev` and the built server, but not in the Vitest runs.
- **The free Render plan sleeps after 15 minutes without traffic** (the next request takes about a minute), so the 3:00 AM job only runs if the service happens to be awake. See `docs/deploy.md`, "Known limits".
- **CORS isn't configured** (`FRONTEND_URL` isn't read yet): Postman and Swagger work, but a browser frontend on another domain would be blocked.

From Phase 2 (auth):
- **2FA replay protection is kept in memory.** A 2FA code that was already used is refused, but that memory resets when the server restarts and isn't shared between several server instances. We chose this over a new database column.
- **Rate-limit counters are kept in memory** too, with the same restart and single-server limits.
- **Per-IP limits can be bypassed** by an attacker with many IP addresses. The admin 2FA routes are the exception: they count per admin account.
- **Sign-up has only the general limit** (100 requests a minute per IP), with no stricter limit of its own.
- **Sign-up's 409 reveals whether an email is already registered.**
- **The password rule is a stand-in:** at least 8 characters, at most 72 bytes (bcrypt's limit).
- **The real client IP behind Render's proxy:** the app trusts one proxy hop in production (`TRUST_PROXY_HOPS` can change it). It is tested locally (`test/deploy.e2e-spec.ts`) and has to be checked once on Render with the two checks in `docs/deploy.md`, step 6.

### 1.2 Rules decided during the build and the code review (December 13)

These add to or change sections 3 and 7. The ones marked *(team)* were decided by Kael after the review; the others are the simplest option, picked during the build.

**Listings**
- A professional edits a listing only in DRAFT, REJECTED or INACTIVE. To change an ACTIVE listing: mark it INACTIVE, edit it, submit it again. Only drafts can be deleted.
- A listing is public (search, detail page, favorites, inquiries, bookings) only while it is ACTIVE **and** its professional is VERIFIED and their account is ACTIVE. A suspended or no-longer-verified professional's listings disappear at once.
- *(team)* Closing a listing (SOLD, RENTED, INACTIVE) declines its REQUESTED viewings, with no points. It is refused (409) while CONFIRMED viewings are still ahead; the professional cancels those first, under the normal policy.

**Viewings and the cancellation policy (section 3.3)**
- A viewing time must include its time zone (e.g. `2027-01-15T14:00:00+08:00`), and can be booked at most 90 days ahead.
- *(team)* Cancelling a REQUESTED viewing (never confirmed) is always free. The policy windows apply only to CONFIRMED viewings. A consumer can also cancel an unanswered request after its time, so it doesn't block a new booking.
- The grace hour never covers a last-minute cancellation (less than 2 hours before). This only matters for professionals, who can confirm late.
- A professional cancels only a CONFIRMED viewing; a request is declined instead.
- No-show and completed can only be set within 48 hours after the viewing. After that, the daily job marks it COMPLETED.
- Every status change only applies if the status hasn't moved meanwhile, so a double-click can't give two strikes. The database also allows at most one strike per viewing and one open viewing per consumer and listing.

**Strikes (section 3.4, decision 7)**
- *(team)* 5 active points suspend a professional for 30 days (`users.suspended_until`). The account is let back in automatically once the date passes, at login, on the next request, or by the daily job.
- *(team)* `GET /api/strikes/mine` returns the user's standing: active points, the consequence (the 3-point warning included), a message, and any ban or suspension end date. It doesn't show which admin issued or waived a strike.
- 7 points also set the professional's verification to REJECTED, with the reason.
- Waiving a strike lifts a consumer's booking ban once they drop below 3 points.
- Only no-show strikes can be disputed, once, by their owner.
- A professional's no-show response doesn't include the consumer's points.

**Admin record and privacy (sections 3.1 and Phase 5)**
- *(team)* Every admin decision records who made it and when: documents and professional verification (`reviewed_by`, `reviewed_at`), listing approve/reject (`properties.reviewed_by`, `reviewed_at`), account status changes (`users.account_status_changed_by`, `account_status_changed_at`), strikes (`issued_by`, `waived_by`). Opening an ID document is logged.
- *(team)* **Retention rule (RA 10173):** ID document files are deleted 30 days after the admin's final decision on the professional (VERIFIED or REJECTED), by a daily job (3:00 AM Philippine time). The database row stays as the record of the review, with `file_deleted_at`; opening it answers 410. If saving a new upload fails, its file is deleted at once.
- *(team)* Inquiries show the consumer's email to the professional, so they can reply. Phone numbers stay hidden until a viewing is confirmed.
- An admin's suspension has no end date; setting an account's status by hand clears any automatic end date.

**API**
- Ids in the URL must be whole numbers from 1 to 2,147,483,647 (400 otherwise).
- Errors have one shape: `{ statusCode, error, message, path, timestamp }`, plus extra fields such as `problems` for the listing checklist.

---

## 2. What the Final requires (from the course outline)

| Area | Final requirement |
|---|---|
| Database | Implemented from the design (migrations + seed data) |
| Architecture | Implemented in code (NestJS modules) |
| REST API | Working, **complete CRUD for all entities** |
| Auth | Authentication + authorization **enforced on protected routes** |
| Validation & errors | Implemented consistently across the API |
| API docs | Complete **Swagger/Postman** documentation |
| Security & deployment | **Deployed online** with HTTPS, encryption, backups |
| Testing | Testing and debugging of the working system |
| Documentation | A separate Final document: results, findings, conclusions, recommendations |

The course says the Final has its own instructions document. Get it from the instructor or a classmate before writing the Final document.

---

## 3. New requirements from the instructor, and what we decided

The instructor added four requirements weeks after the midterm, without much detail. Ask her or a classmate to confirm that these readings match what she meant.

### 3.1 "Add another layer of user verification": risk-based verification

| Role | At sign-up | Before a risky action | Verification |
|---|---|---|---|
| Consumer | Email + password, then a **6-digit email OTP** | Before **booking a viewing** | Must have a **phone number** on the account (not SMS-verified, to keep it free) |
| Professional | Email + password, then **email OTP** | Before **publishing listings** | PRC license number + **PRC ID photo + government ID**, **reviewed by an admin** |
| Admin | Created **only by the seed script** | **Every login** | Password + **TOTP 2FA (authenticator app) is mandatory**, plus backup codes |

- **OTP:** store only the hash of the code, with an expiry (~10 minutes) and an attempt limit.
- **Admin 2FA flow:** password → temporary token (~5 minutes, can only call the 2FA step) → 6-digit code → real JWT. On first login, the admin is forced to set up 2FA.
- **Privacy (RA 10173):** professionals' ID images are sensitive. Only admins can view them, they're stored privately (no public URLs), and they get a retention/deletion rule.
- The professional's phone number is only shown to the consumer **after** a viewing is confirmed. The consumer's number is only shown to the professional after confirmation too.

### 3.2 "Requirement validation": the listing checklist

A listing can only go from **DRAFT → PENDING_REVIEW** if:
1. The required fields for its property type are filled (from the `property_types` flags: `requires_floor_area`, `requires_lot_area`, `requires_rooms`)
2. It has **at least 3 photos**
3. The professional is **VERIFIED**

(We dropped proof-of-ownership documents to keep the scope down.)

### 3.3 "Cancellation policy": property viewing appointments (new feature)

A consumer can book an in-person **viewing** for a listing; the professional confirms or declines it.

- **Booking rule:** a viewing must be booked **at least 3 hours ahead**.
- **Grace period:** free cancellation within **1 hour after booking**. This can never overlap the last-minute window, because of the 3-hour booking rule.

| When the consumer cancels | Counted as | Strike points |
|---|---|---|
| Within 1 hour after booking | Grace period | 0 |
| More than **48 hours** before the viewing | Normal | 0 |
| **2–48 hours** before | Late cancellation | 1 |
| Less than **2 hours** before | Last-minute cancellation | 2 |
| Doesn't show up (the professional marks it) | No-show | 2 |

- The system decides by comparing timestamps: `cancelled_at` vs `created_at` for the grace period, and `cancelled_at` vs `scheduled_at` for the windows.
- **Viewing statuses:** REQUESTED → CONFIRMED → COMPLETED, or DECLINED / CANCELLED / NO_SHOW.
- **Professionals** follow the same windows, counted from when they **confirmed** the viewing.

### 3.4 "Penalty/Consequences policy": strikes

- **3 active strike points:** the consumer can't book viewings for **30 days** (`users.booking_banned_until`).
- Strikes **expire after 90 days**.
- An **admin can waive** a strike, for emergencies or a disputed no-show.
- **Professionals:** strikes (no-shows, last-minute cancellations, fake listings) lead to a warning, then suspension (`account_status = SUSPENDED`), then losing VERIFIED status.
- Admins can also issue strikes manually (FAKE_LISTING, MISCONDUCT).

### 3.5 Database: "separate property_type, listing_status, listing_type as entities"

These three are now **lookup tables** instead of enums:
- `property_types` (with the checklist flags)
- `listing_types` (with `price_unit`: SALE = total, RENT = per month)
- `listing_statuses` (with `is_public`; search only shows public statuses, i.e. ACTIVE)

There's also `listing_type_statuses`, which lists which statuses each listing type allows. `properties` references it with a **composite foreign key** `(listing_type_id, listing_status_id)`, so the database rejects a RENT listing marked SOLD. This replaces the midterm's CHECK constraint.

The other status fields (role, account status, verification status, inquiry status, viewing status) **stay enums**, because the app's logic depends on those exact values. Only the instructor's three are business data that can grow.

---

## 4. Final database (20 tables)

**From the midterm (10):** users, professional_profiles, regions, provinces, cities_municipalities, barangays, properties, property_images, favorites, inquiries

**New (10):**
| Table | Purpose |
|---|---|
| email_verifications | Hashed email OTP codes (expiry, attempts) |
| admin_two_factor | Admin's encrypted TOTP secret; `enabled_at` empty until setup is finished |
| backup_codes | One-time 2FA backup codes, hashed |
| verification_documents | Professionals' PRC ID / government ID uploads, reviewed by an admin (`reviewed_by`) |
| property_types | Lookup table (HOUSE, CONDO, APARTMENT, LOT) + checklist flags + is_active |
| listing_types | Lookup table (SALE, RENT) + price unit |
| listing_statuses | Lookup table (DRAFT, PENDING_REVIEW, ACTIVE, REJECTED, INACTIVE, SOLD, RENTED) + is_public |
| listing_type_statuses | Allowed (type, status) pairs; composite PK |
| viewings | Viewing appointments (professional reached through the property, like inquiries) |
| strikes | Penalty points: reason, 1 or 2 points, issued_by (empty = automatic), expires_at, waived_by, dispute_reason, disputed_at |

**Changed columns:**
- `users`: + `phone`, `email_verified_at`, `booking_banned_until`
- `properties`: the three enums were replaced by `property_type_id`, `listing_type_id`, `listing_status_id`

**Added by the second migration (`review_fixes`, December 13), still 20 tables:**
- `users`: + `suspended_until`, `account_status_changed_by`, `account_status_changed_at`
- `professional_profiles` and `properties`: + `reviewed_by`, `reviewed_at`
- `verification_documents`: `file_url` can be emptied, + `file_deleted_at` (a CHECK keeps one of the two filled)
- `strikes.viewing_id` is unique (one strike per viewing); `viewings` has a partial unique index: one REQUESTED or CONFIRMED viewing per consumer and listing

**Key design points to defend:**
- `properties.professional_id` → `professional_profiles` (not users), so a consumer can never own a listing.
- `inquiries` and `viewings` have no professional_id; you reach the professional through the property (3NF).
- `booking_banned_until` is a **deliberate redundancy**: it could be calculated from strikes, but storing it makes the booking check one lookup.
- JWTs are **not stored** (they're stateless). JwtAuthGuard reloads the user on each request, so suspended users are blocked right away.

The full schema is in `schema.prisma` (attached with this file).

---

## 5. Migration steps (the next thing to do)

`.env` needs these (the values stay out of Git; `.env.example` keeps placeholders):
```
DATABASE_URL="postgresql://postgres:PASSWORD@localhost:5432/kayahomes?schema=public"
JWT_SECRET="..."                  # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
JWT_EXPIRES_IN="24h"
TWO_FACTOR_ENCRYPTION_KEY="..."   # a different random string
PORT=3000
FRONTEND_URL="http://localhost:5173"
RESEND_API_KEY="..."              # email OTPs
EMAIL_FROM="KayaHomes <no-reply@your-domain>"
CLOUDINARY_URL="cloudinary://..."   # photos and ID documents
```

1. `npx prisma migrate dev --create-only --name init`
2. Add these CHECK constraints at the bottom of the generated `migration.sql`:
   - `properties`:
     - price > 0
     - floor_area / lot_area > 0 when set
     - bedrooms / bathrooms ≥ 0
     - latitude between -90 and 90; longitude between -180 and 180
   - `property_images`: display_order ≥ 1
   - `strikes`: points IN (1, 2); expires_at > issued_at
   - `viewings`: scheduled_at ≥ created_at + 3 hours (the booking rule)
   - `email_verifications`: attempts ≥ 0
3. `npx prisma migrate dev`, then `npx prisma generate`
4. Check in pgAdmin: 20 tables + `_prisma_migrations`

---

## 6. Build plan (what's next)

| Phase | Build | Notes |
|---|---|---|
| **1. Database** | Migration (section 5) + **seed**: lookup tables, allowed type/status pairs, PSGC locations, first admin | The admin is seeded without 2FA and is forced to set it up on first login |
| **2. Auth** | Register (consumer / professional), email OTP verify + resend, login, JWT, JwtAuthGuard, RolesGuard + `@Roles()`, admin 2FA setup/verify, backup codes | Default deny; bcrypt; rate-limit login and OTP |
| **3. Properties** | Listing CRUD, images, submit-for-review (checklist), close as SOLD/RENTED/INACTIVE, search with filters + pagination, lookup-table GET routes | Ownership check: a professional only edits their own listings |
| **4. Consumer features** | Favorites, inquiries, **viewings** (book, confirm/decline, cancel, complete, no-show), **automatic strikes** | Cancellation windows from section 3.3 |
| **5. Admin** | Verify professionals + review documents, approve/reject listings, issue/waive strikes, suspend accounts | Record `reviewed_by` / `issued_by` |
| **6. Finish** | Global exception filter + DTO validation everywhere, Swagger at `/api/docs`, Postman collection (a token per role), Vitest + Supertest tests, deploy to Render + Neon | Then the Final document and presentation |

Planned midterm conventions still apply: everything under `/api`, JSON, `page`/`limit` (max 100), one error format, 401 vs 403 used correctly, `passwordHash` never in any response.

---

## 7. Decisions made (December 12)

| # | Decision | Choice |
|---|---|---|
| 1 | Sending email OTPs | **Resend** (already set up). `.env` gets `RESEND_API_KEY` and `EMAIL_FROM`. Keep the sender behind one mail service so it can be swapped. |
| 2 | File storage | **Cloudinary.** Listing photos are public; ID documents are **private** uploads that only admins can open. |
| 3 | PSGC seed data | **Caraga region only** (Agusan del Norte, Agusan del Sur, Surigao del Norte, Surigao del Sur, Dinagat Islands) with real PSGC codes. |
| 4 | 2FA library | **`otplib` + `qrcode`**; the secret is encrypted with `TWO_FACTOR_ENCRYPTION_KEY`. |
| 5 | Rate limiting | **`@nestjs/throttler`:** login 5/min, OTP verify 5/min, OTP resend 1/min. |
| 6 | No-show disputes | **Dispute endpoint** `POST /api/strikes/:id/dispute` with a reason; `strikes` gets `dispute_reason` and `disputed_at`; an admin then waives or keeps the strike. |
| 7 | Professional strike limits | **3 points = warning, 5 = 30-day suspension, 7 = lose VERIFIED.** Same 90-day expiry. |
| 8 | Lookup-table CRUD | **GET for everyone.** Admins can **create, edit and deactivate property types.** Listing types and statuses stay read-only. |
| 9 | Branch | **Rename `master` to `main`.** |

## 8. Files that go with this handoff
- `schema.prisma`: the final 20-table Prisma schema (validated)
- `KayaHomes_ERD_Final.drawio`: the final ERD (open it in draw.io)
- The midterm document (`ITE18_Nasani_Ruta_Backend_MIDTERM.pdf`), for the original routes, data dictionary and conventions
