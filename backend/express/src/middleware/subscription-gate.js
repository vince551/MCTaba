import { pool } from '../database/pool.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createSubscriptionGate(database = pool) {
  return async function subscriptionGate(request, response, next) {
    if (SAFE_METHODS.has(request.method)) return next();

    // Owners must always be able to inspect billing, start a trial, and renew.
    const pathname = String(request.originalUrl || request.url || '').split('?')[0];
    if (/^\/api\/libraries\/[^/]+\/billing(?:\/|$)/.test(pathname)) return next();

    try {
      const result = await database.query(
        `WITH expired AS (
           UPDATE subscriptions
           SET status = 'expired', updated_at = now()
           WHERE library_id = $1
             AND status IN ('trialing', 'active')
             AND (
               COALESCE(current_period_end, trial_ends_at) IS NULL
               OR COALESCE(current_period_end, trial_ends_at) <= now()
             )
           RETURNING id
         )
         SELECT status,
                COALESCE(current_period_end, trial_ends_at) > now() AS period_valid
         FROM subscriptions
         WHERE library_id = $1
         LIMIT 1`,
        [request.params.libraryId],
      );

      // Existing workspaces without a subscription record are grandfathered;
      // they are not silently locked out by this rollout.
      if (!result.rows[0]) return next();

      const subscription = result.rows[0];
      if (['active', 'trialing'].includes(subscription.status) && subscription.period_valid === true) {
        return next();
      }

      return response.status(402).json({
        error: 'This library subscription is not active. The workspace is read-only until the owner renews the plan.',
        code: 'subscription_required',
        subscriptionStatus: subscription.status,
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const subscriptionGate = createSubscriptionGate();
