import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const auditRouter = Router();

auditRouter.get('/libraries/:libraryId/audit-logs', async (request, response, next) => {
  const libraryId = z.string().uuid().safeParse(request.params.libraryId);
  if (!libraryId.success) return response.status(400).json({ error: 'A valid library ID is required.' });
  const limit = z.coerce.number().int().min(1).max(100).default(50).safeParse(request.query.limit ?? 50);
  if (!limit.success) return response.status(400).json({ error: 'Choose a page size between 1 and 100.' });

  try {
    const membership = await pool.query(
      `SELECT role FROM memberships
       WHERE library_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`,
      [libraryId.data, request.user.id],
    );
    const role = membership.rows[0]?.role;
    if (!role) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(role)) {
      return response.status(403).json({ error: 'You do not have permission to view the activity log.' });
    }

    const result = await pool.query(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.metadata, a.created_at,
              COALESCE(u.full_name, 'Former staff member') AS actor_name,
              CASE a.action
                WHEN 'loan.checked_out' THEN 'Checked out a book'
                WHEN 'loan.returned' THEN 'Recorded a book return'
                WHEN 'loan.renewed' THEN 'Renewed a loan'
                WHEN 'book.created' THEN 'Added a book title'
                WHEN 'reader.created' THEN 'Registered a reader'
                WHEN 'attendance.checked_in' THEN 'Checked a learner into the library'
                WHEN 'attendance.checked_out' THEN 'Checked a learner out of the library'
                WHEN 'reservation.created' THEN 'Requested a book reservation'
                WHEN 'reservation.cancelled' THEN 'Cancelled a book reservation'
                WHEN 'reservation.cancelled_by_staff' THEN 'Cancelled a reader reservation'
                ELSE INITCAP(REPLACE(REPLACE(a.action, '.', ' '), '_', ' '))
              END AS description
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE a.library_id = $1
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $2`,
      [libraryId.data, limit.data],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) {
    return next(error);
  }
});
