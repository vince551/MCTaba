# Mctaba Express API

The Node.js API uses Render for hosting, Neon PostgreSQL for application data, Supabase Auth for identity, and Safaricom M-Pesa Daraja for subscription payments.

## Requirements

- Node.js 22 LTS
- PostgreSQL 15+
- A Supabase project
- npm

## Local setup

1. From this directory, install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env`. Configure the Neon pooled connection string as `DATABASE_URL`, enable TLS with `DATABASE_SSL=true`, and add the Supabase Project URL and publishable key. Add Daraja sandbox credentials when testing subscription payments. Never put a Supabase secret/service-role key in the frontend or commit it to Git.

3. Start the API:

   ```bash
   npm run dev
   ```

4. Check:
   - `GET http://localhost:4000/`
   - `GET http://localhost:4000/health/live`
   - `GET http://localhost:4000/health/ready`

5. Apply all pending migrations to the new, empty Neon database:

   ```bash
   npm run migrate:up
   ```

## Authentication and tenant onboarding

The API verifies Supabase access tokens against Supabase Auth's `/auth/v1/user` endpoint using the project's publishable key. It does not trust decoded, unverified JWT claims. Verified Supabase identities are synchronized into the Neon `users` table.

- `GET /auth/me`: returns the signed-in user's Neon profile and library memberships.
- `GET /libraries`: lists only libraries where the authenticated user has an active membership.
- `POST /libraries`: creates a library and makes the authenticated user its owner in one database transaction.
- `GET /api/libraries/:libraryId/readers` and `POST /api/libraries/:libraryId/readers`: list and register readers within an authorized library.
- `GET /api/libraries/:libraryId/copies` and `GET /api/libraries/:libraryId/loans`: retrieve physical copies and circulation records.
- `POST /api/libraries/:libraryId/loans/checkout` and `POST /api/libraries/:libraryId/loans/:loanId/return`: transactionally issue and return copies, with membership checks and audit events.

Send the Supabase access token as `Authorization: Bearer <access_token>`. The client must obtain this token from Supabase Auth. Library IDs supplied by clients are never treated as proof of authorization. Every reader and circulation operation checks an active membership on the requested library; write operations are limited to owner, admin, librarian and staff roles.

## Render deployment

Keep the existing Render API service and update its environment variables only after the Neon database and Supabase project details have been checked.

Required variables:
- `NODE_ENV=production`
- `DATABASE_URL`: Neon pooled connection string (use the pooled endpoint for the API)
- `DATABASE_SSL=true`
- `DATABASE_SSL_REJECT_UNAUTHORIZED=true`
- `SUPABASE_URL`: Supabase Project URL
- `SUPABASE_PUBLISHABLE_KEY`: Supabase publishable key
- `CORS_ORIGINS`: exact Vercel frontend origin(s), comma-separated, no wildcard

Run `npm run migrate:up` once against the Neon database before sending application traffic to the new API. Do not run migrations automatically on API startup.

## M-Pesa Daraja

Configure `MPESA_ENVIRONMENT`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_CALLBACK_URL`, and `MPESA_TRANSACTION_TYPE` in Render. The callback URL must be publicly reachable over HTTPS, normally `https://mctaba-test-api.onrender.com/webhooks/mpesa`. Use Safaricom sandbox credentials and test STK Push plus callback verification before switching to production.

The backend verifies successful callback results with the Daraja STK Push Query API. It never activates a subscription based on a client redirect or unverified browser state.

## Storage

Supabase Storage will use private buckets. File upload/download endpoints must be added with server-side Neon membership checks and short-lived signed URLs. Do not make library documents public and do not expose a Supabase secret/service-role key to browser code. Storage bucket policies and signed URL routes are a separate implementation step; they are not enabled by this API change.

## Safety boundaries

- Supabase Auth remains the identity provider. Existing Neon library data is preserved.
- Legacy Vercel API handlers and Firebase packages have been removed.
- The temporary Render PostgreSQL database is not migrated, deleted, or modified by this code.
- No secrets are committed. The new Neon database must be the only application database after the cutover is explicitly approved.
