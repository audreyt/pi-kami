#!/bin/sh
# Local development installer for audreyt/pi-kami v0.9.0+.
# Symlinks this checkout into ~/.pi/agent/extensions/pi-kami.
# Pass --force to move an existing real directory aside before symlinking.
set -eu

usage() {
    echo "usage: $0 [--force]" >&2
}

FORCE=0
while [ "$#" -gt 0 ]; do
    case "$1" in
        --force)
            FORCE=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            usage
            exit 1
            ;;
    esac
done

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_PHYS=$(CDPATH= cd -- "$ROOT" && pwd -P)
PI_AGENT_DIR=${PI_CODING_AGENT_DIR:-"$HOME/.pi/agent"}
EXTENSION_DIR="$PI_AGENT_DIR/extensions"
EXTENSION_LINK="$EXTENSION_DIR/pi-kami"
LEGACY_LINK="$EXTENSION_DIR/pi-ds4"

for required in index.ts kami-watchdog.sh download_assets.sh; do
    if [ ! -f "$ROOT/$required" ]; then
        echo "error: $ROOT/$required not found" >&2
        exit 1
    fi
done

mkdir -p "$EXTENSION_DIR"

if [ -L "$EXTENSION_LINK" ]; then
    current_ext=$(readlink "$EXTENSION_LINK" 2>/dev/null || true)
    if [ "$current_ext" != "$ROOT" ]; then
        rm -f "$EXTENSION_LINK"
        ln -s "$ROOT" "$EXTENSION_LINK"
    fi
elif [ -e "$EXTENSION_LINK" ]; then
    if [ -d "$EXTENSION_LINK" ]; then
        ext_phys=$(CDPATH= cd -- "$EXTENSION_LINK" && pwd -P)
        if [ "$ext_phys" = "$ROOT_PHYS" ]; then
            echo "pi-kami extension already installed in place:"
            echo "  $EXTENSION_LINK"
            if [ -e "$LEGACY_LINK" ] || [ -L "$LEGACY_LINK" ]; then
                echo
                echo "Note: legacy extension entry still exists at $LEGACY_LINK."
                echo "Remove it (rm -rf \"$LEGACY_LINK\") to avoid duplicate pi-kami load warnings."
            fi
            echo
            echo "Reload pi with /reload or start pi normally; the extension is auto-discovered."
            exit 0
        fi
    fi
    if [ "$FORCE" -eq 1 ]; then
        backup_dir="$PI_AGENT_DIR/extensions-backups"
        mkdir -p "$backup_dir"
        ext_backup="$backup_dir/pi-kami.backup.$(date +%Y%m%d%H%M%S)"
        if [ -e "$ext_backup" ] || [ -L "$ext_backup" ]; then
            ext_backup="$ext_backup.$$"
        fi
        mv "$EXTENSION_LINK" "$ext_backup"
        ln -s "$ROOT" "$EXTENSION_LINK"
        echo "Moved existing pi extension entry aside:"
        echo "  $ext_backup"
    else
        echo "error: $EXTENSION_LINK already exists and is not a symlink" >&2
        echo "       rerun with --force to move it aside and install a symlink" >&2
        exit 1
    fi
else
    ln -s "$ROOT" "$EXTENSION_LINK"
fi

if [ ! -L "$EXTENSION_LINK" ] || [ "$(readlink "$EXTENSION_LINK" 2>/dev/null || true)" != "$ROOT" ]; then
    echo "error: failed to install pi extension symlink at $EXTENSION_LINK" >&2
    exit 1
fi

echo "Installed pi-kami extension package symlink:"
echo "  $EXTENSION_LINK -> $ROOT"

if [ -e "$LEGACY_LINK" ] || [ -L "$LEGACY_LINK" ]; then
    echo
    echo "Note: legacy extension entry still exists at $LEGACY_LINK."
    echo "Remove it (rm -rf \"$LEGACY_LINK\") to avoid duplicate pi-kami load warnings."
fi

echo
echo "Reload pi with /reload or start pi normally; the extension is auto-discovered."
