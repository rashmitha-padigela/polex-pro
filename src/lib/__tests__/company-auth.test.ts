import { describe, expect, it } from "vitest";
import { COMPANY_AUTH_CUTOVER, hasCompanyOtpClaims, isCompanyEmail, isSixDigitOtp, normalizeCompanyEmail, OTP_EXPIRY_SECONDS, resendRemaining } from "../company-auth";

describe("company email authentication", () => {
  it("allows only the exact spatialalphabet.com email domain", () => {
    expect(isCompanyEmail("engineer@spatialalphabet.com")).toBe(true);
    for (const email of ["engineer@gmail.com", "engineer@sub.spatialalphabet.com", "engineer@spatialalphabet.com.evil.test", "engineer@notspatialalphabet.com", "@spatialalphabet.com", "a@b@spatialalphabet.com"]) expect(isCompanyEmail(email)).toBe(false);
    expect(normalizeCompanyEmail(" Engineer@SpatialAlphabet.com ")).toBe("engineer@spatialalphabet.com");
  });
  it("also allows the exact spatialalphabet.net domain, including case normalization", () => {
    expect(isCompanyEmail("engineer@spatialalphabet.net")).toBe(true);
    expect(isCompanyEmail(" Engineer@SpatialAlphabet.NET ")).toBe(true);
    expect(hasCompanyOtpClaims({ sub: "user-id", email: "engineer@spatialalphabet.net", amr: [{ method: "otp", timestamp: COMPANY_AUTH_CUTOVER }] })).toBe(true);
  });
  it("blocks every other domain and lookalikes for both allowed company domains", () => {
    for (const email of ["engineer@gmail.com", "engineer@spatialalphabet.org", "engineer@sub.spatialalphabet.net", "engineer@spatialalphabet.net.evil.test", "engineer@notspatialalphabet.net", "@spatialalphabet.net", "a@b@spatialalphabet.net"]) {
      expect(isCompanyEmail(email)).toBe(false);
      expect(hasCompanyOtpClaims({ sub: "user-id", email, amr: [{ method: "otp", timestamp: COMPANY_AUTH_CUTOVER }] })).toBe(false);
    }
  });
  it("accepts exactly six numerical OTP digits", () => {
    expect(isSixDigitOtp("012345")).toBe(true);
    for (const code of ["12345", "1234567", "12345a", " 123456"]) expect(isSixDigitOtp(code)).toBe(false);
  });
  it("uses a five-minute expiry and a full sixty-second resend cooldown", () => {
    expect(OTP_EXPIRY_SECONDS).toBe(300);
    expect(resendRemaining(1000, 1000)).toBe(60);
    expect(resendRemaining(1000, 60999)).toBe(1);
    expect(resendRemaining(1000, 61000)).toBe(0);
  });
  it("denies password, Google, recovery, unverified-method and old sessions", () => {
    const claims = { sub: "user-id", email: "engineer@spatialalphabet.com", amr: [{ method: "otp", timestamp: COMPANY_AUTH_CUTOVER }] };
    expect(hasCompanyOtpClaims(claims)).toBe(true);
    for (const method of ["password", "oauth", "magiclink", "recovery"]) expect(hasCompanyOtpClaims({ ...claims, amr: [{ method, timestamp: COMPANY_AUTH_CUTOVER }] })).toBe(false);
    expect(hasCompanyOtpClaims({ ...claims, email: "engineer@other.com" })).toBe(false);
    expect(hasCompanyOtpClaims({ ...claims, amr: [] })).toBe(false);
    expect(hasCompanyOtpClaims({ ...claims, amr: [{ method: "otp", timestamp: COMPANY_AUTH_CUTOVER - 1 }] })).toBe(false);
    expect(hasCompanyOtpClaims({ ...claims, is_anonymous: true })).toBe(false);
  });
});