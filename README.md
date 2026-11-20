# Garage Workshop Management System

Production-oriented Next.js application for garage operations with Firebase
authentication and a responsive interface. Every authenticated account has the
same access to shared workshop data and account administration.

## Stack

- Next.js 16 App Router + TypeScript
- Tailwind CSS v4
- Firebase Authentication + Firestore + Firebase Storage
- React Hook Form + Zod validation
- Recharts analytics
- IndexedDB offline queue for expense entry

## Implemented Now

- Secure login and logout
- Session-protected routes
- Authenticated financial overview with shared transaction summaries and charts
- Digital Techno Car Service job cards with paper-form fields, workflow statuses, Malayalam-capable PDF preview/export, blank forms, duplication, and payment handoff
- Authenticated global search for shared job cards, transactions, users, and pages
- Job Card list with status/date/search filters and authenticated server access
- Transaction module (create, edit, soft-delete, undo, bulk delete, restore, and filtered CSV export)
- Daily Check and Recently Deleted transaction views
- Mobile Transactions and Stats tabs with period navigation, calendar/monthly summaries, and category charts
- Transaction period and month selection preserved in the URL query string
- Shared transaction reads and mutations, available to authenticated accounts
- User management linked to Firebase Authentication and Firestore
- API routes with server-side session checks and input validation
- PWA manifest and service worker registration
- Offline expense queue with auto-sync when online
- Firebase session-cookie auth for server protection
- CSV expense export endpoint (`/api/export/expenses`) and filtered transaction export
- Firebase password-reset email delivery with a one-time link fallback
- User-management audit records and password-reset cooldowns
- Security headers, public privacy/about pages, robots/sitemap and security.txt

## Setup

1. Install dependencies:

```bash
npm install
```

2. Copy environment template and fill values:

```bash
cp .env.example .env.local
```

3. Configure Firebase:

- Create project on Firebase free tier
- Enable Email/Password auth
- Create Firestore database
- Create a service account and set credentials in `.env.local`

4. Start development server:

```bash
npm run dev
```

## User management

Authenticated users can manage accounts at `/users`. Accounts are created in Firebase
Authentication and mirrored to `users/{uid}` in Firestore. Legacy role and permission
fields remain stored but no longer restrict access. Password resets are sent through Firebase Authentication.
If email delivery is unavailable, the admin UI displays a reset link once for manual
copying. Account actions are written to `auditLogs`.

The server uses the following environment settings. Existing Firebase keys and
credentials should be added to both `.env.local` and the Vercel project as
appropriate:

- `NEXT_PUBLIC_FIREBASE_API_KEY` (required for Firebase password reset email delivery)
- `NEXT_PUBLIC_APP_URL` (production app URL; used for reset continuation and public metadata)
- `NEXT_PUBLIC_CONTACT_EMAIL` and `NEXT_PUBLIC_CONTACT_PHONE` (optional public contact details;
  left blank until verified details are available)
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`,
  `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`,
  and `NEXT_PUBLIC_FIREBASE_APP_ID`

In Firebase Authentication, enable Email/Password sign-in, configure the password
reset email template and add the production app domain to Authorized domains. Deploy
the Firestore rules and indexes with `firebase deploy --only
firestore:rules,firestore:indexes`.

Run unit tests with `npm test`.

## Security Notes

- Never expose Firebase service account credentials to browser code.
- Keep all application routes session-protected and validate writes on the server.
- All authenticated accounts can access and modify shared transactions, job cards, and user accounts. Only give credentials to trusted staff.
- Use HTTPS in production.
- Review Firebase Authentication and `auditLogs` records regularly.
- The app can harden its configuration but cannot clear a Google Safe Browsing
  classification. Follow [the manual review checklist](./docs/SAFE_BROWSING.md).

## Free-Tier Deployment

- Frontend: Vercel free tier
- Database/Auth/Storage: Firebase Spark plan

## Job cards

The current model stores one vehicle in `vehicle_cards/{id}` and each service
visit in `jobCardVisits/{id}`. Registration lookups use
`vehicleCardRegistryV2/{normalizedRegistration}`. Each visit receives its own
immutable Job Order No. from `operations/jobCardNumberSequence`; the first
allocation considers existing legacy numbers (174 is the legacy floor). Historical
duplicate numbers are retained as-is; newly created visits receive unique numbers.
Customer and vehicle snapshots on each visit preserve history when the owner or
vehicle details change. Vehicle deletion is soft; duplicate cards with the same
normalized registration can be merged from the list without deleting visits.

The additive migration is dry-run by default, leaves legacy `job_cards` documents
untouched, and writes deterministic V2 copies. Back up Firestore before applying:

```powershell
npm run migrate:job-card-visits
npm run migrate:job-card-visits -- --apply
npm run migrate:job-card-visits -- --rollback vehicle-visits-v1
```

Review the printed summary/warnings and configured Firebase project before
applying. Rollback removes only documents created by this migration and stops if
a migrated vehicle card has changed. Existing legacy records remain available
through the compatibility APIs and PDF path.

On the job-card list, enter a registration to find an existing vehicle and select
**Add new visit**. The detail page shows its chronological history, filters,
lifetime billed amount, individual visit exports, and vehicle history exports.
Suggestions load on demand from `jobCardSuggestions` (200 ms debounce, 8-result
cap); rank weights are maintained in `src/lib/job-cards/suggestion-config.ts`.
Users can hide suggestions without deleting the original visit. Firestore
composite indexes for visit history, suggestion prefixes/trigrams, and exclusions
are declared in `firebase/firestore.indexes.json`.

Use **Export PDF** or **Preview PDF** for a visit, **History PDF** for a vehicle,
and **Blank form PDF** for handwritten use. History export can append visit forms.
PDFs default to A4; append `?size=LETTER` to a PDF endpoint for US Letter.
Malayalam is embedded using the licensed Manjari font alongside the PDF's
English font.

## Firebase data model

The application uses Firestore collections for `users`, `job_cards`, `expenses`,
`revenues`, `payments`, `notifications`, `auditLogs`, `passwordResetCooldowns`,
`userAdminState`, and `operations`. The Admin SDK accesses account-control and audit
collections; client rules deny access to them. Firebase Admin credentials are
server-only; browser code only receives the `NEXT_PUBLIC_FIREBASE_*` values.
transactions use Firestore soft-delete timestamps (`deletedAt` and the compatible
`deleted_at` field). Job cards contain customer address and phones, vehicle details,
`vehicle_cards`, `jobCardVisits`, `vehicleCardRegistryV2`, `jobCardSuggestions`,
and `jobCardSuggestionExclusions` store the vehicle/visit model and derived
suggestion indexes. Visit documents retain demanded repairs, dealer/fuel/checklist
details, shortage/damage notes, signatures, promised/actual delivery, and ordered
work-done rows. Legacy `job_cards` fields and APIs remain available and are
normalized when read.
`operations/jobCardNumberSequence` is server-managed and updated transactionally.
Statuses follow Draft → Open → In Progress → Ready → Delivered; Ready can return
to In Progress, and any nonterminal status can be cancelled.

## Next Work Items

- Bill upload to Firebase Storage with signed URLs
- Revenue, reports, analytics depth
- Customer management
- Full table pagination/sorting using TanStack Table
- Firestore query pagination for large job-card collections
