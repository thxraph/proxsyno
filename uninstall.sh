#!/usr/bin/env bash
#
# proxsyno uninstaller — removes the management layer: the proxsyno app
# (install-app.sh: service, its timers, /opt/proxsyno, PAM profile) when present,
# and Cockpit + plugins (install.sh).
# It does NOT delete your data, RAID, filesystems, users, smb.conf shares,
# NFS exports, or VMs/LXCs.
#
# Usage: sudo ./uninstall.sh [--purge] [--remove-samba]
#   --purge         also remove config files (apt purge) and the app's
#                   /etc/proxsyno (env/JWT secret, TLS cert, settings, history)
#   --remove-samba  also remove the samba package (left installed by default,
#                   since other things may depend on it)
#
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

PURGE=0; REMOVE_SAMBA=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --purge)        PURGE=1; shift ;;
    --remove-samba) REMOVE_SAMBA=1; shift ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done

export DEBIAN_FRONTEND=noninteractive

# --- the proxsyno app (install-app.sh), if installed --------------------------
APP_DIR=/opt/proxsyno
APP_CONF_DIR=/etc/proxsyno
UNIT_DIR=/etc/systemd/system
if [[ -e "$UNIT_DIR/proxsyno.service" || -d "$APP_DIR" ]]; then
  # Stopping the service kills everything in its cgroup — including a shell
  # opened from proxsyno's own Terminal, i.e. this script, half-way through.
  if grep -q 'proxsyno\.service' /proc/self/cgroup 2>/dev/null; then
    echo "Run this from SSH or the host console, not from proxsyno's own terminal:" >&2
    echo "stopping proxsyno would kill this script mid-way." >&2
    exit 1
  fi
  echo "==> Stopping and removing the proxsyno app…"

  # Turn back on the distro RAID checks proxsyno disabled (Storage → scrub).
  if [[ -f "$APP_CONF_DIR/distro-checks-disabled" ]]; then
    while read -r t; do
      case "$t" in
        mdcheck_start.timer|mdcheck_continue.timer)
          systemctl enable --now "$t" >/dev/null 2>&1 && echo "    re-enabled $t" ;;
      esac
    done < "$APP_CONF_DIR/distro-checks-disabled"
    rm -f "$APP_CONF_DIR/distro-checks-disabled"
  fi
  systemctl disable --now proxsyno.service >/dev/null 2>&1 || true

  # Units the app generated at runtime: proxsyno-scrub@*, proxsyno-selftest-*,
  # proxsyno-backup-*, proxsyno-guestbackup-*, proxsyno-report.
  shopt -s nullglob
  units=("$UNIT_DIR"/proxsyno-*.timer "$UNIT_DIR"/proxsyno-*.service)
  for u in "${units[@]}"; do
    name="${u##*/}"
    # A template (proxsyno-scrub@.service) can't be disabled by itself.
    [[ "$name" == *@.service ]] || systemctl disable --now "$name" >/dev/null 2>&1 || true
  done
  rm -f "$UNIT_DIR/proxsyno.service" "${units[@]}"
  # Service-watchdog drop-ins it added to other units (<unit>.service.d/).
  for f in "$UNIT_DIR"/*.service.d/proxsyno-restart.conf; do
    rm -f "$f"
    rmdir --ignore-fail-on-non-empty "${f%/*}"
  done
  shopt -u nullglob
  systemctl daemon-reload

  rm -f /etc/pam.d/proxsyno
  rm -rf "$APP_DIR"
fi
if [[ -d "$APP_CONF_DIR" ]]; then
  if [[ $PURGE -eq 1 ]]; then
    rm -rf "$APP_CONF_DIR"
  else
    echo "  (kept $APP_CONF_DIR — settings, TLS cert, secrets; re-run with --purge to drop it)"
  fi
fi

# --- Cockpit (install.sh) -------------------------------------------------------
OP="remove"; [[ $PURGE -eq 1 ]] && OP="purge"

echo "==> Disabling Cockpit socket…"
systemctl disable --now cockpit.socket >/dev/null 2>&1 || true

PKGS=(cockpit-file-sharing cockpit-navigator cockpit-identities
      cockpit-storaged cockpit-packagekit cockpit-system cockpit-ws cockpit-bridge)
[[ $REMOVE_SAMBA -eq 1 ]] && PKGS+=(samba)

echo "==> apt-get $OP ${PKGS[*]}"
apt-get "$OP" -y "${PKGS[@]}" || true
apt-get autoremove -y || true

echo "✓ proxsyno management layer removed. Your storage, shares' data, and VMs are untouched."
if [[ $REMOVE_SAMBA -eq 0 ]]; then echo "  (samba left installed; re-run with --remove-samba to drop it)"; fi
