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
 

const importReadersSchema = z.object({ readers: z.array(createReaderSchema).min(1).max(250) });

readersRouter.post('/libraries/:libraryId/readers/import', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  const parsed = importReadersSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({
      error: 'The import must contain between 1 and 250 valid reader rows.',
      details: parsed.error.issues.slice(0, 30).map((issue) => ({
        row: issue.path[1] == null ? null : Number(issue.path[1]) + 2,
        field: issue.path.slice(2).join('.'),
        message: issue.message,
      })),
    });
  }

  const client = await pool.connect();
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(membership.role)) {
      return response.status(403).json({ error: 'You do not have permission to import readers.' });
    }

    await client.query('BEGIN');
    const seenEmails = new Set();
    let imported = 0;
    let skipped = 0;
    const skippedRows = [];
    for (let index = 0; index < parsed.data.readers.length; index += 1) {
      const reader = parsed.data.readers[index];
      const email = reader.email?.trim().toLowerCase() || null;
      if (email) {
        if (seenEmails.has(email)) {
          skipped += 1;
          skippedRows.push({ row: index + 2, reason: 'Duplicate email in this file.' });
          continue;
        }
        seenEmails.add(email);
        const existing = await client.query(
          'SELECT id FROM readers WHERE library_id = $1 AND lower(email) = $2 LIMIT 1',
          [request.params.libraryId, email],
        );
        if (existing.rowCount) {
          skipped += 1;
          skippedRows.push({ row: index + 2, reason: 'Email already exists in this library.' });
          continue;
        }
      }
      await client.query(
        `INSERT INTO readers (library_id, name, email, type, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [request.params.libraryId, reader.name, email, reader.type.toLowerCase(), request.user.id],
      );
      imported += 1;
    }

    if (imported > 0) {
      await client.query(
        `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1, $2, 'readers.imported', 'reader', $3::jsonb)`,
        [request.params.libraryId, request.user.id, JSON.stringify({ imported, skipped, source: 'csv' })],
      );
    }
    await client.query('COMMIT');
    return response.status(200).json({ data: { imported, skipped, skipped_rows: skippedRows } });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});
