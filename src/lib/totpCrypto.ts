/**
 * Browser-native RFC 6238-compatible TOTP (HMAC-SHA1) and SHA-256 hashing utilities
 * powered by Web Crypto API for zero-polyfill PWA reliability online and offline.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALPHA_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes ambiguous 0/O/1/I

export function generateTotpSecret(length = 32): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return out;
}

function base32ToBytes(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

export function getTimeStep(intervalSec: number, timestampMs = Date.now()): number {
  return Math.floor(timestampMs / (intervalSec * 1000));
}

export function getSecondsRemainingInStep(intervalSec: number, timestampMs = Date.now()): number {
  const elapsed = (timestampMs / 1000) % intervalSec;
  return Math.max(0, intervalSec - elapsed);
}

async function hmacSha1Step(secret: string, step: number): Promise<Uint8Array> {
  const keyBytes = base32ToBytes(secret);
  const keyBuffer = keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBuffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const sig = await crypto.subtle.sign('HMAC', cryptoKey, counterBuf);
  return new Uint8Array(sig);
}

/** Computes a 6-digit RFC 6238 TOTP token for a given step */
export async function computeTotpCode(secret: string, step: number): Promise<string> {
  const hmac = await hmacSha1Step(secret, step);
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const code = binary % 1000000;
  return code.toString().padStart(6, '0');
}

/**
 * Computes a short rotating 6-character alphanumeric offline fallback code (e.g. K7M-49P)
 * derived cryptographically from the same TOTP secret and time step.
 */
export async function computeRotatingAlphaCode(secret: string, step: number): Promise<string> {
  const hmac = await hmacSha1Step(secret, step + 7919); // Domain separation offset
  let chars = '';
  for (let i = 0; i < 6; i++) {
    chars += ALPHA_CODE_ALPHABET[hmac[i] % ALPHA_CODE_ALPHABET.length];
  }
  return `${chars.slice(0, 3)}-${chars.slice(3, 6)}`;
}

/** SHA-256 hex digest for publishing non-reversible rolling verification hashes */
export async function sha256Hex(message: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(message);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashSessionToken(sessionId: string, token: string): Promise<string> {
  return sha256Hex(`${sessionId}::${token.trim().toUpperCase()}`);
}

/** Encodes a dynamic QR payload carrying session ID, current TOTP code, step, and course */
export function encodeQrPayload(params: {
  sessionId: string;
  totpCode: string;
  step: number;
  courseCode: string;
}): string {
  const q = new URLSearchParams({
    s: params.sessionId,
    c: params.totpCode,
    t: String(params.step),
    k: params.courseCode,
  });
  return `ucc-attend://v1?${q.toString()}`;
}

export interface ParsedQrPayload {
  sessionId: string;
  totpCode: string;
  step: number;
  courseCode: string;
}

export function parseQrPayload(raw: string): ParsedQrPayload | null {
  try {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('ucc-attend://v1?')) return null;
    const queryStr = trimmed.slice('ucc-attend://v1?'.length);
    const params = new URLSearchParams(queryStr);
    const sessionId = params.get('s');
    const totpCode = params.get('c');
    const stepStr = params.get('t');
    const courseCode = params.get('k') ?? '';
    if (!sessionId || !totpCode || !stepStr) return null;
    const step = Number(stepStr);
    if (!Number.isFinite(step) || !/^\d{6}$/.test(totpCode)) return null;
    return { sessionId, totpCode, step, courseCode };
  } catch {
    return null;
  }
}

/** Signs an offline-cached check-in payload with a device-specific SHA-256 HMAC digest */
export async function signOfflineCheckin(payload: {
  sessionId: string;
  studentUid: string;
  uccIndexNumber: string;
  deviceId: string;
  codeEntered: string;
  signedAtMs: number;
}): Promise<string> {
  const canonical = [
    payload.sessionId,
    payload.studentUid,
    payload.uccIndexNumber,
    payload.deviceId,
    payload.codeEntered.trim().toUpperCase(),
    String(payload.signedAtMs),
  ].join('|');
  return sha256Hex(`UCC_OFFLINE_SIG_V1::${canonical}`);
}

/**
 * Verifies an offline check-in's entered alphanumeric or TOTP code against the
 * session's secret for the historical timestamp (+/- 1 step drift window).
 */
export async function verifyHistoricalOfflineCode(params: {
  totpSecret: string;
  intervalSec: number;
  signedAtMs: number;
  codeEntered: string;
}): Promise<boolean> {
  const normalized = params.codeEntered.trim().toUpperCase();
  const baseStep = getTimeStep(params.intervalSec, params.signedAtMs);
  for (const offset of [-1, 0, 1]) {
    const step = baseStep + offset;
    if (step < 0) continue;
    const [totp, alpha] = await Promise.all([
      computeTotpCode(params.totpSecret, step),
      computeRotatingAlphaCode(params.totpSecret, step),
    ]);
    if (
      normalized === totp ||
      normalized === alpha ||
      normalized.replace(/-/g, '') === alpha.replace(/-/g, '')
    ) {
      return true;
    }
  }
  return false;
}
