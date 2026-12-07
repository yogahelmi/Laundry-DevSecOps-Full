'use strict';

// Prometheus metrics. Scraped by Prometheus on the internal Docker network;
// the /metrics path is not proxied by Nginx, so it is not reachable publicly.
const client = require('prom-client');

const register = new client.Registry();
register.setDefaultLabels({ service: 'laundry-api' });
client.collectDefaultMetrics({ register });

const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'HTTP requests by method, route and status code',
  labelNames: ['method', 'route', 'status'],
  registers: [register]
});

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register]
});

const loginAttempts = new client.Counter({
  name: 'auth_login_attempts_total',
  help: 'Login attempts by result (success/failure)',
  labelNames: ['result'],
  registers: [register]
});

const authFailures = new client.Counter({
  name: 'auth_token_failures_total',
  help: 'Rejected bearer tokens by reason',
  labelNames: ['reason'],
  registers: [register]
});

const authzDenied = new client.Counter({
  name: 'authz_denied_total',
  help: 'Requests denied by RBAC (HTTP 403) by caller role',
  labelNames: ['role'],
  registers: [register]
});

const rateLimited = new client.Counter({
  name: 'rate_limited_total',
  help: 'Requests rejected by a rate limiter',
  labelNames: ['limiter'],
  registers: [register]
});

// Pre-create every label combination at 0. Without this a counter series only
// appears on its first event, and Prometheus increase() treats that first jump
// as 0 - so the very first brute-force burst would never trigger an alert.
for (const result of ['success', 'failure']) loginAttempts.inc({ result }, 0);
for (const reason of ['missing_token', 'invalid_token', 'inactive_account']) authFailures.inc({ reason }, 0);
for (const role of ['anonymous', 'admin', 'staff', 'customer']) authzDenied.inc({ role }, 0);
for (const limiter of ['login', 'register']) rateLimited.inc({ limiter }, 0);

function httpMiddleware(req, res, next) {
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    if (req.path === '/metrics') return;
    // Use the matched route template (e.g. /api/orders/:id/status) to keep
    // label cardinality bounded; unmatched paths collapse into one bucket.
    const route = req.route ? `${req.baseUrl || ''}${req.route.path}` : 'unmatched';
    const labels = { method: req.method, route, status: String(res.statusCode) };
    httpRequests.inc(labels);
    end(labels);
  });
  next();
}

async function handler(_req, res) {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
}

module.exports = {
  register, httpMiddleware, handler,
  loginAttempts, authFailures, authzDenied, rateLimited
};
