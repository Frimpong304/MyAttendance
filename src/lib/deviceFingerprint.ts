import { sha256Hex } from './totpCrypto';
import type { OfflineQueuedCheckin } from '../types/attendance';

const DEVICE_SALT_KEY = 'ucc_attend_hw_salt_v1';
const OFFLINE_QUEUE_KEY = 'ucc_attend_offline_queue_v1';

function getOrCreateInstallSalt(): string {
  try {
    const existing = localStorage.getItem(DEVICE_SALT_KEY);
    if (existing && existing.length >= 16) return existing;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const created = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    localStorage.setItem(DEVICE_SALT_KEY, created);
    return created;
  } catch {
    return 'ephemeral-device-salt-0001';
  }
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  let os = 'Desktop';
  if (/iphone/i.test(ua)) os = 'iPhone (iOS)';
  else if (/ipad/i.test(ua)) os = 'iPad (iPadOS)';
  else if (/android/i.test(ua)) os = 'Android Device';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return `${browser} on ${os}`;
}

/**
 * Computes a deterministic hardware-linked device fingerprint ID (`UCC-DEV-XXXXXXXXXX`)
 * combining display geometry, hardware concurrency, timezone, canvas signature, and install salt.
 */
export async function getDeviceFingerprint(): Promise<{ deviceId: string; deviceLabel: string }> {
  const salt = getOrCreateInstallSalt();
  const signals: string[] = [
    salt,
    navigator.language || 'en',
    String(navigator.hardwareConcurrency || 0),
    String(window.screen?.width || 0),
    String(window.screen?.height || 0),
    String(window.screen?.colorDepth || 0),
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  ];

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 36;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0B2545';
      ctx.fillRect(0, 0, 160, 36);
      ctx.fillStyle = '#C5962B';
      ctx.font = '14px sans-serif';
      ctx.fillText('UCC-ATTEND-FP', 8, 22);
      signals.push(canvas.toDataURL().slice(-48));
    }
  } catch {
    // Canvas blocked in privacy browsers; continue with remaining hardware signals
  }

  const digest = await sha256Hex(signals.join('||'));
  const deviceId = `UCC-DEV-${digest.slice(0, 10).toUpperCase()}`;
  return {
    deviceId,
    deviceLabel: detectDeviceLabel(),
  };
}

export function loadOfflineQueue(): OfflineQueuedCheckin[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflineQueuedCheckin[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Storage quota full
  }
}

export function enqueueOfflineCheckin(item: OfflineQueuedCheckin): OfflineQueuedCheckin[] {
  const current = loadOfflineQueue();
  const filtered = current.filter(
    (q) => !(q.sessionId === item.sessionId && q.studentUid === item.studentUid)
  );
  const next = [item, ...filtered];
  saveOfflineQueue(next);
  return next;
}

export function removeOfflineCheckin(localId: string): OfflineQueuedCheckin[] {
  const next = loadOfflineQueue().filter((item) => item.localId !== localId);
  saveOfflineQueue(next);
  return next;
}
