'use strict';

const { config } = require('./config');

const ok = (body) => ({ status: 200, body });
const created = (body) => ({ status: 201, body });
const noContent = () => ({ status: 204, body: null });

// Where the code is running, reported by the health routes (Lab 7 Part 2):
// AWS sets AWS_LAMBDA_FUNCTION_NAME inside every Lambda function.
function runtimeName() {
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  if (env.AWS_LAMBDA_FUNCTION_NAME) return 'lambda';
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') return 'worker';
  return 'pc';
}

function corsHeaders(requestOrigin) {
  const allowed = config().corsOrigins.split(',').map((item) => item.trim()).filter(Boolean);
  // A browser origin that is not on the allow-list gets no
  // Access-Control-Allow-Origin header at all (Lab 7 T6), so the browser
  // refuses to hand it the response. Calls without an Origin header
  // (curl, service-to-service) keep the first allowed origin.
  const corsOrigin = requestOrigin
    ? (allowed.includes(requestOrigin) ? requestOrigin : null)
    : (allowed[0] || '*');
  return {
    ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, x-internal-key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // Lab 8 security checks (S1). The API only returns JSON, so no remote
    // scripts, styles, images or frames are needed.
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cache-Control': 'no-store'
  };
}

function jsonResponse(status, body, headers = {}) {
  // Only an explicit 204 is bodyless. A 200 with a null body stays a 200 so
  // callers can distinguish "success" from "no content".
  if (status === 204 || body === null || body === undefined) {
    return new Response(null, { status, headers });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
  });
}

module.exports = { ok, created, noContent, corsHeaders, jsonResponse, runtimeName };
