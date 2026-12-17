import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';

export const jobsRouter = Router();

jobsRouter.post('/due-reminders', async (request, response, next) => {
  if (!env.CRON_SECRET) {
    return response.status(503).json({ error: 'Scheduled reminders are not configured.' });
  }
  const supplied = request.get('authorization') || '';
  const expected = `Bearer ${env.CRON_SECRET}`;
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length || !timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    return response.status(401).json({ error: 'Unauthorized scheduled task.' });
  }

  try {
    const expired = await pool.query(
      "UPDATE subscriptions SET status = 'expired', updated_at = now() WHERE status IN ('active', 'trialing') AND COALESCE(current_period_end, trial_ends_at) <= now() RETURNING library_id",
    );
    const result = await pool.query(
      `INSERT INTO notifications
         (library_id, recipient_user_id, loan_id, notification_type, title, message, scheduled_for)
       SELECT l.library_id, m.user_id, l.id,
              CASE WHEN l.due_at < (today.local_date::timestamp AT TIME ZONE 'Africa/Nairobi') THEN 'overdue'
                   WHEN l.due_at < ((today.local_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi') THEN 'due_today'
                   ELSE 'due_soon' END,
              CASE WHEN l.due_at < (today.local_date::timestamp AT TIME ZONE 'Africa/Nairobi') THEN 'Overdue book return'
                   WHEN l.due_at < ((today.local_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi') THEN 'Book due today'
                   ELSE 'Book due tomorrow' END,
              r.name || ' — ' || b.title ||
                CASE WHEN l.due_at < (today.local_date::timestamp AT TIME ZONE 'Africa/Nairobi') THEN ' is overdue.'
                     WHEN l.due_at < ((today.local_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi') THEN ' is due back today.'
                     ELSE ' is due back tomorrow.' END,
              today.local_date
       FROM loans l
       CROSS JOIN (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::date AS local_date) today
       JOIN libraries lib ON lib.id = l.library_id AND lib.status = 'active'
       JOIN readers r ON r.id = l.reader_id AND r.library_id = l.library_id
       JOIN book_copies c ON c.id = l.copy_id AND c.library_id = l.library_id
       JOIN books b ON b.id = c.book_id AND b.library_id = l.library_id
       JOIN memberships m ON m.library_id = l.library_id
         AND m.status = 'active' AND m.role IN ('owner', 'admin', 'librarian', 'staff')
       WHERE l.status = 'active'
         AND l.due_at < ((today.local_date + 2)::timestamp AT TIME ZONE 'Africa/Nairobi')
       ON CONFLICT (library_id, recipient_user_id, loan_id, notification_type, scheduled_for) DO NOTHING
       RETURNING id`,
    );
    return response.status(200).json({
      status: 'ok',
      generated: result.rowCount,
      subscriptions_expired: expired.rowCount,
      executed_at: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
});
