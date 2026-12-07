#!/bin/sh
# audreyt/pi-kami v0.9.0 (CAST variant) steering asset fetcher.
#
# Splash natively fetches and snapshots mlx-community/Qwen4-35B-A3B-4bit (~32.18 GB)
# and RadixArk/Qwen4-35B-A3B-Dflash2 (~0.79 GB). This helper downloads and verifies
# the lightweight (~9.18 MB) steering banks (and optional zh-TW output token mask)
# from audreyt/Qwen4-35B-A3B-Steering:
#
#   1. dongfangshuo-qwen4-abliterated.steer.safetensors (7,866,934 B, steer_v1)
#   2. arete-cast-only-L16_39.steer.safetensors         (1,312,591 B, steer_v2 CAST)
#   Optional (--with-mask / PI_KAMI_WITH_MASK=1, since streaming --opencc s2tw is now default):
#   3. mask_zh-TW_t1.json                               (256,255 B, 32,211 IDs)
#   Optional (--with-erasure / PI_KAMI_WITH_ERASURE=1):
#   4. arete-erasure-L16_39-k4.steer.safetensors        (5,244,825 B, steer_v1 fallback)
#
# Usage: download_assets.sh [--with-erasure] [--with-mask] [DEST_DIR]
set -eu

WITH_ERASURE="${PI_KAMI_WITH_ERASURE:-0}"
WITH_MASK="${PI_KAMI_WITH_MASK:-0}"
DEST_DIR=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --with-erasure)
            WITH_ERASURE=1
            shift
            ;;
        --with-mask)
            WITH_MASK=1
            shift
            ;;
        -h|--help)
            echo "usage: $0 [--with-erasure] [--with-mask] [DEST_DIR]" >&2
            exit 0
            ;;
        -*)
            echo "pi-kami download_assets: unknown option: $1" >&2
            exit 1
            ;;
        *)
            if [ -n "$DEST_DIR" ]; then
                echo "pi-kami download_assets: unexpected extra argument: $1" >&2
                exit 1
            fi
            DEST_DIR="$1"
            shift
            ;;
    esac
done

DEST_DIR="${DEST_DIR:-$HOME/.pi/kami/splash/assets}"
ASSET_REPO="${PI_KAMI_STEERING_REPO:-audreyt/Qwen4-35B-A3B-Steering}"
ASSET_REV="${PI_KAMI_STEERING_REV:-main}"

BASE_FILE="dongfangshuo-qwen4-abliterated.steer.safetensors"
BASE_BYTES=7866934
BASE_SHA256="23158675f443548bf6a4a57e3a78ec01d73b5c0f15381bc4ed5f38fbaf44d285"

CAST_FILE="arete-cast-only-L16_39.steer.safetensors"
CAST_BYTES=1312591
CAST_SHA256="5761f859793806cf40515f76a9db3d54914f2ff5f75ad49f7fe1a8d0e015388b"

ERASURE_FILE="arete-erasure-L16_39-k4.steer.safetensors"
ERASURE_BYTES=5244825
ERASURE_SHA256="331873003d67a19756ef6e9d75b3a498810b689890ef071a11fb4d496f984f41"

MASK_FILE="mask_zh-TW_t1.json"
MASK_BYTES=256255
MASK_SHA256="d25f30d31fcd32c3f67a2e79b52f9ed47c98f516ab93fd82fe868c96f4dc1051"

mkdir -p "$DEST_DIR"

file_size() {
    if [ "$(uname -s)" = "Darwin" ]; then
        stat -f %z "$1" 2>/dev/null || echo 0
    else
        stat -c %s "$1" 2>/dev/null || wc -c < "$1" | tr -d '[:space:]'
    fi
}

sha256_file() {
    if command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | awk '{print $1}'
    else
        sha256sum "$1" | awk '{print $1}'
    fi
}

curl_hf() {
    dest="$1"
    url="$2"
    if [ -n "${HF_TOKEN:-}" ]; then
        curl -fL --retry 3 --progress-meter -C - -H "Authorization: Bearer $HF_TOKEN" -o "$dest" "$url"
    else
        curl -fL --retry 3 --progress-meter -C - -o "$dest" "$url"
    fi
}

fetch_pinned() {
    name="$1"
    expected_bytes="$2"
    expected_sha="$3"
    target="$DEST_DIR/$name"
    part="$target.part"
    hash_file="$target.sha256"
    url="https://huggingface.co/$ASSET_REPO/resolve/$ASSET_REV/$name"

    if [ -s "$target" ] && [ "$(file_size "$target")" = "$expected_bytes" ]; then
        actual_sha=$(sha256_file "$target")
        if [ "$actual_sha" = "$expected_sha" ]; then
            if [ ! -r "$hash_file" ] || [ "$(cat "$hash_file" 2>/dev/null || true)" != "$expected_sha" ]; then
                printf '%s\n' "$expected_sha" > "$hash_file"
            fi
            echo "pi-kami assets: verified $name ($target)"
            return 0
        fi
        echo "pi-kami assets: existing $name failed SHA-256; refreshing" >&2
    fi

    if [ -e "$part" ] && [ "$(file_size "$part")" -gt "$expected_bytes" ]; then
        rm -f "$part"
    fi

    echo "pi-kami assets: fetching $name ($expected_bytes bytes)..."
    curl_hf "$part" "$url"

    got_bytes=$(file_size "$part")
    if [ "$got_bytes" != "$expected_bytes" ]; then
        rm -f "$part"
        echo "pi-kami assets: $name size mismatch ($got_bytes != $expected_bytes); existing file preserved" >&2
        return 1
    fi

    actual_sha=$(sha256_file "$part")
    if [ "$actual_sha" != "$expected_sha" ]; then
        rm -f "$part"
        echo "pi-kami assets: $name SHA-256 mismatch ($actual_sha != $expected_sha); existing file preserved" >&2
        return 1
    fi

    mv -f "$part" "$target"
    printf '%s\n' "$expected_sha" > "$hash_file"
    echo "pi-kami assets: ready $target"
}

fetch_pinned "$BASE_FILE" "$BASE_BYTES" "$BASE_SHA256"
fetch_pinned "$CAST_FILE" "$CAST_BYTES" "$CAST_SHA256"

if [ "$WITH_MASK" = "1" ]; then
    fetch_pinned "$MASK_FILE" "$MASK_BYTES" "$MASK_SHA256"
fi

if [ "$WITH_ERASURE" = "1" ]; then
    fetch_pinned "$ERASURE_FILE" "$ERASURE_BYTES" "$ERASURE_SHA256"
fi
