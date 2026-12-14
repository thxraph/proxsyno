import { describe, it, expect } from "vitest";
import { loginKeys, recordFailure, retryAfterMs } from "../auth/rateLimit.js";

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
});
