/** Shared access rules; claims must be verified by Auth before trusting this check. */
export const COMPANY_DOMAINS = ["spatialalphabet.com", "spatialalphabet.net"] as const;
export const OTP_DIGITS = 6;
export const OTP_EXPIRY_SECONDS = 300;
export const OTP_RESEND_SECONDS = 60;
export const COMPANY_AUTH_CUTOVER = 1793241900;

export function normalizeCompanyEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isCompanyEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const address = normalizeCompanyEmail(email);
  if (!/^[^\s@]+@[^\s@]+$/.test(address)) return false;
  return COMPANY_DOMAINS.some((domain) => address.endsWith(`@${domain}`));
}

export function isSixDigitOtp(token: string): boolean {
  return /^\d{6}$/.test(token);
}

export function resendRemaining(lastSentAt: number, now: number): number {
  return Math.max(0, Math.ceil((lastSentAt + OTP_RESEND_SECONDS * 1000 - now) / 1000));
}

export function hasCompanyOtpClaims(claims: Record<string, unknown> | null | undefined): boolean {
  if (!claims || !isCompanyEmail(claims.email) || typeof claims.sub !== "string" || claims.is_anonymous === true) return false;
  const methods = claims.amr;
  if (!Array.isArray(methods) || methods.length === 0) return false;
  // Refreshed sessions retain their original authentication method. Reject legacy
  // sessions, password, OAuth, magic-link and recovery-based access.
  return methods.every((item: unknown) => {
    if (!item || typeof item !== "object") return false;
    const entry = item as Record<string, unknown>;
    return entry.method === "otp" && typeof entry.timestamp === "number" && entry.timestamp >= COMPANY_AUTH_CUTOVER;
  });
}