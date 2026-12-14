import { describe, it, expect } from "vitest";
import {
  parseComposeLs,
  buildComposeArgs,
  extractRepoDigest,
  normalizeDigest,
  compareDigests,
  isCheckableImage,
  parseQmResult,
} from "../services/dockerguest.js";

describe("parseQmResult", () => {
  it("returns the inner exit code once the command exited", () => {
    const r = parseQmResult(JSON.stringify({ exited: 1, exitcode: 3, "out-data": "o", "err-data": "e" }));
    expect(r).toEqual({ stdout: "o", stderr: "e", exitCode: 3 });
  });

  it("treats a still-running result ({pid} only) as a timeout failure", () => {
    const r = parseQmResult(JSON.stringify({ pid: 1234 }));
    expect(r.exitCode).toBe(124);
    expect(r.stderr).toMatch(/timeout/);
  });

  it("reports a signal-killed command (no exitcode) as 128+signal, not success", () => {
    const r = parseQmResult(JSON.stringify({ exited: true, signal: 9 }));
    expect(r.exitCode).toBe(137);
  });
});

describe("parseComposeLs", () => {
  it("parses a JSON array from `compose ls --format json`", () => {
    const stdout = JSON.stringify([
      { Name: "web", Status: "running(2)", ConfigFiles: "/srv/web/docker-compose.yml" },
      { Name: "db", Status: "exited(1)", ConfigFiles: "/srv/db/compose.yml, /srv/db/override.yml" },
    ]);
    expect(parseComposeLs(stdout)).toEqual([
      { project: "web", status: "running(2)", configFiles: ["/srv/web/docker-compose.yml"], services: 2 },
      {
        project: "db",
        status: "exited(1)",
        configFiles: ["/srv/db/compose.yml", "/srv/db/override.yml"],
        services: 1,
      },
    ]);
  });

  it("tolerates NDJSON (one object per line)", () => {
    const stdout = '{"Name":"web","Status":"running(1)","ConfigFiles":"/a/compose.yml"}\n';
    expect(parseComposeLs(stdout)).toEqual([
      { project: "web", status: "running(1)", configFiles: ["/a/compose.yml"], services: 1 },
    ]);
  });

  it("returns [] for empty output", () => {
    expect(parseComposeLs("")).toEqual([]);
    expect(parseComposeLs("   \n ")).toEqual([]);
  });

  it("omits configFiles/services when absent and drops nameless entries", () => {
    const stdout = JSON.stringify([{ Name: "solo", Status: "running" }, { Status: "running" }]);
    expect(parseComposeLs(stdout)).toEqual([{ project: "solo", status: "running" }]);
  });
});

describe("buildComposeArgs", () => {
  it("targets the project and passes each config file with -f", () => {
    expect(buildComposeArgs("web", ["/a/compose.yml", "/a/override.yml"], ["pull"])).toEqual([
      "compose",
      "-p",
      "web",
      "-f",
      "/a/compose.yml",
      "-f",
      "/a/override.yml",
      "pull",
    ]);
  });

  it("works with no config files (best-effort by project name)", () => {
    expect(buildComposeArgs("web", [], ["up", "-d"])).toEqual(["compose", "-p", "web", "up", "-d"]);
  });
});

describe("extractRepoDigest", () => {
  it("pulls the sha256 out of a RepoDigests entry", () => {
    const d = "a".repeat(64);
    expect(extractRepoDigest([`nginx@sha256:${d}`])).toBe(`sha256:${d}`);
  });

  it("returns null for empty / non-array / undigested input", () => {
    expect(extractRepoDigest([])).toBeNull();
    expect(extractRepoDigest(["nginx:latest"])).toBeNull();
    expect(extractRepoDigest(null)).toBeNull();
    expect(extractRepoDigest("nope")).toBeNull();
  });
});

describe("normalizeDigest", () => {
  it("extracts a digest from JSON-quoted docker output", () => {
    const d = `sha256:${"b".repeat(64)}`;
    expect(normalizeDigest(`"${d}"\n`)).toBe(d);
  });
  it("returns null when there is no digest", () => {
    expect(normalizeDigest("no digest here")).toBeNull();
  });
});

describe("compareDigests", () => {
  const a = `sha256:${"a".repeat(64)}`;
  const b = `sha256:${"b".repeat(64)}`;
  it("differing digests → update available", () => {
    expect(compareDigests(a, b)).toBe(true);
  });
  it("identical digests → up to date", () => {
    expect(compareDigests(a, a)).toBe(false);
  });
  it("unknown either side → null", () => {
    expect(compareDigests(null, b)).toBeNull();
    expect(compareDigests(a, null)).toBeNull();
  });
});

describe("isCheckableImage", () => {
  it("accepts repo[:tag] references", () => {
    expect(isCheckableImage("nginx")).toBe(true);
    expect(isCheckableImage("nginx:latest")).toBe(true);
    expect(isCheckableImage("ghcr.io/org/app:1.2.3")).toBe(true);
  });
  it("rejects <none>, bare ids, and digest-pinned refs", () => {
    expect(isCheckableImage("<none>")).toBe(false);
    expect(isCheckableImage("<none>:<none>")).toBe(false);
    expect(isCheckableImage("a1b2c3d4e5f6")).toBe(false);
    expect(isCheckableImage(`nginx@sha256:${"c".repeat(64)}`)).toBe(false);
    expect(isCheckableImage("")).toBe(false);
  });
});
