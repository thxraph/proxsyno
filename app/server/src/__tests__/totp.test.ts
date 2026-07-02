import { describe, it, expect } from "vitest";
import {
  base32Encode,
  base32Decode,
  generateSecret,
  hotpAt,
  totpAt,
  verifyTOTP,
  otpauthURL,
} from "../util/totp.js";

// RFC 4226 Appendix D — secret is the ASCII string "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));
const RFC_HOTP = ["755224", "287082", "359152", "969429", "338314", "254676"];

describe("HOTP (RFC 4226 vectors)", () => {
  RFC_HOTP.forEach((expected, counter) => {
    it(`counter ${counter} → ${expected}`, () => {
      expect(hotpAt(RFC_SECRET, counter)).toBe(expected);
    });
  });
});

describe("TOTP (RFC 6238)", () => {
  it("T=59s → 287082 (counter 1)", () => {
    expect(totpAt(RFC_SECRET, 59_000)).toBe("287082");
  });

  it("verifyTOTP accepts the current code and rejects a wrong one", () => {
    const now = 59_000;
    expect(verifyTOTP(RFC_SECRET, "287082", now)).toBe(true);
    expect(verifyTOTP(RFC_SECRET, "000000", now)).toBe(false);
    expect(verifyTOTP(RFC_SECRET, "abc", now)).toBe(false);
  });

  it("tolerates ±1 step of skew but not ±2", () => {
    const now = 59_000; // counter 1
    expect(verifyTOTP(RFC_SECRET, hotpAt(RFC_SECRET, 0), now)).toBe(true); // prev step
    expect(verifyTOTP(RFC_SECRET, hotpAt(RFC_SECRET, 2), now)).toBe(true); // next step
    expect(verifyTOTP(RFC_SECRET, hotpAt(RFC_SECRET, 3), now)).toBe(false); // 2 steps out
  });
});

describe("base32", () => {
  it("round-trips arbitrary bytes", () => {
    const buf = Buffer.from([0, 1, 2, 250, 255, 128, 42]);
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
  });

  it("generateSecret yields a decodable 20-byte secret", () => {
    expect(base32Decode(generateSecret()).length).toBe(20);
  });
});

describe("otpauthURL", () => {
  it("embeds issuer, user, and secret", () => {
    const url = otpauthURL("alice", "JBSWY3DPEHPK3PXP");
    expect(url).toContain("otpauth://totp/proxsyno%3Aalice");
    expect(url).toContain("secret=JBSWY3DPEHPK3PXP");
    expect(url).toContain("issuer=proxsyno");
  });
});
