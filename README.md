# FounderReach

A deterministic, zero-LLM founder outreach web app built with Next.js, TypeScript, Prisma, and PostgreSQL. Upload a PDF resume or enter your background manually, get explainable matches against startup founders based on shared facts, generate plain-text outreach drafts, test-send emails safely to your own inbox, and track responses on a status board.

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript
- **Styling:** Tailwind CSS v4
- **Database:** PostgreSQL (Neon) + Prisma ORM (`prisma@^6`, `@prisma/client@^6`)
- **PDF Parsing:** `unpdf` (in-memory text extraction, no file storage)
- **Email Sending:** `nodemailer` (SMTP, zero-config Ethereal preview, or simulated JSON transport)

## App Workflow

1. **Profile Intake (`/`)** — Upload a text-based PDF resume (max 2 MB) or fill in education, past companies, skills, interests, and city manually. Saved per browser session via an `httpOnly` `sid` cookie (`AppUser`).
2. **Explainable Matching (`/matches`)** — Deterministic scoring over canonicalized facts:
   - Shared college: `+30`
   - Shared past company: `+25` each (capped at 2)
   - Matching startup sector: `+15`
   - Same city: `+10`
   - Overlapping skill: `+4` each (capped at 5)
   - Results enforce a maximum of 2 founders per startup and return the top 20 matches with score > 0.
3. **Founder Profile (`/founder/[id]`)** — Displays startup/founder details, match reasons, and masked email metadata.
4. **Draft & Safe Test Send (`/review/[id]`)** — Generates deterministic plain-text outreach drafts (`chat`, `roles`, or `advice` intent) using only verified shared facts. Supports live validation and safe test sending.
5. **Outreach Tracker (`/tracker`)** — 5-column pipeline (`DRAFTED`, `SENT` / "Test sent", `REPLIED`, `FOLLOW_UP`, `CLOSED`) with validated status transitions.

## Safety & Privacy Guarantees

- **No full founder emails exposed in APIs or UI:** API routes return `emailMasked` (e.g. `a***@domain.com`), `emailStatus`, and `emailMethod`. Raw founder emails stay in the database and local `data/private/` (gitignored).
- **Test-mode-only sending (`/api/send-test`):**
  - Always sends **only** to the signed-in user's own `AppUser.email` from the database (ignores any recipient in the request body).
  - Prepends `[TEST - not sent to founder] ` to the subject and appends a test-mode footer.
  - Enforces a limit of **5 test sends per UTC day** per user (`429` when exceeded).
  - Supports 3 modes automatically:
    1. **SMTP (`smtp`)**: used when `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` are all set (`secure: true` on port `465`, `false` on `587`).
    2. **Preview (`preview`)**: zero-config Ethereal throwaway account with an interactive preview URL when SMTP vars are omitted.
    3. **Simulated (`simulated`)**: `jsonTransport` fallback if Ethereal is unreachable.

## Local Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and set your PostgreSQL URLs (plus optional SMTP credentials):
```bash
cp .env.example .env
```
Required variables:
- `DATABASE_URL` — Pooled PostgreSQL connection string
- `DIRECT_URL` — Direct PostgreSQL connection string (for Prisma migrations)

Optional SMTP variables (leave unset to use zero-config Ethereal preview mode):
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

### 3. Run database migrations & seed data
```bash
npx prisma generate
npx prisma migrate deploy
npm run seed
```
The committed `data/startups.seed.json` seeds **60 startups** and **107 founders** without email addresses.

### 4. Start the development server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

## Data, Email Verification & Test Scripts

| Command | Description |
|---|---|
| `npm run build:data` | Reads `data/private/startups_merged.xlsx` and writes `data/startups.seed.json` + `data/private/email-candidates.csv` |
| `npm run load:emails` | Loads public-page founder emails from `data/private/email-candidates.csv` into the database (masks emails in logs) |
| `npm run verify:dry` | Dry-run of DNS MX + SMTP verification logic without network probes |
| `npm run verify:emails` | Local/VPS-only DNS MX + catch-all + port 25 `RCPT TO` probe (never sends `DATA`); supports `--write-db` and `--max <n>` |
| `npm run test:verify` | Runs verification unit tests |
| `npm run build` | Builds the Next.js production app |
| `npm run lint` | Runs ESLint |

Additional test scripts in `scripts/` (run with `npx tsx <script>`):
- `scripts/test-extract.ts` — Resume parsing & dictionary normalization
- `scripts/test-match.ts` — Deterministic scoring & diversity cap
- `scripts/test-email.ts` — Email drafting, validation, masking, and test-send modes
- `scripts/test-tracker.ts` — Status transition & summary count logic
- `scripts/test-build-data.ts` — Seed & CSV data builder checks
- `scripts/test-outreach.ts` — End-to-end DB outreach tests (requires `DATABASE_URL` access)

> **Note:** Outbound port `25` probing (`npm run verify:emails`) is intended for a local network or VPS with port 25 open and will not work inside serverless environments like Vercel.

## Deploying on Vercel

1. Ensure your Neon database already has migrations and seed data applied from your local machine (`npx prisma migrate deploy && npm run seed`, plus `npm run load:emails` if using private email data).
2. Import the GitHub repository in Vercel (Root Directory: `./`, Framework Preset: **Next.js**).
3. Override **Build Command** to:
   ```bash
   npx prisma generate && npm run build
   ```
4. Add `DATABASE_URL` and `DIRECT_URL` in Vercel **Environment Variables** (plus `SMTP_*` if you want real Gmail/SMTP test delivery; otherwise omit `SMTP_*` for Ethereal preview mode).
5. Click **Deploy**.
