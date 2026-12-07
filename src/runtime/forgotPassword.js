/**
 * Port of Jellio-TV ForgotPasswordUrl.kt (v1.6.0).
 * Validates admin-configured Forgot Password URLs and selects between QR URL, Email reset, and PIN reset flows.
 */

export const ForgotPasswordMode = Object.freeze({
  QR_URL: 'QR_URL',
  EMAIL: 'EMAIL',
  CODE: 'CODE',
});

/**
 * Accepts only well-formed `http://` or `https://` URLs with a non-empty host.
 * Rejects `javascript:`, `data:`, `file:`, relative paths, and whitespace-only values.
 */
export function sanitizeForgotPasswordUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const scheme = (parsed.protocol || '').toLowerCase();
    if (scheme !== 'http:' && scheme !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.trim()) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Extracts `{ forgotPasswordUrl, emailResetEnabled }` from `/Jellio/auth/config` response.
 */
export function forgotPasswordConfigFrom(dto) {
  if (!dto || typeof dto !== 'object') {
    return { forgotPasswordUrl: null, emailResetEnabled: false };
  }
  const rawUrl = dto.ForgotPasswordUrl ?? dto.forgotPasswordUrl ?? null;
  const rawEmail = dto.EmailResetEnabled ?? dto.emailResetEnabled ?? false;
  return {
    forgotPasswordUrl: sanitizeForgotPasswordUrl(rawUrl),
    emailResetEnabled: Boolean(rawEmail),
  };
}

/**
 * Selects which Forgot Password flow the TV Login screen should enter:
 * 1. Custom admin URL -> QR code panel (`QR_URL`)
 * 2. Server email reset -> Neutral confirmation after `forgotPassword()` (`EMAIL`)
 * 3. Default Jellyfin -> Local PIN reset (`CODE`)
 */
export function forgotPasswordFlowFor(config) {
  const safe = config || { forgotPasswordUrl: null, emailResetEnabled: false };
  const validUrl = sanitizeForgotPasswordUrl(safe.forgotPasswordUrl);
  if (validUrl) {
    return { mode: ForgotPasswordMode.QR_URL, url: validUrl };
  }
  if (safe.emailResetEnabled) {
    return { mode: ForgotPasswordMode.EMAIL, url: null };
  }
  return { mode: ForgotPasswordMode.CODE, url: null };
}

/**
 * Returns true when an HTTP response or status shouldn't leak account existence
 * during Email Reset (2xx or 404/400 user-enumeration-safe responses).
 */
export function isNeutralResetStatus(status) {
  const code = Number(status);
  if (!Number.isFinite(code)) return false;
  return (code >= 200 && code < 300) || code === 404;
}
