# KayaHomes API

RESTful backend for KayaHomes, a Philippine real estate listing platform (ITE 18 Final, backend track).
Team: Kael (builds the code) and Daryle (reviews, helps decide open questions).

The full plan and every agreed decision are in `docs/handoff.md`. Read it before starting a phase.

## Stack
- NestJS 12, TypeScript, ESM (`"type": "module"`)
- Prisma 7 with the `prisma-client` generator (output `src/generated/prisma`) and `@prisma/adapter-pg`
- PostgreSQL (local for development, Neon for deployment); API deployed on Render
- Vitest for unit tests, Supertest for end-to-end tests; oxlint and Prettier
- Node 24.15 or newer

## Commands
- `npm run start:dev`: run the API with reload
- `npx prisma migrate dev`: apply migrations; `npx prisma generate`: regenerate the client
- `npm test` / `npm run test:e2e`: tests
- `npm run lint` / `npm run format`

## How we work
- Claude writes the code. After each step, explain briefly what was built and why, in plain English, so Kael can defend it at the Q&A. Then stop and let Kael ask questions before moving on.
- Work one small step at a time, in the order of the build plan below. Don't jump ahead.
- Code comments in English.
- The decisions in `docs/handoff.md` (sections 3 and 4) are agreed. Don't change them without asking. If one causes a real problem, say so and explain why.
- For anything listed as an open decision, ask before choosing. Until it's decided, use the simplest stand-in and say so (for example, log OTP codes to the console instead of emailing them).
- Never commit `.env` or print its values. Only `.env.example`, with placeholders, is committed.
- Commit after each working step with a clear message. Work on feature branches, not directly on `main`.

## Conventions
- All routes under `/api`; JSON in and out.
- One module per feature: controller (routes only, no logic), service (business rules), DTOs (validated input).
- Lists use `page` and `limit` (max 100) and return the total.
- One error format for every error, through a global exception filter.
- 401 = not logged in or bad token; 403 = logged in but not allowed; 400 = invalid input; 404 = not found; 409 = conflict.
- Default deny: every route is protected unless marked public. JwtAuthGuard reloads the user on each request, so suspended accounts are blocked at once. RolesGuard with `@Roles()`. Ownership checks live in the service.
- `passwordHash`, OTP hashes, 2FA secrets and backup code hashes never appear in a response.
- Passwords, OTP codes and backup codes are hashed with bcrypt. 2FA secrets are encrypted with `TWO_FACTOR_ENCRYPTION_KEY`.
- Money and areas use Prisma `Decimal`, never floats.
- Business rules that the database can enforce are enforced there too (foreign keys, composite FK for listing type/status, CHECK constraints in the migration SQL).

## Build plan
1. Database: first migration (with the CHECK constraints listed in `docs/handoff.md`, section 5), then the seed: lookup tables, allowed listing type/status pairs, PSGC locations, first admin.
2. Auth: register, email OTP verify/resend, login, JWT, guards, roles, admin 2FA (TOTP) with backup codes.
3. Properties: listing CRUD, images, lookup-table routes, the submit-for-review checklist, search with filters and pagination.
4. Consumer features: favorites, inquiries, viewings with the cancellation policy, automatic strikes.
5. Admin: professional verification and documents, listing moderation, strikes, account status.
6. Finish: Swagger at `/api/docs`, Postman collection, tests, deployment to Render and Neon.
