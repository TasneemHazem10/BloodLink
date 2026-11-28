'use strict';

// Real external integration: Resend (preferred) or Brevo transactional email.
// Without a key, or in log/test mode, the service records the message in the
// reminders table (dev mode) instead of sending it.
//
// Resend is tried first; Brevo is an optional fallback used only when
// BREVO_API_KEY is also set. If one provider fails the next one is tried.
// Note: Resend's shared test sender (onboarding@resend.dev) only delivers to
// the email address that owns the Resend account; sending to any other donor
// needs a domain verified in Resend (EMAIL_FROM on that domain).
const { config } = require('../config');

// "Blood Drive <team@example.org>" -> { name: 'Blood Drive', email: 'team@example.org' }
function parseSender(value) {
  const text = String(value || '').trim();
  const match = text.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1].trim() || 'Blood Donation Drive', email: match[2].trim() };
  return { name: 'Blood Donation Drive', email: text };
}

async function readBody(response) {
  const body = await response.text();
  return { body, parsed: body ? JSON.parse(body) : {} };
}

async function sendWithBrevo(settings, message) {
  const sender = parseSender(settings.emailFrom);
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'api-key': settings.brevoKey
    },
    body: JSON.stringify({
      sender,
      to: [{ email: message.to, name: message.name || 'Donor' }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text || message.subject
    }),
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) {
    throw new Error(`Brevo returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  const { parsed } = await readBody(response);
  return { status: 'sent', provider: 'brevo', messageId: parsed.messageId || '' };
}

async function sendWithResend(settings, message) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${settings.resendKey}`,
      'content-type': 'application/json',
      accept: 'application/json'
    },
    body: JSON.stringify({
      from: settings.emailFrom,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text || message.subject
    }),
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) {
    throw new Error(`Resend returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  const { parsed } = await readBody(response);
  return { status: 'sent', provider: 'resend', messageId: parsed.id || '' };
}

function providers(settings) {
  const list = [];
  if (settings.resendKey) list.push(sendWithResend);
  if (settings.brevoKey) list.push(sendWithBrevo);
  return list;
}

async function sendEmail(message) {
  const settings = config();
  const available = providers(settings);

  if (settings.testMode || settings.emailMode === 'log' || !available.length) {
    console.log('EMAIL_DEV_LOG', JSON.stringify({ to: message.to, subject: message.subject }));
    return { status: 'dev-log', provider: 'local-log', messageId: `dev_${Date.now()}` };
  }

  const errors = [];
  for (const send of available) {
    try {
      return await send(settings, message);
    } catch (error) {
      console.error('EMAIL_PROVIDER_FAILED', error.message);
      errors.push(error.message);
    }
  }
  throw new Error(errors.join(' | '));
}

module.exports = { sendEmail, parseSender };
