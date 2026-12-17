import { pool } from '../database/pool.js';

// Expired or unpaid workspaces become read-only. Owners retain billing access,
// and reader self-service remains available independently of the library plan.
export async function subscriptionAccess(request, response, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next();

  const path = request.originalUrl || request.path || '';
  if (/\/billing(?:\/|\?|$)/.test(path) || /\/reader\/portal(?:\/|\?|$)/.test(path)) {
    return next();
  }

  const match = path.match(/\/libraries\/([0-9a-f-]{36})(?:\/|\?|$)/i);
  if (!match) return next();

  try {
    const libraryId = match[1];
    const result = await pool.query(
      "SELECT status, COALESCE(current_period_end, trial_ends_at) AS access_until FROM subscriptions WHERE library_id = $1",
      [libraryId],
    );
    const subscription = result.rows[0];
    const active = subscription &&
      ['active', 'trialing'].includes(subscription.status) &&
      subscription.access_until &&
      new Date(subscription.access_until).getTime() > Date.now();

    if (active) return next();

    if (subscription && ['active', 'trialing'].includes(subscription.status)) {
      await pool.query(
        "UPDATE subscriptions SET status = 'expired', updated_at = now() WHERE library_id = $1 AND status IN ('active', 'trialing') AND COALESCE(current_period_end, trial_ends_at) <= now()",
        [libraryId],
      );
    }

    return response.status(402).json({
      error: 'This library subscription is inactive. Renew or activate a plan to continue making changes.',
      code: 'subscription_required',
      billingPath: `/api/libraries/${libraryId}/billing`,
      access: 'read_only',
    });
  } catch (error) {
    return next(error);
  }
}
