import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const attendanceRouter = Router({ mergeParams: true });
const uuidSchema = z.string().uuid();
const checkInSchema = z.object({
  reader_id: uuidSchema,
  note: z.string().trim().max(500).optional().nullable(),
});

async function getMembership(libraryId, userId) {
  const result = await pool.query(
    `SELECT m.role
     FROM memberships m
     JOIN libraries l ON l.id = m.library_id
     WHERE m.library_id = $1 AND m.user_id = $2
       AND m.status = 'active' AND l.status = 'active'
     LIMIT 1`,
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

attendanceRouter.get('/libraries/:libraryId/attendance', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership || !canManage(membership.role)) {
      return response.status(404).json({ error: 'Library workspace not found.' });
    }
    const result = await pool.query(
      `SELECT v.id, v.reader_id, v.checked_in_at, v.checked_out_at, v.note,
              r.name AS reader_name, r.type AS reader_type,
              ci.display_name AS checked_in_by_name,
              co.display_name AS checked_out_by_name
       FROM library_visits v
       JOIN readers r ON r.id = v.reader_id AND r.library_id = v.library_id
       LEFT JOIN users ci ON ci.id = v.checked_in_by
       LEFT JOIN users co ON co.id = v.checked_out_by
       WHERE v.library_id = $1
         AND (v.checked_in_at AT TIME ZONE 'Africa/Nairobi')::date =
             COALESCE($2::date, (now() AT TIME ZONE 'Africa/Nairobi')::date)
       ORDER BY v.checked_in_at DESC
       LIMIT 500`,
      [request.params.libraryId, request.query.date || null],
    );
    const visits = result.rows;
    return response.status(200).json({
      data: visits,
      summary: {
        visits_today: visits.length,
        currently_inside: visits.filter((visit) => !visit.checked_out_at).length,
        completed_visits: visits.filter((visit) => visit.checked_out_at).length,
      },
    });
  } catch (error) {
    return next(error);
  }
});

attendanceRouter.post('/libraries/:libraryId/attendance/check-in', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  const parsed = checkInSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Select a valid registered learner.' });
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!canManage(membership.role)) return response.status(403).json({ error: 'You do not have permission to check learners in.' });

    const inserted = await pool.query(
      `INSERT INTO library_visits (library_id, reader_id, checked_in_by, note)
       SELECT $1, r.id, $3, $4
       FROM readers r
       WHERE r.id = $2 AND r.library_id = $1 AND r.status = 'active'
       RETURNING id, reader_id, checked_in_at, checked_out_at, note`,
      [request.params.libraryId, parsed.data.reader_id, request.user.id, parsed.data.note || null],
    );
    if (!inserted.rows[0]) return response.status(404).json({ error: 'Active learner not found in this library.' });
    const visit = inserted.rows[0];
    await pool.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'attendance.checked_in', 'library_visit', $3, $4::jsonb)`,
      [request.params.libraryId, request.user.id, visit.id, JSON.stringify({ reader_id: visit.reader_id })],
    );
    return response.status(201).json({ data: visit });
  } catch (error) {
    if (error.code === '23505') return response.status(409).json({ error: 'This learner is already checked in.' });
    return next(error);
  }
});

attendanceRouter.post('/libraries/:libraryId/attendance/:visitId/check-out', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  if (!uuidSchema.safeParse(request.params.visitId).success) {
    return response.status(400).json({ error: 'A valid attendance record is required.' });
  }
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!canManage(membership.role)) return response.status(403).json({ error: 'You do not have permission to check learners out.' });
    const updated = await pool.query(
      `UPDATE library_visits
       SET checked_out_at = now(), checked_out_by = $1, updated_at = now()
       WHERE id = $2 AND library_id = $3 AND checked_out_at IS NULL
       RETURNING id, reader_id, checked_in_at, checked_out_at`,
      [request.user.id, request.params.visitId, request.params.libraryId],
    );
    if (!updated.rows[0]) return response.status(409).json({ error: 'This visit is already checked out or does not exist.' });
    await pool.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id)
       VALUES ($1, $2, 'attendance.checked_out', 'library_visit', $3)`,
      [request.params.libraryId, request.user.id, request.params.visitId],
    );
    return response.status(200).json({ data: updated.rows[0] });
  } catch (error) {
    return next(error);
  }
});
