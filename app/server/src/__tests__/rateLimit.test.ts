import { describe, it, expect } from "vitest";
import { loginKeys, totpKeys, recordFailure, retryAfterMs } from "../auth/rateLimit.js";

describe("login rate limiter", () => {
  it("locks a single IP after 5 failures", () => {
    const keys = loginKeys("198.51.100.1", "alice");
    for (let i = 0; i < 4; i++) recordFailure(keys);
    expect(retryAfterMs(keys)).toBe(0);
    recordFailure(keys);
    expect(retryAfterMs(keys)).toBeGreaterThan(0);
  });

  it("one client cannot lock the account out for everyone else", () => {
    const attacker = loginKeys("198.51.100.2", "root");
    for (let i = 0; i < 10; i++) recordFailure(attacker);
    expect(retryAfterMs(attacker)).toBeGreaterThan(0); // attacker IP is locked
    // ...but root can still log in from its own IP.
    expect(retryAfterMs(loginKeys("192.0.2.10", "root"))).toBe(0);
  });

  it("still locks the username against a distributed guess (many IPs)", () => {
    for (let ip = 0; ip < 10; ip++) {
      const keys = loginKeys(`203.0.113.${ip}`, "bob");
      for (let i = 0; i < 5; i++) recordFailure(keys);
    }
    expect(retryAfterMs(loginKeys("192.0.2.99", "bob"))).toBeGreaterThan(0);
  });

  it("the TOTP step is limited per user at 5 even across many IPs", () => {
    for (let ip = 0; ip < 5; ip++) recordFailure(totpKeys(`203.0.113.${100 + ip}`, "carol"));
    expect(retryAfterMs(totpKeys("192.0.2.50", "carol"))).toBeGreaterThan(0);
    // ...without locking carol's password step (that per-user budget is 50).
    expect(retryAfterMs(loginKeys("192.0.2.50", "carol"))).toBe(0);
  });
});
