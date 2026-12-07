const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

// Configure before index.js is loaded. These tests do not need a database:
// the limiter and validation reject requests before any query runs.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-secret-only-do-not-use-in-production-2026';
process.env.LOGIN_RATE_LIMIT_MAX = '3';

const { app, pool } = require('../index');

after(async () => { await pool.end(); });

test('GET /metrics exposes Prometheus metrics including security counters', async () => {
  const res = await request(app).get('/metrics');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/plain/);
  assert.match(res.text, /http_requests_total/);
  assert.match(res.text, /auth_login_attempts_total/);
  assert.match(res.text, /authz_denied_total/);
});

test('every response carries a request id for log correlation', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.match(res.headers['x-request-id'], /^[\w-]{8,64}$/);
});

test('login endpoint is rate limited after the configured number of attempts', async () => {
  const agent = request(app);
  for (let i = 0; i < 3; i += 1) {
    const res = await agent.post('/api/auth/login').send({});
    assert.equal(res.status, 400);
  }
  const blocked = await agent.post('/api/auth/login').send({});
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.success, false);
  assert.ok(blocked.headers['ratelimit-policy'] || blocked.headers.ratelimit, 'expected standard RateLimit headers');
});

test('protected endpoint without token is rejected and counted', async () => {
  const res = await request(app).get('/api/orders');
  assert.equal(res.status, 401);
  const metrics = await request(app).get('/metrics');
  assert.match(metrics.text, /auth_token_failures_total\{[^}]*reason="missing_token"[^}]*\} [1-9]/);
});
