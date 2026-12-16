import { Router } from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';

export const billingRouter = Router();
const cycles = { weekly: { days: 7, amount: 1200 }, monthly: { days: 30, amount: 3500 }, yearly: { days: 365, amount: 35000 } };
const intasendApi = 'https://api.intasend.com/api/v1/';

function cents(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : null;
}
function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
function subscriptionView(row) {
  if (!row) return null;
  return {
    status: row.status,
    paymentStatus: row.payment_status,
    billingCycle: row.billing_cycle,
    amount: row.amount_minor === null ? null : Number(row.amount_minor) / 100,
    currency: row.currency,
    trialEndsAt: row.trial_ends_at,
    currentPeriodEnd: row.current_period_end,
  };
}
async function ownerLibrary(client, libraryId, userId) {
  const result = await client.query(
    'SELECT l.id, l.name, m.role FROM libraries l JOIN memberships m ON m.library_id = l.id WHERE l.id = $1 AND m.user_id = $2 AND m.status = \'active\'',
    [libraryId, userId],
  );
  if (!result.rowCount) {
    const error = new Error('You do not have access to this library.');
    error.status = 404;
    throw error;
  }
  if (result.rows[0].role !== 'owner') {
    const error = new Error('Only the library owner can manage subscription billing.');
    error.status = 403;
    throw error;
  }
  return result.rows[0];
}

billingRouter.get('/libraries/:libraryId/billing', async (request, response, next) => {
  const client = await pool.connect();
  try {
    await ownerLibrary(client, request.params.libraryId, request.user.id);
    const result = await client.query('SELECT * FROM subscriptions WHERE library_id = $1', [request.params.libraryId]);
    return response.json({ subscription: subscriptionView(result.rows[0]) });
  } catch (error) {
    return next(error);
  } finally {
    client.release();
  }
});

billingRouter.post('/libraries/:libraryId/billing/trial', async (request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ownerLibrary(client, request.params.libraryId, request.user.id);
    const user = await client.query('SELECT trial_used_at FROM users WHERE id = $1 FOR UPDATE', [request.user.id]);
    const existing = await client.query('SELECT * FROM subscriptions WHERE library_id = $1 FOR UPDATE', [request.params.libraryId]);
    if (user.rows[0]?.trial_used_at || existing.rows[0]?.trial_started_at || ['active', 'trialing'].includes(existing.rows[0]?.status)) {
      const error = new Error('The 14-day free trial has already been used by this owner or library.');
      error.status = 409;
      throw error;
    }
    const result = await client.query(
      'INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, billing_cycle, currency, trial_started_at, trial_ends_at, current_period_start, current_period_end) VALUES ($1, $2, \'trialing\', \'not_required\', \'monthly\', \'KES\', now(), now() + interval \'14 days\', now(), now() + interval \'14 days\') ON CONFLICT (library_id) DO UPDATE SET status = \'trialing\', payment_status = \'not_required\', trial_started_at = now(), trial_ends_at = now() + interval \'14 days\', current_period_start = now(), current_period_end = now() + interval \'14 days\', updated_at = now() RETURNING *',
      [request.params.libraryId, request.user.id],
    );
    await client.query('UPDATE users SET trial_used_at = now(), updated_at = now() WHERE id = $1', [request.user.id]);
    await client.query(
      'INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, \'subscription.trial_started\', \'subscription\', $1)',
      [request.params.libraryId, request.user.id],
    );
    await client.query('COMMIT');
    return response.status(201).json({ subscription: subscriptionView(result.rows[0]) });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});

billingRouter.post('/libraries/:libraryId/billing/checkout', async (request, response, next) => {
  try {
    const cycle = request.body?.billingCycle;
    if (!Object.hasOwn(cycles, cycle)) return response.status(400).json({ error: 'Choose weekly, monthly or yearly billing.' });
    if (!env.INTASEND_PUBLISHABLE_KEY || !env.APP_BASE_URL) {
      return response.status(503).json({ error: 'Secure checkout is not configured yet.' });
    }
    const client = await pool.connect();
    let library;
    try {
      library = await ownerLibrary(client, request.params.libraryId, request.user.id);
    } finally {
      client.release();
    }
    const apiRef = 'mctaba-' + request.params.libraryId + '-' + randomUUID();
    const amount = cycles[cycle].amount;
    const providerResponse = await fetch(intasendApi + 'checkout/', {
      method: 'POST',
      headers: { 'X-IntaSend-Public-API-Key': env.INTASEND_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount, currency: 'KES', email: request.user.email, api_ref: apiRef, unique_api_ref: true,
        redirect_url: new URL('/?billing=return', env.APP_BASE_URL).toString(), host: env.APP_BASE_URL,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const provider = await providerResponse.json().catch(() => ({}));
    if (!providerResponse.ok || !provider.id || !provider.url) {
      console.error('IntaSend checkout failed with status:', providerResponse.status);
      return response.status(502).json({ error: 'The payment provider could not start checkout. No plan was activated.' });
    }
    const writeClient = await pool.connect();
    try {
      await writeClient.query('BEGIN');
      await writeClient.query(
        'INSERT INTO subscription_payments (api_ref, library_id, owner_user_id, checkout_id, billing_cycle, amount_minor, currency) VALUES ($1, $2, $3, $4, $5, $6, \'KES\')',
        [apiRef, request.params.libraryId, request.user.id, String(provider.id), cycle, cents(amount)],
      );
      await writeClient.query(
        'INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, provider, billing_cycle, amount_minor, currency) VALUES ($1, $2, \'awaiting_payment\', \'pending\', \'intasend\', $3, $4, \'KES\') ON CONFLICT (library_id) DO UPDATE SET payment_status = \'pending\', provider = \'intasend\', billing_cycle = EXCLUDED.billing_cycle, amount_minor = EXCLUDED.amount_minor, updated_at = now()',
        [request.params.libraryId, request.user.id, cycle, cents(amount)],
      );
      await writeClient.query('COMMIT');
    } catch (error) {
      await writeClient.query('ROLLBACK');
      throw error;
    } finally {
      writeClient.release();
    }
    return response.status(201).json({ checkoutUrl: provider.url, apiRef });
  } catch (error) {
    return next(error);
  }
});

export async function handleIntaSendWebhook(request, response) {
  if (request.method !== 'POST') {
    response.set('Allow', 'POST');
    return response.status(405).json({ error: 'Method not allowed.' });
  }
  if (!env.INTASEND_WEBHOOK_CHALLENGE || !env.INTASEND_SECRET_KEY) {
    return response.status(503).json({ error: 'Payment webhook is not configured.' });
  }
  const event = request.body && typeof request.body === 'object' ? request.body : {};
  if (!safeEqual(event.challenge, env.INTASEND_WEBHOOK_CHALLENGE)) {
    return response.status(401).json({ error: 'Invalid webhook challenge.' });
  }
  if (event.topic !== 'collection_event') return response.status(200).json({ received: true, ignored: true });
  const apiRef = typeof event.api_ref === 'string' ? event.api_ref : '';
  const invoiceId = typeof event.invoice_id === 'string' ? event.invoice_id : '';
  if (event.state !== 'COMPLETE') {
    const states = new Set(['PENDING', 'PROCESSING', 'RETRY', 'PARTIAL', 'FAILED', 'CANCELED']);
    if (apiRef && states.has(event.state)) {
      await pool.query('UPDATE subscription_payments SET provider_state = lower($2), updated_at = now() WHERE api_ref = $1 AND status = \'pending\'', [apiRef, event.state]);
    }
    return response.status(200).json({ received: true, updated: true });
  }
  if (!apiRef || !invoiceId) return response.status(400).json({ error: 'Missing invoice or payment reference.' });
  try {
    const verification = await fetch(intasendApi + 'payment/status/', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.INTASEND_SECRET_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoice_id: invoiceId }),
      signal: AbortSignal.timeout(12000),
    });
    const body = await verification.json().catch(() => ({}));
    const invoice = body.invoice || body;
    if (!verification.ok || invoice.state !== 'COMPLETE' || invoice.invoice_id !== invoiceId || invoice.api_ref !== apiRef) {
      return response.status(400).json({ error: 'IntaSend could not verify this completed payment.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query('SELECT * FROM subscription_payments WHERE api_ref = $1 FOR UPDATE', [apiRef]);
      const payment = found.rows[0];
      if (!payment) {
        await client.query('ROLLBACK');
        return response.status(404).json({ error: 'Payment reference was not found.' });
      }
      if (payment.status === 'paid' && payment.invoice_id === invoiceId) {
        await client.query('COMMIT');
        return response.status(200).json({ received: true, verified: true, duplicate: true });
      }
      if (payment.status !== 'pending' || payment.provider !== 'intasend' ||
          invoice.currency !== payment.currency || cents(invoice.value) !== payment.amount_minor) {
        await client.query('ROLLBACK');
        return response.status(400).json({ error: 'Verified payment does not match the pending subscription payment.' });
      }
      await client.query(
        'UPDATE subscription_payments SET status = \'paid\', invoice_id = $2, provider_reference = $3, verified_at = now(), updated_at = now() WHERE api_ref = $1',
        [apiRef, invoiceId, invoice.provider_ref || invoice.mpesa_reference || null],
      );
      const days = cycles[payment.billing_cycle].days;
      await client.query(
        'INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, provider, billing_cycle, amount_minor, currency, last_payment_ref, last_invoice_id, current_period_start, current_period_end) VALUES ($1, $2, \'active\', \'paid\', \'intasend\', $3, $4, $5, $6, $7, now(), now() + ($8 * interval \'1 day\')) ON CONFLICT (library_id) DO UPDATE SET status = \'active\', payment_status = \'paid\', provider = \'intasend\', billing_cycle = EXCLUDED.billing_cycle, amount_minor = EXCLUDED.amount_minor, currency = EXCLUDED.currency, last_payment_ref = EXCLUDED.last_payment_ref, last_invoice_id = EXCLUDED.last_invoice_id, current_period_start = now(), current_period_end = now() + ($8 * interval \'1 day\'), updated_at = now()',
        [payment.library_id, payment.owner_user_id, payment.billing_cycle, payment.amount_minor, payment.currency, apiRef, invoiceId, days],
      );
      await client.query(
        'INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata) VALUES ($1, $2, \'subscription.payment_verified\', \'subscription_payment\', $3, $4::jsonb)',
        [payment.library_id, payment.owner_user_id, apiRef, JSON.stringify({ invoiceId, amountMinor: payment.amount_minor, currency: payment.currency })],
      );
      await client.query('COMMIT');
      return response.status(200).json({ received: true, verified: true });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('IntaSend webhook verification failed:', error.message);
    return response.status(500).json({ error: 'Payment verification could not be completed; retry delivery.' });
  }
}
