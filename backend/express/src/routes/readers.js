import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const readersRouter = Router({ mergeParams: true });

const uuidSchema = z.string().uuid();
const createReaderSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180).optional().nullable(),
  type: z.string().trim().min(2).max(32).regex(/^[a-zA-Z0-9 _-]+$/).default('community'),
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


readersRouter.get('/libraries/:libraryId/readers', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });

    const result = await pool.query(
      `SELECT r.id, r.name, r.email, r.type, r.status, r.created_at,
              COUNT(l.id) FILTER (WHERE l.status = 'active')::int AS active_loans,
              COUNT(l.id)::int AS total_loans
       FROM readers r
       LEFT JOIN loans l ON l.reader_id = r.id AND l.library_id = r.library_id
       WHERE r.library_id = $1
       GROUP BY r.id
       ORDER BY r.created_at DESC, r.name ASC`,
      [request.params.libraryId],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) {
    return next(error);
  }
});

readersRouter.post('/libraries/:libraryId/readers', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  const parsed = createReaderSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({
      error: 'Please provide a valid reader name, email and type.',
      details: parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  let membership;
  try {
    membership = await getMembership(request.params.libraryId, request.user.id);
  } catch (error) {
    return next(error);
  }
  if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
  if (!['owner', 'admin', 'librarian', 'staff'].includes(membership.role)) {
    return response.status(403).json({ error: 'You do not have permission to register readers.' });
  }

  const client = await pool.connect();
  try {
    const { name, email, type } = parsed.data;
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO readers (library_id, name, email, type, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, type, status, created_at`,
      [request.params.libraryId, name, email ? email.toLowerCase() : null, type.toLowerCase(), request.user.id],
    );
    const reader = inserted.rows[0];
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'reader.created', 'reader', $3, $4::jsonb)`,
      [request.params.libraryId, request.user.id, reader.id, JSON.stringify({ name: reader.name })],
    );
    await client.query('COMMIT');
    return response.status(201).json({ data: reader });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      return response.status(409).json({ error: 'A reader with this email is already registered in this library.' });
    }
    return next(error);
  } finally {
    client.release();
  }
});
