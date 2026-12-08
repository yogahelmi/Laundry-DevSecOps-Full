'use strict';

// Alertmanager webhook receiver -> Telegram bot.
//
// Alertmanager posts every alert group to /alerts/<route>. This service
//   1. writes one JSON log line per alert (Promtail ships it to Loki, so the
//      notification itself is part of the audit trail), and
//   2. forwards the alert to a Telegram chat when TELEGRAM_BOT_TOKEN and
//      TELEGRAM_CHAT_ID are set (both come from .env, never from the repo).
//
// No dependencies: Node.js built-ins only.

const http = require('node:http');

const PORT = Number(process.env.PORT || 8080);
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const MAX_BODY_BYTES = 1024 * 1024;
const TELEGRAM_MAX_CHARS = 4000;

const telegramEnabled = TOKEN !== '' && CHAT_ID !== '';

function log(fields) {
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), service: 'alert-receiver', ...fields })}\n`);
}

function formatAlert(alert) {
  const labels = alert.labels || {};
  const annotations = alert.annotations || {};
  const firing = alert.status === 'firing';
  const lines = [
    `${firing ? '🚨 FIRING' : '✅ RESOLVED'}: ${labels.alertname || 'alert'}`,
    `Severity: ${labels.severity || '-'} | Kategori: ${labels.category || '-'}`
  ];
  if (annotations.summary) lines.push(annotations.summary);
  if (annotations.description) lines.push(annotations.description);
  if (firing && annotations.runbook) lines.push(`Runbook: ${annotations.runbook}`);
  lines.push(`Mulai: ${alert.startsAt || '-'}`);
  return lines.join('\n');
}

async function sendTelegram(text) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text: text.slice(0, TELEGRAM_MAX_CHARS), disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    // Never log the request URL: it contains the bot token.
    throw new Error(`Telegram API answered HTTP ${response.status}`);
  }
}

async function handleAlerts(route, payload) {
  const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];
  for (const alert of alerts) {
    log({
      level: 'warn',
      event: 'alert.received',
      route,
      status: alert.status,
      alertname: alert.labels?.alertname,
      severity: alert.labels?.severity,
      category: alert.labels?.category,
      summary: alert.annotations?.summary
    });
  }
  if (alerts.length === 0) return;

  if (!telegramEnabled) {
    log({ level: 'info', event: 'telegram.skipped', reason: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set' });
    return;
  }
  const text = `Cloud Laundry - ${route}\n\n${alerts.map(formatAlert).join('\n\n')}`;
  try {
    await sendTelegram(text);
    log({ level: 'info', event: 'telegram.sent', route, alerts: alerts.length });
  } catch (error) {
    log({ level: 'error', event: 'telegram.failed', route, error: error.message });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (req.method === 'GET' && req.url === '/health') {
    return reply(200, { status: 'ok', telegram: telegramEnabled });
  }
  if (req.method === 'POST' && /^\/alerts\/[a-z0-9-]{1,40}$/.test(req.url || '')) {
    try {
      const payload = JSON.parse(await readBody(req));
      await handleAlerts(req.url.split('/')[2], payload);
      return reply(200, { status: 'accepted' });
    } catch (error) {
      log({ level: 'error', event: 'alert.rejected', error: error.message });
      return reply(400, { error: 'invalid alert payload' });
    }
  }
  return reply(404, { error: 'not found' });
});

server.listen(PORT, () => {
  log({ level: 'info', event: 'receiver.started', port: PORT, telegram: telegramEnabled });
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
