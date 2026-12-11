# Claude project guide

## What this project is

Garage Workshop is a Next.js 16 App Router application for workshop staff. The
current codebase uses Firebase Authentication and a server-side Firebase
session cookie for identity, with application data in Neon PostgreSQL. The
`app_documents` table stores collection/document-shaped JSONB records to
preserve imported data. Every signed-in account has the same access to shared
workshop data and account administration. Legacy role fields are retained in
storage but do not authorize or restrict access.
This file describes the code in this repository; verify implementation details
in the referenced files before changing behavior.

The local workspace and the currently restored Vercel production deployment
are separate versions. Do not assume changes in this repo are live in
production. This workspace has no Git history/remote, and the old deployment
does not provide editable source.

## Stack and useful commands

- Next.js 16 App Router, React 19, TypeScript
- Firebase Auth client SDK and Firebase Admin SDK
- Neon PostgreSQL (`pg`) for server-side application data
- Tailwind CSS v4, React Hook Form, Zod
- Recharts for dashboard charts
- IndexedDB (`idb`) for queued offline expense submissions
- `npm run dev`, `npm run typecheck`, `npm run lint`, `npm test`,
  `npm run build`

## Application routes

| Route | Access | Purpose |
|---|---|---|
| `/login` | Public | Firebase email/password sign-in |
| `/dashboard` | Authenticated | Workshop overview, totals, charts and recent activity |
| `/job-cards` | Authenticated | Create, search, list and edit shared job cards |
| `/expenses` | Authenticated | Create, search and manage shared transactions |
| `/users` | Authenticated | Firebase account administration |

Other App Router API endpoints are listed below. `proxy.ts` provides an early
cookie-presence redirect for protected paths. It is not the final auth check:
server pages and APIs must still verify the session themselves.

## Authentication and authorization

### Sign-in/session flow

1. `src/components/auth/login-form.tsx` calls Firebase
   `signInWithEmailAndPassword` using the browser Firebase client.
2. The browser obtains the Firebase ID token and POSTs it to
   `/api/auth/session`.
3. `src/app/api/auth/session/route.ts` validates the request with Zod, verifies
   the ID token with Firebase Admin (`checkRevoked: true`), creates a
   five-day Firebase session cookie, and sets it HttpOnly, SameSite=Lax, and
   Secure in production.
4. `src/lib/auth.ts` verifies the session cookie with revoked-token checking,
   loads the    profile from Neon `users/{uid}`, and exposes `getSessionUser`,
   `getCurrentUserProfile`, `requireUser`, and `requireRole`.
5. Logout deletes the session cookie in
   `src/app/(auth)/login/actions.ts`.

All authenticated accounts can access overview, analytics, all job cards and
transactions, and user management. Session verification remains required on
every server page and API. Do not reintroduce role-based or creator/assignee
filters unless the access model is explicitly changed. Firestore `role` and
`permissions` fields remain for compatibility, but are not used to authorize
application access.

## Backend/API inventory

All API handlers are under `src/app/api`.

### Authentication

- `POST /api/auth/session`: validate ID token; verify with Admin SDK; issue
  five-day session cookie.
- `DELETE /api/auth/session`: delete session cookie.

### Job cards

- `GET /api/job-cards`: authenticated list of up to 100 newest records.
  Optional `search` and `status` query parameters filter results.
- `POST /api/job-cards`: Zod-validates fields, allocates a `JC-<year>-<count>`
  number, assigns the authenticated user's UID, normalizes date to ISO, and
  writes to `job_cards`.
- Page data is loaded server-side in
  `src/app/(app)/job-cards/page.tsx`.
- Current UI supports create, list and text search. Full status-edit workflow,
  delete, customer directory, and pagination are not implemented.

### Expenses

- `GET /api/expenses`: authenticated list of shared transactions. Optional
  `search` and `category` filters are applied.
- `POST /api/expenses`: Zod-validates category, description, positive amount,
  date, payment method and optional fields. The server sets `created_by` from
  the session and   writes the record and `created_at` to Neon.
- `GET /api/export/expenses`: CSV export, capped at 5,000 records. CSV values
  are escaped.
- Expense categories and payment methods are defined in `src/lib/types.ts`.
  Supported payment methods: CASH, UPI, CARD, BANK_TRANSFER.
- `src/components/expenses/expenses-panel.tsx` provides entry, search and
  category filtering.
- The home and expenses pages provide the initial transaction page; the client
  does not immediately fetch that page a second time. Period-balance reads are
  cached for 60 seconds, and `balanceOnly=1` avoids re-reading transaction
  rows. Transient Neon connection failures are reported as service-unavailable
  and are not automatically retried.
- Offline entries are stored in browser IndexedDB (`gw-offline`, object store
  `expenseQueue`) and POSTed to `/api/expenses` when connectivity returns.
  The server supplies the user identity when syncing. This is a basic queue,
  not a full conflict-resolution/sync engine.

### Users (authenticated)

- `GET /api/users`: pages through Firebase Auth accounts and merges each
  account with its Neon `users/{uid}` profile; returns name, email, legacy role,
  disabled status, creation time and last sign-in.
- `POST /api/users`: validates and lowercases email; creates Firebase Auth
  account; writes `{ id, full_name, role }` to Neon; rolls back created
  records if required steps fail. Supports a
  temporary password or invite/reset-email mode.
- `PATCH /api/users/[uid]` actions:
  - `changeRole`: update the legacy role field and audit; role does not affect access.
  - `setDisabled`: update Auth and internal disabled state, revoke refresh tokens and audit.
  - `revokeSessions`: revoke refresh tokens and audit.
- `POST /api/users/[uid]/password-reset`: checks UID, applies per-target
  five-minute Neon cooldown, audits, then initiates password reset.
- `src/lib/users/validation.ts` contains request schemas.
- `src/lib/users/guards.ts` preserves the legacy user-mutation interface.
- `src/lib/users/guarded-mutations.ts` applies guarded Neon transactions.
- `src/lib/users/server.ts` contains the authenticated API guard, audit logging, and reset
  cooldown acquisition.
- `src/lib/users/password-reset.ts` calls Firebase Identity Toolkit
  `accounts:sendOobCode` with `PASSWORD_RESET` so Firebase sends its standard
  email. If delivery is not configured/fails, Admin SDK generates a reset URL
  for one-time display. Never log or persist the reset URL or a password.

### API error conventions

Handlers normally return JSON and status codes: 401 unauthenticated, 422 invalid input, 429
reset cooldown, and 500 operation failure. Avoid returning credential or
provider internals to the browser. Log only non-secret diagnostic details.

## Overview and charts

`src/app/(app)/dashboard/page.tsx` requires authentication and reads shared
`job_cards` and `expenses` from Neon. It currently loads all documents
from both collections, then computes:

- Month-to-date job-card **estimated value** from `estimated_cost`
- Month-to-date expenses
- Count of non-delivered/non-cancelled jobs
- Completed/delivered jobs
- Distinct customer names found on job cards

`src/components/dashboard/master-dashboard.tsx` renders Recharts:

- Seven-day line chart: job estimates versus recorded expenses
- Expense category pie chart: largest five categories
- Recent job-card and expense lists
- Summary KPI cards

Important accounting limitation: `estimated_cost` is not collected revenue.
There is no implemented income/payment recording flow or actual profit/loss
calculation in these modules. Do not label estimates as revenue or profit.
`revenues` and `payments` are mentioned in Firestore rules/README but are not
currently read or written by application routes. The dashboard currently has
no date-range selector and chart history is limited to the last seven days.
The current all-document dashboard reads should be paginated/aggregated before
the collections become large.

## Firebase, Google APIs, and other integrations

- Firebase Auth provider used by the login form: **Email/Password**.
- There is no Google OAuth provider, Google Sign-In button, Google Analytics,
  or general Google API integration in the current app.
- The password-reset helper calls Firebase's Google-hosted Identity Toolkit
  REST endpoint. That is Firebase Auth password-reset delivery, not Google
  account sign-in.
- Firebase Admin SDK is server-only and initializes Auth in
  `src/lib/firebase/admin.ts`; legacy Firestore access is retained only for
  migration scripts.
- Firebase Storage settings exist, but file upload/signed-URL features are
  not implemented.
- Recharts is the only dashboard charting library.
- PWA behavior: `src/components/providers/app-providers.tsx` applies a saved
  light/dark theme and registers `public/sw.js`. The service worker only skips
  waiting, claims clients and clears this app's old caches; it does not
  implement offline page/data caching.

## Neon application data and Firebase migration rules

Application documents are stored in the `app_documents` table as JSONB,
keyed by collection path and document ID. The document-store adapter provides
the existing collection/document operations and transactions on Neon.
Collections used by the application include:

- `users/{uid}`: `{ id, full_name, role }` profile.
- `job_cards/{id}`: validated work details, status, assigned mechanic UID,
  estimate, job number and timestamps.
- `expenses/{id}`: date, category, description, vendor, amount, payment
  method, notes, creator UID and timestamp.
- `auditLogs`: admin action, actor UID, target UID, timestamp, IP.
- `passwordResetCooldowns/{uid}`: reset cooldown timestamp.
- `userAdminState/{uid}`: disabled-state mirror used in safeguards.
- `operations/userAdminGuard`: transaction guard/revision for admin mutations.

Neon access is server-only, and app queries expose shared business data only
after verifying the signed-in Firebase session. Firestore rules and indexes are
retained for legacy migration and compatibility; normal application reads and
writes no longer use Firestore.

## Environment configuration

Start from `.env.example`; never put service-account secrets in browser code or
commit them.

- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
- `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY` (escaped newlines are expanded server-side)
- `NEON_DATABASE_URL` (server-only pooled Neon PostgreSQL connection string)
- `SESSION_COOKIE_NAME` (optional; defaults to `gw_session`)
- `NEXT_PUBLIC_APP_URL` (public app URL; reset continue URL and metadata)
- `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_CONTACT_PHONE` (optional public
  identity details)

`NEXT_PUBLIC_*` Firebase config is bundled into browser code by design. Only
Firebase public configuration belongs there. Firebase service-account private
key/client email must remain server-only.

## UI and page component locations

- Global theme, responsive app/login layouts: `src/app/globals.css`
- Shared authenticated shell/navigation: `src/app/(app)/layout.tsx`
- Login client flow: `src/components/auth/login-form.tsx`
- Job-card UI: `src/components/job-cards/job-cards-panel.tsx`
- Expense/offline queue UI: `src/components/expenses/expenses-panel.tsx`
- Overview charts/KPIs: `src/components/dashboard/master-dashboard.tsx`
- User admin UI: `src/components/users/users-panel.tsx`
- Shared controls: `src/components/ui`
- Shared navigation and access helpers: `src/lib/permissions.ts`

The local reference HTML files supplied outside this repo are design references,
not application source. When changing the visual UI, keep Firebase flows,
server access checks and API contracts intact unless explicitly asked otherwise.

## Tests and current coverage

Run `npm test` for Vitest. Current tests in
`src/lib/users/users.test.ts` cover access parity across authenticated
accounts and user request schemas. Auth/session integration, Neon route behavior, expense syncing
and charts do not currently have automated tests.

## Guidance for future changes

1. Read the relevant route, server helper and UI component before editing.
2. Preserve server-side Firebase session verification and shared-access behavior.
   Keep application data access on Neon, not Firestore.
3. Validate request bodies with the existing Zod patterns.
4. Keep sensitive data out of client bundles, logs, audit records and responses.
5. Keep chart labels honest about what the underlying data measures.
6. Do not add a Google sign-in claim or feature unless a provider is explicitly
   configured and implemented.
7. Prefer small focused changes; run typecheck, lint, relevant tests and build
   as appropriate.
8. Do not deploy unless explicitly requested. Production currently points to a
   prior Vercel deployment, not necessarily this workspace.
