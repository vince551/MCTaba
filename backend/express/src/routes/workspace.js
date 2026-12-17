import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const workspaceRouter = Router();

const uuid = z.string().uuid();
const roles = ['librarian', 'staff'];
const profileSchema = z.object({
  name: z.string().trim().min(2).max(180),
  library_type: z.enum(['school', 'university', 'public', 'community', 'church', 'private', 'other']),
  location: z.string().trim().max(180).nullable().optional(),
  contact_email: z.string().trim().email().max(320).nullable().or(z.literal('')),
});
const policySchema = z.object({
  loan_period_days: z.coerce.number().int().min(1).max(90),
  max_active_loans: z.coerce.number().int().min(1).max(50),
  allow_renewals: z.boolean(),
});
const inviteSchema = z.object({
  email: z.string().trim().email().max(320),
  role: z.enum(roles),
});

async function getMembership(libraryId, userId) {
  const result = await pool.query(
    'SELECT m.id, m.role, m.status FROM memberships m JOIN libraries l ON l.id = m.library_id WHERE m.library_id = $1 AND m.user_id = $2 AND m.status = $3 AND l.status = $4 LIMIT 1',
    [libraryId, userId, 'active', 'active'],
  );
  return result.rows[0] || null;
}

async function requireWorkspace(request, response) {
  if (!uuid.safeParse(request.params.libraryId).success) {
    response.status(400).json({ error: 'A valid library ID is required.' });
    return null;
  }
  const membership = await getMembership(request.params.libraryId, request.user.id);
  if (!membership) {
    response.status(404).json({ error: 'Library workspace not found.' });
    return null;
  }
  if (!['owner', 'admin', 'librarian', 'staff'].includes(membership.role)) {
    response.status(403).json({ error: 'You do not have access to this workspace.' });
    return null;
  }
  return membership;
}

function canManageStaff(role) {
  return role === 'owner' || role === 'admin';
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

workspaceRouter.get('/libraries/:libraryId/settings', async (request, response, next) => {
  try {
    const membership = await requireWorkspace(request, response);
    if (!membership) return;
    const result = await pool.query(
      'SELECT id, name, slug, library_type, location, contact_email, loan_period_days, max_active_loans, allow_renewals, status, created_at FROM libraries WHERE id = $1',
      [request.params.libraryId],
    );
    return response.status(200).json({ settings: result.rows[0], role: membership.role });
  } catch (error) { return next(error); }
});

workspaceRouter.patch('/libraries/:libraryId/settings', async (request, response, next) => {
  const parsed = z.object({ profile: profileSchema, policy: policySchema }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Check the library profile and borrowing policy fields.' });
  try {
    const membership = await requireWorkspace(request, response);
    if (!membership) return;
    if (!canManageStaff(membership.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can change workspace settings.' });
    const { profile, policy } = parsed.data;
    const result = await pool.query(
      'UPDATE libraries SET name = $2, library_type = $3, location = $4, contact_email = $5, loan_period_days = $6, max_active_loans = $7, allow_renewals = $8, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING id, name, slug, library_type, location, contact_email, loan_period_days, max_active_loans, allow_renewals, status',
      [request.params.libraryId, profile.name, profile.library_type, profile.location || null, profile.contact_email || null, policy.loan_period_days, policy.max_active_loans, policy.allow_renewals],
    );
    await pool.query(
      'INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, $3, $4, $5)',
      [request.params.libraryId, request.user.id, 'library.settings_updated', 'library', request.params.libraryId],
    );
    return response.status(200).json({ settings: result.rows[0] });
  } catch (error) { return next(error); }
});

workspaceRouter.get('/libraries/:libraryId/staff', async (request, response, next) => {
  try {
    const membership = await requireWorkspace(request, response);
    if (!membership) return;
    if (!canManageStaff(membership.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can manage staff.' });
    const [members, invitations] = await Promise.all([
      pool.query(
        'SELECT m.id, m.role, m.status, m.created_at, u.full_name, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.library_id = $1 AND m.status <> $2 ORDER BY CASE m.role WHEN $3 THEN 0 WHEN $4 THEN 1 ELSE 2 END, u.full_name',
        [request.params.libraryId, 'removed', 'owner', 'admin'],
      ),
      pool.query(
        'SELECT id, email, role, expires_at, accepted_at, revoked_at, created_at FROM staff_invitations WHERE library_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 100',
        [request.params.libraryId],
      ),
    ]);
    return response.status(200).json({ members: members.rows, invitations: invitations.rows, currentRole: membership.role });
  } catch (error) { return next(error); }
});

workspaceRouter.post('/libraries/:libraryId/staff/invitations', async (request, response, next) => {
  const parsed = inviteSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Enter a valid email address and staff role.' });
  try {
    const membership = await requireWorkspace(request, response);
    if (!membership) return;
    if (!canManageStaff(membership.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can invite staff.' });
    if (membership.role === 'admin' && !roles.includes(parsed.data.role)) return response.status(403).json({ error: 'Administrators can invite librarians and staff only.' });
    const email = parsed.data.email.toLowerCase();
    const existing = await pool.query(
      'SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.library_id = $1 AND lower(u.email) = $2 AND m.status = $3 LIMIT 1',
      [request.params.libraryId, email, 'active'],
    );
    if (existing.rowCount) return response.status(409).json({ error: 'This person already has active access to the library.' });
    const token = randomBytes(32).toString('hex');
    const result = await pool.query(
      'INSERT INTO staff_invitations (library_id, email, role, token_hash, invited_by_user_id, expires_at) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP + INTERVAL \'7 days\') RETURNING id, email, role, expires_at, created_at',
      [request.params.libraryId, email, parsed.data.role, hashToken(token), request.user.id],
    );
    await pool.query(
      'INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
      [request.params.libraryId, request.user.id, 'staff.invited', 'staff_invitation', result.rows[0].id, JSON.stringify({ email, role: parsed.data.role })],
    );
    return response.status(201).json({ invitation: result.rows[0], token });
  } catch (error) { return next(error); }
});

workspaceRouter.post('/staff/invitations/accept', async (request, response, next) => {
  const parsed = z.object({ token: z.string().length(64) }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'A valid invitation link is required.' });
  if (!request.user.email_verified_at) return response.status(403).json({ error: 'Verify your Supabase email before accepting a staff invitation.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const invitationResult = await client.query(
      'SELECT id, library_id, email, role, expires_at, accepted_at, revoked_at FROM staff_invitations WHERE token_hash = $1 FOR UPDATE',
      [hashToken(parsed.data.token)],
    );
    const invitation = invitationResult.rows[0];
    if (!invitation || invitation.revoked_at || invitation.accepted_at || new Date(invitation.expires_at) <= new Date()) {
      await client.query('ROLLBACK');
      return response.status(410).json({ error: 'This invitation is invalid, expired or already used.' });
    }
    if (invitation.email.toLowerCase() !== request.user.email.toLowerCase()) {
      await client.query('ROLLBACK');
      return response.status(403).json({ error: 'Sign in with the verified email address that received this invitation.' });
    }
    const libraryResult = await client.query('SELECT status FROM libraries WHERE id = $1', [invitation.library_id]);
    if (libraryResult.rows[0]?.status !== 'active') {
      await client.query('ROLLBACK');
      return response.status(404).json({ error: 'This library workspace is not available.' });
    }
    const membershipResult = await client.query(
      'INSERT INTO memberships (library_id, user_id, role, status) VALUES ($1, $2, $3, $4) ON CONFLICT (library_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status, updated_at = CURRENT_TIMESTAMP WHERE memberships.status IN (\'removed\', \'invited\', \'suspended\') RETURNING id',
      [invitation.library_id, request.user.id, invitation.role, 'active'],
    );
    if (!membershipResult.rowCount) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This account already has an active or protected membership in this library.' });
    }
    await client.query('UPDATE staff_invitations SET accepted_at = CURRENT_TIMESTAMP WHERE id = $1', [invitation.id]);
    await client.query(
      'INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, $3, $4, $5)',
      [invitation.library_id, request.user.id, 'staff.invitation_accepted', 'staff_invitation', invitation.id],
    );
    await client.query('COMMIT');
    return response.status(200).json({ message: 'You now have access to the library workspace.', libraryId: invitation.library_id, role: invitation.role });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally { client.release(); }
});

workspaceRouter.patch('/libraries/:libraryId/staff/:membershipId', async (request, response, next) => {
  const parsed = z.object({ role: z.enum(['admin', 'librarian', 'staff']) }).safeParse(request.body);
  if (!uuid.safeParse(request.params.membershipId).success || !parsed.success) return response.status(400).json({ error: 'Choose a valid staff member and role.' });
  try {
    const actor = await requireWorkspace(request, response);
    if (!actor) return;
    if (!canManageStaff(actor.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can change staff roles.' });
    if (actor.role === 'admin' && parsed.data.role === 'admin') return response.status(403).json({ error: 'Administrators cannot assign administrator access.' });
    const target = await pool.query('SELECT id, role FROM memberships WHERE id = $1 AND library_id = $2 AND status = $3', [request.params.membershipId, request.params.libraryId, 'active']);
    if (!target.rows[0]) return response.status(404).json({ error: 'Staff membership not found.' });
    if (target.rows[0].role === 'owner' || (actor.role === 'admin' && target.rows[0].role === 'admin')) return response.status(403).json({ error: 'This account has protected access and cannot be changed by you.' });
    const updated = await pool.query('UPDATE memberships SET role = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING id, role, status', [request.params.membershipId, parsed.data.role]);
    await pool.query('INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata) VALUES ($1, $2, $3, $4, $5, $6::jsonb)', [request.params.libraryId, request.user.id, 'staff.role_changed', 'membership', updated.rows[0].id, JSON.stringify({ from: target.rows[0].role, to: parsed.data.role })]);
    return response.status(200).json({ membership: updated.rows[0] });
  } catch (error) { return next(error); }
});

workspaceRouter.delete('/libraries/:libraryId/staff/:membershipId', async (request, response, next) => {
  if (!uuid.safeParse(request.params.membershipId).success) return response.status(400).json({ error: 'A valid staff member is required.' });
  try {
    const actor = await requireWorkspace(request, response);
    if (!actor) return;
    if (!canManageStaff(actor.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can remove staff.' });
    const target = await pool.query('SELECT id, role FROM memberships WHERE id = $1 AND library_id = $2 AND status = $3', [request.params.membershipId, request.params.libraryId, 'active']);
    if (!target.rows[0]) return response.status(404).json({ error: 'Staff membership not found.' });
    if (target.rows[0].role === 'owner' || (actor.role === 'admin' && target.rows[0].role === 'admin')) return response.status(403).json({ error: 'You cannot remove this protected account.' });
    await pool.query('UPDATE memberships SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [request.params.membershipId, 'removed']);
    await pool.query('INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, $3, $4, $5)', [request.params.libraryId, request.user.id, 'staff.removed', 'membership', request.params.membershipId]);
    return response.status(200).json({ message: 'Staff access removed.' });
  } catch (error) { return next(error); }
});

workspaceRouter.delete('/libraries/:libraryId/staff/invitations/:invitationId', async (request, response, next) => {
  if (!uuid.safeParse(request.params.invitationId).success) return response.status(400).json({ error: 'A valid invitation is required.' });
  try {
    const actor = await requireWorkspace(request, response);
    if (!actor) return;
    if (!canManageStaff(actor.role)) return response.status(403).json({ error: 'Only the library owner or an administrator can revoke invitations.' });
    const result = await pool.query('UPDATE staff_invitations SET revoked_at = CURRENT_TIMESTAMP WHERE id = $1 AND library_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id', [request.params.invitationId, request.params.libraryId]);
    if (!result.rowCount) return response.status(404).json({ error: 'Pending invitation not found.' });
    return response.status(200).json({ message: 'Invitation revoked.' });
  } catch (error) { return next(error); }
});
