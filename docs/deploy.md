# Deploying KayaHomes API (Render + Neon)

The database runs on **Neon** (PostgreSQL) and the API on **Render** (a Node web service).
Follow the steps in order. Plan about 30–45 minutes the first time.

Secrets (connection strings, keys, passwords) only ever go into Render's environment settings
or are typed into your own terminal. Never commit them or paste them into chat.

## 0. Before you start

- [ ] `feature/deploy-and-postman` is merged into `main` (Render deploys `main`).
- [ ] You can log in to: GitHub, Neon (neon.tech), Render (render.com), Resend, Cloudinary.
- [ ] **Resend can email your users.** Without a verified domain, Resend only delivers to the
  email address you signed up to Resend with, and in production a failed email makes
  registration answer 503 (the account isn't saved). For the demo accounts you need either:
  - a domain verified in Resend (Resend → **Domains** → **Add Domain**, then add the DNS records
    it shows), with `EMAIL_FROM` set to an address on that domain; or
  - to register only with the one address Resend allows (enough for one account, not the demo story).

## 1. Neon: create the database

1. Neon dashboard → **New Project**.
   - Project name: `kayahomes`
   - Region: **AWS Asia Pacific (Singapore)** (the same region as Render below, so queries are fast)
   - Keep the default Postgres version and database name.
2. Project dashboard → **Connect**.
   - Turn **Connection pooling OFF**. The host must not contain `-pooler`.
     *Why:* `prisma migrate deploy` needs a direct connection; one string for both the app and the
     migrations keeps it simple, and this project's traffic is small.
   - Copy the connection string (it starts with `postgresql://` and ends with `sslmode=require`).
     This is your `DATABASE_URL`. Keep it private.

Nothing else is needed in Neon: Render creates the tables on its first deploy.

## 2. Generate the production secrets

Use **new** values for production, not the ones in your local `.env`.
In a terminal, run this twice and keep the two outputs (one for each variable):

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- First output → `JWT_SECRET`
- Second output → `TWO_FACTOR_ENCRYPTION_KEY`

> **Never change `TWO_FACTOR_ENCRYPTION_KEY` after the admin has set up 2FA.** It decrypts the
> admin's 2FA secret; with a different key the admin can't log in any more.

## 3. Render: create the web service

1. Render dashboard → **New** → **Web Service** → **Build and deploy from a Git repository** →
   connect GitHub and pick **`kaelaethr/real-estate-api`**.
2. Fill in:

   | Field | Value |
   |---|---|
   | Name | `kayahomes-api` (becomes `https://kayahomes-api.onrender.com`; Render adds a suffix if it's taken) |
   | Region | **Singapore** |
   | Branch | `main` |
   | Root Directory | *(leave empty)* |
   | Runtime / Language | **Node** |
   | Build Command | `npm ci --include=dev && npm run render:build` |
   | Start Command | `npm run start:prod` |
   | Instance Type | **Free** |

   What the commands do:
   - `npm ci --include=dev` installs exactly what `package-lock.json` lists, **including dev
     dependencies**. With `NODE_ENV=production` set, npm would otherwise skip them, and the
     build needs the Nest CLI, TypeScript and Prisma.
   - `npm run render:build` = `prisma generate` (creates the database client, which isn't in git)
     → `nest build` (compiles to `dist/`) → `prisma migrate deploy` (applies any new migration to
     Neon). Migrations therefore run **on every deploy**, and a deploy whose migration fails is
     not started, so the old version keeps running.
   - `npm run start:prod` = `node dist/main`.

3. **Environment Variables** (on the same page, or later under **Environment**). Add each one:

   | Name | What to put |
   |---|---|
   | `DATABASE_URL` | The Neon connection string from step 1 (pooling off) |
   | `JWT_SECRET` | First generated secret from step 2 |
   | `TWO_FACTOR_ENCRYPTION_KEY` | Second generated secret from step 2 (64 hex characters) |
   | `NODE_ENV` | `production` |
   | `NODE_VERSION` | `24` |
   | `RESEND_API_KEY` | Your Resend API key |
   | `EMAIL_FROM` | Sender, e.g. `KayaHomes <no-reply@your-domain>` (domain verified in Resend) |
   | `CLOUDINARY_URL` | Your Cloudinary URL (`cloudinary://...`), from Cloudinary → Settings → API Keys |
   | `FRONTEND_URL` | *Optional until there is a frontend.* The website(s) whose browser code may call the API, e.g. `https://kayahomes.example.com`. Several: separate with commas. Scheme and host only, no path. Unset = no website may (Postman, curl and Swagger still work) |
   | `JWT_EXPIRES_IN` | *Optional.* Defaults to `24h` |

   Do **not** add these:
   - `PORT`: Render sets it itself, and the app reads it.
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD`: only the seed uses them, and the seed runs on your laptop (step 4).
   - `TRUST_PROXY_HOPS`: only if the check in step 6 says so.

   The app checks these at startup. If one is missing it stops and the log names it (never its value).

4. **Advanced** → **Health Check Path**: `/api/health`.
   Render only switches traffic to a new deploy once this answers 200 (it checks the database too).
   Leave **Auto-Deploy** on: every merge to `main` deploys.
5. **Create Web Service**. Watch the **Logs**. A good first deploy shows, in order:
   - `Generated Prisma Client`
   - `Applying migration ...` for both migrations, then `All migrations have been successfully applied.`
   - `Nest application successfully started`
   - `Your service is live`

## 4. Seed the Neon database (once)

The seed adds the lookup tables, the allowed listing type/status pairs, the PSGC locations (Caraga)
and the first admin. Run it **once**, from your laptop, after the first deploy has created the tables.

Open **PowerShell** in the project folder (on `main`, with `npm install` done) and run these lines
one at a time. `Read-Host` asks for each value, so it isn't saved in your PowerShell history.
Values set like this take priority over your `.env` for this window only; `.env` isn't changed.

```powershell
$env:DATABASE_URL = Read-Host "Neon connection string"
$env:ADMIN_EMAIL = Read-Host "Admin email for the live site"
$env:ADMIN_PASSWORD = Read-Host "Admin password (12+ characters)"
npx prisma migrate status
npx prisma db seed
Remove-Item Env:DATABASE_URL, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD
```

- `prisma migrate status` should print the Neon host and `Database schema is up to date!`.
  **If it shows `localhost`, stop:** the Neon string wasn't set, and the seed would go to your
  local database instead.
- If it says migrations are pending, run `npx prisma migrate deploy` first, in the same window.
- The seed can take a few minutes over the internet. It is safe to run again: rows are upserted,
  and an existing admin's password is never changed.
- Use an admin email you can read and a strong password. The admin doesn't need the email
  code; they set up 2FA on first login instead.

Check: `https://<your-service>.onrender.com/api/locations/provinces` lists the 5 Caraga provinces.

## 5. First admin login (2FA setup)

Use Postman (section 7): select the **KayaHomes** environment, set `baseUrl`, `adminEmail` and
`adminPassword`, then in the **Auth** folder:

1. **Login admin (step 1: password)**: the response says `setupRequired: true`.
2. **2FA setup (first login only)**: open `qrCodeDataUrl` from the response in a browser and scan
   it with an authenticator app (Google Authenticator, Microsoft Authenticator, ...).
3. Put the app's current 6-digit code in `totpCode`, then send **2FA enable (first login only)**.
   **Save the backup codes** from the response somewhere safe. They are shown only this once.

Every later admin login: **Login admin** → put the current code in `totpCode` → **2FA verify**.

## 6. Check the deployment

1. `https://<your-service>.onrender.com/api/health` → `{"status":"ok","database":"up"}`
2. `https://<your-service>.onrender.com/api/docs` → Swagger opens.
3. **Rate limits see the real client IP.** Render sits in front of the app as a proxy; the app
   trusts one proxy hop. These two checks confirm that's right. Run them in **Git Bash**:

   ```bash
   URL=https://<your-service>.onrender.com/api/auth/login
   for i in 1 2 3 4 5 6; do
     curl -s -o /dev/null -w "%{http_code} " -X POST "$URL" \
       -H "Content-Type: application/json" -H "X-Forwarded-For: 10.0.0.$i" \
       -d '{"email":"nobody@example.com","password":"wrong-password"}'
   done; echo
   ```

   - **Check A, faking the header doesn't help:** expect `401 401 401 401 401 429`.
     Each request claimed a different IP, but the limit still counted them as one client.
     If there is no `429`, don't change settings on your own: it would mean Render passes on
     a header the client controls. Keep the output and we'll look at it together.
   - **Check B, users don't share one limit:** right after Check A, switch the laptop to
     another network (e.g. your phone's hotspot, turned on beforehand) and send one more request
     (the loop with `1` instead of `1 2 3 4 5 6`). Expect `401`. If it's `429`, everyone is being
     counted as Render's proxy: add `TRUST_PROXY_HOPS` = `2`, redeploy, and repeat both checks.
     The limit resets after a minute, so if switching took longer than that, run Check A again
     and switch faster; otherwise the `401` proves nothing.

   The local test for this is `test/deploy.e2e-spec.ts`.
4. Run the Postman **Demo story** against the live URL (section 7).

## 7. Postman

Files are in `docs/postman/`:

- `KayaHomes.postman_collection.json`: every route, in folders by feature, plus **Demo story**.
- `KayaHomes.postman_environment.json`: the variables (`baseUrl`, one token per role, ids).
- `files/`: sample images for the photo and document uploads.

1. Postman → **Import** both JSON files.
2. Select the **KayaHomes** environment (top right) and set:
   - `baseUrl`: `https://<your-service>.onrender.com/api` (or `http://localhost:3000/api` locally)
   - `consumerEmail`, `professionalEmail`: two inboxes you can read
   - `userPassword`: at least 8 characters, used by both accounts
   - `adminEmail`, `adminPassword`: the ones you seeded
3. Postman → **Settings** → **General** → **Working directory**: choose the `docs/postman`
   folder, so the upload requests find `files/...`. Otherwise, pick a file again in each upload request.
4. Logins save their token automatically (`consumerToken`, `professionalToken`, `adminToken`).
   Requests that create something save its id (`propertyId`, `viewingId`, ...).

**Demo story**: run the steps in order. Two things need you:

- Email codes: copy the 6-digit code from the email into `consumerOtp` / `professionalOtp`
  before the "verifies the email code" steps. Admin 2FA: put the current code into `totpCode`.
- **The late cancellation needs time.** Cancelling in the first hour after booking is free.
  Run everything up to **"Professional confirms the viewing"** at least **1 hour before** you
  present (the viewing is booked `viewingHoursAhead` = 6 hours ahead). Then run the last two
  steps live: the cancel gives 1 strike point (LATE_CANCEL), and **"Consumer sees their strike"** shows it.
  If you present more than 6 hours later, raise `viewingHoursAhead` first, up to 47. More than
  48 hours ahead, cancelling is free.
- Each demo run needs **new** emails (an email can only register once).

## 8. Day-to-day

- **New version:** merge into `main`. Render builds, migrates and deploys on its own.
- **New migration:** create it locally (`npx prisma migrate dev`), commit it, merge. The next
  deploy applies it to Neon.
- **Logs:** Render → your service → **Logs**.

## Known limits of the free plan

- **Render free services sleep after 15 minutes without traffic.** The next request wakes it up
  and takes about a minute. Open `/api/health` a few minutes before presenting.
- **The daily maintenance job (03:00 Manila time)** deletes ID files 30 days after the admin's
  decision, completes stale viewings and lifts ended suspensions. It only runs if the service is
  awake at 03:00, which is unlikely on the free plan. Suspensions still end on time: they are
  also checked at each login and request. Document deletion waits until a night when the job runs.
- **Render's free plan has no Shell and no pre-deploy command.** That's why migrations run in the
  build command and the seed runs from your laptop.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Build log: `Cannot resolve environment variable: DATABASE_URL` | `DATABASE_URL` is missing in Render → Environment. |
| Build log: `nest: not found` or `prisma: not found` | The build command is missing `--include=dev`. |
| Build log: migration error mentioning a lock or `pooler` | The Neon string has pooling on. Copy it again with pooling off. |
| Log: `Missing environment variables: ...` | Add the variables it names. |
| Log: `FRONTEND_URL must be one origin or a comma-separated list...` | Fix `FRONTEND_URL`: e.g. `https://site.example.com`, no path and no trailing text. |
| The frontend's browser console says "blocked by CORS policy" | Its address isn't in `FRONTEND_URL` exactly (check `http` vs `https`, `www.`, the port). |
| Log: `JWT_SECRET must be at least 32 characters` or `TWO_FACTOR_ENCRYPTION_KEY must be 64 hex characters` | Generate it again (step 2). |
| Register answers 503 "The email could not be sent" | Resend refused the email: the domain isn't verified, `EMAIL_FROM` isn't on it, or the API key is wrong. See section 0. |
| Photo or document upload answers 503 | `CLOUDINARY_URL` is missing or wrong. |
| `/api/health` answers 503 | The app can't reach Neon. Check `DATABASE_URL`, and that the Neon project isn't deleted or out of quota. |
| Admin login works but every 2FA code is refused | The phone's clock is off (set it to automatic), or `TWO_FACTOR_ENCRYPTION_KEY` changed after setup. |
