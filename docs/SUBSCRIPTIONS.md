# Mctaba subscription billing

Mctaba subscription billing is implemented in the Express API and Neon PostgreSQL. The payment provider is Safaricom M-Pesa Daraja STK Push.

The library owner chooses a weekly, monthly or yearly plan and enters a Kenyan M-Pesa phone number. The API requests an STK Push, stores the pending checkout, accepts the Safaricom callback, and verifies a successful result with the Daraja STK Push Query API before activating or extending the subscription.

No browser redirect or frontend success message is treated as proof of payment. Duplicate callbacks are idempotent. Payment references, Daraja checkout identifiers, receipts, status and audit records are stored in Neon.

Configure Daraja sandbox credentials first. The callback must be an HTTPS endpoint reachable by Safaricom. Switch to production only after a successful sandbox test and Safaricom production approval.
