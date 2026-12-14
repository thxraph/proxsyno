# Roadmap

proxsyno's MVP deliberately does one thing well: a DSM-style web app that manages
users, SMB/NFS shares, storage/SMART, and a jailed file browser on a Proxmox/Debian
host. The items below are **explicitly out of scope for the MVP** (see `SPEC.md`).
They are tracked here so contributors know what's wanted next and what is on purpose
left as a `TODO`.

## Out of scope for MVP

- [x] **HTTPS / TLS** — DONE. Built-in TLS is **on by default**: `install-app.sh`
      generates a self-signed cert and listens HTTPS on `:8800` (`--no-tls` opts
      out for a reverse-proxy setup). Let's Encrypt (HTTP-01) is the remaining
      follow-up.
- [x] **Two-factor auth (2FA)** — DONE (TOTP + one-time recovery codes, Security
      app → Two-factor). WebAuthn is the remaining follow-up.
- [~] **Quotas** — per-share *soft* quotas (usage bar + over-limit badge) are
      done; kernel/FS enforcement (XFS/ext4 project quotas, ZFS datasets) and
      per-user quotas are not.
- [~] **Snapshots UI** — guest (VM/LXC) snapshots and scheduled vzdump backups
      with restore are done; host ZFS/LVM dataset snapshots are not.
- [x] **Docker / app store** — DONE (Docker app with compose stacks + image
      update checks, and a curated Package Center that deploys into a guest).
- [ ] **Multi-host** — single host only; no clustering, federation, or remote-host
      management.

## Likely near-term improvements

- [ ] Reverse-proxy quick-start (Caddy/nginx config + systemd notes).
- [ ] Storage **write** actions: RAID scrub/self-test scheduling, hot spares and a
      disk-replacement wizard exist; creating/formatting/mounting volumes does not.
- [x] Audit log of mutating actions — DONE (Security app → Audit).
- [x] Rate-limiting / lockout on login — DONE (per-IP 5, per-account 50, 2FA
      step 5 per account; `TRUST_PROXY` only behind a reverse proxy).
- [ ] Run the service as a reduced-capability user where possible (today it must be
      root — see `docs/architecture.md` and `deploy/proxsyno.service`).

## Contributing

Contributions are welcome. A few ground rules to keep things consistent:

1. **`SPEC.md` is the contract.** Backend, frontend, and packaging all conform to
   it. If the spec is ambiguous, prefer the simplest secure option and leave a
   `// TODO(spec):` note rather than inventing new API shapes.
2. **Security rules are non-negotiable** (see `SPEC.md` §Security): never build
   shell strings from user input (`execFile`/`spawn` with arg arrays only); keep the
   file browser jailed to `FILES_ROOT`; validate every request body with `zod`.
3. **Two install paths exist** — the lightweight Cockpit installer (`install.sh`)
   and the custom app (`install-app.sh`). Keep both working; don't break one to add
   to the other.
4. Match the existing tone: short scripts, colored logs, idempotent installers,
   honest trade-off notes in the docs.

Open an issue describing the change before a large PR, and reference the roadmap
item it addresses.
