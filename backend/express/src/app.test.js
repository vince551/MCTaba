import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/libryvo_test';
process.env.CORS_ORIGINS = 'http://localhost:5173';

const { app } = await import('./app.js');
const { pool } = await import('./database/pool.js');
let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('root endpoint identifies the API without exposing framework headers', async () => {
  const response = await fetch(baseUrl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { service: 'libryvo-api', status: 'online' });
  assert.equal(response.headers.get('x-powered-by'), null);
});

test('liveness endpoint responds without requiring PostgreSQL', async () => {
  const response = await fetch(`${baseUrl}/health/live`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'libryvo-api' });
});

test('unknown routes return a consistent JSON 404', async () => {
  const response = await fetch(`${baseUrl}/not-a-route`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Route not found.' });
});

test('requests from unlisted browser origins are rejected', async () => {
  const response = await fetch(`${baseUrl}/health/live`, {
    headers: { Origin: 'https://untrusted.example' },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'This origin is not allowed.' });
});

test('protected library endpoint rejects requests without a bearer token', async () => {
  const response = await fetch(`${baseUrl}/libraries`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});


test('reader endpoints require an authenticated Supabase session', async () => {
  const response = await fetch(`${baseUrl}/api/libraries/24537883-9e7f-4e42-8e88-0d98e34e1f3b/readers`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});

test('bulk reader import requires an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const response = await fetch(`${baseUrl}/api/libraries/${libraryId}/readers/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ readers: [{ name: 'Test Reader', type: 'student' }] }),
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});

test('bulk book import requires an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const response = await fetch(`${baseUrl}/api/libraries/${libraryId}/books/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ books: [{ title: 'Test book', author: 'Test author', copies: 1 }] }),
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});

test('learner attendance endpoints require an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const register = await fetch(`${baseUrl}/api/libraries/${libraryId}/attendance`);
  assert.equal(register.status, 401);
  const report = await fetch(`${baseUrl}/api/libraries/${libraryId}/attendance/report?start_date=2026-12-01&end_date=2026-12-17`);
  assert.equal(report.status, 401);
  const checkIn = await fetch(`${baseUrl}/api/libraries/${libraryId}/attendance/check-in`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  });
  assert.equal(checkIn.status, 401);
});

test('reservation and hold endpoints require an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const staffQueue = await fetch(`${baseUrl}/api/libraries/${libraryId}/reservations`);
  assert.equal(staffQueue.status, 401);
  const readerQueue = await fetch(`${baseUrl}/api/reader/portal/reservations`);
  assert.equal(readerQueue.status, 401);
  const catalogue = await fetch(`${baseUrl}/api/reader/portal/catalogue`);
  assert.equal(catalogue.status, 401);
  const cancel = await fetch(`${baseUrl}/api/libraries/${libraryId}/reservations/24537883-9e7f-4e42-8e88-0d98e34e1f3b/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 401);
  const create = await fetch(`${baseUrl}/api/reader/portal/reservations`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reader_id: '24537883-9e7f-4e42-8e88-0d98e34e1f3b', book_id: '24537883-9e7f-4e42-8e88-0d98e34e1f3b' }),
  });
  assert.equal(create.status, 401);
});

test('circulation endpoints require an authenticated Supabase session', async () => {
  const response = await fetch(`${baseUrl}/api/libraries/24537883-9e7f-4e42-8e88-0d98e34e1f3b/loans`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});

test('notifications and reports require an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const notifications = await fetch(`${baseUrl}/api/libraries/${libraryId}/notifications`);
  assert.equal(notifications.status, 401);
  const reports = await fetch(`${baseUrl}/api/libraries/${libraryId}/reports?range=week`);
  assert.equal(reports.status, 401);
});

test('reader self-service endpoints require an authenticated Supabase session', async () => {
  const portal = await fetch(`${baseUrl}/api/reader/portal`);
  assert.equal(portal.status, 401);
  const requests = await fetch(`${baseUrl}/api/reader/portal/renewal-requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
  assert.equal(requests.status, 401);
});

test('activity log requires an authenticated Supabase session', async () => {
  const response = await fetch(`${baseUrl}/api/libraries/24537883-9e7f-4e42-8e88-0d98e34e1f3b/audit-logs`);
  assert.equal(response.status, 401);
});

test('billing endpoints require an authenticated Supabase session', async () => {
  const response = await fetch(`${baseUrl}/api/libraries/24537883-9e7f-4e42-8e88-0d98e34e1f3b/billing`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'A valid Supabase access token is required.' });
});

test('scheduled reminder job stays disabled until a server secret is configured', async () => {
  const response = await fetch(`${baseUrl}/internal/jobs/due-reminders`, { method: 'POST' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Scheduled reminders are not configured.' });
});

test('M-Pesa callback rejects malformed callback payloads', async () => {
  const response = await fetch(`${baseUrl}/webhooks/mpesa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ Body: { stkCallback: {} } }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { ResultCode: 1, ResultDesc: 'Missing Daraja request identifiers.' });
});

test('workspace settings and staff-management endpoints require an authenticated Supabase session', async () => {
  const libraryId = '24537883-9e7f-4e42-8e88-0d98e34e1f3b';
  const settings = await fetch(`${baseUrl}/api/libraries/${libraryId}/settings`);
  assert.equal(settings.status, 401);
  const staff = await fetch(`${baseUrl}/api/libraries/${libraryId}/staff`);
  assert.equal(staff.status, 401);
  const invite = await fetch(`${baseUrl}/api/libraries/${libraryId}/staff/invitations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'staff@example.com', role: 'staff' }),
  });
  assert.equal(invite.status, 401);
});

test('staff invitation acceptance requires an authenticated Supabase session', async () => {
  const response = await fetch(`${baseUrl}/api/staff/invitations/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'a'.repeat(64) }),
  });
  assert.equal(response.status, 401);
});
