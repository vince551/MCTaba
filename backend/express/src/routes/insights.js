import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const insightsRouter = Router();
const uuidSchema = z.string().uuid();
const ranges = {
  week: { current: "interval '7 days'", previous: "interval '14 days'" },
  month: { current: "interval '30 days'", previous: "interval '60 days'" },
  year: { current: "interval '12 months'", previous: "interval '24 months'" },
};

async function getMembership(libraryId, userId) {
  const result = await pool.query(
    `SELECT m.role FROM memberships m JOIN libraries l ON l.id = m.library_id
     WHERE m.library_id = $1 AND m.user_id = $2
       AND m.status = 'active' AND l.status = 'active' LIMIT 1`,
    [libraryId, userId],
  );
  return result.rows[0] || null;
}

function validLibraryId(request, response) {
  if (!uuidSchema.safeParse(request.params.libraryId).success) {
    response.status(400).json({ error: 'A valid library ID is required.' });
    return false;
  }
  return true;
}

function canManage(role) {
  return ['owner', 'admin', 'librarian', 'staff'].includes(role);
}

insightsRouter.get('/libraries/:libraryId/notifications', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });

    // Create one in-app reminder per staff member, loan, reminder type and calendar day.
    await pool.query(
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
       JOIN readers r ON r.id = l.reader_id AND r.library_id = l.library_id
       JOIN book_copies c ON c.id = l.copy_id AND c.library_id = l.library_id
       JOIN books b ON b.id = c.book_id AND b.library_id = l.library_id
       JOIN memberships m ON m.library_id = l.library_id
         AND m.status = 'active' AND m.role IN ('owner', 'admin', 'librarian', 'staff')
       WHERE l.library_id = $1 AND l.status = 'active'
         AND l.due_at < ((today.local_date + 2)::timestamp AT TIME ZONE 'Africa/Nairobi')
       ON CONFLICT (library_id, recipient_user_id, loan_id, notification_type, scheduled_for) DO NOTHING`,
      [request.params.libraryId],
    );

    const result = await pool.query(
      `SELECT id, notification_type, title, message, scheduled_for, read_at, created_at, loan_id
       FROM notifications
       WHERE library_id = $1 AND recipient_user_id = $2
       ORDER BY created_at DESC LIMIT 100`,
      [request.params.libraryId, request.user.id],
    );
    const unread = result.rows.filter((item) => !item.read_at).length;
    return response.status(200).json({ data: result.rows, unread });
  } catch (error) {
    return next(error);
  }
});

insightsRouter.post('/libraries/:libraryId/notifications/read', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    const result = await pool.query(
      `UPDATE notifications SET read_at = CURRENT_TIMESTAMP
       WHERE library_id = $1 AND recipient_user_id = $2 AND read_at IS NULL
       RETURNING id`,
      [request.params.libraryId, request.user.id],
    );
    return response.status(200).json({ updated: result.rowCount });
  } catch (error) {
    return next(error);
  }
});

insightsRouter.get('/libraries/:libraryId/reports', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  const range = z.enum(['week', 'month', 'year']).safeParse(request.query.range || 'week');
  if (!range.success) return response.status(400).json({ error: 'Choose week, month or year for the report range.' });
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!canManage(membership.role)) return response.status(403).json({ error: 'You do not have permission to view reports.' });

    const currentInterval = ranges[range.data].current;
    const previousInterval = ranges[range.data].previous;
    const summary = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - ${currentInterval})::int AS issued,
         COUNT(*) FILTER (WHERE returned_at >= CURRENT_TIMESTAMP - ${currentInterval})::int AS returned,\n         COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - ${currentInterval}\n           AND returned_at IS NOT NULL)::int AS issued_and_returned,
         (SELECT COUNT(*)::int FROM readers WHERE library_id = $1
           AND created_at >= CURRENT_TIMESTAMP - ${currentInterval}) AS new_readers,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active_loans,
         COUNT(*) FILTER (WHERE status = 'active' AND due_at < CURRENT_TIMESTAMP)::int AS overdue_loans,
         COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - ${previousInterval}
           AND created_at < CURRENT_TIMESTAMP - ${currentInterval})::int AS previous_issued
       FROM loans WHERE library_id = $1`,
      [request.params.libraryId],
    );
    const chart = await pool.query(
      `SELECT date_trunc(
          CASE WHEN $2 = 'week' THEN 'day' WHEN $2 = 'month' THEN 'day' ELSE 'month' END,
          days.bucket
        ) AS period,
        COUNT(l.id) FILTER (WHERE l.created_at >= days.bucket
          AND l.created_at < days.bucket + CASE WHEN $2 = 'year' THEN interval '1 month' ELSE interval '1 day' END)::int AS issued,
        COUNT(l.id) FILTER (WHERE l.returned_at >= days.bucket
          AND l.returned_at < days.bucket + CASE WHEN $2 = 'year' THEN interval '1 month' ELSE interval '1 day' END)::int AS returned
       FROM generate_series(
         date_trunc(CASE WHEN $2 = 'week' THEN 'day' WHEN $2 = 'month' THEN 'day' ELSE 'month' END,
           CURRENT_TIMESTAMP - ${currentInterval}),
         date_trunc(CASE WHEN $2 = 'week' THEN 'day' WHEN $2 = 'month' THEN 'day' ELSE 'month' END,
           CURRENT_TIMESTAMP),
         CASE WHEN $2 = 'year' THEN interval '1 month' ELSE interval '1 day' END
       ) AS days(bucket)
       LEFT JOIN loans l ON l.library_id = $1
         AND ((l.created_at >= days.bucket AND l.created_at < days.bucket +
              CASE WHEN $2 = 'year' THEN interval '1 month' ELSE interval '1 day' END)
           OR (l.returned_at >= days.bucket AND l.returned_at < days.bucket +
              CASE WHEN $2 = 'year' THEN interval '1 month' ELSE interval '1 day' END))
       GROUP BY days.bucket ORDER BY days.bucket`,
      [request.params.libraryId, range.data],
    );
    return response.status(200).json({
      data: {
        range: range.data,
        ...summary.rows[0],
        return_rate: summary.rows[0].issued
          ? Math.round((summary.rows[0].issued_and_returned / summary.rows[0].issued) * 1000) / 10 : 0,
        activity: chart.rows.map((row) => ({
          day: range.data === 'year'
            ? new Date(row.period).toLocaleDateString('en', { month: 'short', year: '2-digit' })
            : new Date(row.period).toLocaleDateString('en', { month: 'short', day: 'numeric' }),
          issued: row.issued,
          returned: row.returned,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
});
