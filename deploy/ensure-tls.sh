#!/usr/bin/env bash
#
# proxsyno — one-time TLS migration for existing installs.
#
# Called by deploy/self-update.sh just before the service restart. The self-update
# path only rebuilds and restarts; it never re-runs install-app.sh, so a box first
# installed as plain HTTP would stay HTTP forever. This flips such a box to built-in
# HTTPS (self-signed cert) exactly once.
#
# It is deliberately best-effort and idempotent:
#   • guarded by a marker (/etc/proxsyno/.tls-migrated) so it runs at most once
#     and never overrides a deliberate choice (install-app.sh drops the same marker,
#     including for --no-tls);
#   • skips boxes behind a TLS-terminating reverse proxy (COOKIE_SECURE=true);
#   • never fails the upgrade — every problem path just warns and exits 0.
#
# Usage: ensure-tls.sh   (no args; operates on /etc/proxsyno/proxsyno.env)
set -u

ENV_DIR="/etc/proxsyno"
ENV_FILE="${ENV_DIR}/proxsyno.env"
TLS_DIR="${ENV_DIR}/tls"
TLS_CERT="${TLS_DIR}/cert.pem"
TLS_KEY="${TLS_DIR}/key.pem"
MARK="${ENV_DIR}/.tls-migrated"

getval() { sed -n "s/^$1=//p" "$ENV_FILE" | head -1; }

[[ -f "$ENV_FILE" ]] || { echo "ensure-tls: no env file — skipping."; exit 0; }
[[ -e "$MARK" ]]     && { echo "ensure-tls: already migrated — skipping."; exit 0; }

cookie_secure="$(getval COOKIE_SECURE)"
tls_enabled="$(getval TLS_ENABLED)"

# Reverse proxy terminates TLS upstream; the app speaks HTTP on purpose. Leave it.
if [[ "$cookie_secure" == "true" ]]; then
  echo "ensure-tls: COOKIE_SECURE=true (reverse proxy) — leaving HTTP, marking done."
  touch "$MARK"
  exit 0
fi

gen_cert() {
  command -v openssl >/dev/null 2>&1 || return 1
  mkdir -p "$TLS_DIR"; chmod 700 "$TLS_DIR"
  [[ -f "$TLS_CERT" && -f "$TLS_KEY" ]] && return 0
  local fqdn; fqdn="$(hostname -f 2>/dev/null || hostname)"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TLS_KEY" -out "$TLS_CERT" \
    -days 3650 -subj "/CN=${fqdn}" \
    -addext "subjectAltName=DNS:${fqdn},DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1 || return 1
  chmod 600 "$TLS_KEY"
  return 0
}

# Already HTTPS: just make sure a cert exists (belt-and-braces), then mark done.
if [[ "$tls_enabled" == "true" ]]; then
  gen_cert || echo "ensure-tls: warning — TLS_ENABLED=true but no usable cert."
  touch "$MARK"
  exit 0
fi

# Migrate HTTP -> HTTPS.
if ! gen_cert; then
  # openssl missing or cert generation failed: do NOT mark, so a later upgrade
  # (once openssl is present) retries the migration.
  echo "ensure-tls: could not generate a certificate — leaving HTTP, will retry next upgrade."
  exit 0
fi

if grep -q '^TLS_ENABLED=' "$ENV_FILE"; then
  sed -i 's/^TLS_ENABLED=.*/TLS_ENABLED=true/' "$ENV_FILE"
else
  printf 'TLS_ENABLED=true\n' >>"$ENV_FILE"
fi
touch "$MARK"
echo "ensure-tls: migrated to HTTPS (self-signed cert at ${TLS_CERT}); the app now listens on https://."
