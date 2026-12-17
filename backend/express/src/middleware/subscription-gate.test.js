import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/mctaba_test';
const { createSubscriptionGate } = await import('./subscription-gate.js');

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('legacy workspace without a subscription is not locked out', async () => {
  let queried = false;
  const gate = createSubscriptionGate({ async query() { queried = true; return { rows: [] }; } });
  let continued = false;
  await gate({ method: 'POST', params: { libraryId: 'library-1' }, originalUrl: '/api/libraries/library-1/books' }, responseRecorder(), () => { continued = true; });
  assert.equal(queried, true);
  assert.equal(continued, true);
});

test('active subscription with a valid period permits writes', async () => {
  const gate = createSubscriptionGate({ async query() { return { rows: [{ status: 'active', period_valid: true }] }; } });
  let continued = false;
  await gate({ method: 'POST', params: { libraryId: 'library-1' }, originalUrl: '/api/libraries/library-1/books' }, responseRecorder(), () => { continued = true; });
  assert.equal(continued, true);
});

test('expired subscription changes workspace to read-only', async () => {
  const gate = createSubscriptionGate({ async query() { return { rows: [{ status: 'expired', period_valid: false }] }; } });
  const response = responseRecorder();
  let continued = false;
  await gate({ method: 'POST', params: { libraryId: 'library-1' }, originalUrl: '/api/libraries/library-1/books' }, response, () => { continued = true; });
  assert.equal(continued, false);
  assert.equal(response.statusCode, 402);
  assert.equal(response.body.code, 'subscription_required');
});

test('GET requests remain available for read-only access', async () => {
  let queried = false;
  const gate = createSubscriptionGate({ async query() { queried = true; return { rows: [] }; } });
  let continued = false;
  await gate({ method: 'GET', params: { libraryId: 'library-1' }, originalUrl: '/api/libraries/library-1/books' }, responseRecorder(), () => { continued = true; });
  assert.equal(queried, false);
  assert.equal(continued, true);
});

test('billing writes remain available when a subscription is expired', async () => {
  let queried = false;
  const gate = createSubscriptionGate({ async query() { queried = true; return { rows: [{ status: 'expired', period_valid: false }] }; } });
  let continued = false;
  await gate({ method: 'POST', params: { libraryId: 'library-1' }, originalUrl: '/api/libraries/library-1/billing/stk-push' }, responseRecorder(), () => { continued = true; });
  assert.equal(queried, false);
  assert.equal(continued, true);
});
