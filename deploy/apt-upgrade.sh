#!/usr/bin/env bash
#
# proxsyno host package-upgrade runner.
#
# Launched by app/server/src/services/hostupdate.ts as a DETACHED transient
# systemd unit (`systemd-run --unit=proxsyno-apt-upgrade …`) so the upgrade keeps
# running even if apt restarts a service that shares proxsyno's cgroup.
#
# Streams every step to the log file passed as $1, which the UI tails via
# GET /api/system/apt-upgrade/status. The log path is argv, never a shell string
# built from request data.
#
# Usage: apt-upgrade.sh <log-file>
set -u

LOG="${1:?log file required}"
exec >>"$LOG" 2>&1

# Fully non-interactive: no debconf prompts, keep existing config files, and let
# needrestart restart services automatically instead of prompting.
export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=a

fail() {
  echo
  echo "!!! upgrade FAILED: $*"
  echo "=== END (error) ==="
  exit 1
}

echo "=== proxsyno host apt upgrade $(date -Is) ==="

echo
echo ">>> apt-get update"
apt-get update || fail "apt-get update failed"

echo
echo ">>> apt-get -y -o Dpkg::Options::=--force-confold dist-upgrade"
apt-get -y -o Dpkg::Options::=--force-confold dist-upgrade || fail "dist-upgrade failed"

echo
echo ">>> apt-get -y autoremove"
apt-get -y autoremove || true

echo
echo "=== END (ok) ==="
