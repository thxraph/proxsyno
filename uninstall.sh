#!/usr/bin/env bash
#
# proxsyno uninstaller — removes the management layer: the proxsyno app
# (install-app.sh: service, its timers, /opt/proxsyno, PAM profile) when present,
# and Cockpit + plugins (install.sh).
# It does NOT delete your data, RAID, filesystems, users, smb.conf shares,
# NFS exports, or VMs/LXCs.
#
# Usage: sudo ./uninstall.sh [--purge] [--remove-samba]
#   --purge         also remove config files (apt purge), the app's
#                   /etc/proxsyno (env/JWT secret, TLS cert, settings, history)
#                   and its data: /var/lib/proxsyno (notes, prefs) and note
#                   attachments in <FILES_ROOT>/.proxsyno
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
APP_PRESENT=0
if [[ -e "$UNIT_DIR/proxsyno.service" || -d "$APP_DIR" ]]; then
  APP_PRESENT=1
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
  # Boot-time sensor module load written by the fan-control page.
  rm -f /etc/modules-load.d/proxsyno-cooling.conf
  rm -rf "$APP_DIR"
fi

# App data: notes, prefs, download state (/var/lib/proxsyno) and note
# attachments (<FILES_ROOT>/.proxsyno). User content, so only with --purge.
APP_DATA_DIR=/var/lib/proxsyno
files_root=/mnt
if [[ -f "$APP_CONF_DIR/proxsyno.env" ]]; then
  v="$(sed -n 's/^FILES_ROOT=//p' "$APP_CONF_DIR/proxsyno.env" | tail -n1)"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  [[ "$v" == /* ]] && files_root="${v%/}"
fi
ATTACH_DIR="$files_root/.proxsyno"
if [[ $PURGE -eq 1 ]]; then
  rm -rf "$APP_DATA_DIR" "$ATTACH_DIR"
  [[ -d "$APP_CONF_DIR" ]] && rm -rf "$APP_CONF_DIR"
else
  kept=()
  for d in "$APP_CONF_DIR" "$APP_DATA_DIR" "$ATTACH_DIR"; do
    [[ -e "$d" ]] && kept+=("$d")
  done
  if [[ ${#kept[@]} -gt 0 ]]; then
    echo "  (kept ${kept[*]} — settings, secrets, notes and attachments; re-run with --purge to drop them)"
  fi
fi
if [[ $APP_PRESENT -eq 1 ]]; then
  echo "  Note: Package Center apps keep running inside their guests; their files"
  echo "  (/opt/proxsyno-apps inside each Docker VM/LXC) are not touched."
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
