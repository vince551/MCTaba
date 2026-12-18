import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const dashboardRouter = Router();
const uuidSchema = z.string().uuid();

dashboardRouter.get('/libraries/:libraryId/dashboard', async (request, response, next) => {
  if (!uuidSchema.safeParse(request.params.libraryId).success) {
    return response.status(400).json({ error: 'A valid library ID is required.' });
  }
  try {
    const membership = await pool.query(
      `SELECT m.role FROM memberships m
       JOIN libraries l ON l.id = m.library_id
       WHERE m.library_id = $1 AND m.user_id = $2
         AND m.status = 'active' AND l.status = 'active' LIMIT 1`,
      [request.params.libraryId, request.user.id],
    );
    if (!membership.rows[0]) return response.status(404).json({ error: 'Library workspace not found.' });

    const [catalogue, circulation, readers, activity, reservations] = await Promise.all([
      pool.query(
        `SELECT COUNT(DISTINCT b.id)::int AS titles,
                COUNT(c.id)::int AS copies,
                COUNT(c.id) FILTER (WHERE c.status = 'available')::int AS available_copies
         FROM books b LEFT JOIN book_copies c
           ON c.book_id = b.id AND c.library_id = b.library_id
         WHERE b.library_id = $1 AND b.status = 'active'`,
        [request.params.libraryId],
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_loans,
                COUNT(*) FILTER (WHERE status = 'active' AND due_at < CURRENT_TIMESTAMP)::int AS overdue_loans,
                COUNT(*) FILTER (WHERE status = 'active' AND due_at >= CURRENT_TIMESTAMP
                  AND due_at < date_trunc('day', CURRENT_TIMESTAMP) + interval '1 day')::int AS due_today,
                COUNT(*) FILTER (WHERE status = 'returned' AND returned_at >= date_trunc('week', CURRENT_TIMESTAMP))::int AS returned_this_week,
                COUNT(*) FILTER (WHERE created_at >= date_trunc('week', CURRENT_TIMESTAMP))::int AS issued_this_week
         FROM loans WHERE library_id = $1`,
        [request.params.libraryId],
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_readers,
                COUNT(*)::int AS total_readers
         FROM readers WHERE library_id = $1`,
        [request.params.libraryId],
      ),
      pool.query(
        `SELECT days.day::date AS date,
                COUNT(l.id) FILTER (WHERE l.created_at >= days.day AND l.created_at < days.day + interval '1 day')::int AS issued,
                COUNT(l.id) FILTER (WHERE l.returned_at >= days.day AND l.returned_at < days.day + interval '1 day')::int AS returned
         FROM generate_series(date_trunc('day', CURRENT_DATE) - interval '6 days',
                              date_trunc('day', CURRENT_DATE), interval '1 day') AS days(day)
         LEFT JOIN loans l ON l.library_id = $1
           AND ((l.created_at >= days.day AND l.created_at < days.day + interval '1 day')
             OR (l.returned_at >= days.day AND l.returned_at < days.day + interval '1 day'))
         GROUP BY days.day ORDER BY days.day`,
        [request.params.libraryId],
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status IN ('queued', 'ready'))::int AS active_reservations,
                COUNT(*) FILTER (WHERE status = 'ready')::int AS ready_holds,
                COUNT(*) FILTER (WHERE status = 'queued')::int AS queued_reservations
         FROM book_reservations WHERE library_id = $1`,
        [request.params.libraryId],
      ),
    ]);

    return response.status(200).json({
      data: {
        ...catalogue.rows[0],
        ...circulation.rows[0],
        ...readers.rows[0],
        ...reservations.rows[0],
        activity: activity.rows.map((row) => ({
          day: new Date(row.date).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }),
          issued: row.issued,
          returned: row.returned,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
});
