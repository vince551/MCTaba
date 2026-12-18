import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';

export const billingRouter = Router();
const cycles = {
  weekly: { days: 7, amount: 1200 },
  monthly: { days: 30, amount: 3500 },
  yearly: { days: 365, amount: 35000 },
};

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

function normalizePhone(value) {
  const digits = String(value || '').replace(/[\s()+-]/g, '');
  const phone = digits.startsWith('0') ? '254' + digits.slice(1)
    : digits.startsWith('7') || digits.startsWith('1') ? '254' + digits
      : digits;
  if (!/^254[71]\d{8}$/.test(phone)) {
    const error = new Error('Enter a valid Kenyan M-Pesa number, e.g. 0712345678.');
    error.status = 400;
    throw error;
  }
  return phone;
}

function darajaBase() {
  return env.MPESA_ENVIRONMENT === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
}

function darajaTimestamp() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;
}

function assertDarajaConfigured() {
  const required = [
    env.MPESA_CONSUMER_KEY, env.MPESA_CONSUMER_SECRET, env.MPESA_SHORTCODE,
    env.MPESA_PASSKEY, env.MPESA_CALLBACK_URL,
  ];
  if (required.some((value) => !value)) {
    const error = new Error('M-Pesa Daraja is not configured yet. No payment was started.');
    error.status = 503;
    throw error;
  }
}

async function darajaToken() {
  assertDarajaConfigured();
  const credentials = Buffer.from(env.MPESA_CONSUMER_KEY + ':' + env.MPESA_CONSUMER_SECRET).toString('base64');
  const response = await fetch(darajaBase() + '/oauth/v1/generate?grant_type=client_credentials', {
    headers: { Authorization: 'Basic ' + credentials },
    signal: AbortSignal.timeout(12000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    console.error('Daraja OAuth failed with status:', response.status);
    const error = new Error('M-Pesa authentication is temporarily unavailable.');
    error.status = 502;
    throw error;
  }
  return body.access_token;
}

async function darajaPost(path, payload) {
  const token = await darajaToken();
  const response = await fetch(darajaBase() + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Daraja request failed with status:', response.status);
    const error = new Error('M-Pesa could not process the request. Please try again.');
    error.status = 502;
    throw error;
  }
  return body;
}

async function ownerLibrary(client, libraryId, userId) {
  const result = await client.query(
    "SELECT l.id, l.name, m.role FROM libraries l JOIN memberships m ON m.library_id = l.id WHERE l.id = $1 AND m.user_id = $2 AND m.status = 'active'",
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
    await client.query(
      `UPDATE subscriptions
       SET status = 'expired', updated_at = now()
       WHERE library_id = $1
         AND status IN ('trialing', 'active')
         AND (
           COALESCE(current_period_end, trial_ends_at) IS NULL
           OR COALESCE(current_period_end, trial_ends_at) <= now()
         )`,
      [request.params.libraryId],
    );
    const result = await client.query('SELECT * FROM subscriptions WHERE library_id = $1', [request.params.libraryId]);
    const payments = await client.query(
      "SELECT api_ref, billing_cycle, amount_minor, currency, status, provider_state, provider_reference, verified_at, created_at FROM subscription_payments WHERE library_id = $1 ORDER BY created_at DESC LIMIT 20",
      [request.params.libraryId],
    );
    return response.json({
      subscription: subscriptionView(result.rows[0]),
      payments: payments.rows.map((payment) => ({
        reference: payment.api_ref,
        billingCycle: payment.billing_cycle,
        amount: Number(payment.amount_minor) / 100,
        currency: payment.currency,
        status: payment.status,
        providerState: payment.provider_state,
        receipt: payment.provider_reference,
        verifiedAt: payment.verified_at,
        createdAt: payment.created_at,
      })),
    });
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
      "INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, billing_cycle, currency, trial_started_at, trial_ends_at, current_period_start, current_period_end) VALUES ($1, $2, 'trialing', 'not_required', 'monthly', 'KES', now(), now() + interval '14 days', now(), now() + interval '14 days') ON CONFLICT (library_id) DO UPDATE SET status = 'trialing', payment_status = 'not_required', trial_started_at = now(), trial_ends_at = now() + interval '14 days', current_period_start = now(), current_period_end = now() + interval '14 days', updated_at = now() RETURNING *",
      [request.params.libraryId, request.user.id],
    );
    await client.query('UPDATE users SET trial_used_at = now(), updated_at = now() WHERE id = $1', [request.user.id]);
    await client.query(
      "INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, 'subscription.trial_started', 'subscription', $1)",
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

billingRouter.post('/libraries/:libraryId/billing/stk-push', async (request, response, next) => {
  let client;
  try {
    const cycle = request.body?.billingCycle;
    if (!Object.hasOwn(cycles, cycle)) return response.status(400).json({ error: 'Choose weekly, monthly or yearly billing.' });
    assertDarajaConfigured();
    const phone = normalizePhone(request.body?.phoneNumber);
    client = await pool.connect();
    const library = await ownerLibrary(client, request.params.libraryId, request.user.id);
    const apiRef = 'mctaba-' + request.params.libraryId + '-' + randomUUID();
    const amount = cycles[cycle].amount;
    await client.query(
      "INSERT INTO subscription_payments (api_ref, library_id, owner_user_id, provider, billing_cycle, amount_minor, currency, status) VALUES ($1, $2, $3, 'daraja', $4, $5, 'KES', 'pending')",
      [apiRef, request.params.libraryId, request.user.id, cycle, amount * 100],
    );


    await client.query(
      "INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, provider, billing_cycle, amount_minor, currency) VALUES ($1, $2, 'awaiting_payment', 'pending', 'daraja', $3, $4, 'KES') ON CONFLICT (library_id) DO UPDATE SET status = CASE WHEN subscriptions.status IN ('active', 'trialing') AND subscriptions.current_period_end > now() THEN subscriptions.status ELSE 'awaiting_payment' END, payment_status = 'pending', provider = 'daraja', billing_cycle = EXCLUDED.billing_cycle, amount_minor = EXCLUDED.amount_minor, updated_at = now()",
      [request.params.libraryId, request.user.id, cycle, amount * 100],
    );

    const timestamp = darajaTimestamp();
    const password = Buffer.from(env.MPESA_SHORTCODE + env.MPESA_PASSKEY + timestamp).toString('base64');
    let result;
    try {
      result = await darajaPost('/mpesa/stkpush/v1/processrequest', {
        BusinessShortCode: env.MPESA_SHORTCODE,
        Password: password,
        Timestamp: timestamp,
        TransactionType: env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
        Amount: amount,
        PartyA: phone,
        PartyB: env.MPESA_SHORTCODE,
        PhoneNumber: phone,
        CallBackURL: env.MPESA_CALLBACK_URL,
        AccountReference: 'MCTABA',
        TransactionDesc: 'MCTABA',
      });
    } catch (error) {
      await client.query("UPDATE subscription_payments SET status = 'failed', provider_state = 'request_failed', updated_at = now() WHERE api_ref = $1", [apiRef]);
      await client.query("UPDATE subscriptions SET payment_status = 'failed', updated_at = now() WHERE library_id = $1", [request.params.libraryId]);
      throw error;
    }

    if (String(result.ResponseCode) !== '0' || !result.CheckoutRequestID || !result.MerchantRequestID) {
      await client.query("UPDATE subscription_payments SET status = 'failed', provider_state = 'rejected', updated_at = now() WHERE api_ref = $1", [apiRef]);
      await client.query("UPDATE subscriptions SET payment_status = 'failed', updated_at = now() WHERE library_id = $1", [request.params.libraryId]);
      return response.status(502).json({ error: result.CustomerMessage || result.ResponseDescription || 'M-Pesa did not accept the STK Push request.' });
    }

    await client.query(
      "UPDATE subscription_payments SET checkout_id = $2, merchant_request_id = $3, provider_state = 'stk_sent', updated_at = now() WHERE api_ref = $1",
      [apiRef, result.CheckoutRequestID, result.MerchantRequestID],
    );
    return response.status(202).json({
      message: 'M-Pesa prompt sent. Enter your M-Pesa PIN on your phone to complete payment.',
      checkoutRequestId: result.CheckoutRequestID,
      apiRef,
    });
  } catch (error) {
    return next(error);
  } finally {
    client?.release();
  }
});

function callbackItems(callback) {
  const items = callback?.CallbackMetadata?.Item;
  return Array.isArray(items) ? Object.fromEntries(items.map((item) => [item.Name, item.Value])) : {};
}

export async function handleMpesaCallback(request, response) {
  if (request.method !== 'POST') {
    response.set('Allow', 'POST');
    return response.status(405).json({ ResultCode: 1, ResultDesc: 'Method not allowed.' });
  }
  const callback = request.body?.Body?.stkCallback;
  const checkoutId = callback?.CheckoutRequestID;
  const merchantRequestId = callback?.MerchantRequestID;
  if (!checkoutId || !merchantRequestId) return response.status(400).json({ ResultCode: 1, ResultDesc: 'Missing Daraja request identifiers.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM subscription_payments WHERE checkout_id = $1 AND merchant_request_id = $2 FOR UPDATE', [checkoutId, merchantRequestId]);
    const payment = found.rows[0];
    if (!payment || payment.provider !== 'daraja') {
      await client.query('ROLLBACK');
      return response.status(500).json({ ResultCode: 1, ResultDesc: 'Payment record not yet available. Retry callback.' });
    }
    if (payment.status === 'paid') {
      await client.query('COMMIT');
      return response.status(200).json({ ResultCode: 0, ResultDesc: 'Already processed.' });
    }
    if (Number(callback.ResultCode) !== 0) {
      await client.query(
        "UPDATE subscription_payments SET status = 'failed', provider_state = $2, updated_at = now() WHERE api_ref = $1",
        [payment.api_ref, String(callback.ResultCode)],
      );
      await client.query(
        "UPDATE subscriptions SET payment_status = 'failed', updated_at = now() WHERE library_id = $1 AND status = 'awaiting_payment'",
        [payment.library_id],
      );
      await client.query('COMMIT');
      return response.status(200).json({ ResultCode: 0, ResultDesc: 'Payment result recorded.' });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('M-Pesa callback lookup failed:', error.message);
    return response.status(500).json({ ResultCode: 1, ResultDesc: 'Temporary processing error. Please retry.' });
  } finally {
    client.release();
  }

  try {
    const items = callbackItems(callback);
    const receipt = typeof items.MpesaReceiptNumber === 'string' ? items.MpesaReceiptNumber : '';
    const callbackAmount = Number(items.Amount);
    if (!receipt || !Number.isFinite(callbackAmount)) {
      return response.status(400).json({ ResultCode: 1, ResultDesc: 'Incomplete successful payment callback.' });
    }
    const paymentResult = await pool.query('SELECT * FROM subscription_payments WHERE checkout_id = $1 AND merchant_request_id = $2', [checkoutId, merchantRequestId]);
    const payment = paymentResult.rows[0];
    if (!payment) return response.status(200).json({ ResultCode: 0, ResultDesc: 'Unknown payment acknowledged.' });
    if (Math.round(callbackAmount * 100) !== payment.amount_minor) {
      console.error('M-Pesa callback amount mismatch for payment:', payment.api_ref);
      return response.status(400).json({ ResultCode: 1, ResultDesc: 'Payment amount mismatch.' });
    }

    const timestamp = darajaTimestamp();
    const password = Buffer.from(env.MPESA_SHORTCODE + env.MPESA_PASSKEY + timestamp).toString('base64');
    const query = await darajaPost('/mpesa/stkpushquery/v1/query', {
      BusinessShortCode: env.MPESA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutId,
    });
    if (String(query.ResponseCode) !== '0' || String(query.ResultCode) !== '0') {
      console.error('Daraja STK query did not confirm successful payment:', query.ResultDesc || query.ResponseDescription);
      return response.status(500).json({ ResultCode: 1, ResultDesc: 'Payment verification is pending. Safaricom may retry this callback.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query('SELECT * FROM subscription_payments WHERE api_ref = $1 FOR UPDATE', [payment.api_ref]);
      const current = locked.rows[0];
      if (current.status === 'paid') {
        await client.query('COMMIT');
        return response.status(200).json({ ResultCode: 0, ResultDesc: 'Already processed.' });
      }
      if (current.status !== 'pending' || current.provider !== 'daraja' || current.checkout_id !== checkoutId ||
          current.amount_minor !== payment.amount_minor) {
        await client.query('ROLLBACK');
        return response.status(400).json({ ResultCode: 1, ResultDesc: 'Payment record does not match callback.' });
      }
      await client.query(
        "UPDATE subscription_payments SET status = 'paid', invoice_id = $2, provider_reference = $2, verified_at = now(), provider_state = 'confirmed', updated_at = now() WHERE api_ref = $1",
        [payment.api_ref, receipt],
      );
      const days = cycles[payment.billing_cycle].days;
      await client.query(
        "INSERT INTO subscriptions (library_id, owner_user_id, status, payment_status, provider, billing_cycle, amount_minor, currency, last_payment_ref, last_invoice_id, current_period_start, current_period_end) VALUES ($1, $2, 'active', 'paid', 'daraja', $3, $4, 'KES', $5, $6, now(), now() + ($7 * interval '1 day')) ON CONFLICT (library_id) DO UPDATE SET status = 'active', payment_status = 'paid', provider = 'daraja', billing_cycle = EXCLUDED.billing_cycle, amount_minor = EXCLUDED.amount_minor, last_payment_ref = EXCLUDED.last_payment_ref, last_invoice_id = EXCLUDED.last_invoice_id, current_period_start = now(), current_period_end = GREATEST(CASE WHEN subscriptions.current_period_end > now() THEN subscriptions.current_period_end ELSE now() END, now()) + ($7 * interval '1 day'), updated_at = now()",
        [payment.library_id, payment.owner_user_id, payment.billing_cycle, payment.amount_minor, payment.api_ref, receipt, days],
      );
      await client.query(
        "INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata) VALUES ($1, $2, 'subscription.payment_verified', 'subscription_payment', $3, $4::jsonb)",
        [payment.library_id, payment.owner_user_id, payment.api_ref, JSON.stringify({ receipt, amountMinor: payment.amount_minor, currency: payment.currency })],
      );
      await client.query('COMMIT');
      return response.status(200).json({ ResultCode: 0, ResultDesc: 'Payment verified and subscription activated.' });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('M-Pesa callback verification failed:', error.message);
    return response.status(500).json({ ResultCode: 1, ResultDesc: 'Payment verification failed temporarily.' });
  }
}
