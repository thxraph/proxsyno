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

# Remember where we were: `make install` swaps node_modules under the live
# process and `tsc` emits dist/ even when it reports type errors, so a failed
# install/build must not leave the checkout half-new for the next boot.
OLD_REV="$(git -C "$REPO" rev-parse HEAD)" || fail "cannot read current commit"

# On install/build failure: reset to the previous commit, reinstall + rebuild
# it, and restart so the service runs a consistent old version again.
rollback() {
  echo
  echo "!!! $* — rolling back to $OLD_REV"
  git -C "$REPO" reset --hard "$OLD_REV" \
    && make -C "$REPO" install \
    && make -C "$REPO" build \
    && systemctl restart "$SERVICE" \
    || fail "$* AND rollback failed — fix $REPO by hand"
  fail "$* (rolled back to $OLD_REV)"
}

step "git pull --ff-only"
git -C "$REPO" pull --ff-only || fail "git pull failed"

step "make install (npm ci)"
make -C "$REPO" install || rollback "dependency install failed"

step "make build"
make -C "$REPO" build || rollback "build failed"

# NOTE: the one-time plain-HTTP -> HTTPS migration runs at server boot
# (app/server/src/services/tlsmigrate.ts, via config.ts), not here — so it takes
# effect on the very restart below, even on the update that first delivers it.
step "systemctl restart $SERVICE"
echo "=== restarting service — the UI will reconnect once it is back ==="
# This restarts (and kills) the old proxsyno process. Because we run in a
# separate transient scope, this script keeps going.
systemctl restart "$SERVICE" || fail "service restart failed"

echo "=== END (ok) ==="
