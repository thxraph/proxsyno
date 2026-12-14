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

# On install/build/boot failure: reset to the previous commit, reinstall +
# rebuild it, and restart so the service runs a consistent old version again.
# The ROLLED BACK marker tells the UI the service restarted (offer a reload).
rollback() {
  echo
  echo "!!! $* — rolling back to $OLD_REV"
  git -C "$REPO" reset --hard "$OLD_REV" \
    && make -C "$REPO" install \
    && make -C "$REPO" build \
    && systemctl restart "$SERVICE" \
    || fail "$* AND rollback failed — fix $REPO by hand"
  echo "=== ROLLED BACK (service restarted) ==="
  fail "$* (rolled back to $OLD_REV)"
}

# Read one KEY=value from the service env file (parsed, never sourced).
ENV_FILE=/etc/proxsyno/proxsyno.env
envval() {
  sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -n 1 | tr -d "\"' \r"
}

# Does the local /api/health answer? Re-reads the env each time: the boot-time
# TLS migration may flip TLS_ENABLED on this very restart.
healthy() {
  local port host scheme
  port="$(envval PORT)"; port="${port:-8800}"
  host="$(envval HOST)"
  scheme=http
  case "$(envval TLS_ENABLED)" in [Tt][Rr][Uu][Ee]|1|[Yy][Ee][Ss]|[Oo][Nn]) scheme=https ;; esac
  probe() { curl -fs -k -o /dev/null --max-time 3 "$scheme://$1:$port/api/health"; }
  case "$host" in
    ""|0.0.0.0) probe 127.0.0.1 ;;
    ::) probe 127.0.0.1 || probe "[::1]" ;;   # v6 wildcard may be v6-only
    *:*) probe "[$host]" ;;
    *) probe "$host" ;;
  esac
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
systemctl restart "$SERVICE" || rollback "service restart failed"

# `systemctl restart` returns 0 for a Type=simple unit even if the new build
# crashes at boot — wait up to ~90s for the server to actually answer.
step "waiting for $SERVICE to answer /api/health"
# Three consecutive good answers ~3s apart, so a build that listens and then
# crashes (Restart=on-failure brings it back briefly) isn't taken as healthy.
if command -v curl >/dev/null 2>&1; then
  deadline=$((SECONDS + 90))
  ok=0
  while [ "$ok" -lt 3 ]; do
    [ "$SECONDS" -lt "$deadline" ] || rollback "new version did not come up"
    if healthy; then ok=$((ok + 1)); else ok=0; fi
    sleep 3
  done
else
  echo "curl not found — skipping the post-restart health check"
fi

echo "=== END (ok) ==="
