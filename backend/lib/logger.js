'use strict';

// Structured JSON logger (one event per line on stdout).
// Promtail ships container stdout to Loki, so every line here is searchable
// in Grafana. Never log passwords, tokens, or raw personal data.
const crypto = require('node:crypto');

const SERVICE = 'laundry-api';
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = LEVELS[process.env.LOG_LEVEL] || LEVELS.info;
const silent = process.env.NODE_ENV === 'test' && process.env.LOG_IN_TESTS !== 'true';

function write(level, event, fields = {}) {
  if (silent || LEVELS[level] < minLevel) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: SERVICE,
    event,
    ...fields
  });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}

// One-way, salted identifier so repeated failed logins for the same account can
// be correlated without storing the email address in the log pipeline.
function hashIdentifier(value) {
  if (!value) return undefined;
  const salt = process.env.LOG_HASH_SALT || process.env.JWT_SECRET || '';
  return crypto.createHmac('sha256', salt).update(String(value)).digest('hex').slice(0, 16);
}

function requestContext(req) {
  return {
    request_id: req.requestId,
    ip: req.ip,
    method: req.method,
    path: req.originalUrl ? req.originalUrl.split('?')[0] : req.path,
    user_id: req.user?.sub,
    role: req.user?.role
  };
}

function requestMiddleware(req, res, next) {
  const incoming = req.get('x-request-id');
  req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/metrics' || req.path === '/api/health') return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : (res.statusCode >= 400 ? 'warn' : 'info');
    write(level, 'http.request', {
      ...requestContext(req),
      status: res.statusCode,
      duration_ms: Math.round(durationMs * 10) / 10,
      user_agent: (req.get('user-agent') || '').slice(0, 200)
    });
  });
  next();
}

// Security audit trail: who did what, from where, and the outcome.
function audit(event, req, fields = {}) {
  write('info', event, { category: 'audit', ...requestContext(req), ...fields });
}

const logger = {
  debug: (event, fields) => write('debug', event, fields),
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
  requestMiddleware,
  hashIdentifier
};

module.exports = { logger, audit };
