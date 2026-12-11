#!/usr/bin/env bash
# Copy the SolidCraft designs from the Windows working folder into the repo.
#
# Why: SolidCraft 0.61.0 refuses agent access to designs on network paths,
# and \\wsl.localhost counts as one. So the designs are opened and edited from
# a local Windows drive, and this script brings them back here to commit.
#
#   hardware/cad/sync-cad.sh          copy changed designs into the repo
#   hardware/cad/sync-cad.sh --check  only report; exit 1 if anything differs
#   hardware/cad/sync-cad.sh --force  also overwrite repo copies changed here
#
# It only copies one way (Windows -> repo). A repo copy that changed since the
# last sync (e.g. a headless edit or a git pull) is not overwritten without
# --force: copy it to the Windows folder first if it should win.
set -euo pipefail

WORK_DIR="${CAD_WORK_DIR:-/mnt/f/making/SolidCraft-Agent/hexapotamaus/cad}"
REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
STATE="$(git -C "$REPO_DIR" rev-parse --git-path cad-sync.sha256)"
case "$STATE" in /*) ;; *) STATE="$REPO_DIR/$STATE" ;; esac

mode=copy
case "${1:-}" in
  --check) mode=check ;;
  --force) mode=force ;;
  "") ;;
  *) echo "usage: $0 [--check|--force]" >&2; exit 2 ;;
esac

[ -d "$WORK_DIR" ] || { echo "sync-cad: working folder not found: $WORK_DIR" >&2; exit 2; }

last_hash() { [ -f "$STATE" ] && awk -v f="$1" '$2 == f { print $1 }' "$STATE" || true; }
hash() { sha256sum "$1" | cut -d' ' -f1; }

changed=0 blocked=0
declare -A new_state=()

shopt -s nullglob
for src in "$WORK_DIR"/*.sc; do
  name="$(basename "$src")"
  dst="$REPO_DIR/$name"
  src_hash="$(hash "$src")"
  new_state[$name]="$src_hash"

  if [ -f "$WORK_DIR/.~$name.lock" ]; then
    echo "note: $name is open in SolidCraft; only its last save is copied"
  fi

  if [ -f "$dst" ]; then
    dst_hash="$(hash "$dst")"
    [ "$src_hash" = "$dst_hash" ] && continue
    prev="$(last_hash "$name")"
    if [ -n "$prev" ] && [ "$dst_hash" != "$prev" ] && [ "$mode" != force ]; then
      echo "CONFLICT: $name changed in the repo since the last sync; not copied (use --force)"
      blocked=1
      new_state[$name]="$prev"
      continue
    fi
    echo "changed: $name"
  else
    echo "new:     $name"
  fi
  changed=1
  [ "$mode" = check ] || cp -p "$src" "$dst"
done

if [ "$mode" != check ]; then
  : > "$STATE"
  for name in "${!new_state[@]}"; do echo "${new_state[$name]} $name" >> "$STATE"; done
fi

if [ "$mode" = check ]; then
  [ "$changed" = 0 ] && [ "$blocked" = 0 ] && echo "sync-cad: repo matches $WORK_DIR"
  [ "$changed" = 0 ] && [ "$blocked" = 0 ] || exit 1
else
  [ "$changed" = 0 ] && [ "$blocked" = 0 ] && echo "sync-cad: nothing to copy"
  [ "$blocked" = 0 ] || exit 1
fi
