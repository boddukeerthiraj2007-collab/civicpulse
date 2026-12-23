# CivicPulse AI

**AI-assisted civic complaint intelligence and resolution tracking for Visakhapatnam, Andhra Pradesh.**

- **Live application:** https://civicpulse-ai-2406.ai.studio
- **Source code:** https://github.com/boddukeerthiraj2007-collab/civicpulse

CivicPulse AI is a civic issue reporting and municipal-workflow prototype. Citizens can report local problems using text or voice, attach photo evidence, choose a location on a map, and track progress. The application analyzes incoming reports to identify possible duplicate incidents, distinguish separate problems, estimate urgency, and help administrators prioritize and coordinate resolution.

> **Implementation note:** The supplied source code currently integrates **Supabase** (PostgreSQL, Auth, Storage and Realtime) and also contains a local **SQLite** server database/demo path. It does **not** currently use Firebase as its primary database. Do not configure Firebase expecting this codebase to write to it unless a Firebase adapter/migration is implemented. The live deployment's exact environment configuration cannot be established from the source archive alone.

---

## Contents

- [Project goals](#project-goals)
- [Main features](#main-features)
- [How duplicate detection works](#how-duplicate-detection-works)
- [Priority and safety scoring](#priority-and-safety-scoring)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Requirements](#requirements)
- [Run locally](#run-locally)
- [Configure Supabase](#configure-supabase)
- [Environment variables](#environment-variables)
- [Database setup](#database-setup)
- [Load the 500-record sample dataset](#load-the-500-record-sample-dataset)
- [Application workflow](#application-workflow)
- [API overview](#api-overview)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [Limitations and future improvements](#limitations-and-future-improvements)

## Project goals

1. Make it easier for residents to report civic issues.
2. Convert multiple citizen reports about the same real-world problem into a shared incident view.
3. Avoid false merges when similar problems occur on different streets or at different locations.
4. Prioritize issues using public-safety signals, severity, report frequency, unique reporters and age.
5. Give administrators a structured workflow to assign work and publish progress.
6. Give citizens visibility into the status and history of their reports.

## Main features

### Citizen portal

- Citizen registration and sign-in through the configured authentication flow.
- Submit complaints with a title/description, category, locality, street and landmark.
- Select or adjust a map pin and provide latitude/longitude.
- Attach photo evidence; the Supabase storage integration validates and uploads complaint images.
- Use text or voice complaint input.
- View the original complaint and its English interpretation/translation where available.
- See nearby incidents and add a report to an existing incident when appropriate.
- View submitted complaints, incident status, progress history and notifications.
- Confirm whether an issue still exists or appears resolved; request reopening where supported.
- Citizen profile and preferred-language support.

### Voice and multilingual support

The source includes language packs for **English, Telugu, Hindi, Tamil and Kannada**. The voice workflow can capture audio or a speech transcript, send it to the server for analysis, identify the language, interpret the complaint, extract issue/location information, and return a reviewable result before submission. Text-to-speech and translated progress text are also implemented in the server service layer.

Voice processing depends on browser microphone permission and a configured Gemini API key for the AI-backed path. Browser speech-recognition availability varies by browser and device.

### AI-assisted complaint understanding

- Local language detection and category classification fallback.
- Keyword and concept extraction for civic issue descriptions.
- Gemini-backed complaint analysis when `GEMINI_API_KEY` is configured.
- Image analysis/verification endpoint support.
- Translation and normalized English text for downstream matching.
- Structured issue category, issue type, area, street and landmark fields.

### Duplicate and incident grouping

The codebase contains a hybrid matching engine. Matching considers signals such as:

- Complaint category and issue type.
- Text/semantic similarity.
- Geographic distance using the Haversine formula.
- Street and locality normalization.
- Landmark/location context.
- Image perceptual-hash similarity where image hashes are available.
- Time window and incident status.

The server engine includes pair evaluation and anti-chain clustering support. It also includes a text-only baseline clustering path and ground-truth evaluation utilities. Candidate matches can be treated as likely duplicates, possible duplicates requiring review, or separate incidents. Administrators have merge, split and move operations in the API.

**Important:** Similar wording alone should not merge reports. Different streets and sufficiently separated coordinates are used as false-duplicate guardrails. Thresholds are configurable in the matching configuration.

### Priority and public-safety scoring

The priority engine considers:

- Number of unique reporters (with a cap to limit score inflation).
- Recent reporting frequency.
- Severity and detected safety hazards.
- How long an unresolved issue has remained open.
- Recurrence.

The engine produces a 0–100 score, a priority band (Low, Medium, High or Critical), and an explanation/breakdown. Safety patterns include examples such as exposed/live electrical wires, open manholes, fallen trees, gas leaks and structural collapses. Department/category mapping is also included.

### Admin dashboard

- KPI and complaint overview.
- Recent complaint list and incident management.
- Area-wise and category-wise analytics.
- Complaint volume versus unique incident comparisons.
- Status, department workload and priority distribution charts.
- Visakhapatnam incident/hotspot map and area filtering.
- Priority queue and configurable matching/priority settings.
- AI/deterministic recommendations.
- Incident merge, report split and move workflows.
- Image review queue and audit log endpoints.
- Manual department assignment, status and priority updates.
- Work progress percentage, remarks and progress history.
- Resolution evidence and citizen-facing updates.

### Sample dataset and evaluation

The repository includes a deterministic 500-record Visakhapatnam dataset generator with this ground-truth distribution:

| Group | Records | Ground-truth pattern |
|---|---:|---|
| A | 50 | One incident, varied wording, same location, different citizens |
| B | 95 | A second incident, varied wording, same location, different citizens |
| C | 40 | One incident, varied wording, same location, one repeating citizen |
| D | 315 | Independent incidents |
| **Total** | **500** | |

Expected ground truth is 318 incidents: three grouped incidents plus 315 independent incidents. Ground-truth metadata is separate from the detection pipeline so it can be used to evaluate results rather than decide the grouping.

The Supabase admin panel supports seeding, viewing statistics, validation and removing the identified sample batch. The seed script uses the sample batch identifier to make the operation repeatable/idempotent.

## How duplicate detection works

At a high level:

1. A citizen submits a complaint with text, category and location.
2. The application analyzes the complaint and normalizes relevant fields.
3. The matching engine finds candidate open incidents within category-specific distance/time limits.
4. Candidate similarity is evaluated using available text, location, street and image signals.
5. A strong match can link the report to an existing incident; uncertain matches can be surfaced for review; weak matches remain separate.
6. Incident metrics are recalculated, including total reports, unique reporters, repeated submissions, recent frequency and priority.
7. The dashboards display the report under its incident and update the incident-level statistics.

The implementation is a hybrid rule/semantic system; it should not be described as a fully trained custom NLP model unless such a model is separately added.

## Priority and safety scoring

The current client-side scoring defaults in `src/lib/complaintScoring.ts` weight unique reporters, recent frequency, severity/safety, unresolved time and recurrence. The server has its own engine implementation and configurable settings. Always use the active server/database configuration as the source of truth in a deployed environment.

Default priority bands in the scoring utilities:

- Low: below the Medium threshold.
- Medium: score 25 or higher.
- High: score 50 or higher.
- Critical: score 75 or higher.

The scoring logic caps the contribution from unique reporters and applies a safety floor for detected hazards. Exact values may be changed through the application configuration.

## Technology stack

| Layer | Technologies found in the source |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Styling/UI | Tailwind CSS 4, Lucide React |
| Charts | Recharts |
| Maps | Leaflet |
| Server | Node.js, Express, TypeScript/tsx |
| AI | Google Gen AI SDK / Gemini |
| Cloud data/auth | Supabase JS SDK, PostgreSQL, Supabase Auth |
| File storage | Supabase Storage (`complaint-images` bucket integration) |
| Local/demo database | SQLite via `better-sqlite3` |
| Live server events | Server-Sent Events (SSE), with client fallback/polling support |
| Validation | Zod |

## Architecture

```text
Citizen browser
  ├── Text / voice complaint
  ├── Location and photo evidence
  └── Citizen dashboard and tracking
          |
          v
React + TypeScript frontend
          |
          v
Express API server
  ├── Authentication and role checks
  ├── Gemini complaint / voice / image analysis
  ├── Duplicate matching and incident clustering
  ├── Priority and safety scoring
  ├── Notifications and progress workflow
  └── SSE events
          |
          +-----------------------------+
          |                             |
          v                             v
Supabase (configured cloud mode)     SQLite (local/demo path)
  ├── PostgreSQL tables                ├── Local app database
  ├── Auth profiles                    └── Local uploads
  ├── Complaint images
  └── Realtime/database access
          |
          v
Admin dashboard and citizen portal
```

The exact active data path depends on environment configuration and the Supabase integration state. Verify the Supabase connection/status panel and server logs before treating a deployment as fully cloud-backed.

## Repository structure

```text
.
├── server.ts                       # Express + Vite server and API routes
├── server/
│   ├── ai.ts                       # Local/Gemini complaint and image analysis
│   ├── auth.ts                     # Auth helpers and role checks
│   ├── db.ts                       # SQLite schema and DB helpers
│   ├── engine.ts                   # Server duplicate/clustering/scoring engine
│   ├── events.ts                   # Server-sent event broadcasting
│   ├── seed.ts                     # Local/demo seed and metric helpers
│   ├── types.ts                    # Server domain types and defaults
│   ├── voiceAndRecs.ts             # Voice, translation, TTS and recommendations
│   └── supabaseConfig.ts            # Supabase runtime config/health checks
├── shared/
│   ├── languages.ts                # English, Telugu, Hindi, Tamil, Kannada
│   ├── sampleDataset500.ts         # Deterministic 500-record sample generator
│   └── visakhapatnam.ts            # Visakhapatnam areas and coordinates
├── src/
│   ├── App.tsx
│   ├── components/                 # Citizen/admin UI, maps, charts and panels
│   ├── lib/
│   │   ├── api.ts                  # Frontend API client
│   │   ├── complaintScoring.ts     # Matching and priority utilities
│   │   ├── liveUpdates.ts          # Live event subscription/fallback
│   │   ├── supabase.ts             # Supabase client
│   │   ├── supabaseService.ts      # Supabase data/auth services
│   │   └── supabaseStorage.ts      # Complaint image upload helpers
│   └── main.tsx
├── supabase/
│   ├── schema.sql                  # PostgreSQL tables, policies and functions
│   ├── add_work_progress.sql       # Work progress migration
│   ├── fix_dashboard_permissions.sql
│   ├── seed_500_sample_complaints.sql
│   └── seed_batches/               # Batched sample SQL files
├── scripts/
│   ├── seed-supabase-500.mjs       # Supabase sample seed script
│   └── split-seed-batches.mjs
├── security_spec.md                # Security invariants and test cases
├── .env.example                    # Environment variable template
└── package.json
```

## Requirements

- Node.js compatible with the installed Vite/TypeScript toolchain.
- npm (or Bun; the repository includes `bun.lock`).
- A Supabase project for cloud database/auth/storage features.
- A Gemini API key for Gemini-backed AI/voice/image features.
- A modern browser. Microphone access requires HTTPS or localhost and user permission.

## Run locally

1. Clone the repository:

   ```bash
   git clone https://github.com/boddukeerthiraj2007-collab/civicpulse.git
   cd civicpulse
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Create `.env.local` in the project root. Start from `.env.example` and add the values for the services you intend to use.

4. Configure the database (see [Configure Supabase](#configure-supabase) and [Database setup](#database-setup)).

5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open the local URL printed by the development server (usually `http://localhost:3000` or the port reported in the terminal).

Useful scripts from `package.json`:

```bash
npm run dev      # Start the Express/Vite development server
npm run build    # Build the frontend
npm run start    # Start the server entry point
npm run preview  # Preview a Vite build
npm run lint     # Run TypeScript type checking (tsc --noEmit)
npm run clean    # Remove generated build/server output
```

## Configure Supabase

1. Create a project at [Supabase](https://supabase.com/).
2. In **Project Settings → API**, copy the project URL and publishable/anon key.
3. Add these to `.env.local`:

   ```env
   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
   ```

   The source supports legacy `SUPABASE_ANON_KEY` and `VITE_SUPABASE_*` aliases, but prefer the server-side names above where possible.

4. Configure Supabase Authentication and the required email verification/login flow.
5. Create the `complaint-images` Storage bucket and apply private access policies consistent with the application's upload/download implementation.
6. Run the SQL files in the order described below.
7. Sign in with an authorized administrator account. Do not let users self-assign the admin role.

### Server-side sample seeding credentials

The `scripts/seed-supabase-500.mjs` script uses the Supabase service-role key for administrative writes. Add it only to a trusted local/server environment:

```env
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
```

**Never put the service-role key in frontend code, commit it to Git, expose it in browser environment variables, or share it publicly.** The publishable/anon key is intended for client use with correctly configured Row Level Security (RLS).

## Environment variables

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Server-side Gemini AI, voice, translation and recommendation features |
| `APP_URL` | Public application URL where needed by the server |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `SUPABASE_ANON_KEY` | Legacy anon-key fallback |
| `VITE_SUPABASE_URL` | Legacy/client configuration alias |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Legacy/client configuration alias |
| `VITE_SUPABASE_ANON_KEY` | Legacy/client configuration alias |
| `SUPABASE_SERVICE_ROLE_KEY` | Server/CLI-only administrative seed operations |
| `ADMIN_PASSWORD` | Optional legacy local demo/admin configuration |
| `JWT_SECRET` | Optional legacy/local auth signing configuration |

Do not commit `.env.local` or real secrets. The repository's `.env.example` contains placeholders, not working credentials.

## Database setup

In the Supabase SQL Editor, run the schema/migrations against the intended project.

Recommended order:

1. `supabase/schema.sql` — creates the main profiles, incidents, complaints, updates, reporter tracking and sample ground-truth schema, plus related policies/functions.
2. `supabase/add_work_progress.sql` — adds the work-progress tracking schema required by the admin progress feature.
3. `supabase/fix_dashboard_permissions.sql` — apply only when needed for the dashboard permission issue described by the application; review its RLS changes before running.
4. Confirm that the `complaint-images` Storage bucket and its policies exist.

After applying migrations, use the Supabase status/health panel or `/api/supabase/health` to verify connectivity. Check browser console and server logs for missing tables, RLS denials or missing environment variables.

## Load the 500-record sample dataset

The repository contains an admin UI (`SampleDatasetPanel`) and a script (`scripts/seed-supabase-500.mjs`).

### Option A: Admin dashboard

1. Configure Supabase and apply the SQL schema/migrations.
2. Sign in as an authorized Supabase administrator.
3. Open the sample dataset management panel in the admin dashboard.
4. Choose **Seed 500 Sample Complaints**.
5. Wait for the operation to finish.
6. Use **View Statistics** and **Validate Dataset** to inspect the result.
7. Use **Remove Sample Dataset** only when you intentionally want to remove the selected sample batch.

### Option B: CLI script

1. Ensure the Supabase schema is installed.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in your trusted local `.env.local`.
3. Run:

   ```bash
   node scripts/seed-supabase-500.mjs
   ```

4. Review the script output and verify the sample rows in the Supabase Table Editor.

The seed batch identifier in the sample generator is `vizag-500-v1`. The script is designed to write the generated complaints/incidents and associated evaluation data. Do not run a seed against a production project without first confirming the target project and backup/cleanup plan.

## Application workflow

### Citizen flow

1. Register/sign in.
2. Open the citizen portal.
3. Enter a complaint by text or voice.
4. Select the category and locality; confirm the street, landmark and map pin.
5. Add an image if useful.
6. Review the interpreted/translated complaint and submit.
7. The server analyzes the report and checks candidate incidents.
8. The report is stored and linked to an incident or kept separate based on the matching result.
9. The citizen can track status, progress and public updates.

### Administrator flow

1. Sign in using an authorized admin account.
2. Review KPIs, area analytics, complaint queue and map.
3. Inspect possible duplicate matches and incident details.
4. Assign a department and set priority/status.
5. Publish progress percentage and remarks.
6. Add resolution evidence or close/reopen an incident where supported.
7. The citizen sees the latest progress and timeline through the citizen portal.

## API overview

The Express server exposes route groups including:

| Route group | Examples | Purpose |
|---|---|---|
| Authentication | `/api/auth/status`, `/api/auth/register`, `/api/auth/login`, `/api/auth/me` | Session and user access |
| Supabase | `/api/config/supabase`, `/api/supabase/health` | Runtime configuration and health |
| Citizen | `/api/complaints`, `/api/complaints/mine`, `/api/citizen/summary`, `/api/citizen/profile` | Submit and track reports |
| Voice/AI | `/api/voice/analyze`, `/api/tts`, `/api/translate` | Voice interpretation, speech and translation |
| Incidents | `/api/incidents/public`, `/api/incidents/nearby` | Public/nearby incident data |
| Admin analytics | `/api/admin/kpis`, `/api/admin/area-stats`, `/api/admin/analytics` | Dashboard metrics |
| Admin management | `/api/admin/complaints`, `/api/admin/incidents`, `/api/admin/priority-queue` | Manage reports and incidents |
| Work progress | `/api/admin/work-tracking`, `/api/admin/incidents/:id/progress-update` | Work progress and history |
| Matching/config | `/api/admin/matching-config`, `/api/admin/priority-config` | Tune matching and scoring |
| Incident review | `/api/admin/incidents/merge`, `/api/admin/complaints/:id/split` | Merge/split incident workflows |
| Export | `/api/dataset/export-csv`, `/api/migration/export` | Dataset export/migration |
| Live events | `/api/events/stream` | Server-sent event stream |

For exact request/response schemas, inspect the corresponding handlers and shared types in `server.ts` and `server/types.ts`.

## Security notes

- Use Supabase Auth and Row Level Security (RLS); do not rely only on hidden frontend controls.
- Only an authorized administrator should access all reports, change progress, manage settings or seed/remove sample data.
- Citizens should only access their own private profile/report data unless a public incident view is explicitly intended.
- Never allow a citizen to promote their own account to admin.
- Do not let clients arbitrarily modify incident report counts or priority metrics.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, Gemini secrets and JWT secrets server-side.
- Validate uploads and keep complaint images in a private bucket with signed access where appropriate.
- The `security_spec.md` file lists security invariants and negative test cases. Review and test them before public deployment.
- Avoid putting personal information, API keys or credentials into sample records or public logs.

## Troubleshooting

### Supabase connection is missing

- Confirm `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are present in the runtime environment.
- Restart/redeploy after changing environment variables.
- Check `/api/supabase/health` and the Supabase status panel.

### Work progress migration required

If the application reports that `supabase/add_work_progress.sql` is required, run that file in the correct Supabase project's SQL Editor, then reload the application.

### Permission denied / empty dashboard

- Check that the user is authenticated.
- Verify the account has the intended role in the database.
- Review RLS policies and the relevant migration.
- Do not solve permission errors by making all tables publicly writable.

### Sample seed fails

- Confirm the schema and sample ground-truth table exist.
- Confirm the CLI environment has the correct Supabase URL and service-role key.
- Confirm the script targets the intended project.
- Inspect the first SQL/API error; later errors may be consequences of the first failure.

### Microphone permission denied

- Use HTTPS (or localhost during development).
- Allow microphone access in the browser's site permissions.
- Check that the browser supports the required recording/speech APIs.
- Provide the complaint by typing if voice capture is unavailable.

### Gemini features are unavailable

- Confirm `GEMINI_API_KEY` is configured server-side.
- Restart the server after changing secrets.
- The application includes local/deterministic fallbacks for some analysis paths; AI-backed behavior requires a valid key and supported model/API access.

## Limitations and future improvements

Potential next steps for a production-ready municipal deployment:

- Add a dedicated, monitored production backend and automated database backups.
- Add automated integration tests for false-duplicate cases, same-incident cases and repeated same-citizen reports.
- Evaluate matching thresholds against a labelled real-world dataset before relying on automatic grouping.
- Add stronger image similarity/verification and abuse/spam controls.
- Add role provisioning and administrator audit workflows for municipal departments.
- Add SLA alerts, escalation rules and department-specific service-level reporting.
- Improve accessibility and low-bandwidth/mobile performance.
- Add observability for API errors, AI usage, database latency and live-update delivery.
- Confirm data retention, privacy notices, consent and municipal data governance before public rollout.

## License

No project-specific license file was present in the supplied source archive. Confirm the repository owner's intended license before reusing or redistributing this project.
