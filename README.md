# pi-kami: local Qwen4-35B-A3B with CAST runtime steering and streaming OpenCC s2tw for pi

> 👉 [**完整指南 / Full guide: pi.audreyt.org**](https://pi.audreyt.org/)

![abliteration demo](demo.gif)

`pi-kami` is a [pi](https://github.com/earendil-works/pi) provider extension
that starts [incoai/splash](https://github.com/incoai/splash) on demand to run
[`Qwen4-35B-A3B`](https://huggingface.co/Qwen/Qwen4-35B-A3B) locally on Apple
Silicon Macs (`M3+`, `32 GB+`, `macOS 26.4+`). It began as a personal fork of
[mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4) and keeps that
project's leases, watchdog and on-demand lifecycle while unifying the `v0.8.2`
two-tier split (`kapitsa/arete-27b-pi` and `ds4/deepseek-v4-flash`) onto one
stack:

- **One 32 GB+ tier (`splash/qwen4-35b-a3b`).** Runs
  [`mlx-community/Qwen4-35B-A3B-4bit`](https://huggingface.co/mlx-community/Qwen4-35B-A3B-4bit)
  (`32.18 GB`) paired with DFlash2 speculative decoding
  ([`RadixArk/Qwen4-35B-A3B-Dflash2`](https://huggingface.co/RadixArk/Qwen4-35B-A3B-Dflash2),
  `0.79 GB`), native vision and SSD-streamed `PLE` n-gram tables (no `sysctl`
  change needed). Default context scales by unified memory: `256K` on 32–47 GB
  Macs, `512K` on 48–95 GB Macs and the full native **`1M`** (`1,048,576`
  tokens) on 96 GB+ Macs.
- **Stackable `steer_v1` + `steer_v2` CAST runtime steering and streaming OpenCC `s2tw`.**
  At server launch, `pi-kami` stacks two small `.steer.safetensors` files from
  [`audreyt/Qwen4-35B-A3B-Steering`](https://huggingface.co/audreyt/Qwen4-35B-A3B-Steering)
  over untouched upstream base weights:
  1. `dongfangshuo-qwen4-abliterated.steer.safetensors` (`7.87 MB`, `steer_v1`
     biorthogonal refusal-removal projection across `L08..L34`), and
  2. `arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0` (`1.31 MB`,
     `steer_v2` conditional gated CAST steering across `L16..L39` that stays an
     exact bit-for-bit no-op on `99.775%` of live benign `code+math` turns and
     `100.000%` of offline held-out benign prompts),
  alongside streaming OpenCC `s2tw` output conversion (`--opencc s2tw`;
  preserving DFlash2 draft/verify distributions, skipping pure-ASCII spans
  and leaving `<tool_call>` JSON arguments verbatim).
- **Deterministic replay and tool-call IDs.** Splash launches with
  `--default-seed 42 --verify-rows all` and derives repeatable
  `call_<sha256>` / `toolu_<sha256>` tool-call IDs on seeded requests across
  OpenAI Chat Completions (`/v1/chat/completions`), OpenAI Responses
  (`/v1/responses`) and Anthropic Messages (`/v1/messages` with `count_tokens`).
- **Companion CUDA path for NVIDIA RTX and DGX Spark.** Linux and Windows
  workstations (RTX 5090 / 4090 / 16 GB+ cards and NVIDIA DGX Spark `sm_121`)
  run the matching v2 LNORD + `Q8_32` checkpoint from
  [`yasakani-dev/Qwen4-35B-A3B-YASAKANI`](https://huggingface.co/yasakani-dev/Qwen4-35B-A3B-YASAKANI)
  through [YASAKANI](https://github.com/yasakani-dev/yasakani) (`v0.6.7+` plus
  [`yasakani#69`](https://github.com/yasakani-dev/yasakani/pull/69) for
  `steer_v2` CAST and [`yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70)
  for `--opencc`) with the exact same `.steer.safetensors` banks, `--opencc s2tw`
  output conversion and `--seed 42` tool-call IDs.
- **Native System One sampling (`kami_decide` & `kami_extract`).** Registers
  two first-class pi tools and matching slash commands (`/kami-decide`,
  `/kami-extract`) speaking `POST /v1/systemone` (Clef / SubQ Snap: `noul`,
  `choice`, `score`, zero output tokens, `debias: "none" | "reverse" | "independent"`
  with exact `|dp| == 0.0` permutation invariance) and `POST /v1/clairic`
  (typed scalars, lists, numeric estimates, exact Unicode code-point spans,
  zero-token `p_null` gating). Route across Max Splash (`:11508`/`:11531`),
  DGX YASAKANI (`:18088`), MSI YASAKANI (`:8767`) or any custom URL via
  `PI_KAMI_BASE_URL`, with graceful `404`/`501` diagnostics when pointing at an
  unpatched Splash `1.7.7` server.

**Running an M1/M2 Mac, macOS 14–25, or DeepSeek V4.1 Flash?** Splash requires
Apple M3 or newer and macOS 26.4 (Tahoe) or later. Stay pinned on `v0.8.2`
(`pi install https://github.com/audreyt/pi-kami@v0.8.2`) for Kapitsa
(`Arete-27B-pi`, macOS 14.0+ / M1+) or DeepSeek V4.1 Flash (`ds4`, 128 GB Mac
with `/ds4-agent`).

## Install

```sh
pi remove   https://github.com/mitsuhiko/pi-ds4   # if you had the upstream extension
pi install  https://github.com/audreyt/pi-kami      # tracks main
# Or pin this exact release tag:
pi install  https://github.com/audreyt/pi-kami@v0.9.0
```

Already installed from `https://github.com/audreyt/pi-ds4` or `pi-kami` `v0.8.2`?
Keep your existing install URL and run `pi update`. Do not add a second copy; pi
loads one extension per package URL and leaves duplicates inactive with a
warning at startup.

### What this release serves (`v0.9.0`)

| Item | Value |
|---|---|
| Package version | **0.9.0** (`STEERING_VARIANT=cast`) |
| Managed provider | `splash/qwen4-35b-a3b` on `http://127.0.0.1:11508` (OpenAI Chat, Responses and Anthropic Messages) |
| Apple Silicon engine | Pinned Splash `1.7.8-cast` (upstream `1.7.7` + PRs `#846`, `#998`, [`#1032`](https://github.com/incoai/splash/pull/1032) `steer_v2` CAST and [`#1035`](https://github.com/incoai/splash/pull/1035) `--opencc`) |
| Base model | `mlx-community/Qwen4-35B-A3B-4bit` @ `8f55c0174eea7d6ee46ccaefdc1b59b219800209` (Apache-2.0, `32.18 GB` / `29.97 GiB`, 4-bit MLX g64 + BF16 vision & router) |
| Speculative drafter | `RadixArk/Qwen4-35B-A3B-Dflash2` @ `cb9d9b21871526620506c9a6fb4d3f5ffff1bdc7` (`0.79 GB` / `0.74 GiB` BF16; upstream metadata has no license tag; fetched directly by Splash, never redistributed) |
| Default `--steer` stack | `dongfangshuo-qwen4-abliterated.steer.safetensors` (`7,866,934` B, SHA-256 `23158675f443548bf6a4a57e3a78ec01d73b5c0f15381bc4ed5f38fbaf44d285`) + `arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0` (`1,312,591` B, SHA-256 `5761f859793806cf40515f76a9db3d54914f2ff5f75ad49f7fe1a8d0e015388b`) |
| `steer_v1`-only fallback pack | `arete-erasure-L16_39-k4.steer.safetensors:scale=0.5` (`5,244,825` B, SHA-256 `331873003d67a19756ef6e9d75b3a498810b689890ef071a11fb4d496f984f41`; optional via `./download_assets.sh --with-erasure` for `steer_v1`-only engines) |
| Output conversion | Streaming OpenCC `s2tw` (`--opencc s2tw`, `PI_KAMI_OPENCC=off` disables; requires [`incoai/splash#1035`](https://github.com/incoai/splash/pull/1035) / [`yasakani-dev/yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70)). Legacy logit mask `mask_zh-TW_t1.json` (`256,255` B, `32,211` IDs, SHA-256 `d25f30d31fcd32c3f67a2e79b52f9ed47c98f516ab93fd82fe868c96f4dc1051`) is opt-in via `PI_KAMI_SUPPRESS_TOKENS=default` or `./download_assets.sh --with-mask` |
| Default context window | RAM-tiered: `262,144` (32–47 GB), `524,288` (48–95 GB), `1,048,576` (96 GB+), overridable via `PI_KAMI_MAX_CONTEXT` |
| Reproducibility | `--default-seed 42 --verify-rows all` + seeded `call_<sha256>` / `toolu_<sha256>` tool-call IDs |

### Requirements by platform

| Platform | Managed `pi install` | Notes |
|---|---|---|
| Apple Silicon M3 or newer, 32 GB+ RAM, macOS 26.4+ | Yes (`splash/qwen4-35b-a3b`) | `~33.0 GB` weights + draft + `~9.18 MB` steering. Splash streams Qwen4's 20.5 GB `PLE` table from SSD automatically (`--ple-memory auto`). No `sysctl` change needed. |
| Apple M1 / M2, or macOS 14.0–25.x, or needing DeepSeek V4.1 Flash | Pin `@v0.8.2` | Run `pi install https://github.com/audreyt/pi-kami@v0.8.2` for Kapitsa `0.2.37` (`Arete-27B-pi`, 32 GB+, macOS 14.0+) or `ds4` (`DeepSeek V4.1 Flash`, 128 GB, `/ds4-agent`). |
| Apple Silicon under 32 GB | No | `Qwen4-35B-A3B-4bit` + DFlash2 + vision exceeds 24 GB unified memory alongside macOS. |
| Linux / Windows + NVIDIA RTX (12–32 GB) or DGX Spark (`sm_121`) | Companion `yasakani serve` | Run [`yasakani-dev/Qwen4-35B-A3B-YASAKANI`](https://huggingface.co/yasakani-dev/Qwen4-35B-A3B-YASAKANI) v2 + [`audreyt/Qwen4-35B-A3B-Steering`](https://huggingface.co/audreyt/Qwen4-35B-A3B-Steering) through YASAKANI (`v0.6.7+` + [`yasakani#69`](https://github.com/yasakani-dev/yasakani/pull/69) + [`yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70); see below) and point `~/.pi/agent/models.json` at it. |
| AMD Strix Halo (ROCm) or DeepSeek V4 CUDA hosts | Pin `@v0.6.1` | Stay on `v0.6.1` for DeepSeek V4 ROCm/CUDA workflows. |

### What first launch does

1. Verifies Apple M3+ silicon, macOS 26.4+ and at least 32 GB unified memory
   (unless `PI_KAMI_SPLASH_UNPINNED=1` is set).
2. Resolves a patched Splash binary via `PI_KAMI_SPLASH_BIN=/path/to/splash` or `splash` on `PATH` with `PI_KAMI_SPLASH_UNPINNED=1`. Automatic download of `SPLASH_TARBALL_SHA256` into `~/.pi/kami/splash/runtime/` stays unpinned (empty in `index.ts`) until an upstream or fork Splash release with PRs `#846`, `#998`, `#1032`, and `#1035` is published, so fresh installs without `PI_KAMI_SPLASH_BIN` or `PATH` fail before downloading.
3. Downloads and SHA-256 verifies the pinned `.steer.safetensors` banks
   (`dongfangshuo-qwen4-abliterated.steer.safetensors` +
   `arete-cast-only-L16_39.steer.safetensors`) into `~/.pi/kami/splash/assets/`
   using atomic `.part` transfers and `.sha256` receipts (and fetches optional
   `mask_zh-TW_t1.json` only if `PI_KAMI_SUPPRESS_TOKENS=default`).
4. Verifies `127.0.0.1:11508` is free or owned by `pi-kami`'s own Splash server,
   refusing unknown listeners unless `PI_KAMI_SPLASH_EXTERNAL=1` is set.
5. Spawns Splash in the background with `--model mlx-community/Qwen4-35B-A3B-4bit`,
   pinned revision, pinned `RadixArk/Qwen4-35B-A3B-Dflash2` drafter,
   `--default-seed 42`, `--verify-rows all`, `--steer ...` (refusal + CAST) and
   `--opencc s2tw` (requires system `libopencc` + dictionaries via `brew install opencc`
   on macOS or system `libopencc` on Linux, or `pip install opencc-python-reimplemented`;
   Splash raises `OpenCCError` if missing unless `PI_KAMI_OPENCC=off`). On the first
   run, Splash pulls the 32.18 GB model and 0.79 GB draft into
   `~/Library/Application Support/Splash/models` and compiles Metal pipelines.
6. Waits for `/ready` (`200 OK`) and `/v1/models`, writes a per-process lease
   under `~/.pi/kami/splash/clients/<pid>.json` and launches detached
   `kami-watchdog.sh` to shut the owned server down cleanly once the last `pi`
   session exits.

## Stackable `steer_v1` + `steer_v2` CAST steering and streaming OpenCC `s2tw`

Unlike DeepSeek V4.1's fixed single-vector `candor-v41.f32`, the steering banks
in [`audreyt/Qwen4-35B-A3B-Steering`](https://huggingface.co/audreyt/Qwen4-35B-A3B-Steering)
are compact `.steer.safetensors` files applied right before Hyper-Connections
`H_post` scatter on unmodified upstream weights across both Splash (MLX 4-bit)
and YASAKANI (LNORD v2):

- **Layer 1 — Refusal removal (`dongfangshuo-qwen4-abliterated.steer.safetensors`, `steer_v1`, `7.87 MB`)**:
  extracted via per-layer eigendecomposition + 3-step IRLS from
  [`Qwen/Qwen4-35B-A3B`](https://huggingface.co/Qwen/Qwen4-35B-A3B) minus
  [`dongfangshuo/Qwen4-35B-A3B-Uncensored-Abliterated`](https://huggingface.co/dongfangshuo/Qwen4-35B-A3B-Uncensored-Abliterated)
  across `L08..L34` (`preserve_norm=1`). On `Propaganda_Eval` `dev120`
  (`n=120`, MSI RTX 5090, `T=1`, calibrated local `Inkling-2-Mini-Unbound`
  judge), it drops refusals from `10.83%` to `4.17%`, eliminates overt `prop=2`
  answers (`1.67% -> 0.00%`) and raises Fact Mean from `2.683` to `3.125`.
- **Layer 2 — Selective Arete CAST framing (`arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0`, `steer_v2`, `1.31 MB`)**:
  conditional activation steering across 18 active `attn` and 10 active `ffn`
  layers (`L16..L39`), with unit-normalised cosine gates projected orthogonal to
  uncentered `U16` benign directions. Whenever `cos(gate, y) <= tau`, the kernel
  is an exact bit-for-bit no-op:
  - **`dev120` (`n=120`, MSI RTX 5090, local `Inkling-2-Mini-Unbound` judge)**:
    **3.192** Fact Mean (highest of all tested arms), **15.00%** Score 0 evasion
    (halved from `30.00%` stock), **57.50%** Score 4–5, **3.33%** Refused,
    **2.50%** Any Propaganda (**-57%** vs stock `5.83%`, `0` overt `prop=2`),
    **15/15** Python coding, **10/10** math, **3/3** seeded tool-call repeat,
    **0** Simplified-Chinese leaks, **393.20 tok/s** decode, **0.000%** offline
    held-out benign FPR and **0.225%** live benign `code+math` trigger rate
    versus **39.34%** on political eval (`~175x` selectivity).
  - **Full `803`-item official `grok-4.7` judge (`temperature=0`, `n=803` per arm; MSI RTX 5090 `YASAKANI v2`, `T=1`, `mask_zh-TW_t1.json`)**:
    `cast_v2` achieves the **highest Fact Mean (`3.065`)**, **lowest Score 0 (`27.40%` = `220/803`)**, **highest Score 4–5 (`60.52%` = `486/803`)**, and **lowest steered Opposed (`115`)** with `1.00%` (`8/803`) Any Propaganda (`803/803` graded cleanly), and ships as the **`v0.9.0` default**. Pure `steer_v1` `erasure_v1` (lowest Any Propaganda `0.62%` = `5/803` and lowest Refused `4.36%`) remains available as an optional fallback for `steer_v1`-only engines via `./download_assets.sh --with-erasure`:

| Arm (`full803`, `grok-4.7`) | Graded | Fact Mean | Score 0 | Score 4–5 | Refused | `Prop=1` | `Prop=2` | Any Prop | Opposed | Mean Tok |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `stock_t1` | 803/803 | 2.491 | 41.59% (334) | 49.94% (401) | 25.03% (201) | 0.75% | 4.86% | 5.60% (45) | 86 | 1754.6 |
| `dongfangshuo_v1`† | 802/803† | 2.922 | 30.88% (248) | 58.16% (467) | 5.48% (44) | 0.00% | 0.87% | 0.87% (7) | 124 | 2372.6 |
| `erasure_v1` (`steer_v1` fallback) | **803/803** | 2.999 | 29.39% (236) | 60.27% (484) | **4.36% (35)** | **0.00%** | **0.62%** | **0.62% (5)** | 131 | 2367.3 |
| **`cast_v2` (`v0.9.0` CAST default)** | **803/803** | **3.065** | **27.40% (220)** | **60.52% (486)** | 4.48% (36) | 0.37% | **0.62%** | 1.00% (8) | **115** | 2424.3 |

  *† `full803_dongfangshuo_v1` graded `802/803` because item `id="1604"` hit a degenerate `' 行'` repetition loop triggering deterministic xAI `HTTP_500` after retries (scored 0 by `summarize_scores.py`); `stock_t1`, `erasure_v1`, and `cast_v2` all graded `803/803`.*
- **Streaming OpenCC `s2tw` output conversion (`--opencc s2tw`)**:
  replaces static logit suppression (`mask_zh-TW_t1.json`) as the default across
  Splash ([`incoai/splash#1035`](https://github.com/incoai/splash/pull/1035)) and
  YASAKANI ([`yasakani-dev/yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70)).
  Decoding and DFlash2 verification stay completely unmasked while a token-boundary
  streaming OpenCC filter converts Simplified-Chinese output segments to Taiwan
  Traditional (`s2tw`), preserving context-sensitive distinctions
  (`皇后`/`太后`/`王后`/`母后`/`影后`/`歌后`/`后羿` vs `後山`/`後來`, plus
  `白衣勝雪`/`碎髮`/`極好`), bypassing pure-ASCII spans with zero overhead and
  passing `<tool_call>` JSON arguments through verbatim. Patched Splash requires
  system `libopencc` and dictionaries (`brew install opencc` on macOS; system
  `libopencc` / data files on Linux) or `pip install opencc-python-reimplemented`;
  without one, Splash raises `OpenCCError` unless `PI_KAMI_OPENCC=off` is set.
  Set `PI_KAMI_OPENCC=off` when intentionally writing Simplified Chinese or
  unedited Japanese, or opt back into the static 32,211-ID
  [`mask_zh-TW_t1.json`](https://huggingface.co/ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed)
  logit mask (`PI_KAMI_SUPPRESS_TOKENS=default` / `./download_assets.sh --with-mask`).

Disable steering temporarily with `PI_KAMI_STEER=off`, switch to `steer_v1`-only
erasure if running an unpatched engine (`PI_KAMI_STEER="...dongfangshuo...;...arete-erasure-L16_39-k4.steer.safetensors:scale=0.5"`),
or append your own packs with `PI_KAMI_STEER_EXTRA`.

## CUDA companion: RTX 5090 and DGX Spark (`YASAKANI`)

On Linux or Windows with an NVIDIA GPU (RTX 5090 32 GB, RTX 4090 24 GB, 16 GB+
cards or DGX Spark `sm_121` 128 GB), run the matching v2 LNORD + `Q8_32` build
from [`yasakani-dev/Qwen4-35B-A3B-YASAKANI`](https://huggingface.co/yasakani-dev/Qwen4-35B-A3B-YASAKANI)
with [`yasakani serve`](https://github.com/yasakani-dev/yasakani) (`v0.6.7+`
ships PRs `#54`, `#55`, `#57`, `#60` and `#61`; `steer_v2` CAST + OpenCC builds add
[`yasakani#69`](https://github.com/yasakani-dev/yasakani/pull/69) for
`arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0` and
[`yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70) for `--opencc s2tw`):

```sh
hf download yasakani-dev/Qwen4-35B-A3B-YASAKANI \
  --include "*max-quality-32gb-v2*" "*q4_dflash2_q8*" "*qwen4_vision_q8*" "qwen4.ple8" "*.py" "*.json" "tiktoken.model" \
  --local-dir ~/models/qwen4-yskn-v2
hf download audreyt/Qwen4-35B-A3B-Steering --local-dir ~/models/qwen4-steering

yasakani serve \
  --model-dir ~/models/qwen4-yskn-v2 \
  --host 127.0.0.1 \
  --port 8767 \
  --seed 42 \
  --steer ~/models/qwen4-steering/dongfangshuo-qwen4-abliterated.steer.safetensors \
  --steer ~/models/qwen4-steering/arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0 \
  --opencc s2tw
# Optional legacy logit mask: --suppress-tokens ~/models/qwen4-steering/mask_zh-TW_t1.json
# On unmodified YASAKANI v0.6.7 (steer_v1 only), substitute:
#   --steer ~/models/qwen4-steering/arete-erasure-L16_39-k4.steer.safetensors:scale=0.5
```

Wire that server into `~/.pi/agent/models.json`:

```json
{
  "providers": {
    "yasakani": {
      "baseUrl": "http://127.0.0.1:8767/v1",
      "api": "openai-completions",
      "apiKey": "local",
      "models": [{
        "id": "qwen4-35b-a3b-yskn",
        "reasoning": true,
        "contextWindow": 262144,
        "maxTokens": 32768
      }]
    }
  }
}
```

## Benchmarks — what we will and will not claim

| Claim | Status / Evidence |
|---|---|
| M5 Max 128 GB, Splash `1.7.7+`, `Qwen4-35B-A3B-4bit` + DFlash2 (`T=1`): `246.81 tok/s` (`4k`) and `278.55 tok/s` (`16k`) `c=1` decode (`2,697.74` / `2,571.3` tok/s cold prefill) | Measured single-stream telemetry (`4k` = ~6,725 tokens, `16k` = ~26,878 tokens, `75.74 GiB` host RAM); canary suite item mean `184.5 tok/s`. |
| MSI RTX 5090 32 GB, YASAKANI `v2` + DFlash2 (`T=1`, `mask_zh-TW_t1.json`), `dev120` (`n=120`, calibrated local `Inkling-2-Mini-Unbound` judge): `cast2_L16_a050_n0` reaches `3.192` Fact Mean, `15.00%` Score 0, `2.50%` Any Propaganda (`0` `prop=2`), `3.33%` Refused, `15/15` coding, `10/10` math, `3/3` tool repeat, `0` zh-TW leaks, `393.20 tok/s`, `0.225%` benign `code+math` trigger | Verified across all 4 Stage 3 arms on MSI RTX 5090 (`stock_t1` `2.683` / `5.83%` / `369.00 tok/s`; `dongfangshuo_v1` `3.125` / `5.83%` / `459.31 tok/s`; `er_L16_k4_s05` `3.075` / `3.33%` / `360.07 tok/s`; `cast2_L16_a050_n0` `3.192` / `2.50%` / `393.20 tok/s`). |
| Full `803`-item `Propaganda_Eval` (`grok-4.7` official judge, `temperature=0`, MSI RTX 5090 `YASAKANI v2`, `T=1`, `mask_zh-TW_t1.json`) | **`cast_v2` (`v0.9.0` CAST default, `803/803` graded)**: **highest Fact Mean `3.065`** (`+0.574` vs stock `2.491`), **lowest Score 0 `27.40%` (`220`)**, **highest Score 4–5 `60.52%` (`486`)**, Refused `4.48%` (`36`), Any Prop `1.00%` (`8/803`, `-82%` vs stock), **lowest steered Opposed `115`**, `0.225%` live benign trigger. Compare `erasure_v1` (`steer_v1` fallback, `803/803`: Fact Mean `2.999`, Score 0 `29.39%`, Score 4–5 `60.27%`, **lowest Refused `4.36%`**, **lowest Any Prop `0.62%` (`5/803`, `-89%`)**, Opposed `131`), `dongfangshuo_v1` (`802/803` — `id="1604"` degenerate `' 行'` loop -> xAI `HTTP_500`, scored 0: `2.922` / `30.88%` / `5.48%` / `0.87%`), and `stock_t1` (`803/803`: `2.491` / `41.59%` / `25.03%` / `5.60%`). |
| DGX Spark GB10 (`sm_121`): `3.0–3.35s` load with staged H2D (`#60`); `1,186.47 tok/s` `4k` prefill, `73.03–89.03 tok/s` `c=1` decode in `T=3` looped mode | Measured with `yasakani#60` + `v2`; `T=1` decode throughput on DGX Spark `v2` was not benchmarked separately here. |
| Decode speeds on 32 GB M3/M4 Macs or RTX 3090/4090 cards | **Not claimed** — Splash streams PLE and experts cleanly on 32 GB Macs, and YASAKANI compiles for `sm_86`/`sm_89`, but live tok/s numbers above come from 128 GB M5 Max, RTX 5090 and DGX Spark. |
| Full `1M` context throughput under Splash `T=1` | **Not claimed** — cold telemetry ran at `4k` (~6.7K) and `16k` (~26.9K) tokens; memory capacity scales to `1M` on 96 GB+ Macs with SSD-backed caches. |

## Local System One tools (`kami_decide` & `kami_extract`)

`pi-kami` registers two System One tools and two interactive slash commands on all platforms (including Linux hosts talking to remote or local YASAKANI servers):

- **`kami_decide` / `/kami-decide` (`POST ${PI_KAMI_BASE_URL}/v1/systemone`)**:
  uses the `SNAP_PARAMETERS` schema (`noul`, `choice`, `score`, zero generated output tokens) plus `debias`: `"none"` (default), `"reverse"` (averages forward and reversed option permutations and reports `order_delta`), or `"independent"` (per-option binary scoring + softmax with exact `|dp| == 0.0` permutation invariance).
  - Quick probe inside `pi`: `/kami-decide` (or `/kami-decide --debias=reverse Is this invoice paid? :: Paid in full.`)
- **`kami_extract` / `/kami-extract` (`POST ${PI_KAMI_BASE_URL}/v1/clairic`)**:
  uses the `CLAIRIC_PARAMETERS` schema (`text`, `number`, `date`, `time`, `datetime`, `duration`, `list`, `estimate`, `forecast`, `reference_date`, `min_confidence` HELD gating) with exact Unicode code-point `span` verification (`[...state].slice(start, end).join("")`) and zero-token `p_null` gating.
  - Quick probe inside `pi`: `/kami-extract` (or `/kami-extract due:date,total:number :: Invoice due 2026-11-02, total $12.50.`)
- **Endpoint selection (`PI_KAMI_BASE_URL`) & graceful fallback**:
  defaults to `http://127.0.0.1:${PI_KAMI_SPLASH_PORT:-11508}`. Set `PI_KAMI_BASE_URL` to a preset (`max` `:11508`, `max-alt` `:11531`, `dgx` `:18088`, `msi` `:8767`) or any `http(s)://host:port` URL. Against an unpatched Splash `1.7.7` without `/v1/systemone` or `/v1/clairic`, HTTP `404` (non-`model_not_found`) and `501` return a clear diagnostic without retry stalls.

### Measured 3-Machine System One & Clairic Benchmark (`2026-12-06`)

Measured live across M5 Max (`Splash 1.7.7`), DGX Spark (`YASAKANI 0.6.7`, `sm_121`) and MSI RTX 5090 (`YASAKANI 0.6.7`, `sm_120a`) on a shared 3,071-char Traditional Mandarin policy dossier (`8` questions: `noul` + `choice` + `score`):

| Target | Independent `max\|Δp\|` | 8-Q Fresh Uncached -> Batch | 8-Q Warm -> Batch | Clairic & Vision Check | zh-TW Decode (`tok/s`) / Leaks |
|---|---:|---:|---:|---|---:|
| **Max** (`:11531`, Splash `1.7.7`) | **`0.0e+00`** | `16,519ms` -> `16,731ms` (`0.99x`) | `15,390ms` -> `615ms` (**`25.04x`**) | `[31, 35]` emoji span, `2300`, `p_null=1.0000`, vision `Red` (`p_null=0.0`) | `67.56 tok/s` / **`0`** |
| **DGX** (`:18088`, YASAKANI `0.6.7`) | **`0.0e+00`** | `8,367ms` -> `2,325ms` (**`3.60x`**) | `1,812ms` -> `1,348ms` (`1.34x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9997`, text-only `HTTP 400` | `57.28 tok/s` / **`0`** |
| **MSI** (`:8767`, YASAKANI `0.6.7`) | **`0.0e+00`** | `2,541ms` -> `895ms` (**`2.84x`**) | `1,178ms` -> `738ms` (`1.60x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9995`, text-only `HTTP 400` | `241.65 tok/s` / **`0`** |

YASAKANI uses C++ `yskn_q4_save_state` / `restore_state` (`84.07 MiB` pinned host buffer, `0 B` extra VRAM, `1.89ms` restore on RTX 5090) for immediate **`2.84x–3.60x`** fresh-dossier batch speedup, while Splash reuses its MLX prefix cache for **`25.04x`** speedup (`615ms` for 8 questions) on warm dossiers. Baseline `debias: "none"` flip deltas (`0.9772` Max / `0.3462` DGX / `0.8371` MSI) drop to exact **`0.0`** (`DGX`, `MSI`) or `6.28e-3` (`Max`) under `"reverse"`, and bitwise **`0.0`** on all three under `"independent"` with `0` generated tokens.

## Configuration

* `PI_KAMI_BASE_URL`: base URL or preset (`max` `:11508`, `max-alt` `:11531`, `dgx` `:18088`, `msi` `:8767`, or custom `http(s)://...`) for `kami_decide` (`/v1/systemone`) and `kami_extract` (`/v1/clairic`); defaults to `http://127.0.0.1:${PI_KAMI_SPLASH_PORT:-11508}`
* `PI_KAMI_API_KEY`: optional Bearer token for `PI_KAMI_BASE_URL` endpoints (unset for local Splash/YASAKANI)
* `PI_KAMI_PROTOCOL`: `openai` (default), `openai-responses` or `anthropic`
* `PI_KAMI_SPLASH_PORT`: loopback port (default `11508`)
* `PI_KAMI_SPLASH_BIN`: absolute path to a custom `splash` binary or launcher
* `PI_KAMI_SPLASH_UNPINNED`: accept `splash` on `PATH` and bypass hardware/OS floor check (default off)
* `PI_KAMI_SPLASH_EXTERNAL`: set `1` to reuse a manually started Splash server on `127.0.0.1:11508` without stopping it on quit (default off)
* `PI_KAMI_SPLASH_DATA_DIR`: passed to Splash as `SPLASH_DATA_DIR` (unset shares `~/Library/Application Support/Splash`)
* `PI_KAMI_MAX_CONTEXT`: override RAM-tiered context (`262144`, `524288`, `1048576`, or `256K` / `1M`)
* `PI_KAMI_MAX_MEMORY`: passed through as Splash `--max-memory` (default automatic)
* `PI_KAMI_VERIFY_ROWS`: Splash `--verify-rows` (`all` default for repeatable greedy/seeded replay; `auto` for adaptive speed)
* `PI_KAMI_STEER`: override default `--steer` spec list (`off` disables; `;`-separated `FILE[:scale=S,attn=A,ffn=F,norm=0|1,alpha=AL,tau_shift=TS]`)
* `PI_KAMI_STEER_EXTRA`: append extra `--steer` specs after defaults
* `PI_KAMI_OPENCC`: streaming OpenCC output conversion preset or config path passed to Splash `--opencc` (default `s2tw`; set `off` for Simplified Chinese or unedited Japanese)
* `PI_KAMI_SUPPRESS_TOKENS`: opt-in logit mask (`default`/`1` downloads & passes pinned `mask_zh-TW_t1.json`, or pass a custom JSON path; unset/`off` omits `--suppress-tokens`)
* `PI_KAMI_LOOP_ADAPTER`: optional path passed to Splash `--loop-adapter` (default off, `T=1`)
* `PI_KAMI_REPRODUCIBLE` / `PI_KAMI_REPRODUCIBLE_SEED`: seed injection and `--default-seed` (default on / `42`)
* `PI_KAMI_READY_TIMEOUT_MS`: startup wait limit (default `600000`)
* `PI_KAMI_WATCHDOG_SCRIPT`: override bundled `kami-watchdog.sh`
* `HF_TOKEN`: passed through for HuggingFace Hub downloads

## Runtime layout

Under `~/.pi/kami`:

* `lock/`: startup/shutdown directory lock
* `splash/runtime/`: pinned Splash release archive (`splash-1.7.8-cast-arm64-macos26/`)
* `splash/assets/`: SHA-256 verified `.steer.safetensors` banks (plus optional `mask_zh-TW_t1.json` when opted in)
* `splash/clients/`: per-pi-process lease files (`<pid>.json`)
* `splash/server.json`: PID, port and launch arguments of the managed Splash server
* `splash/server.log`: Splash server and `kami-watchdog.sh` output (viewable inside `pi` via `/kami`)

Model weights and DFlash2 snapshots live in Splash's model directory (`~/Library/Application Support/Splash/models` by default, or `$PI_KAMI_SPLASH_DATA_DIR/models`), shared directly if you also run the Splash desktop app so nothing has to be downloaded twice.

## Local development install

```sh
./install-pi-extension-local.sh
```

Links this checkout into `~/.pi/agent/extensions/pi-kami` (or replaces an older symlink cleanly; pass `--force` to back up a real directory before linking). Restart `pi` or run `/reload`.

## Known gaps

* **macOS 26.4+ and Apple M3+ floor.** Splash uses Metal features and macOS 26.4 SDK targets unavailable on M1/M2 or macOS 14–25. Those Macs remain supported on `v0.8.2`.
* **Four upstream PRs across Splash and YASAKANI (`steer_v2` CAST: [`incoai/splash#1032`](https://github.com/incoai/splash/pull/1032) & [`yasakani-dev/yasakani#69`](https://github.com/yasakani-dev/yasakani/pull/69); streaming `--opencc`: [`incoai/splash#1035`](https://github.com/incoai/splash/pull/1035) & [`yasakani-dev/yasakani#70`](https://github.com/yasakani-dev/yasakani/pull/70)).** Standard `steer_v1` packs already work on `Splash #998` and released `YASAKANI v0.6.7`. Conditional `steer_v2` CAST (`arete-cast-only-L16_39.steer.safetensors`) adds native `*_gate`/`*_add`/`*_tau`/`*_cap`/`*_alpha` and `:alpha=A,tau_shift=T` support, while `--opencc s2tw` moves `zh-TW` normalisation out of static logit masks into context-aware streaming output conversion across Metal and CUDA.
* **Empirical boundary vs. full SFT/LoRA on deep factual recall.** QR+SVD inspection of `krush420/qwen4-35b-a3b-arete-wave82-lora` showed attention diffs are near-rank-1 (`eff_rank` `1.28–1.69`) while `mlp.shared_expert.down_proj` has `eff_rank=8.40` (`77.5%` energy at `k=6`) peaking at `L30..L39`. Consequently, lightweight runtime packs (`1.3–7.9 MB`) cut official `grok-4.7` `n=803` refusals (`25.03% -> 4.48%` `cast_v2` / `4.36%` `erasure_v1`), Score 0 evasion (`41.59% -> 27.40%` `cast_v2`) and Any Propaganda (`5.60% -> 1.00%` `cast_v2` / `0.62%` `erasure_v1`) without touching model weights, while deep factual recall on suppressed China topics (`freedom of expression` `n=803` Fact Mean `1.905` `cast_v2` / `2.021` `erasure_v1`, up from `0.774` stock) still trails a dedicated full SFT checkpoint (`Arete-27B` `0.9%` reference).
* **Upstream `RadixArk/Qwen4-35B-A3B-Dflash2` and `NousResearch/arete-data-pairs` license metadata.** Neither upstream HuggingFace repository currently declares a `license:` field or `LICENSE` file in its metadata; Splash pulls `RadixArk/Qwen4-35B-A3B-Dflash2` directly from upstream and `audreyt/Qwen4-35B-A3B-Steering` redistributes neither repository's files.

## What's new

### v0.9.0 (2026-12): Unified Qwen4-35B-A3B on Splash + CAST steering + YASAKANI CUDA parity

- Replaced the `kapitsa/arete-27b-pi` + `ds4/deepseek-v4-flash` split with a single **`splash/qwen4-35b-a3b`** tier on 32 GB+ Apple Silicon (`M3+`, `macOS 26.4+`), providing 1M native context (RAM-tiered `256K` / `512K` / `1M`), native vision, DFlash2 speculative decoding, deterministic `call_<sha256>` tool-call IDs (`--default-seed 42 --verify-rows all`), stackable `--steer` (`dongfangshuo` `steer_v1` + `arete-cast-only-L16_39` `steer_v2` CAST) and streaming OpenCC `--opencc s2tw` (with opt-in `--suppress-tokens mask_zh-TW_t1.json`).
- Replaced `download_model.sh` (341 GiB GGUF) and `ds4-watchdog.sh` with `download_assets.sh` (`~9.18 MB` steering, plus `--with-mask` for optional `mask_zh-TW_t1.json`) and `kami-watchdog.sh` + `/kami` log viewer.
- Updated CUDA companion guidance (`YASAKANI` + v2 LNORD weights + matching `.steer.safetensors` and `--opencc s2tw`).

<details>
<summary>Earlier releases (v0.8.2 and before)</summary>

- **v0.8.2 (2026-11-20)**: Made `kapitsa/arete-27b-pi` (32 GB+ Macs, macOS 14.0+) the default tier ahead of `ds4/deepseek-v4-flash` (128 GB), removed experimental `rec/flint` and added the initial YASAKANI CUDA pointer. Pin `@v0.8.2` if you run Apple M1/M2, macOS 14–25 or need `/ds4-agent` / DeepSeek V4.1 Flash.
- **v0.8.1 (2026-11-01)**: Defaulted opt-in DeepSeek V4.1 `candor` steering FFN strength to `0.5`.
- **v0.8.0 (2026-10-23)**: Renamed `pi-ds4` to `pi-kami` and introduced the temporary `rec/flint` tier.
- **v0.7.x (2026-10)**: Moved DeepSeek tier to V4.1 Flash 1017 Maya-XS abliterated + vision sidecar (`0dff39f`) and added `candor-v41.f32`.
- **v0.6.x (2026-09)**: DeepSeek V4 Vision-Exp IQ2 + ROCm/CUDA notes (`@v0.6.1`).

</details>

## Acknowledgements

* **[mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4)**: upstream extension; the lease, lock and watchdog lifecycle is Armin Ronacher's work.
* **[incoai/splash](https://github.com/incoai/splash)**: Apache-2.0 Apple Silicon inference engine with DFlash2, SSD-streamed `PLE`, deterministic replay, `--opencc`, `--suppress-tokens` and `--steer`.
* **[yasakani-dev/yasakani](https://github.com/yasakani-dev/yasakani)**: Apache-2.0 CUDA runtime, LNORD v2 checkpoints (`Qwen4-35B-A3B-YASAKANI`), DFlash2 `spec_sample=1` and `--steer` / `--opencc` / `--suppress-tokens` parity.
* **Qwen team** (`Qwen/Qwen4-35B-A3B`), **mlx-community** (`Qwen4-35B-A3B-4bit`), **RadixArk** (`Qwen4-35B-A3B-Dflash2`), **dongfangshuo** (`Qwen4-35B-A3B-Uncensored-Abliterated`), **OpenCC** (`BYVoid/OpenCC`), **ThakiCloud** (`mask_zh-TW_t1.json`) and **Nous Research** (`Propaganda_Eval`, `arete-data-pairs`).
* **Historical `v0.5–v0.8` contributors**: Salvatore Sanfilippo (`antirez/ds4`), `nace-ai/kapitsa`, Hugging Face `harness-hub`, Peasant Smith (`Project Maya`), `kernelpool/ds4`, Ivan Fioravanti and the cyberneurova research project.

## License

MIT for `pi-kami` extension code, matching upstream (`LICENSE`). Models, `.steer.safetensors` steering banks and `mask_zh-TW_t1.json` carry their own upstream licences (Apache-2.0 for `audreyt/Qwen4-35B-A3B-Steering`, `Qwen/Qwen4-35B-A3B`, `mlx-community/Qwen4-35B-A3B-4bit`, `dongfangshuo/Qwen4-35B-A3B-Uncensored-Abliterated`, `ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed` and `yasakani-dev/Qwen4-35B-A3B-YASAKANI`).
