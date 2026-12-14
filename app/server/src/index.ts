/**
 * Application entrypoint: load env, build the Express app, attach the
 * /ws/system WebSocket sampler, and (in production) serve the built SPA.
 */
import "dotenv/config";

import http from "node:http";
import https from "node:https";
import path from "node:path";
import type { Duplex } from "node:stream";
import { existsSync, readFileSync } from "node:fs";
import express from "express";
import cookieParser from "cookie-parser";
import { WebSocketServer, type WebSocket } from "ws";

import { config } from "./config.js";
import { requireAuth, requireWriter } from "./auth/middleware.js";
import { verifySession } from "./auth/jwt.js";
import { isActive, onRevoke, pruneExpired } from "./services/sessions.js";
import { parseCookieHeader } from "./auth/cookies.js";
import { authRouter } from "./routes/auth.js";
import { systemRouter } from "./routes/system.js";
import { buildOpenApiDocument } from "./openapi/document.js";
import { storageRouter } from "./routes/storage.js";
import { sharesRouter } from "./routes/shares.js";
import { usersRouter, groupsRouter } from "./routes/users.js";
import { filesRouter } from "./routes/files.js";
import { webdavRouter } from "./routes/webdav.js";
import { proxmoxRouter } from "./routes/proxmox.js";
import { pveRouter } from "./routes/pve.js";
import { dockerRouter } from "./routes/docker.js";
import { appsRouter } from "./routes/apps.js";
import { downloadsRouter } from "./routes/downloads.js";
import { photosRouter } from "./routes/photos.js";
import { notesRouter } from "./routes/notes.js";
import { surveillanceRouter } from "./routes/surveillance.js";
import { prefsRouter } from "./routes/prefs.js";
import { notificationsRouter } from "./routes/notifications.js";
import { backupsRouter } from "./routes/backups.js";
import { guestBackupsRouter } from "./routes/guestbackups.js";
import { auditRouter, auditMutations } from "./routes/audit.js";
import { startNotificationEvaluator } from "./services/notifications.js";
import { startMetricsRecorder } from "./services/metrics.js";
import { startSmartHistoryRecorder } from "./services/smarthistory.js";
import { ensureMigrated as migrateSelfTestSchedules } from "./services/smarttest.js";
import { startUpsMonitor } from "./services/ups.js";
import { startCoolingController } from "./services/cooling.js";
import { shutdownHost } from "./services/hostpower.js";
import { consoleRouter } from "./routes/console.js";
import { SystemSampler } from "./services/system.js";
import {
  findCatalogScript,
  spawnConsolePty,
  spawnHostShell,
  SCRIPT_SLUG_REGEX,
  type ConsolePty,
} from "./services/proxmox.js";
import { bridgeToVnc, consumeProxy } from "./services/pveconsole.js";
import { errorHandler, notFoundHandler } from "./util/errors.js";
import { securityHeaders, verifyOrigin, isSameOrigin } from "./util/security.js";

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

const app = express();

// Trust a single reverse-proxy hop's X-Forwarded-* only when one is configured
// (TRUST_PROXY). The default install listens directly, where honouring the
// header would let any client forge req.ip (rate-limit keys, audit/session IPs).
app.set("trust proxy", config.trustProxy ? 1 : false);
app.disable("x-powered-by");

// A forwarded request while TRUST_PROXY is off means a reverse proxy sits in
// front: every client then shares the proxy's IP (and its per-IP login limit).
// Warn once so the operator can set TRUST_PROXY=true.
let warnedForwarded = config.trustProxy;
app.use((req, _res, next) => {
  if (!warnedForwarded && req.headers["x-forwarded-for"] !== undefined) {
    warnedForwarded = true;
    // eslint-disable-next-line no-console
    console.warn(
      "[proxsyno] X-Forwarded-For received but TRUST_PROXY is off: all clients appear as the proxy's IP. " +
        "Set TRUST_PROXY=true in /etc/proxsyno/proxsyno.env if proxsyno sits behind a reverse proxy.",
    );
  }
  next();
});

// Defensive response headers on every response (SPA, static assets, and API).
app.use(securityHeaders);

// WebDAV mount. Placed BEFORE the JSON/urlencoded parsers so PROPFIND/PUT bodies
// reach the handler untouched; it does its own Basic auth (no cookie/JSON needed).
app.use("/webdav", webdavRouter);

// Body parsers with conservative limits (file uploads bypass these via multer).
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "256kb" }));
app.use(cookieParser());

// --- Public routes (no auth) ---
const api = express.Router();
// CSRF backstop: reject cross-origin state-changing requests (covers /auth/login
// too). Complements the SameSite=Strict session cookie.
api.use(verifyOrigin);
api.get("/health", (_req, res) => {
  res.json({ status: "ok", version: config.version });
});
// Machine-readable API contract, generated from the route zod schemas. Public
// (describes shapes only, no secrets), like the OpenAPI convention.
api.get("/openapi.json", (_req, res) => {
  res.json(buildOpenApiDocument());
});
api.use("/auth", authRouter);

// --- Authenticated routes ---
// Everything mounted after this guard requires a valid session cookie.
api.use(requireAuth);
// Record mutating actions (after auth so the actor is known).
api.use(auditMutations);
// Reject writes from read-only "viewer" sessions (audited above first).
api.use(requireWriter);
api.use("/system", systemRouter);
api.use("/storage", storageRouter);
api.use("/shares", sharesRouter);
api.use("/users", usersRouter);
api.use("/groups", groupsRouter);
api.use("/files", filesRouter);
api.use("/proxmox", proxmoxRouter);
api.use("/pve", pveRouter);
api.use("/docker", dockerRouter);
api.use("/apps", appsRouter);
api.use("/downloads", downloadsRouter);
api.use("/photos", photosRouter);
api.use("/notes", notesRouter);
api.use("/surveillance", surveillanceRouter);
api.use("/prefs", prefsRouter);
api.use("/notifications", notificationsRouter);
api.use("/backups", backupsRouter);
api.use("/guest-backups", guestBackupsRouter);
api.use("/audit", auditRouter);
api.use("/console", consoleRouter);

// Unknown /api/* path → JSON 404 (before the SPA fallback).
api.use(notFoundHandler);

app.use("/api", api);

// ---------------------------------------------------------------------------
// Production: serve the built frontend with SPA fallback
// ---------------------------------------------------------------------------

if (config.isProd && existsSync(config.webDistDir)) {
  app.use(express.static(config.webDistDir, { index: false, maxAge: "1h" }));
  // SPA fallback: any non-/api GET returns index.html so client routing works.
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(config.webDistDir, "index.html"));
  });
}

// Terminal error handler (renders ApiError/zod/multer errors as JSON).
app.use(errorHandler);

// ---------------------------------------------------------------------------
// HTTP + WebSocket server
// ---------------------------------------------------------------------------

// HTTPS when TLS is enabled (cert/key read once at boot), else plain HTTP.
// WebSocket upgrades, listen, and shutdown all work identically on either.
const server: http.Server = config.tlsEnabled
  ? https.createServer(
      { cert: readFileSync(config.tlsCertPath), key: readFileSync(config.tlsKeyPath) },
      app,
    )
  : http.createServer(app);

// noServer mode lets us authenticate the cookie during the upgrade handshake
// before accepting the socket, mirroring the HTTP auth middleware.
const wss = new WebSocketServer({ noServer: true });
// Second endpoint: the interactive Proxmox community-script console PTY.
const consoleWss = new WebSocketServer({ noServer: true });
// Third endpoint: the per-guest VNC console (qemu/lxc) bridged to noVNC.
const pveConsoleWss = new WebSocketServer({ noServer: true });
// Fourth endpoint: a root login shell PTY on the host itself (node Shell).
const hostShellWss = new WebSocketServer({ noServer: true });

// --- WebSocket heartbeat ---------------------------------------------------
// Half-open TCP connections (client crash, NAT timeout) never fire 'close', so
// without a heartbeat the system sampler interval — and, worse, a root PTY —
// would leak forever. Ping every 30s; terminate any socket that missed the
// previous pong (terminate() fires 'close', which runs the existing cleanup).
const wsAlive = new WeakMap<WebSocket, boolean>();
function markAlive(ws: WebSocket): void {
  wsAlive.set(ws, true);
  ws.on("pong", () => wsAlive.set(ws, true));
}
function setupHeartbeat(server: WebSocketServer): void {
  const interval = setInterval(() => {
    server.clients.forEach((ws) => {
      if (wsAlive.get(ws) === false) {
        ws.terminate();
        return;
      }
      wsAlive.set(ws, false);
      try {
        ws.ping();
      } catch {
        /* socket closing */
      }
    });
  }, 30_000);
  server.on("close", () => clearInterval(interval));
}
setupHeartbeat(wss);
setupHeartbeat(consoleWss);
setupHeartbeat(pveConsoleWss);
setupHeartbeat(hostShellWss);

// Open sockets per session jti, so revoking a session (logout, DELETE session,
// password change, user delete) also closes its live streams/shells — the
// upgrade-time check alone would leave a root PTY running.
const socketsByJti = new Map<string, Set<WebSocket>>();
function trackSocket(jti: string, ws: WebSocket): void {
  let set = socketsByJti.get(jti);
  if (!set) socketsByJti.set(jti, (set = new Set()));
  set.add(ws);
  ws.on("close", () => {
    set.delete(ws);
    if (set.size === 0 && socketsByJti.get(jti) === set) socketsByJti.delete(jti);
  });
}
onRevoke((jti) => {
  const set = socketsByJti.get(jti);
  if (!set) return;
  socketsByJti.delete(jti);
  for (const ws of set) ws.terminate();
});
// Expiry fires no request, so sweep: pruning an expired session notifies the
// onRevoke hook above, which closes its sockets (e.g. a root shell opened just
// before the session's exp).
setInterval(pruneExpired, 30_000).unref();

server.on("upgrade", (req, socket, head) => {
  // Unauthenticated input: nothing here may throw out of the event handler (an
  // uncaught exception would kill the whole service).
  try {
    handleUpgrade(req, socket, head);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[proxsyno] ws upgrade error:", err);
    socket.destroy();
  }
});

function handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
  // Match on pathname only; ignore everything else (e.g. Vite HMR in dev).
  const pathname = (req.url ?? "").split("?")[0];
  const isSystem = pathname === "/ws/system";
  const isConsole = pathname === "/ws/proxmox/console";
  const isPveConsole = pathname === "/ws/pve/console";
  const isHostShell = pathname === "/ws/host/shell";
  if (!isSystem && !isConsole && !isPveConsole && !isHostShell) {
    socket.destroy();
    return;
  }

  // Reject cross-origin WebSocket handshakes (cross-site WS hijacking) before
  // we even look at the cookie.
  if (!isSameOrigin(req.headers.origin, req.headers.referer, req.headers.host)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  // Authenticate via the session cookie before completing the upgrade.
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies[config.cookieName];
  const verified = token ? verifySession(token) : null;
  if (!verified || !isActive(verified.jti)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }

  // Read-only viewers get the live-stats stream but never an interactive
  // console/shell — that would hand them a root terminal and defeat read-only.
  if (!isSystem && verified.role === "viewer") {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const target = isHostShell
    ? hostShellWss
    : isPveConsole
      ? pveConsoleWss
      : isConsole
        ? consoleWss
        : wss;
  target.handleUpgrade(req, socket, head, (ws) => {
    trackSocket(verified.jti, ws);
    target.emit("connection", ws, req);
  });
}

wss.on("connection", (ws: WebSocket) => {
  markAlive(ws);
  const sampler = new SystemSampler();
  let alive = true;

  const tick = async (): Promise<void> => {
    if (!alive || ws.readyState !== ws.OPEN) return;
    try {
      const sample = await sampler.sample();
      ws.send(JSON.stringify(sample));
    } catch (err) {
      // Don't kill the connection on a transient sampling error.
      // eslint-disable-next-line no-console
      console.error("[proxsyno] ws sample error:", err);
    }
  };

  // Prime once immediately (deltas will be zero), then every ~2s.
  void tick();
  const interval = setInterval(() => void tick(), 2000);

  ws.on("close", () => {
    alive = false;
    clearInterval(interval);
  });
  ws.on("error", () => {
    alive = false;
    clearInterval(interval);
  });
});

// ---------------------------------------------------------------------------
// Proxmox community-script console (PTY) — JSON wire protocol per the SPEC.
// ---------------------------------------------------------------------------

function sendJson(ws: WebSocket, msg: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function clampDim(n: unknown): number | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 1000 ? n : null;
}

// Bridge a PTY to a ws using the SPEC JSON protocol: pty output/exit → ws,
// ws input/resize → pty. Kills the PTY exactly once on close/error/exit.
function bridgePtyToWs(ws: WebSocket, pty: ConsolePty): void {
  let killed = false;
  const cleanup = (): void => {
    if (killed) return;
    killed = true;
    try {
      pty.kill();
    } catch {
      /* already gone */
    }
  };

  pty.onData((data) => sendJson(ws, { type: "output", data }));
  pty.onExit(({ exitCode }) => {
    sendJson(ws, { type: "exit", code: exitCode });
    ws.close();
  });

  ws.on("message", (raw) => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return; // ignore non-JSON frames
    }
    if (!msg || typeof msg !== "object") return;
    const m = msg as { type?: unknown; data?: unknown; cols?: unknown; rows?: unknown };
    if (m.type === "input" && typeof m.data === "string") {
      pty.write(m.data);
    } else if (m.type === "resize") {
      const cols = clampDim(m.cols);
      const rows = clampDim(m.rows);
      if (cols && rows) pty.resize(cols, rows);
    }
  });

  ws.on("close", cleanup);
  ws.on("error", cleanup);
}

consoleWss.on("connection", (ws: WebSocket, req: http.IncomingMessage) => {
  markAlive(ws);
  // Attach these synchronously: a client abort during the catalog check below
  // would otherwise raise an unhandled 'error' event (crashing the process),
  // and a close during it would leave the root PTY spawned with no reader.
  let closed = false;
  ws.on("close", () => {
    closed = true;
  });
  ws.on("error", () => {
    /* swallowed — 'close' follows and sets the flag */
  });
  void (async () => {
    const url = new URL(req.url ?? "", "http://localhost");
    const slug = url.searchParams.get("script") ?? "";

    // Validate against the strict slug regex AND the cached catalog. The matched
    // entry carries the kind (lxc/vm) that selects the ct/ vs vm/ script URL —
    // derived server-side here, never from a client-supplied value.
    const script = SCRIPT_SLUG_REGEX.test(slug) ? await findCatalogScript(slug) : undefined;
    if (!script) {
      sendJson(ws, { type: "error", message: "Unknown or invalid script" });
      ws.close();
      return;
    }
    if (closed) return; // client went away while we awaited the catalog

    let pty: ConsolePty;
    try {
      pty = spawnConsolePty(script.slug, script.kind, 80, 24);
    } catch (err) {
      sendJson(ws, {
        type: "error",
        message: `Failed to start terminal: ${err instanceof Error ? err.message : String(err)}`,
      });
      ws.close();
      return;
    }

    bridgePtyToWs(ws, pty);
  })().catch((err) => {
    sendJson(ws, {
      type: "error",
      message: `Console error: ${err instanceof Error ? err.message : String(err)}`,
    });
    ws.close();
  });
});

// Host shell (node Shell) — a root login shell PTY on the host.
hostShellWss.on("connection", (ws: WebSocket) => {
  markAlive(ws);
  let pty: ConsolePty;
  try {
    pty = spawnHostShell(80, 24);
  } catch (err) {
    sendJson(ws, {
      type: "error",
      message: `Failed to start host shell: ${err instanceof Error ? err.message : String(err)}`,
    });
    ws.close();
    return;
  }
  bridgePtyToWs(ws, pty);
});

// ---------------------------------------------------------------------------
// Proxmox guest VNC console — one-time token swap, then a raw binary RFB pipe.
// ---------------------------------------------------------------------------

pveConsoleWss.on("connection", (ws: WebSocket, req: http.IncomingMessage) => {
  markAlive(ws);
  // The proxy was minted by POST /api/console/vnc; swap the one-time token for it
  // and bridge raw RFB bytes. noVNC owns the socket from open, so we send nothing
  // ourselves — the first bytes it sees are the vncterm's RFB banner.
  const url = new URL(req.url ?? "", "http://localhost");
  const token = url.searchParams.get("token") ?? "";
  const proxy = consumeProxy(token);
  if (!proxy) {
    ws.close(1008, "invalid or expired console token");
    return;
  }
  bridgeToVnc(ws, proxy);
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// Periodic health evaluator feeding the notification center.
const stopNotifications = startNotificationEvaluator();

// Background metrics recorder feeding the Dashboard history graphs.
const stopMetrics = startMetricsRecorder();

// Background SMART recorder feeding the Storage temperature/reallocated graphs.
const stopSmartHistory = startSmartHistoryRecorder();

// Re-key legacy (sdX) self-test schedules at boot rather than on the first
// Storage visit, so an old /dev/sdX timer can't fire against a renamed disk.
// Failures are logged and retried on the next self-test request.
void migrateSelfTestSchedules();

// UPS auto-shutdown monitor: powers the host off per the persisted policy when a
// NUT UPS is on battery past a threshold (apcupsd self-enforces and is skipped).
const stopUpsMonitor = startUpsMonitor(shutdownHost);

// Fan controller: drives the configured PWM channels from their curves and hands
// them back to the board firmware on shutdown.
const stopCoolingController = startCoolingController();

const scheme = config.tlsEnabled ? "https" : "http";
server.listen(config.port, config.host, () => {
  // eslint-disable-next-line no-console
  console.log(
    `[proxsyno] server listening on ${scheme}://${config.host}:${config.port} ` +
      `(env=${config.nodeEnv}, tls=${config.tlsEnabled}, filesRoot=${config.filesRoot}, adminGroup=${config.adminGroup})`,
  );
});

// Optional plain-HTTP listener that 301-redirects to HTTPS, so old http:// links
// keep working after TLS is turned on. Only runs when TLS is enabled.
if (config.tlsEnabled && config.httpRedirectPort > 0) {
  http
    .createServer((req, res) => {
      const hostname = (req.headers.host ?? config.host).split(":")[0];
      const portSuffix = config.port === 443 ? "" : `:${config.port}`;
      res.writeHead(301, { Location: `https://${hostname}${portSuffix}${req.url ?? "/"}` });
      res.end();
    })
    .listen(config.httpRedirectPort, config.host);
}

// Graceful shutdown for systemd (SIGTERM) and Ctrl-C (SIGINT).
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    // eslint-disable-next-line no-console
    console.log(`[proxsyno] ${sig} received, shutting down`);
    stopNotifications();
    stopMetrics();
    stopSmartHistory();
    stopUpsMonitor();
    stopCoolingController();
    wss.clients.forEach((c) => c.close());
    consoleWss.clients.forEach((c) => c.close());
    pveConsoleWss.clients.forEach((c) => c.close());
    hostShellWss.clients.forEach((c) => c.close());
    server.close(() => process.exit(0));
    // Force-exit if connections linger.
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
