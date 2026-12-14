# proxsyno — build spec & API contract

This is the **single source of truth** every component is built against. Backend,
frontend, and packaging agents all conform to this file. If something here is
ambiguous, prefer the simplest secure option and leave a `// TODO(spec):` note.

> **Machine-readable contract:** `GET /api/openapi.json` serves an OpenAPI 3 spec
> generated from the route **zod** schemas (`app/server/src/openapi/`), so request
> shapes can't drift from what the routes validate. It covers the **whole API**
> (~121 paths across every router). One file per router group under
> `openapi/paths/`; when you add or change an endpoint, add/update a
> `registry.registerPath({…})` block there (reuse the route's exported zod schema
> for the request body). This prose file stays the human-facing reference.

## Goal

A self-hosted, Synology-DSM-style web app that manages a Linux/Proxmox host's
NAS functions: dashboard, storage/SMART, SMB + NFS shares, users & permissions,
and a file browser. Runs **directly on the host** alongside Proxmox. MVP first,
but real and runnable.

## Tech stack (decided)

- **Backend:** Node.js (>=20) + Express + **TypeScript**. ESM.
- **Frontend:** React + Vite + TypeScript + Tailwind CSS. Routing via
  `react-router`. Data fetching via `@tanstack/react-query`. Icons: `lucide-react`.
- **Auth:** PAM login (`authenticate-pam`) → JWT in an **httpOnly, SameSite=Strict**
  cookie. Only users in the `sudo` group (configurable) may log in.
- **Live stats:** WebSocket (`ws`) at `/ws/system`.
- **Process model:** backend runs as a **systemd service as root** (it must call
  `useradd`, `smbpasswd`, edit `/etc/samba/smb.conf`, read SMART). All routes
  except `/api/auth/login` and `/api/health` require a valid session.

## Monorepo layout

```
app/
├── server/                 # Express + TS backend
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example        # PROXSYNO_JWT_SECRET, PORT=8800, ADMIN_GROUP=sudo, ...
│   └── src/
│       ├── index.ts        # boot express + ws, mount routers
│       ├── config.ts       # env parsing
│       ├── auth/
│       │   ├── pam.ts      # authenticate-pam wrapper
│       │   ├── jwt.ts      # sign/verify
│       │   └── middleware.ts
│       ├── routes/         # one router per domain (see API below)
│       │   ├── auth.ts  system.ts  storage.ts  shares.ts  users.ts  files.ts
│       ├── services/       # the actual system integration (shell-outs)
│       │   ├── system.ts   # os/cpu/mem/uptime, /proc, websocket sampler
│       │   ├── storage.ts  # lsblk -J, /proc/mdstat, zpool, smartctl
│       │   ├── samba.ts    # parse/render smb.conf + /etc/exports
│       │   ├── identities.ts # useradd/usermod/smbpasswd, list users/groups
│       │   └── fsbrowse.ts # safe path-jailed file ops
│       └── util/
│           ├── exec.ts     # promisified execFile (NO shell string interpolation)
│           └── errors.ts   # ApiError -> JSON
└── web/                    # React frontend
    ├── package.json  vite.config.ts  tailwind.config.js  index.html
    └── src/
        ├── main.tsx  App.tsx  router.tsx
        ├── api/client.ts    # typed fetch wrapper, 401 -> /login
        ├── lib/types.ts     # shared response types (mirror this spec)
        ├── components/       # Sidebar, TopBar, StatCard, DataTable, Modal, ...
        └── pages/
            ├── Login.tsx  Dashboard.tsx  Storage.tsx
            ├── Shares.tsx  Users.tsx  Files.tsx
```

In production the backend serves the built frontend from `app/web/dist` at `/`,
and the API under `/api`. In dev, Vite proxies `/api` and `/ws` to `:8800`.

## Security rules (non-negotiable)

1. **Never** build shell command strings from user input. Use `execFile`/`spawn`
   with an args array (`util/exec.ts`). No `exec()` of interpolated strings.
2. File browser is **jailed** to a configured root (default `/mnt`); resolve and
   verify `realpath` stays inside the jail; reject `..` traversal and symlink escapes.
3. All mutating routes require auth middleware. JWT secret from env, never hardcoded.
4. Validate every request body with `zod`; reject unknown/oversized input.
5. Usernames/share names: enforce `^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$`.

## API contract

Base path `/api`. All responses JSON. Errors: `{ "error": { "code": string, "message": string } }`
with appropriate HTTP status. Auth via cookie `proxsyno_session`.

### Auth
- `POST /api/auth/login` `{username, password}` → `200 {user:{name,groups,role,isAdmin}}` + sets cookie. `401` on bad creds (generic message — never reveals whether the user exists), `403` if authenticated but not permitted to sign in, `429` when rate-limited.

**Roles.** `role` is `"admin"` or `"viewer"` (`isAdmin` mirrors `role === "admin"`). Admins = root (uid 0, when `ALLOW_ROOT_LOGIN`) or members of `ADMIN_GROUP` (default `sudo`). **Viewers** = members of the optional `VIEWER_GROUP` (default empty = feature off) who are not admins; they may sign in but have **read-only** access. Enforcement is central and method-based: the `requireWriter` guard (mounted right after `requireAuth`) rejects any non-`GET`/`HEAD`/`OPTIONS` request from a viewer with `403 {code:"read_only"}`, and the WebSocket upgrade handler refuses viewers the interactive console/shell sockets (`/ws/proxmox/console`, `/ws/pve/console`, `/ws/host/shell`) while still allowing the read-only `/ws/system` stats stream. Auth self-service on the `/auth` router (logout, own 2FA) stays available to viewers. The role rides in the session JWT.
- `POST /api/auth/logout` → `204`, clears cookie **and revokes the current session** in the server-side registry.
- `GET  /api/auth/me` → `200 {user}` or `401`.
- `GET  /api/auth/sessions` → `{sessions:[{jti, user, ip, userAgent, iat, exp, current}]}` — active sessions, newest first (viewers see only their own). The session cookie carries a `jti` recorded in a server-side registry; `requireAuth` fails closed if the jti is absent (revoked/expired), so a valid signature alone is not enough.
- `DELETE /api/auth/sessions/:jti` → `204` (revokes) or `404` (viewers may revoke only their own sessions). Revoking a session also closes its open WebSockets. Changing a user's password or groups (`PUT /api/users/:name`) or deleting the user revokes that user's sessions; deleting a user also drops their 2FA enrollment.

### Two-factor (TOTP)
- `POST /api/auth/login` may now return `{twoFactorRequired:true, pendingToken}` instead of a session when the account has 2FA enabled (password + admin already verified). No cookie is set yet.
- `POST /api/auth/login/totp` `{pendingToken, code}` → verifies a current TOTP **or** an unused recovery code, then issues the session cookie (`{user}`). Rate-limited per (ip, user); the `pendingToken` is a short-lived, single-purpose JWT (distinct issuer, never accepted as a session).
- `GET  /api/auth/2fa` → `{enabled}` (current user).
- `POST /api/auth/2fa/setup` → `{secret, otpauthUrl, qrDataUrl}` — mints an unconfirmed secret + enrollment QR (409 if already enabled).
- `POST /api/auth/2fa/enable` `{code}` → confirms the secret and returns `{recoveryCodes}` (10, shown once, stored SHA-256-hashed).
- `POST /api/auth/2fa/disable` `{code}` → `204`; requires a valid TOTP or recovery code. State: `/etc/proxsyno/twofactor.json` (server-only writer; a host root shell can delete a user's entry to recover a lockout).

### Audit
- `GET /api/audit?limit=200` → `{entries:[{ts, user, ip, method, path, status}]}` — newest-first append-only log of every mutating (non-GET) authenticated request. Bodies are never logged (they can carry secrets); only method, path (query stripped) and status.

**Hardening (all enforced server-side):**
- **JWT**: HS256 pinned (no `none`/alg-downgrade), issuer checked, payload shape validated. Secret from env, **≥32 chars required in production**.
- **Cookie**: httpOnly + SameSite=Strict + Path=/; `Secure` when `COOKIE_SECURE=true`, and then named with the **`__Host-`** prefix (host-pinned).
- **Brute-force guard**: login locks out for 15 min after 5 failures from one client IP, or 50 failures against one username across all IPs (so a single client cannot lock an admin out) → `429` + `Retry-After`. The TOTP step (`/login/totp`) additionally locks a username after 5 failed codes across all IPs. In-memory; a valid login resets the counters. The client IP is the socket peer unless `TRUST_PROXY` is on (default: only when `COOKIE_SECURE=true` without built-in TLS, i.e. behind a reverse proxy), which trusts one proxy hop's `X-Forwarded-For`. A reverse proxy in front of the built-in HTTPS needs `TRUST_PROXY=true` set explicitly; the server logs a one-time warning on the first `X-Forwarded-For` seen while it is off.
- **CSRF**: SameSite=Strict cookie + an Origin/Referer check that rejects cross-origin state-changing requests (`POST/PUT/PATCH/DELETE`) and cross-origin WebSocket upgrades. Absent Origin (non-browser clients) is allowed.
- **Security headers** on every response: `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` (clickjacking), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` (camera/mic/geo off), and HSTS once `COOKIE_SECURE` is on.
- **Username** validated to a Unix-name charset (blocks option-injection into `id`/`getent`).
- Known trade-off: JWTs are stateless, so logout clears the cookie but a *stolen* token stays valid until expiry (default 12h). httpOnly + SameSite=Strict prevent theft; lower `SESSION_TTL_SEC` to shrink the window. **Enable TLS** for the full guarantee (Secure cookie + `__Host-` + HSTS): either `TLS_ENABLED=true` with a cert/key (`install-app.sh --tls` generates a self-signed pair and listens HTTPS on `PORT`; `HTTP_REDIRECT_PORT` optionally 301s old http:// links), or terminate TLS at a reverse proxy and set `COOKIE_SECURE=true`. `COOKIE_SECURE` auto-enables when `TLS_ENABLED` is on.

### System / health
- `GET /api/health` → `{status:"ok",version}` (no auth).
- `GET /api/system` → `{hostname, ip, os, kernel, uptimeSec, cpu:{model,cores,loadAvg:[1,5,15]}, mem:{totalKb,usedKb,freeKb}, isProxmox:boolean, pveVersion?:string, filesRoot:string}`. `filesRoot` is the file-browser jail root (`FILES_ROOT`, default `/mnt`). `ip` is the first non-internal IPv4 (`os.networkInterfaces()`), `""` if none.
- `WS  /ws/system` → pushes `{tsMs, cpuPct, cpuTempC?, mem:{usedKb,totalKb}, net:[{iface,rxBps,txBps}], load:[..]}` ~every 2s. `cpuTempC` (°C, from sysfs hwmon/thermal) is omitted when the host exposes no CPU sensor. The sensor is chosen by scoring labels, best first: package (`Package id`, `Tdie`) → `Tctl` (Tdie + a vendor offset) → `Tccd<n>` (**one** core-complex die, which runs hotter than the package, so it is not the headline number) → `Core <n>` → a Super-I/O CPU header (`CPUTIN`, the best available on older AMD boards whose bare `k10temp` reports a non-physical offset) → an unlabelled reading from a known CPU chip → the `x86_pkg_temp`/`cpu_thermal` zone. Resolved once and reused, but `POST /api/system/cooling/detect` clears it, since a driver it loads can expose a better sensor than the one picked at startup.
- `GET /api/system/metrics?range=1h|24h|7d` → `{range, intervalSec, points:[{t, cpu, memPct, rxBps, txBps}]}` — persisted CPU/mem/net ring recorded server-side every `metricsIntervalSec` (60s), retained 7d, downsampled to ≤400 points per query. Survives reloads; feeds the Dashboard history graphs.
- `GET /api/system/version?check=bool` → `{version, commit:string|null, branch:string|null, dirty:boolean, checked:boolean, behind:number|null, updateAvailable:boolean, changelog:string[]}` — the deployed git checkout's short SHA/branch and, when `check=true`, a `git fetch`+compare against upstream (`behind` = commits behind, `updateAvailable` = behind>0, `changelog` = pending upstream commit subjects newest-first, capped at 50; empty unless an update is available). Degrades to nulls off a non-git deploy.
- `POST /api/system/self-update` → `202 {started:true}`. Kicks off `git pull --ff-only` → `make install && make build` → `systemctl restart <service>` against `REPO_DIR` (default `/opt/proxsyno`). The updater runs as a **detached transient systemd unit** (`systemd-run --unit proxsyno-self-update`, deploy/self-update.sh) so the final self-restart can't kill it, streaming to `SELF_UPDATE_LOG` (default `/etc/proxsyno/self-update.log`). `409` if an update is already running.
- `GET /api/system/self-update/status` → `{running:boolean, log:string}` — `running` reflects the transient unit's liveness (survives the restart); `log` is the tail (≤64 KiB) of the update log. Poll this for progress; when the request starts failing the service is restarting — poll `/api/health` until it returns, then reload.
- `POST /api/system/apt-upgrade` → `202 {started:true}`. Runs `apt-get update && apt-get -y -o Dpkg::Options::=--force-confold dist-upgrade` (+ `autoremove`) on the **host** proxsyno runs on, as a detached transient systemd unit (`deploy/apt-upgrade.sh`, `DEBIAN_FRONTEND=noninteractive`, `NEEDRESTART_MODE=a`). `409` if one is already running. Surfaced in the Node app's Updates tab as an **Install updates** button.
- `GET /api/system/apt-upgrade/status` → `{running:boolean, log:string}` — the running flag (from the transient unit) + the tail (≤64 KiB) of the upgrade log. The Updates tab polls it while running and refreshes the available-updates list when it finishes.
- `GET /api/system/services/watchdog` → `{units:[...]}` — base unit names with a proxsyno "restart on failure" drop-in.
- `PUT /api/system/services/:unit/watchdog` `{enabled, restartSec?}` → `{unit, enabled}`. Writes/removes `<unit>.service.d/proxsyno-restart.conf` (`Restart=on-failure`) and runs `systemctl daemon-reload`. Unit name is charset-validated (no path escape).
- `POST /api/system/power/reboot` → `202 {scheduled:true}`. Reboots the host via a transient systemd timer (`systemd-run --on-active=3 systemctl reboot`) so the response flushes first. Writers only (viewers 403).
- `POST /api/system/power/shutdown` → `202 {scheduled:true}`. Same, powering the host off (`systemctl poweroff`). Surfaced as **Restart** / **Shut down** in the taskbar (desktop) and home-footer (mobile) session menu.
- `GET /api/system/ups` → `{available:boolean, provider?:"nut"|"apcupsd", name?, model?, batteryPct?, loadPct?, runtimeSec?, status?, online?, onBattery?, lowBattery?}` — live UPS status. Tries **NUT** (`upsc <ups>`: `battery.charge`/`ups.load`/`battery.runtime`, `ups.status` → OL/OB/LB) first, then **apcupsd** (`apcaccess status`: `BCHARGE`/`LOADPCT`/`TIMELEFT`-min→sec, `STATUS` → ONLINE/ONBATT/LOWBATT); `provider` records which answered. NUT name is `NUT_UPS` or first of `upsc -l`; apcupsd name is `UPSNAME`. Degrades to `{available:false}` when neither is present.
- `GET /api/system/ups/policy` → `{enabled, onBatterySeconds, minBatteryPct}` — proxsyno's persisted policy (default `{false, 300, 20}`), used with NUT or no UPS. **Enforced** for NUT: a background monitor (`UPS_MONITOR_INTERVAL_SEC`, default 20s) samples `GET`-equivalent status and, when `enabled` and the provider is NUT and on battery, powers the host off once it has been on battery ≥ `onBatterySeconds` (0 = off), the charge ≤ `minBatteryPct` (0 = off), **or** the UPS signals low battery (LB). Fires at most once per on-battery episode (resets when mains returns). apcupsd is skipped here — it self-enforces (see below).
- `PUT /api/system/ups/policy` `{enabled:boolean, onBatterySeconds:0-86400, minBatteryPct:0-100}` → writes `/etc/proxsyno/ups.json` and returns it.
- `GET /api/system/ups/apcupsd` → `{upsName, connectionType:"usb"|"net"|"snmp", cable, device, netServer, nisIp, nisPort, timeoutSeconds, batteryLevelPct, minutes}` — apcupsd's connection + shutdown config parsed from `apcupsd.conf` (`UPSNAME`/`UPSTYPE`/`UPSCABLE`/`DEVICE`/`NETSERVER`/`NISIP`/`NISPORT` and the `TIMEOUT`/`BATTERYLEVEL`/`MINUTES` thresholds; compiled-in defaults `usb`/`usb`/empty/`on`/`0.0.0.0`/`3551` and `0/5/3` when absent/commented). `404` when apcupsd isn't installed — the UI shows this editor whenever the config file exists (even before apcupsd is talking to a UPS, so a fresh USB/network connection can be set up). The thresholds are **enforced** by apcupsd itself.
- `PUT /api/system/ups/apcupsd` `{upsName, connectionType, cable, device, netServer, nisIp, nisPort, timeoutSeconds:0-86400, batteryLevelPct:0-100, minutes:0-1440}` → rewrites those directives in `apcupsd.conf` (in place, preserving the rest; atomic tmp+rename, mode preserved) and `systemctl restart apcupsd` so they take effect. String fields are charset-restricted (no shell/config injection): `upsName` `^[A-Za-z0-9_.-]{0,32}$`, `cable` `^[A-Za-z0-9-]{1,32}$`, `device` `^[A-Za-z0-9_.:/-]{0,128}$` (`host:3551` for net, `host:161:vendor:community` for snmp; required for net/snmp → `400` otherwise), `nisIp` `^[A-Za-z0-9.-]{1,64}$`, `nisPort` 1-65535. Writers only.
- `GET /api/system/cooling` → `{available:boolean, chips:[{id, name, temps:[{id, label, tempC, critC?}], fans:[{id, label, rpm}], pwms:[{id, label, percent:0-100, mode:"manual"|"firmware"|"full", rpm?}]}]}` — host temperatures, fan RPMs and PWM channels read straight from `/sys/class/hwmon` (no lm-sensors dependency). The one exception is **NVIDIA's proprietary driver**, which publishes no hwmon node: cards on it are read with `nvidia-smi --query-gpu=index,name,temperature.gpu --format=csv,noheader,nounits` (args array, no shell; absent binary → skipped; cached 4s so the 5s controller tick doesn't respawn it) and joined in as a synthetic chip `nvidia` with `<gpu name>` labels and **temperatures only** — no fans, no `critC` (`temperature.gpu.tlimit` is a margin-to-throttle on current drivers, not a threshold), and no control, since that needs `nvidia-settings` against an X server. GPU temperatures are usable as curve sources. Cards on the open **nouveau** driver appear through hwmon as usual. Chip ids come from the hwmon `name` file (duplicates suffixed `-2`, `-3`, …) so a sensor is addressed as `<chip>/temp<n>` and a fan channel as `<chip>/pwm<n>`, stable across hwmon renumbering on reboot. Temperatures outside 0-150 °C are dropped as disabled/unwired headers; `critC` is the chip's `temp<n>_crit` (else `_max`) when it looks sane (≥40 °C). Two flags say how much to trust a reading, and they are deliberately different: `curveSource` is a property of the **driver**, `reliable` of the **current value**. `curveSource` is false for an **unlabelled `k10temp`** sensor — pre-Zen AMD reports Tctl, a control value the kernel documents as non-physical, which drifts below ambient (Zen labels its sensors `Tctl`/`Tdie`/`Tccd*`). `reliable` is false for that too, plus **any reading below 15 °C**: a driver that reads its chip's thermal register badly sits near a floor (a Trinity `radeon` iGPU reads 9-16 °C while the package is at 50 °C), and nothing powered is that cold. Unreliable sensors are still listed — the UI greys the value and tags it — because the check tracks the live reading and a sensor hovering at the threshold would otherwise flap. Only `curveSource` gates control: `listCoolingIds` omits the others, so `PUT /api/system/cooling/config` answers `400 Unusable temperature sensor` for one. A source that isn't reporting temperature at all would hold the fans down while the hardware heats up, and the `critC` fail-safe would never fire either. `mode` reflects `pwm<n>_enable`: `1`→`manual` (something took the channel over), `0`→`full`, anything else / no enable file → `firmware`. `controlled` is true only when **this process** is the one driving the channel — a BIOS or another tool can leave a channel in `manual` (some boards ship that way on unused headers), so the UI must badge `controlled` rather than `mode:"manual"` as "software controlled". `percent` is computed against the chip's **own full scale**: hwmon's convention is `0-255`, but a driver exposing `pwm<n>_max` is taken at its word (nouveau runs a `0-100` scale and answers `EINVAL` above it). A channel whose `pwm<n>_enable` reads **negative** is the driver saying it has no fan control for it — nouveau reports `-1` on a card it can't drive and then refuses *every* write, so those channels are dropped from the listing instead of being offered as controls. `{available:false}` when the host exposes no hwmon chips.
- `POST /api/system/cooling/detect` → `{status:"already"|"detected"|"none", module:string|null, chip:string|null, persisted:boolean, tried:string[]}` — finds the board's fan-control driver. Nothing on the ISA/LPC path advertises itself, so `modprobe` **is** the probe: each candidate is loaded in turn and kept only if a chip with PWM channels appears, otherwise every module that probe added (dependencies included — `nct6775` pulls `nct6775_core`) is removed again, leaving the kernel as found. A module already loaded before the call is never touched, and `already` short-circuits the whole thing when the host is driving fans. The candidate list is a **fixed constant** in `services/hwmondetect.ts` (`nct6775`, `it87`, `nct6683`, `w83627ehf`, `w83627hf`, `f71882fg`, `smsc47m1`) — a module name never comes from the request, and `modprobe` runs through the args-array exec wrapper. A hit is persisted to `/etc/modules-load.d/proxsyno-cooling.conf` so it survives a reboot; `persisted:false` means the write failed but the driver is loaded now. Writers only.
- `GET /api/system/cooling/config` → `{controls:[{pwmId, mode:"auto"|"manual"|"curve", percent:0-100, sensorId, points:[{tempC, percent}]}]}` — the persisted fan config (`COOLING_CONFIG`, default `/etc/proxsyno/cooling.json`; `{controls:[]}` when absent). **Enforced** by a background controller (`COOLING_INTERVAL_SEC`, default 5s): each tick it reads the configured sensor, interpolates the curve (flat below the first point and above the last, linear between) and writes the duty to `pwm<n>`, scaled to that chip's full scale (see above). Taking a channel over writes `1` to `pwm<n>_enable`, remembering the firmware's previous value. A duty write that the driver refuses (a channel the firmware still owns answers `EBUSY` or `EINVAL`) is retried once after re-asserting manual mode; if it still fails, that channel is logged and skipped — one uncontrollable channel never aborts the pass or the request that triggered it, and the channel's live `mode` stays `firmware` so the UI shows the takeover didn't happen. Fail-safes: a sensor at or above its `critC` forces 100% whatever the curve says; a curve whose sensor has disappeared, a switch back to `auto`, and service shutdown all hand the channel back to the board firmware (the shutdown restore is a synchronous write, so it lands before exit).
- `PUT /api/system/cooling/config` `{controls:[...]}` (≤16 controls, ≤8 points each) → validates and writes the file (atomic tmp+rename, mode 0600), applies immediately rather than waiting for the next tick, and returns it. `pwmId`/`sensorId` match `^[a-z0-9_-]{1,32}/(pwm|temp)\d{1,3}$` **and** are checked against a fresh hwmon scan, so a client string can never reach the filesystem as a path — `400` on an unknown channel/sensor. `curve` mode additionally requires a known `sensorId` and ≥2 points. A channel **absent** from `controls` (or present with `mode:"auto"`) is handed back to the board firmware on that same apply — so the UI persists only the non-`auto` channels.
- `GET /api/system/config-export` → streams a gzip tar (`Content-Type: application/gzip`, `Content-Disposition: attachment; filename="proxsyno-config-<date>.tar.gz"`) for disaster recovery. Contents are derived from config.ts: the whole config dir (`PROXSYNO_CONFIG_DIR`, default `/etc/proxsyno` — JSON state, secrets env, TLS certs) plus the two managed system files `SMB_CONF` (`/etc/samba/smb.conf`) and `NFS_EXPORTS` (`/etc/exports`). Built with `tar -czf - -C / etc/proxsyno etc/samba/smb.conf etc/exports …` (args array, no shell); a `proxsyno-backup-manifest.json` listing the includes is appended at the archive root. Missing sources are skipped. **The archive contains secrets** — handle it accordingly.
- `POST /api/system/config-import?confirm=true` (multipart, field `file` = a `.tar.gz`) → `{restored:string[], restartRequired:true}`. **Destructive**: overwrites the current config in place. Requires `confirm=true`. Guards before touching disk: gzip magic-byte check; every member validated by the pure `isSafeTarEntry` helper (relative path only — rejects absolute / `..` / entries outside the allowed prefixes `etc/proxsyno`, `etc/samba/smb.conf`, `etc/exports`); archives containing any non-regular member (symlink/hardlink/device) are refused. Extraction goes to a throwaway temp dir on the config dir's filesystem, then validated paths are atomically moved into place (dir swap / file temp+rename). **Never auto-restarts** — a `systemctl restart proxsyno` is required to apply. `400` on any malformed/unsafe archive.

### Storage (read-only in MVP)
- `GET /api/storage/disks` → `[{name, sizeBytes, model?, type:"disk"|"part"|"raid"|"lvm"|"crypt", fstype?, mountpoint?, children?:[...]}]` (from `lsblk -J -b -O`).
- `GET /api/storage/raid` → `[{device, level, state, sizeBytes, active, total, syncPct?, spares:string[], members:[{device?, slot, state, faulty}], usedDevSizeBytes?}]` (parse `/proc/mdstat` + `mdadm --detail`; `spares` are bare device names of hot spares; `members` is the full detail member table; `usedDevSizeBytes` is one component's size = the minimum replacement size).
- `POST /api/storage/raid/:array/spare` body `{device}` → adds a hot spare (`mdadm --add /dev/<md> /dev/<device>`). Returns the updated array (same shape as `/raid` entries). `:array` validated `^md\d+$` and against real arrays; `device` validated `^[a-zA-Z0-9]([a-zA-Z0-9_-]*[a-zA-Z0-9])?$`.
- `DELETE /api/storage/raid/:array/spare/:device` → releases a spare (`mdadm --remove /dev/<md> /dev/<device>`). Same validation. → 204.
- **Disk replacement wizard** (guided fail → remove → add; each step re-reads live state and refuses anything below redundancy):
  - `POST /api/storage/raid/:array/fail` body `{device}` → `mdadm --fail`. Rejected unless the level is redundant (raid1/4/5/6/10), the array is currently optimal + idle, and `device` is an active member. Returns the updated array.
  - `POST /api/storage/raid/:array/remove` body `{device}` → `mdadm --remove` a faulty/detached member (must be failed first). Returns the updated array.
  - `POST /api/storage/raid/:array/replace` body `{device, confirm:true}` → `mdadm --add` a replacement (starts the rebuild). The disk is overwritten, so it's refused unless it is not mounted, not backing LVM/ZFS/swap, not a member of any array, and ≥ `usedDevSizeBytes`; `confirm` must be literal `true`. Returns the updated array.
- `GET /api/storage/zfs` → `[{pool, sizeBytes, allocBytes, freeBytes, health, capPct, scrub?, vdevs?, errors?}]` (`zpool list -Hp`, enriched per pool with `zpool status <pool>`); empty if no zfs. `scrub` = `{state:"none"|"scrubbing"|"resilvering"|"finished"|"canceled", progressPct?, completedMs?, errors?}` parsed from the `scan:` line; `vdevs` = the config tree `[{name, state, read, write, cksum, depth}]` (depth 0 = pool root); `errors` = the pool-level `errors:` summary. Read-only.
- `GET /api/storage/btrfs` → `[{uuid, label?, sizeBytes, usedBytes, mountpoint?, devices:[{devid, sizeBytes, usedBytes, path}], scrub?}]` (`btrfs filesystem show --raw`, `sizeBytes` = sum of member device sizes; each fs enriched with its mountpoint from `/proc/mounts` and `btrfs scrub status <mnt>`). `scrub` = `{state, startedMs?, errorSummary?, hasErrors}`. Read-only; empty if btrfs absent.
- `GET /api/storage/smart/:disk` → `{device, healthy:boolean|null, temperatureC?, powerOnHours?, reallocatedSectors?, raw?:string}` (`smartctl -H -A`); `healthy:null` = not assessable (no overall-health / SCSI "SMART Health Status" line, or smartctl missing) — shown as unknown, never alerted.
- `GET /api/storage/smart/history?range=7d|30d` → `{range, intervalSec, disks:[{disk, id?, present, points:[{t, tempC?, realloc?}]}]}` — per-disk temperature / reallocated-sector ring, sampled server-side every `smartHistoryIntervalSec` (1800s), retained 30d, downsampled to ≤300 points (temp averaged, realloc = last per bucket). Rings are keyed by the disk's stable `/dev/disk/by-id` name (`id`: `wwn-…`, else `ata-`/`nvme-` model_serial; kernel name for disks without one); `disk` is the current kernel name (last-seen when `present:false` — absent disks keep their history until it ages out). The state file `/etc/proxsyno/smart-history.json` is `{version:2, disks, names}`; a legacy sdX-keyed file is migrated once at load onto the stable id of the disk currently at that name. Registered before `/smart/:disk`.
- `GET  /api/storage/scrub` → `[{array, syncAction, progressPct?, mismatchCnt, schedule:{frequency:"disabled"|"weekly"|"monthly", weekday, day, hour, minute}, lastRunMs?, nextRunMs?, distroChecks:{timers:string[], cron:boolean}}]` — per md array: live scrub state from `/sys/block/<md>/md/{sync_action,sync_completed,mismatch_cnt}`, plus the managed schedule and systemd timer's last/next run. `distroChecks` (host-wide, same on every entry) reports Debian mdadm's own checks: `timers` = which of `mdcheck_start.timer`/`mdcheck_continue.timer` are enabled or active (`systemctl show`), `cron` = `/etc/cron.d/mdadm` has an uncommented `checkarray` line. The UI warns when these run alongside an enabled proxsyno schedule.
- `POST /api/storage/scrub/distro-checks/disable` body `{}` → `systemctl disable --now` the detected `mdcheck_start.timer`/`mdcheck_continue.timer` (fixed names only; `/etc/cron.d/mdadm` is never edited, only reported). Returns the new `{timers, cron}`.
- `PUT  /api/storage/scrub/:array` body `{frequency, weekday:0-6, day:1-28, hour:0-23, minute:0-59}` → writes the schedule to `/etc/proxsyno/scrub.json` and installs/removes a per-array systemd timer (`proxsyno-scrub@<md>.timer`) running `checkarray`. Returns the updated status. `:array` validated `^md\d+$` and against real arrays.
- `POST /api/storage/scrub/:array/start` → begins a scrub now (writes `check` to the array's `sync_action`). 409 if the array is already syncing. → 204.
- `POST /api/storage/scrub/:array/cancel` → aborts a running scrub (writes `idle`). → 204.
- `GET  /api/storage/selftest` → `[{disk, id?, running?:{remainingPct}, lastResult?:{num,description,status,passed,lifetimeHours?}, history:[...], schedule:{frequency:"disabled"|"weekly"|"monthly", type:"short"|"long", weekday, day, hour, minute}, lastRunMs?, nextRunMs?}]` — per physical disk: SMART self-test log + execution status via `smartctl -c -l selftest`, the managed schedule, and the systemd timer's last/next run. `disk` = current kernel name; `id` = the stable `/dev/disk/by-id` name the schedule is stored under (absent for disks without one).
- `PUT  /api/storage/selftest/:disk` body `{frequency, type:"short"|"long", weekday:0-6, day:1-28, hour:0-23, minute:0-59}` → writes the schedule to `/etc/proxsyno/selftests.json` and installs/removes a per-disk systemd timer (`proxsyno-selftest-<id>.timer`) running `smartctl -t <type> /dev/disk/by-id/<id>`, both keyed by the disk's stable by-id name (validated `^(wwn|ata|nvme|scsi|usb)-[A-Za-z0-9._:-]{1,180}$`, used verbatim in the unit name; kernel name for disks without one). Returns the updated status. `:disk` is the kernel name, validated and checked against real block devices. Legacy sdX-keyed schedules are migrated once per process (re-keyed to the disk now at that name, old units replaced; entries of absent disks dropped, logged).
- `POST /api/storage/selftest/:disk/start` body `{type:"short"|"long"}` → begins a self-test now (`smartctl -t`). 409 if one is already running. → 204.
- `POST /api/storage/selftest/:disk/cancel` → aborts a running self-test (`smartctl -X`). → 204.

### Notifications
- `GET  /api/notifications` → `{items:[{id, ts, severity:"info"|"warning"|"critical", source, title, message}], unreadCount}` — newest-first event log (ring, last 200) from the health evaluator.
- `POST /api/notifications/read` → `204`, marks all as read (advances the read marker).
- `GET  /api/notifications/settings` → `{minSeverity:"info"|"warning"|"critical", thresholds:{diskPct, tempC}, sinks:{ntfy:{enabled,url,topic}, webhook:{enabled,url}, telegram:{enabled,botToken,chatId}}}`.
- `PUT  /api/notifications/settings` (same shape) → saves to `/etc/proxsyno/notifications.json`.
- `POST /api/notifications/test` → `{results:[{sink, ok, error?}]}`, sends a test to every enabled sink.
- `GET  /api/notifications/report` → `{enabled, frequency:"weekly"|"monthly", weekday:0-6, day:1-28, hour:0-23, minute:0-59, recipient?}` — the scheduled health-report config (`/etc/proxsyno/report.json`).
- `PUT  /api/notifications/report` (same shape) → saves the config and, when `enabled`, installs `proxsyno-report.{service,timer}` (a oneshot running `report-run.js` on `OnCalendar`); when disabled, removes them. Mirrors the backup-job timer install.
- `POST /api/notifications/report/test` → `{results:[{sink, ok, error?}]}`, composes and dispatches a report immediately.

The scheduled report re-gathers the same RAID / SMART / disk-usage / backup health that feeds the evaluator, renders a plain-text + HTML summary (`renderReport`), and dispatches it through the **same** configured sinks as alerts (there is no separate SMTP transport; `recipient` is an informational label). The timer invokes `report-run.js`, the same `sendReport` code path as the test endpoint.

A server-side evaluator runs every `NOTIFY_INTERVAL_SEC` (default 300s) and edge-triggers alerts on: RAID degraded, scrub mismatches, SMART self-test failure / health-not-PASSED / over-temperature, filesystem or ZFS pool usage over threshold, ZFS pool not ONLINE, backup job whose last run failed, host system packages pending upgrade. Each condition fires ONCE when it appears and logs a resolution when it clears; events at/above `minSeverity` are dispatched to the configured sinks (ntfy / webhook / Telegram, all HTTP POST). SSRF note: sink URLs are admin-configured by design.

**Host package updates** (source `Updates`) come from `apt-get -s -q dist-upgrade` on the **cached** index — proxsyno never runs `apt-get update` itself, since Proxmox's `pve-daily-update.timer` already refreshes it daily. Severity is `info`, raised to `warning` (so it reaches the sinks at the default `minSeverity`) when any candidate comes from a `*-security` archive. The alert key carries a digest of the pending package **names**, so a genuinely new package re-fires it while the same updates left unapplied stay quiet.

### Backups (scheduled rsync jobs)
- `GET    /api/backups` → `[{name, source, dest, mirror, schedule:{frequency:"disabled"|"daily"|"weekly"|"monthly", weekday:0-6, day:1-28, hour:0-23, minute:0-59}, history:[{startMs, endMs, ok, exitCode, bytes?, message?}], lastRun?, nextRunMs?}]` — per job: config plus its recent run history (newest-first, capped 20) and the systemd timer's next fire. `mirror` = rsync `--delete`.
- `POST   /api/backups` `{name, source, dest, mirror, schedule}` → `201 {job}`. `name` validated `^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$` (reused as the systemd unit id); `source`/`dest` must be absolute paths, source an existing dir, dest not inside source. Writes `/etc/proxsyno/backups.json` and, when the schedule isn't `disabled`, installs `proxsyno-backup-<name>.{service,timer}` (oneshot rsync on `OnCalendar`). 409 if the name exists.
- `PUT    /api/backups/:name` (same body) → updates config + units. 404 if absent.
- `DELETE /api/backups/:name` → `204`. Removes the units + config + run log.
- `POST   /api/backups/:name/run` → runs the job now (in-process) and returns the `{startMs, endMs, ok, exitCode, bytes?, message?}` record. The same `runBackupJob` is invoked by the timer via `backup-run.js`, so scheduled and manual runs record history identically. rsync runs via an args array (no shell); run history is an append-only JSONL under `/etc/proxsyno/backup-runs/`.

### Guest backups (scheduled per-guest vzdump jobs)
Mirrors the rsync backup jobs above, but each job runs `vzdump <vmid> --storage <storage> --mode snapshot --compress zstd --prune-backups keep-last=N` (`keep-all=1` when `keep` is 0, so the storage's own prune policy never applies) on a systemd timer. Configs live in one server-only JSON (`/etc/proxsyno/guest-backups.json`); per-job run history is an append-only JSONL under `/etc/proxsyno/guest-backup-runs/` (written by "run now" and by the timer). vzdump runs via an args array (no shell).
- `GET    /api/guest-backups` → `[{name, vmid, storage, keep, schedule:{frequency:"disabled"|"daily"|"weekly"|"monthly", weekday:0-6, day:1-28, hour:0-23, minute:0-59}, history:[{startMs, endMs, ok, exitCode, message?}], lastRun?, nextRunMs?}]` — per job: config plus its recent run history (newest-first, capped 20) and the systemd timer's next fire. `keep` = retain the newest N dumps for the guest (0 = keep all).
- `POST   /api/guest-backups` `{name, vmid, storage, keep, schedule}` → `201 {job}`. `name` validated `^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$` (reused as the systemd unit id `proxsyno-guestbackup-<name>`); `vmid` a positive integer; `storage` a charset-restricted Proxmox storage id; `keep` 0..1000. When the schedule isn't `disabled`, installs `proxsyno-guestbackup-<name>.{service,timer}` (oneshot vzdump on `OnCalendar`). 409 if the name exists.
- `PUT    /api/guest-backups/:name` (same body) → updates config + units. 404 if absent.
- `DELETE /api/guest-backups/:name` → `204`. Removes the units + config + run log.
- `POST   /api/guest-backups/:name/run` → runs the job now (in-process) and returns the `{startMs, endMs, ok, exitCode, message?}` record. The same `runGuestBackupJob` is invoked by the timer via `guestbackup-run.js`, so scheduled and manual runs record history identically.

### Shares
- `GET    /api/shares` → `{smb:[{name, path, comment?, readOnly, guestOk, validUsers:string[], readList:string[], recycle:boolean, timeMachine:boolean, quotaBytes?:number, managed:boolean}], nfs:[{path, clients:[{host, options}]}]}`. Lists ALL smb.conf share sections (minus Samba's special `global`/`homes`/`printers`/`print$`); `managed:false` marks hand-authored shares outside proxsyno's markers (surfaced read-only — the UI hides edit/delete). `readList` are users/`@groups` forced read-only; `recycle` reflects a `vfs objects = recycle` block; `timeMachine` reflects a `fruit` VFS / `fruit:time machine = yes` block. `POST`/`PUT` refuse to shadow an unmanaged section of the same name (409).
- `POST   /api/shares/smb` `{name, path, comment?, readOnly?, guestOk?, validUsers?:string[], readList?:string[], recycle?:boolean, timeMachine?:boolean, quotaBytes?:number}` → `201 {share}`. Writes a managed block in `/etc/samba/smb.conf` and reloads smbd. `validUsers`/`readList` entries accept `name` or `@group`. When `recycle` is set, deletions move to `<path>/.recycle` (keeptree + versions). When `timeMachine` is set, the share gains the `catia fruit streams_xattr` VFS and is advertised to macOS Time Machine (`fruit:model = TimeCapsule`); if both are set they share one merged `vfs objects` line.
- `PUT    /api/shares/smb/:name` → update. `quotaBytes` is a soft (advisory) usage limit, `0`/absent = none; persisted as a `# proxsyno:quota-bytes = N` comment inside the managed block. It is NOT enforced by the kernel/FS — display/warning only.
- `GET    /api/shares/smb/:name/usage` → `{usedBytes}`. Runs `du -sb` on the share's configured path (looked up server-side, jailed to that dir) with a bounded timeout. Used by the UI to render a usage bar against `quotaBytes` (rose "Over limit" badge when exceeded). Poll lazily / cache client-side.
- `DELETE /api/shares/smb/:name` → `204`.
- `POST   /api/shares/nfs` `{path, clients:[{host, options?}]}` → manage `/etc/exports`, run `exportfs -ra`.
- `DELETE /api/shares/nfs?path=...` → `204`.

> Edit smb.conf **only inside delimited markers** so we never clobber hand-edits:
> `# >>> proxsyno managed: <name>` … `# <<< proxsyno managed: <name>`.
> Always validate with `testparm -s` before reloading; roll back on failure.

### Users (NAS accounts)
- `GET    /api/users` → `[{name, uid, groups:[string], hasSamba:boolean, shell, home}]` (human users uid>=1000, exclude `nobody`).
- `POST   /api/users` `{name, password, groups?:string[], sambaEnabled?:boolean}` → `201`. `useradd`, set unix pw, optional `smbpasswd -a`.
- `PUT    /api/users/:name` `{password?, groups?, sambaEnabled?}` → update.
- `DELETE /api/users/:name?deleteHome=bool` → `204`.
- `GET    /api/groups` → `[{name, gid, members:[string]}]`.

### Files (jailed browser, root configurable, default `/mnt`)
- `GET  /api/files/list?path=/mnt/raid` → `{path, entries:[{name, type:"file"|"dir"|"symlink", sizeBytes, mtimeMs, mode}]}`.
- `GET  /api/files/search?path=/mnt&q=report` → `{path, query, hits:[{…entry, path}], truncated}`. Recursive case-insensitive name search under the jail; never follows symlinks; capped (500 hits / 50k entries scanned → `truncated:true`).
- `GET  /api/files/download?path=...` → streams file (`Content-Disposition`).
- `GET  /api/files/preview?path=...` → inline preview (jailed like download). Text/markdown (by extension) return `{kind:"text"|"markdown", content, truncated}` bounded to the first 512 KiB; binary content is refused. PDFs stream inline (`Content-Type: application/pdf`); PDFs over 25 MiB and other types are refused with `400`.
- `POST /api/files/upload?path=...` (multipart) → `201`.
- `POST /api/files/mkdir` `{path}` → `201`.
- `POST /api/files/delete` `{path}` → `204` (recursive for dirs, still inside jail).
- `POST /api/files/rename` `{from,to}` → `200`.
- `POST /api/files/copy` `{from,to}` → `200 {from,to}`. Recursive copy (`fs.cp`), both paths jailed; refuses to overwrite an existing target (`409`) or copy a folder into itself (`400`). Writers only.
- `GET /api/files/zip?path=<dir>&names=a&names=b…` → streams `application/zip` (`Content-Disposition: attachment`) of the selected `names` (each a **direct child** of the jailed `path` dir; slashes/`..`/non-existent/symlink-escaping names rejected). Built by the system `zip` tool run with `cwd=<dir>` and relative names (args array, no shell); `-y` stores nested symlinks as links so none is followed out of the jail. Read-only → viewers may use it. `500` if `zip` isn't installed.

### WebDAV service (`/webdav`, NOT under `/api`)
A WebDAV mount exposing the **same jailed tree** as the file browser (`FILES_ROOT`), so the NAS can be mounted as a network drive in Finder / Explorer / rclone / davfs2. Mounted at `/webdav` **before** the JSON body parser (PROPFIND/PUT bodies arrive raw); path resolution reuses fsbrowse's `resolve*InsideJail`, so the realpath/symlink-escape guarantees are identical to the browser. Not part of the JSON API contract (no OpenAPI entry).
- **Auth:** HTTP **Basic** against the host PAM stack (same credentials as web login), same admin/viewer policy. Failures feed the shared brute-force limiter; a short-lived (60s) in-memory cache of *successful* credential hashes avoids a PAM round-trip on every request in a client's burst. Accounts with **2FA enabled are refused** (password-only Basic auth must not bypass a second factor). Viewers get a read-only mount (write methods → `403`).
- **Methods:** `OPTIONS` (advertises `DAV: 1, 2`), `PROPFIND` (Depth 0/1; infinity capped to 1), `GET`/`HEAD`, `PUT`, `DELETE`, `MKCOL`, `MOVE`, `COPY`, `PROPPATCH` (acknowledged, not persisted), and minimal `LOCK`/`UNLOCK` (opaque tokens, not strictly enforced — advertises class 2 so Finder mounts read-write). Symlinks are omitted from listings; a plain-browser `GET` on a collection returns a simple HTML index.
- Surfaced in Control Panel → **File Sharing → WebDAV** (connection URL + per-client instructions).

## Frontend UX

DSM-like but clean and modern (don't pixel-copy Synology — own look):
- **Login** page (centered card, product name "proxsyno").
- **App shell:** left sidebar (Dashboard, Storage, Shares, Users, Files) + top bar
  (hostname, logged-in user, logout). Responsive; collapsible sidebar on mobile.
- **Dashboard:** live CPU/mem/net cards (from `/ws/system`), uptime, OS/Proxmox
  badge, storage usage summary, quick links.
- **Storage:** disk tree table, RAID status (with sync progress bar), ZFS pools
  (with scrub/resilver progress and last-scrub state), btrfs filesystems (usage +
  scrub state), SMART health badges, per-array RAID scrub scheduling (frequency/time), run-now
  and cancel, with live check progress and mismatch count; per-disk SMART
  self-test scheduling (short/long) with run-now, cancel, and pass/fail history;
  failed tests surfaced on the Dashboard.
- **Shares:** tabbed SMB / NFS; table + create/edit modal (zod-validated forms).
- **Users:** table; create/edit modal with group multiselect + "enable SMB" toggle.
- **Files:** breadcrumb + table; upload (drag-drop), download, preview (text/markdown/pdf in a modal), mkdir, rename, delete.
- States: every page handles loading / empty / error. Use react-query.
- Theme: Tailwind, slate/zinc neutrals + one accent, light+dark, rounded-xl cards.

## Build, run, deploy

- `app/server`: `npm i && npm run dev` (tsx watch), `npm run build` (tsc → dist), `npm start`.
- `app/web`: `npm i && npm run dev` (Vite :5173, proxy to :8800), `npm run build` (→ dist).
- Root convenience: a `Makefile` or `npm` scripts to build both.
- `deploy/proxsyno.service`: systemd unit, runs `node app/server/dist/index.js` as
  root, `WorkingDirectory=/opt/proxsyno`, `Restart=on-failure`, env file
  `/etc/proxsyno/proxsyno.env`.
- `install.sh` (existing) gains a **`--app` mode** (or a second `install-app.sh`)
  that: installs Node 20 + build deps (`build-essential`, `libpam0g-dev` for
  authenticate-pam), copies repo to `/opt/proxsyno`, `npm ci && npm run build` both
  halves, writes the env file with a generated JWT secret, installs+enables the
  systemd unit. Keep the original Cockpit installer as an alternative path.

## Out of scope for MVP (leave TODOs)

Quota ENFORCEMENT (kernel/FS quotas — a soft-limit usage display exists, see
Shares) and multi-host clustering remain out of scope. (Since first draft, the
following moved *in* scope and shipped: built-in TLS + reverse-proxy support, TOTP
2FA, the Docker app + Package Center, and the guest snapshots UI.) Note remaining
gaps in docs/roadmap.

---

# Addendum: Virtualization (Proxmox) — VMs, LXC, community scripts

Adds a **Virtualization** page that lists VMs + LXC guests, controls their
lifecycle, creates new ones (manual VM via `qm`, manual LXC via `pct`), and runs
**community-scripts** (community-scripts/ProxmoxVE) inside an interactive
in-browser terminal. All routes require auth; all shell-outs use the execFile
args-array wrapper (no shell strings). If `qm`/`pct` are absent (non-Proxmox host)
the API returns `{isProxmox:false}` and the UI hides the menu.

## Backend (app/server)

New `services/proxmox.ts` (wraps `pvesh`/`qm`/`pct`/`pvesm`/`pveam`) and
`routes/proxmox.ts`. Add a PTY console WebSocket. New deps: `node-pty`
(native; build deps already installed by install-app.sh).

### Types
- Guest: `{ vmid:number, type:"qemu"|"lxc", name:string, status:"running"|"stopped"|"paused"|"unknown", node:string, cpu:number /*0..1*/, maxcpu:number, mem:number, maxmem:number, disk:number, maxdisk:number, uptimeSec:number, template:boolean }`
- ScriptMeta: `{ slug:string, kind:"lxc"|"vm", name:string, description?:string, category?:string, source:string /* "ct/<slug>.sh" (lxc) or "vm/<slug>.sh" (vm) */, url:string }`
- BackupArchive: `{ volid:string, format:string, sizeBytes:number, ctime:number /* epoch s */, vmid?:number }`
- RestoreInput: `{ volid:string, storage:string, vmid:number, type:"qemu"|"lxc", force?:boolean }`

### REST (base `/api/proxmox`)
- `GET  /available` → `{ isProxmox:boolean, node:string, pveVersion?:string }`
- `GET  /guests` → `Guest[]`  (from `pvesh get /cluster/resources --type vm --output-format json`)
- `POST /guests/:type/:vmid/:action` — `type∈{qemu,lxc}`, `action∈{start,stop,shutdown,reboot}` → `202 {ok:true}` (`qm <action> <vmid>` / `pct <action> <vmid>`). Validate vmid is int, enums strict.
- `GET  /:node/:type/:vmid/rrddata?timeframe=hour|day|week` — `type∈{qemu,lxc}`, `node` a bare hostname token, `vmid` int, `timeframe` strict enum (default `hour`) → `RrdPoint[]` where `RrdPoint = { time (epoch s), cpuPct (0..100), memUsed, memTotal, netinBps, netoutBps, diskread, diskwrite }` (all bytes / bytes-per-sec). Proxies `pvesh get /nodes/<node>/<type>/<vmid>/rrddata --timeframe <tf> --cf AVERAGE` and normalises (`cpu` 0..1 → percent; absent idle-sample fields → 0).
- `GET  /options` → form data: `{ node, nextId:number, storages:[{name,type,content:string[],availBytes,totalBytes}], isos:[{volid,storage,sizeBytes}], templates:[{volid,storage,name}], bridges:[{name}], osTypes:string[] }`
  (`pvesh get /cluster/nextid`; `pvesm status`; `pvesm list <storage> --content iso`; `pveam available`+`pveam list <storage>`; bridges from `ip -j link` where name matches `^vmbr\d+`)
- `POST /vm` body `{ name, cores, memoryMB, diskGB, storage, isoVolid?, bridge, ostype?, ciuser?, sshkeys?, ipconfig0? }` →
  `qm create <nextid> --name … --cores … --memory … --net0 virtio,bridge=<bridge> --scsihw virtio-scsi-pci --scsi0 <storage>:<diskGB> [--ide2 <isoVolid>,media=cdrom] [--ostype …] [--ciuser …] [--sshkeys <url-encoded key(s)>] [--ipconfig0 …] [--ide0 <storage>:cloudinit (when any cloud-init field is set)] --boot order=scsi0;ide2` → `201 {vmid}`
  (Cloud-init fields are optional and QEMU-only; empty → omitted. `sshkeys` is URL-encoded as Proxmox expects; `ipconfig0` e.g. `ip=dhcp` or `ip=192.168.1.50/24,gw=192.168.1.1`. Do not log secrets.)
- `POST /lxc` body `{ hostname, templateVolid, cores, memoryMB, diskGB, storage, bridge, password, unprivileged?=true, startOnCreate?=false }` →
  `pct create <nextid> <templateVolid> --hostname … --cores … --memory … --rootfs <storage>:<diskGB> --net0 name=eth0,bridge=<bridge>,ip=dhcp --password <pw> [--unprivileged 1]`, then optional `pct start`. → `201 {vmid}`.
  (NOTE the password is on argv — visible only to root via /proc; acceptable for MVP, leave a `// TODO(security)` to switch to a no-leak method.)
- `GET  /backups?storage=<storage>` → `BackupArchive[]` — restorable vzdump archives on a storage (from `pvesm list <storage> --content backup --output-format json`, newest-first by ctime). `storage` charset-validated.
- `POST /restore` body `{ volid, storage, vmid, type, force? }` → `202 {vmid}`. QEMU → `qmrestore <volid> <vmid> --storage <storage> [--force]`; LXC → `pct restore <vmid> <volid> --storage <storage> [--force]` (note the differing binary + arg order). `vmid` a positive int; `volid`/`storage` anchored charset (no leading dash — option-injection safe). Refuses with `409` if the target `vmid` already exists unless `force` (which maps to `--force`, overwriting the guest). Long timeout (a restore can run for hours). Args arrays only — no shell.
- `GET  /scripts` → `ScriptMeta[]` — catalog of community scripts. **Cache** in
  memory (TTL ~6h). Discover the live list from the GitHub trees API: `ct/*.sh`
  (`kind:"lxc"`) and `vm/*.sh` (`kind:"vm"`); enrich each slug's name/description/
  category from a committed metadata snapshot (upstream removed its aggregate
  JSON). Pin owner/repo/branch to constants (`community-scripts/ProxmoxVE`,
  `main`). NEVER accept a user-supplied URL. The console WS derives the ct/ vs vm/
  script URL from the matched catalog entry's `kind`, not from client input.

### Console WebSocket — `/ws/proxmox/console?script=<slug>`
- Authenticate the session cookie during the HTTP `upgrade` (same pattern as `/ws/system`); reject `401` otherwise.
- Validate `slug` matches `^[a-z0-9][a-z0-9-]{0,63}$` AND exists in the cached catalog. Reject otherwise.
- Spawn a PTY: `node-pty.spawn("bash", ["-lc", "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/<slug>.sh)"], { name:"xterm-color", cols, rows, env })` — URL built ONLY from pinned constants + validated slug.
- **Wire protocol (JSON text frames both directions):**
  - C→S `{ "type":"input", "data":string }` — keystrokes → `pty.write`
  - C→S `{ "type":"resize", "cols":number, "rows":number }` → `pty.resize`
  - S→C `{ "type":"output", "data":string }` — pty data
  - S→C `{ "type":"exit", "code":number }` — process ended; then close
  - S→C `{ "type":"error", "message":string }`
- Kill the PTY if the socket closes.

## Frontend (app/web)
- Add **Virtualization** to the sidebar (hide if `GET /available` → `isProxmox:false`).
- **Guests table:** name, type badge (VM/LXC), vmid, status badge, cpu%/mem bars, uptime; row actions Start/Stop/Reboot/Shutdown (confirm on stop/reboot) → `POST /guests/...`, then refetch (react-query invalidate).
- **+ Create** opens a wizard/modal with three tabs:
  - *Virtual Machine* — name, cores, RAM (MB), disk (GB), storage (select from `/options`), ISO (select), bridge (select), ostype, plus an optional collapsible **Cloud-Init** section (user, SSH public key, IP config). → `POST /vm`.
  - *LXC Container* — hostname, template (select), cores, RAM, disk, storage, bridge, root password, unprivileged toggle, start-after-create toggle. → `POST /lxc`.
  - *Community Script* — searchable list from `/scripts` (name + description + category); on select show a **confirm panel** with the source URL and a "⚠ runs as root on the host" warning; on confirm open a **terminal view**.
- **Terminal view:** `@xterm/xterm` + `@xterm/addon-fit`, connected to `/ws/proxmox/console?script=<slug>`; send input/resize, write output; show exit code; offer Close. Dark terminal theme.
- Deps: `@xterm/xterm`, `@xterm/addon-fit`. Types from `lib/types.ts` mirroring the shapes above.

## Out of scope (MVP, leave TODOs)
Guest consoles (noVNC), clone/migrate/snapshot, disk/network editing post-create,
cluster/multi-node, qm cloud-init wizard. Manual-create forms can be basic but must
produce a working guest.

---

# Addendum: Docker-in-guest management

Detect and manage Docker **inside** a guest. proxsyno runs on the host, so it reaches
the guest's Docker daemon through an exec transport — never a network Docker socket:

- **LXC** → `pct exec <vmid> -- <argv>` (always available).
- **VM**  → `qm guest exec <vmid> -- <argv>` (requires `qemu-guest-agent` in the VM;
  detect its absence and surface a clear reason). Parse the JSON it returns
  (`{ "out-data", "err-data", "exitcode" }`); note its output-size limit and degrade
  gracefully for large output (e.g. cap `logs --tail`).

All exec goes through a new `services/guestexec.ts` using the execFile args-array
wrapper. The docker command is itself an **argv array** (e.g.
`["docker","ps","-a","--format","{{json .}}"]`) — no shell, no string interpolation.

## Types
- DockerStatus: `{ dockerInstalled:boolean, dockerVersion?:string, reachable:boolean, transport:"pct"|"agent", reason?:string }`
- DockerContainer: `{ id:string, name:string, image:string, state:"running"|"exited"|"created"|"paused"|"restarting"|"dead", status:string, ports:[{hostIp?:string, hostPort?:number, containerPort:number, proto:"tcp"|"udp"}], createdSec:number }`
- DockerImage: `{ id:string, repo:string, tag:string, sizeBytes:number }`

## REST (base `/api/docker/:type/:vmid`, type∈{qemu,lxc})
> As-built base path. `id` is validated `^[a-zA-Z0-9][a-zA-Z0-9_.-]*$` (anchored
> leading char to block docker option-injection, e.g. an id of `--help`).
- `GET  /status` → `DockerStatus`. Probes the guest: running? transport reachable?
  `docker version` present? Cache briefly per guest.
- `GET  /containers` → `DockerContainer[]` (`docker ps -a --format "{{json .}}"`).
- `POST /containers/:id/:action` — `action∈{start,stop,restart,remove}` → `202`
  (`docker <action> <id>`; remove = `docker rm -f`). Validate `id` as `^[a-zA-Z0-9_.-]+$`.
- `GET  /containers/:id/logs?tail=200` → `{ logs:string }` (`docker logs --tail <n> <id>`,
  `n` clamped 1..2000). MVP returns a tail snapshot, not a stream.
- `POST /containers` (run) body
  `{ image, name?, ports?:[{hostPort,containerPort,proto?="tcp"}], volumes?:[{hostPath,containerPath,readOnly?}], env?:[{key,value}], restart?:"no"|"always"|"unless-stopped"|"on-failure", network?, command? }`
  → builds a `docker run -d` argv (`--name`, `-p host:container/proto`, `-v host:container[:ro]`,
  `-e KEY=VALUE`, `--restart`, `--network`, image, [command…]) → `201 {id}`.
  zod-validate: image `^[a-z0-9][a-z0-9._/:@-]*$`, ports numeric 1..65535, env keys
  `^[A-Za-z_][A-Za-z0-9_]*$`, paths absolute. Reject anything else.
- `GET  /images` → `DockerImage[]` (`docker images --format "{{json .}}"`). (optional)
- `GET  /compose` → `ComposeProject[]` (`docker compose ls --all --format json`).
  `ComposeProject = { project, status, configFiles?:string[], services?:number }`.
- `POST /compose/:project/update` → `{ pull, up }`. Pulls + recreates the project:
  `docker compose -p <project> [-f <file>…] pull` then `up -d`. The `-f` config files
  are resolved from `compose ls` (docker's own output), not the client. Validate
  `project` as `^[a-z0-9][a-z0-9_.-]*$` (anchored, blocks option-injection).
- `GET  /updates` → `ImageUpdate[]`. On-demand registry digest check for each running
  container's image: local `docker image inspect --format "{{json .RepoDigests}}"` vs
  remote `docker buildx imagetools inspect --format "{{json .Manifest.Digest}}"`.
  `ImageUpdate = { image, localDigest:string|null, remoteDigest:string|null, updateAvailable:boolean|null }`
  (`null` = could not determine → no badge). Best-effort and bounded (≤40 images);
  per-image failures degrade to `null` rather than 500-ing.

## Frontend
- Guests that report `dockerInstalled` get a **Docker** affordance (badge on the row +
  a Docker panel/tab in the guest detail). If `qemu-guest-agent` is missing on a VM,
  show the reason and a hint to install it.
- **Containers table**: name, image, state badge (running=emerald, exited=zinc,
  restarting=amber, dead=rose), ports, created. Row actions Start/Stop/Restart/Remove
  (confirm on Stop/Remove). A **Logs** action opens a modal with the tail (mono, dark).
- **+ Run container**: a form matching the `POST /containers` body — image, name,
  port mappings (repeatable rows), volume mounts (repeatable), env vars (repeatable),
  restart policy, optional network/command. Client-validate; server is source of truth.
- **Check for updates** (toolbar, on-demand): calls `GET /updates` and shows an
  accent **Update** badge next to each container image whose registry digest differs.
- **Compose projects** (section under the table): lists `GET /compose` with status +
  service count, and a per-project **Pull & recreate** button (`POST /compose/:project/update`,
  ConfirmDialog + spinner + inline result).
- Follows `docs/ui-conventions.md` like every other page.

## Package Center (base `/api/apps`)
A curated catalog of docker-compose app templates deployed into a chosen guest via
the dockerguest transport. Install/upgrade/remove reuse the compose lifecycle above.
- `GET  /catalog` → `CatalogAppMeta[]`, `CatalogAppMeta = { slug, name, description, category, defaultPort, defaultDataPath, notes? }`. Static, curated (`services/appcatalog.ts`); metadata only (render fn stays server-side).
- `POST /:type/:vmid/install` body `{ slug, port:1..65535, dataPath }` → `{ project, secrets:Record<string,string> }`. Renders the app's compose from `port` + `dataPath` (generating any secrets with node:crypto), writes it to `/opt/proxsyno-apps/<slug>/docker-compose.yml` inside the guest (base64-via-argv, no shell string built from data), then `docker compose -p <slug> -f <path> up -d`. `dataPath` validated `^/[A-Za-z0-9._/-]{0,200}$` and rejects `..`; `slug` must exist in the catalog. `secrets` (e.g. a generated admin password) are surfaced once by the UI.
- `POST /:type/:vmid/remove` body `{ project, removeData?:boolean }` → 204. `docker compose -p <project> down` (adds `-v` and deletes the managed app dir when `removeData`). **Upgrade** reuses `POST /api/docker/:type/:vmid/compose/:project/update`.
- **Frontend** — a Proxmox-gated **Package Center** desktop app: guest picker, category-grouped catalog cards with an Install modal (port + data path; surfaces generated credentials once with copy), and an **Installed** list (from `GET /compose`) with Upgrade + Remove (remove offers a "delete data" checkbox).

## Out of scope (MVP, leave TODOs)
exec-into-container terminal, live log streaming (use tail), image
pull/build UI, registry auth, swarm/k8s.

---

# Addendum: DSM-style desktop shell

Replace the sidebar+routed-pages layout with a **desktop environment** (Synology
DSM feel) using the dark palette from docs/ui-conventions.md.

- **Auth/routing:** `/login` stays its own route. Everything else renders the
  **Desktop** (single authenticated surface). Feature "pages" are no longer routes —
  they are **apps** opened as windows. Keep react-router only for login vs desktop.
- **Desktop:** full-viewport `bg-zinc-950` wallpaper (subtle gradient/texture ok),
  a grid of **desktop icons** (top-left) that launch apps, the window layer, and the
  taskbar.
- **Window manager** (state in a context/store): track `{id, appKey, title, x, y, w, h, z, minimized, maximized, focused}`; ops open/close/focus/move/resize/minimize/maximize/restore. New windows cascade; clicking focuses + raises z; one window focused at a time. Persist nothing (in-memory) for MVP.
- **AppWindow:** `bg-zinc-900` frame, titlebar (app icon + title + minimize/maximize/close buttons, orange focus accent on the active window), **draggable by titlebar**, **resizable** from edges/corners (min size guard), double-click titlebar = maximize toggle. Body hosts the app component, scrolls internally.
- **Taskbar** (bottom): a **launcher** ("apps" button → menu/grid of all apps), a button per open window (click = focus or restore; shows minimized state), a live mini CPU/mem readout (reuse the /ws/system hook), the logged-in user + logout, and a clock.
- **App registry:** `{ key, title, icon (lucide), component, defaultSize }` for Dashboard, Storage, Shares, Users, Files, Virtualization. **Virtualization is included only when `GET /api/proxmox/available` → isProxmox** (carry over the existing gate). Docker app will register here later.
- Reuse the existing page components as window bodies unchanged where possible; drop the now-unused AppShell/Sidebar/TopBar. Comply with docs/ui-conventions.md (no double borders, orange accent, icons, no native dialogs).

---

# Addendum: guest VNC console

In-browser noVNC console for a qemu VM or LXC, app key `console` surfaced as the
**Console** tab in guest detail.

- **REST** `POST /api/console/vnc {node,type,vmid}` → `{ticket, token}`. Opens a
  Proxmox `vncproxy` via the **local `:8006` HTTP API** — *not* `pvesh create vncproxy`,
  which the CLI overrides to run the proxy in the foreground (it blocks and never
  returns the `{port,ticket}` JSON). It authenticates with a `root@pam` ticket + CSRF
  token **minted from the cluster authkey** via `PVE::AccessControl` (we run as root;
  no stored secret, no password). The returned `port` is range-checked 5900–5999 and
  only `127.0.0.1` is ever dialed. `ticket` is the VNC password; `token` is single-use
  (30s TTL) and swapped on the WebSocket.
- **WS** `/ws/pve/console?token=<token>` (cookie-auth + same-origin check on upgrade,
  viewers refused, 30s heartbeat). The handler consumes the one-time `token` for the
  pre-created proxy and bridges the socket as a **raw binary RFB pipe** to the local
  vncterm — no JSON control frame is sent. The browser hands the still-open socket to
  noVNC's `RFB` with `credentials.password = ticket`. `node` rejects `..`; vite build
  target `es2022` (noVNC's entry uses top-level await).

**SPICE (qemu only).** Alongside the embedded VNC, the Console tab shows an **Open
in SPICE** button for VMs. There is no robust in-browser SPICE client, so — exactly
like the Proxmox UI — `POST /api/console/spice {node,vmid}` calls the local Proxmox
`spiceproxy` API (same authkey-minted ticket) and returns `{vv, filename}`: a
virt-viewer `.vv` INI the browser downloads to launch the user's **native** SPICE
client (remote-viewer / virt-viewer), which connects through the node's spiceproxy
(:3128). `proxy` is set from the request host so the client dials the address the user
reached proxsyno on. Writers only; the CA PEM's newlines are escaped to literal `\n`.

---

# Addendum: Synology Station apps

NAS-side apps (NOT Proxmox-gated). All routers mount after `requireAuth`; all paths
that touch the filesystem resolve through the `/mnt` realpath jail (`fsbrowse.ts`).

## Download Station — `/api/downloads`
- Engine: `aria2c` RPC daemon (http/https/magnet/torrent) when installed, else a
  `wget` per-job fallback (http/https only; magnet rejected `400`). `GET /capabilities`
  → `{engine:"aria2"|"wget", magnet:boolean}`.
- `GET /` list jobs; `POST /` `{url, dest}` (url `^(https?|magnet):`, dest jailed);
  `POST /:id/:action` (pause|resume|cancel); `DELETE /:id`. Jobs persisted to
  `${PROXSYNO_DATA_DIR|/var/lib/proxsyno}/downloads.json`; interrupted → `paused` on
  restart. UI polls (`refetchInterval` 1.5s).
- **qBittorrent backend** (second engine, drives an existing WebUI v2 over HTTP —
  no shell). Config via env (secrets rule): `QBITTORRENT_URL` (empty = disabled),
  `QBITTORRENT_USER`, `QBITTORRENT_PASS`. Cookie session (`POST /api/v2/auth/login`
  → cached `SID`; a 403 re-logins once).
  - `GET /qbittorrent` → `{available, configured, ui, torrents[], error?}`. Never
    throws — degrades to `available:false` when unconfigured (`configured:false`) or
    unreachable (like `/surveillance/status`). Each torrent is normalized to a
    DownloadJob-compatible shape: `{hash, name, status(queued|active|paused|done|
    error), bytesTotal, bytesDone, speed, progress, addedAt, state}` (raw qBittorrent
    `state` kept for reference; `progress≥1` ⇒ `done` even while seeding).
  - `POST /qbittorrent` `{url}` (magnet or http(s) .torrent) → add.
  - `POST /qbittorrent/:hash/:action` (pause|resume|remove); `remove` deletes the
    qBittorrent entry only (`deleteFiles=false`). `:hash` validated as 40- or 64-hex.
  - `GET /qbittorrent/rss` → `{deferred:true, rules:[]}` — RSS auto-download rules are
    **deferred** (stub endpoint only).

## Photos — `/api/photos`
- Read-only media gallery over the jail. `GET /?path=<dir>` → `{path, hasThumbnailer,
  folders[], items[]}`; `GET /raw?path=` (Range stream); `GET /thumb?path=` (cached
  320px via vipsthumbnail/ffmpeg when present, else scaled original); `DELETE /?path=`.
  Exts: jpg/jpeg/png/gif/webp/heic, mp4/mov/webm/mkv. Lightbox with next/prev.
- Each media item carries `takenAt` (epoch ms) — the capture time: for JPEGs, the
  EXIF `DateTimeOriginal` (parsed in-house, no dependency; interpreted in server
  local time) cached in a sidecar next to the thumbnail cache; for HEIC/PNG/GIF/WebP
  and videos, the file mtime. Powers the grid/timeline (group-by-month) toggle.

## Note Station — `/api/notes`
- Markdown notebooks. `GET /?q=&tag=` → `{notebooks, notes}` (body-less summaries;
  each summary carries `tags:string[]`). `q` is a case-insensitive title+body search;
  `tag` filters to notes carrying that whole tag (case-insensitive exact match).
  `GET/POST/PUT/DELETE /:id`. A full note is
  `{id, title, notebook, tags:string[], body, attachments:NoteAttachment[], createdAt, updatedAt}`.
  Server-generated UUID ids (never a client path); atomic tmp-then-rename store under
  `${NOTES_DIR|/var/lib/proxsyno/notes}`; body ≤ 200k. Tags: each ≤ 50 chars, no
  control characters, ≤ 64 per note. 3-pane UI (notebook + tag filters, tag chip
  editor), dependency-free markdown→HTML (escaped, href-whitelisted).
- **Attachments** (`NoteAttachment = {id, filename, sizeBytes, addedMs}`) are stored
  **inside the FILES_ROOT jail** at `<FILES_ROOT>/.proxsyno/note-attachments/<noteId>/<attachmentId>`
  — both path components are server UUIDs, never a client-supplied name (so the same
  realpath jail guarantees apply). The metadata `filename` is the sanitized upload
  name (reuses the file-browser upload sanitizer); `id` is the on-disk name.
  - `POST   /:id/attachments` (multipart field `files`, 1+ files, ≤ `MAX_UPLOAD_BYTES` each)
    → `201 {attachments:[NoteAttachment]}`. 404 if the note is absent.
  - `GET    /:id/attachments/:attId` → streams the file (`Content-Disposition`).
  - `DELETE /:id/attachments/:attId` → `204` (removes the file + metadata). Deleting a
    note also removes its attachment directory.

## Surveillance — `/api/surveillance` (Frigate)
- Authenticated reverse proxy to a Frigate NVR (`FRIGATE_URL`, default
  `http://127.0.0.1:5000`; set in `/etc/proxsyno/proxsyno.env`). `GET /status` →
  `{available, ui, version?, cameras?}` — returns `available:false` (HTTP 200, no
  throw) when Frigate is down so the UI shows a "start LXC 100" state. `GET /config`,
  `/camera/:name/latest.jpg`, `/event/:id/{thumbnail,snapshot}.jpg`, `/event/:id/clip.mp4`
  proxy Frigate; `:name`/`:id` validated, `..` rejected, no caller cookies forwarded,
  media streamed not buffered.
- `GET /events?camera=&label=&after=&before=&limit=` → normalised
  `SurveillanceEvent[]` (`{id, camera, label, subLabel, startTime, endTime, durationSec,
  hasClip, hasSnapshot, zones}`; times epoch seconds, `endTime`/`durationSec` null while
  a detection is active). Filters validated with zod (camera/label charset `^[a-zA-Z0-9_-]+$`,
  numeric `after`/`before`, `limit` 1..500 default 50) then forwarded to Frigate `/api/events`;
  the raw payload is normalised by the pure `normalizeEvents`. `502 frigate_unreachable`
  if Frigate can't be reached.
- `GET /labels` → sorted distinct object types (`string[]`), derived from recent events
  (`distinctLabels`) since Frigate has no stable labels endpoint. Feeds the events filter.
