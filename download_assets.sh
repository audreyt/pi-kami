#!/bin/sh
# audreyt/pi-kami asset fetcher (audreyt/ds4 primary engine + Splash opt-in).
#
# By default, downloads and verifies the lightweight (~9.18 MB) steering banks
# from audreyt/Qwen4-35B-A3B-Steering:
#
#   1. dongfangshuo-qwen4-abliterated.steer.safetensors (7,866,934 B, steer_v1)
#   2. arete-cast-only-L16_39.steer.safetensors         (1,312,591 B, steer_v2 CAST)
#   Optional (--with-mask / PI_KAMI_WITH_MASK=1, since streaming --opencc s2tw is default):
#   3. mask_zh-TW_t1.json                               (256,255 B, 32,211 IDs)
#   Optional (--with-erasure / PI_KAMI_WITH_ERASURE=1):
#   4. arete-erasure-L16_39-k4.steer.safetensors        (5,244,825 B, steer_v1 fallback)
#   Optional (--with-ds4-model / PI_KAMI_WITH_DS4_MODEL=1):
#   5. Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf + mmproj-BF16.gguf from audreyt/Qwen4-35B-A3B-DS4-GGUF
#      and RadixArk/Qwen4-35B-A3B-Dflash2 (config.json + model.safetensors) directly from upstream.
#
# Usage: download_assets.sh [--with-erasure] [--with-mask] [--with-ds4-model] [DEST_DIR]
set -eu

WITH_ERASURE="${PI_KAMI_WITH_ERASURE:-0}"
WITH_MASK="${PI_KAMI_WITH_MASK:-0}"
WITH_DS4_MODEL="${PI_KAMI_WITH_DS4_MODEL:-0}"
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
        --with-ds4-model|--with-model)
            WITH_DS4_MODEL=1
            shift
            ;;
        -h|--help)
            echo "usage: $0 [--with-erasure] [--with-mask] [--with-ds4-model] [DEST_DIR]" >&2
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

BACKEND="${PI_KAMI_BACKEND:-ds4}"
if [ -z "$DEST_DIR" ]; then
    case "$BACKEND" in
        splash|mlx) DEST_DIR="$HOME/.pi/kami/splash/assets" ;;
        *) DEST_DIR="$HOME/.pi/kami/ds4/assets" ;;
    esac
fi
ASSET_REPO="${PI_KAMI_STEERING_REPO:-audreyt/Qwen4-35B-A3B-Steering}"
ASSET_REV="${PI_KAMI_STEERING_REV:-main}"
DS4_MODEL_REPO="${PI_KAMI_DS4_MODEL_REPO:-audreyt/Qwen4-35B-A3B-DS4-GGUF}"
DS4_MODEL_REV="${PI_KAMI_DS4_MODEL_REV:-92c5a28e5797e3482f8306e9d5d40768d7a05ec1}"
DS4_DRAFT_REPO="RadixArk/Qwen4-35B-A3B-Dflash2"
DS4_DRAFT_REV="cb9d9b21871526620506c9a6fb4d3f5ffff1bdc7"

DS4_MODEL_FILE="Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf"
DS4_MODEL_BYTES=33249570816
DS4_MODEL_SHA256="${PI_KAMI_DS4_MODEL_SHA256:-2910e7a4b82ebeb7503a9e0696bf039d74fea4e4039b6a59ef60e3c5429a7b60}"

DS4_VISION_FILE="mmproj-BF16.gguf"
DS4_VISION_BYTES=902822144
DS4_VISION_SHA256="db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e"

DS4_DRAFT_CFG_FILE="config.json"
DS4_DRAFT_CFG_BYTES=2072
DS4_DRAFT_CFG_SHA256="62812584d0cb5a1824a8141d7996cd546a97df952fe785a8e6e0c07e96a0801f"

DS4_DRAFT_WT_FILE="model.safetensors"
DS4_DRAFT_WT_BYTES=790326352
DS4_DRAFT_WT_SHA256="50dd263ecee4e8e8ec26c1a7c3d3b9630450305483c35cad2f4b60cb7ad3dc9d"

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

fetch_repo_file() {
    repo="$1"
    rev="$2"
    out_dir="$3"
    name="$4"
    expected_bytes="$5"
    expected_sha="$6"
    target="$out_dir/$name"
    part="$target.part"
    hash_file="$target.sha256"
    url="https://huggingface.co/$repo/resolve/$rev/$name"

    mkdir -p "$out_dir"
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

fetch_pinned() {
    fetch_repo_file "$ASSET_REPO" "$ASSET_REV" "$DEST_DIR" "$1" "$2" "$3"
}

fetch_pinned "$BASE_FILE" "$BASE_BYTES" "$BASE_SHA256"
fetch_pinned "$CAST_FILE" "$CAST_BYTES" "$CAST_SHA256"

if [ "$WITH_MASK" = "1" ]; then
    fetch_pinned "$MASK_FILE" "$MASK_BYTES" "$MASK_SHA256"
fi

if [ "$WITH_ERASURE" = "1" ]; then
    fetch_pinned "$ERASURE_FILE" "$ERASURE_BYTES" "$ERASURE_SHA256"
fi

if [ "$WITH_DS4_MODEL" = "1" ]; then
    while [ "$DEST_DIR" != "/" ] && [ "${DEST_DIR%/}" != "$DEST_DIR" ]; do
        DEST_DIR="${DEST_DIR%/}"
    done
    case "$DEST_DIR" in
        */assets) MODEL_DIR="${DEST_DIR%/assets}/models" ;;
        *) MODEL_DIR="$DEST_DIR/models" ;;
    esac
    if [ -z "$DS4_MODEL_SHA256" ] || [ -z "$DS4_MODEL_REV" ]; then
        echo "pi-kami assets: DS4 model SHA-256 / revision not pinned yet" >&2
        exit 1
    fi
    fetch_repo_file "$DS4_MODEL_REPO" "$DS4_MODEL_REV" "$MODEL_DIR" "$DS4_MODEL_FILE" "$DS4_MODEL_BYTES" "$DS4_MODEL_SHA256"
    fetch_repo_file "$DS4_MODEL_REPO" "$DS4_MODEL_REV" "$MODEL_DIR" "$DS4_VISION_FILE" "$DS4_VISION_BYTES" "$DS4_VISION_SHA256"
    fetch_repo_file "$DS4_DRAFT_REPO" "$DS4_DRAFT_REV" "$MODEL_DIR/Qwen4-35B-A3B-Dflash2" "$DS4_DRAFT_CFG_FILE" "$DS4_DRAFT_CFG_BYTES" "$DS4_DRAFT_CFG_SHA256"
    fetch_repo_file "$DS4_DRAFT_REPO" "$DS4_DRAFT_REV" "$MODEL_DIR/Qwen4-35B-A3B-Dflash2" "$DS4_DRAFT_WT_FILE" "$DS4_DRAFT_WT_BYTES" "$DS4_DRAFT_WT_SHA256"
fi
