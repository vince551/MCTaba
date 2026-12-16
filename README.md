# Mctaba

**Your library. Smarter management.**

Mctaba is a multi-tenant library management platform for school, university, public, community, church and private libraries.

## Production architecture

- React 19 + Vite frontend on Vercel.
- Express API on Render.
- Neon PostgreSQL for library, reader, circulation, subscription and payment records.
- Supabase Auth for email/password and supported OAuth sign-in.
- Safaricom M-Pesa Daraja STK Push for subscription payments.

Firebase is not part of the application architecture. Legacy Firebase client, Admin SDK, Cloud Functions and Vercel API routes have been removed.

## Backend

The Express API lives in `backend/express`.

Commands: `cd backend/express`, `npm install`, copy `.env.example` to `.env`, `npm test`, `npm run migrate up`, `npm run dev`.

Configure the Neon connection string and Supabase project values in the backend environment. The frontend uses `VITE_API_BASE_URL` and the Supabase URL/publishable key.

## M-Pesa Daraja setup

Set these values in the Render service environment. Never commit credentials.

- `MPESA_ENVIRONMENT=sandbox` while testing; use `production` only after Safaricom production approval.
- `MPESA_CONSUMER_KEY` and `MPESA_CONSUMER_SECRET` from the Daraja app.
- `MPESA_SHORTCODE` and `MPESA_PASSKEY` from the approved STK Push configuration.
- `MPESA_CALLBACK_URL=https://mctaba-test-api.onrender.com/webhooks/mpesa`
- `MPESA_TRANSACTION_TYPE=CustomerPayBillOnline` for a PayBill shortcode, or `CustomerBuyGoodsOnline` for a supported Till.

The billing screen sends an STK Push to the Kenyan phone number supplied by the library owner. The callback is matched to the pending checkout, checked against the expected amount and verified with the Daraja STK Push Query API before the subscription is activated. A browser redirect or client-side message never activates a plan.

Run the Daraja sandbox flow before switching to production credentials. Keep callback delivery publicly reachable over HTTPS.

## Validation

Run `npm install` and `npm run build` at the repository root. In `backend/express`, run `npm install` and `npm test`.

Production Neon migrations and Daraja credentials must be configured deliberately after CI passes. Existing library records are not deleted by this code migration.
