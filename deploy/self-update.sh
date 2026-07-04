#!/usr/bin/env bash
#
# proxsyno self-update runner.
#
# Launched by app/server/src/services/selfupdate.ts as a DETACHED transient
# systemd unit (`systemd-run --unit=proxsyno-self-update …`) so that the final
# `systemctl restart` — which kills the running proxsyno process — cannot kill
# this script (it lives in its own cgroup, not the service's).
#
# It streams every step to the log file passed as $2, which the UI tails via
# GET /api/system/self-update/status. All three inputs are argv, never a shell
# string built from request data.
#
# Usage: self-update.sh <repo-dir> <log-file> <service-unit>
set -u

REPO="${1:?repo dir required}"
LOG="${2:?log file required}"
SERVICE="${3:?service unit required}"

# Everything below is appended to the log the caller pre-created.
exec >>"$LOG" 2>&1

step() { echo; echo ">>> $*"; }
fail() {
  echo
  echo "!!! self-update FAILED: $*"
  echo "=== END (error) ==="
  exit 1
}

echo "=== proxsyno self-update $(date -Is) ==="
echo "repo=$REPO service=$SERVICE"

step "git pull --ff-only"
git -C "$REPO" pull --ff-only || fail "git pull failed"

step "make install (npm ci)"
make -C "$REPO" install || fail "dependency install failed"

step "make build"
make -C "$REPO" build || fail "build failed"

# One-time migration: existing plain-HTTP installs gain built-in HTTPS here, so
# the restarted service comes back on https://. Best-effort — never fails the
# update (see deploy/ensure-tls.sh).
step "ensure TLS (one-time HTTPS migration)"
bash "$REPO/deploy/ensure-tls.sh" || true

step "systemctl restart $SERVICE"
echo "=== restarting service — the UI will reconnect once it is back ==="
# This restarts (and kills) the old proxsyno process. Because we run in a
# separate transient scope, this script keeps going.
systemctl restart "$SERVICE" || fail "service restart failed"

echo "=== END (ok) ==="
