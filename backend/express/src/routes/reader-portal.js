import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const readerPortalRouter = Router();

const uuid = z.string().uuid();
const requestSchema = z.object({
  reader_id: uuid,
  loan_id: uuid,
  message: z.string().trim().max(500).optional().default(''),
});
const decisionSchema = z.object({
  decision: z.enum(['approved', 'declined']),
  note: z.string().trim().max(500).optional().default(''),
});

function verifiedEmail(request, response) {
  if (!request.user?.email_verified_at) {
    response.status(403).json({ error: 'Verify your email address before accessing the reader portal.' });
    return null;
  }
  return String(request.user.email || '').trim().toLowerCase();
}

async function membership(libraryId, userId) {
  const result = await pool.query(
    `SELECT m.role FROM memberships m
     JOIN libraries l ON l.id = m.library_id
     WHERE m.library_id = $1 AND m.user_id = $2
       AND m.status = 'active' AND l.status = 'active'`,
    [libraryId, userId],
  );
  return result.rows[0] || null;
}

// A verified email is the ownership proof: it must exactly match the reader
// record. Results are always scoped to that email, never to a caller-supplied
// library or reader ID alone.
readerPortalRouter.get('/reader/portal', async (request, response, next) => {
  const email = verifiedEmail(request, response);
  if (!email) return;
  try {
    const result = await pool.query(
      `SELECT r.id AS reader_id, r.name AS reader_name, r.email AS reader_email,
              r.type AS reader_type, r.status AS reader_status,
              l.id AS library_id, l.name AS library_name, l.location AS library_location,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', loan.id, 'status', loan.status, 'due_at', loan.due_at,
                  'returned_at', loan.returned_at, 'created_at', loan.created_at,
                  'book_title', b.title, 'book_author', b.author,
                  'barcode', c.barcode,
                  'pending_renewal_request', EXISTS (
                    SELECT 1 FROM renewal_requests rr
                    WHERE rr.loan_id = loan.id AND rr.status = 'pending'
                  )
                ) ORDER BY loan.created_at DESC)
                FROM loans loan
                JOIN book_copies c ON c.id = loan.copy_id AND c.library_id = loan.library_id
                JOIN books b ON b.id = c.book_id AND b.library_id = c.library_id
                WHERE loan.reader_id = r.id AND loan.library_id = r.library_id
              ), '[]'::jsonb) AS loans
       FROM readers r
       JOIN libraries l ON l.id = r.library_id AND l.status = 'active'
       WHERE lower(r.email) = $1 AND r.status = 'active'
       ORDER BY l.name, r.name`,
      [email],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) { return next(error); }
});

readerPortalRouter.post('/reader/portal/renewal-requests', async (request, response, next) => {
  const email = verifiedEmail(request, response);
  if (!email) return;
  const parsed = requestSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Provide a valid reader and loan record.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ownedLoan = await client.query(
      `SELECT r.id AS reader_id, r.library_id, loan.id AS loan_id
       FROM readers r
       JOIN loans loan ON loan.reader_id = r.id AND loan.library_id = r.library_id
       JOIN libraries lib ON lib.id = r.library_id AND lib.status = 'active'
       WHERE r.id = $1 AND loan.id = $2
         AND lower(r.email) = $3 AND r.status = 'active'
         AND loan.status = 'active'
       FOR UPDATE OF loan`,
      [parsed.data.reader_id, parsed.data.loan_id, email],
    );
    if (!ownedLoan.rows[0]) {
      await client.query('ROLLBACK');
      return response.status(404).json({ error: 'Active loan not found for this verified reader account.' });
    }
    const owned = ownedLoan.rows[0];
    const policy = await client.query('SELECT allow_renewals FROM libraries WHERE id = $1', [owned.library_id]);
    if (policy.rows[0]?.allow_renewals === false) {
      await client.query('ROLLBACK');
      return response.status(403).json({ error: 'This library is not accepting renewal requests.' });
    }
    const inserted = await client.query(
      `INSERT INTO renewal_requests
        (library_id, reader_id, loan_id, requested_by_user_id, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, status, message, created_at`,
      [owned.library_id, owned.reader_id, owned.loan_id, request.user.id, parsed.data.message || null],
    );
    await client.query('COMMIT');
    return response.status(201).json({ data: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return response.status(409).json({ error: 'A renewal request is already pending for this loan.' });
    return next(error);
  } finally { client.release(); }
});

readerPortalRouter.get('/libraries/:libraryId/renewal-requests', async (request, response, next) => {
  if (!uuid.safeParse(request.params.libraryId).success) return response.status(400).json({ error: 'A valid library ID is required.' });
  try {
    const access = await membership(request.params.libraryId, request.user.id);
    if (!access) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(access.role)) return response.status(403).json({ error: 'You cannot review renewal requests.' });
    const result = await pool.query(
      `SELECT rr.id, rr.status, rr.message, rr.decision_note, rr.created_at, rr.decided_at,
              r.name AS reader_name, r.email AS reader_email,
              loan.due_at, b.title AS book_title, b.author AS book_author
       FROM renewal_requests rr
       JOIN readers r ON r.id = rr.reader_id AND r.library_id = rr.library_id
       JOIN loans loan ON loan.id = rr.loan_id AND loan.library_id = rr.library_id
       JOIN book_copies c ON c.id = loan.copy_id AND c.library_id = loan.library_id
       JOIN books b ON b.id = c.book_id AND b.library_id = c.library_id
       WHERE rr.library_id = $1
       ORDER BY CASE WHEN rr.status = 'pending' THEN 0 ELSE 1 END, rr.created_at DESC
       LIMIT 200`,
      [request.params.libraryId],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) { return next(error); }
});

readerPortalRouter.post('/libraries/:libraryId/renewal-requests/:requestId/decision', async (request, response, next) => {
  const { libraryId, requestId } = request.params;
  if (!uuid.safeParse(libraryId).success || !uuid.safeParse(requestId).success) return response.status(400).json({ error: 'Valid library and request IDs are required.' });
  const parsed = decisionSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Choose approve or decline.' });
  let access;
  try { access = await membership(libraryId, request.user.id); }
  catch (error) { return next(error); }
  if (!access) return response.status(404).json({ error: 'Library workspace not found.' });
  if (!['owner', 'admin', 'librarian', 'staff'].includes(access.role)) return response.status(403).json({ error: 'You cannot review renewal requests.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT rr.id, rr.loan_id, rr.reader_id, rr.status, loan.due_at, loan.status AS loan_status
       FROM renewal_requests rr
       JOIN loans loan ON loan.id = rr.loan_id AND loan.library_id = rr.library_id
       WHERE rr.id = $1 AND rr.library_id = $2
       FOR UPDATE OF rr, loan`,
      [requestId, libraryId],
    );
    const row = selected.rows[0];
    if (!row) { await client.query('ROLLBACK'); return response.status(404).json({ error: 'Renewal request not found.' }); }
    if (row.status !== 'pending') { await client.query('ROLLBACK'); return response.status(409).json({ error: 'This renewal request has already been reviewed.' }); }
    if (parsed.data.decision === 'approved' && row.loan_status !== 'active') {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This loan is no longer active and cannot be renewed.' });
    }
    if (parsed.data.decision === 'approved') {
      const policy = await client.query('SELECT allow_renewals, loan_period_days FROM libraries WHERE id = $1', [libraryId]);
      if (policy.rows[0]?.allow_renewals === false) {
        await client.query('ROLLBACK');
        return response.status(403).json({ error: 'Loan renewals are disabled by this library.' });
      }
      await client.query(
        `UPDATE loans SET due_at = GREATEST(due_at, CURRENT_TIMESTAMP) + make_interval(days => $1),
           updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND library_id = $3`,
        [Number(policy.rows[0]?.loan_period_days || 14), row.loan_id, libraryId],
      );
    }
    const updated = await client.query(
      `UPDATE renewal_requests SET status = $1, decision_note = $2,
         decided_by_user_id = $3, decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND library_id = $5 RETURNING id, status, decision_note, decided_at`,
      [parsed.data.decision, parsed.data.note || null, request.user.id, requestId, libraryId],
    );
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, $3, 'renewal_request', $4, $5::jsonb)`,
      [libraryId, request.user.id, parsed.data.decision === 'approved' ? 'renewal_request.approved' : 'renewal_request.declined',
       requestId, JSON.stringify({ loan_id: row.loan_id, reader_id: row.reader_id, note: parsed.data.note || null })],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: updated.rows[0] });
  } catch (error) { await client.query('ROLLBACK'); return next(error); }
  finally { client.release(); }
});
