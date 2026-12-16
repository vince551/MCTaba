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
    const result = await pool.query(
      `INSERT INTO notifications
         (library_id, recipient_user_id, loan_id, notification_type, title, message, scheduled_for)
       SELECT l.library_id, m.user_id, l.id,
              CASE WHEN l.due_at < CURRENT_DATE THEN 'overdue' ELSE 'due_today' END,
              CASE WHEN l.due_at < CURRENT_DATE THEN 'Overdue book return' ELSE 'Book due today' END,
              r.name || ' — ' || b.title ||
                CASE WHEN l.due_at < CURRENT_DATE THEN ' is overdue.' ELSE ' is due back today.' END,
              CURRENT_DATE
       FROM loans l
       JOIN libraries lib ON lib.id = l.library_id AND lib.status = 'active'
       JOIN readers r ON r.id = l.reader_id AND r.library_id = l.library_id
       JOIN book_copies c ON c.id = l.copy_id AND c.library_id = l.library_id
       JOIN books b ON b.id = c.book_id AND b.library_id = l.library_id
       JOIN memberships m ON m.library_id = l.library_id
         AND m.status = 'active' AND m.role IN ('owner', 'admin', 'librarian', 'staff')
       WHERE l.status = 'active'
         AND ((l.due_at >= CURRENT_DATE AND l.due_at < CURRENT_DATE + interval '1 day')
           OR l.due_at < CURRENT_DATE)
       ON CONFLICT (library_id, recipient_user_id, loan_id, notification_type, scheduled_for) DO NOTHING
       RETURNING id`,
    );
    return response.status(200).json({
      status: 'ok',
      generated: result.rowCount,
      executed_at: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
});
