# pi-kami: local Qwen4-35B-A3B with CAST runtime steering and streaming OpenCC s2tw for pi

> 👉 [**完整指南 / Full guide: pi.audreyt.org**](https://pi.audreyt.org/)

![abliteration demo](demo.gif)

`pi-kami` is a [pi](https://github.com/earendil-works/pi) provider extension
that starts DwarfStar ([`audreyt/ds4`](https://github.com/audreyt/ds4) on the
`main` branch; C99/Metal/CUDA, default) or
[incoai/splash](https://github.com/incoai/splash) (`PI_KAMI_BACKEND=splash`
opt-in) on demand to run
[`Qwen4-35B-A3B`](https://huggingface.co/Qwen/Qwen4-35B-A3B) locally on Apple
Silicon Macs (`M1+`, `32 GB+`, `macOS 14+`) and Linux/NVIDIA CUDA hosts. It
began as a personal fork of [mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4)
and keeps that project's leases, watchdog and on-demand lifecycle while
integrating the `v0.8.2` two-tier split (`kapitsa/arete-27b-pi` and
`ds4/deepseek-v4-flash`) onto one shared Qwen4 stack:

- **One 32 GB+ tier (`ds4/qwen4-35b-a3b`, or `splash/qwen4-35b-a3b` opt-in).**
  By default runs
  [`audreyt/Qwen4-35B-A3B-DS4-GGUF`](https://huggingface.co/audreyt/Qwen4-35B-A3B-DS4-GGUF)
  (`Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf`, `33.25 GB` / `30.97 GiB`: `Q4_K`
  routed experts + `Q8_0` dense trunk + `Q4_0` `PLE` tables + BF16
  `mmproj-BF16.gguf` vision sidecar `902.8 MB`) paired with DFlash2 speculative
  decoding (`DS4_DFLASH2_TAP_MODE=4` pulling
  [`RadixArk/Qwen4-35B-A3B-Dflash2`](https://huggingface.co/RadixArk/Qwen4-35B-A3B-Dflash2),
  `0.79 GB`, directly from upstream) and native n-gram lookup
  (`--ngrams-in-ram` at `64 GB+` RAM; `--ssd-streaming` on macOS `< 48 GB`, `~14 GB`
  live Metal footprint with no `sysctl` change needed). Default `ds4` context
  scales by unified memory: `128K` on 32–47 GB Macs, `512K` on 48–95 GB Macs
  and **`1M`** (`1,048,576` tokens) on 96 GB+ Macs (Splash opt-in defaults to
  `256K` / `512K` / `1M` on `M3+`, `macOS 26.4+`).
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
- **Deterministic replay and tool-call IDs.** Both backends launch with
  `--default-seed 42 --verify-rows all` and derives repeatable
  `call_<sha256>` / `toolu_<sha256>` tool-call IDs on seeded requests across
  OpenAI Chat Completions (`/v1/chat/completions`), OpenAI Responses
  (`/v1/responses`) and Anthropic Messages (`/v1/messages` with `count_tokens`).
- **CUDA deployment (`YASAKANI v0.7.2` recommended vs portable `ds4 --cuda`).**
  For NVIDIA desktops and workstations (`RTX 5090`, `RTX 4090`, `16 GB+`
  cards and `DGX Spark` `sm_121`), official
  [`yasakani-dev/yasakani` `v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2)
  is the recommended primary CUDA engine — merging full `pi-kami` parity
  ([`#68`](https://github.com/yasakani-dev/yasakani/pull/68) `/v1/systemone`,
  `/v1/clairic`, `/v1/extract` & `x-verbatim-in`;
  [`#69`](https://github.com/yasakani-dev/yasakani/pull/69) `steer_v2` CAST;
  [`#70`](https://github.com/yasakani-dev/yasakani/pull/70) streaming `--opencc` / `YASAKANI_OPENCC`;
  [`#71`](https://github.com/yasakani-dev/yasakani/pull/71) experimental Vulkan 1.3 Qwen4 backend;
  [`#72`](https://github.com/yasakani-dev/yasakani/pull/72) AMD RDNA 4 `gfx12`;
  [`#73`](https://github.com/yasakani-dev/yasakani/pull/73) DFlash2 stability & Looped-Qwen4 `v2.2`)
  and reaching `475 / 716 tok/s` on RTX 5090 with the exact same
  `.steer.safetensors` banks and `--opencc s2tw`. Linux hosts can also
  auto-compile `audreyt/ds4 --cuda` directly from source as a self-contained
  single-GGUF / BF16-vision option.
- **Native System One sampling (`kami_decide` & `kami_extract`).** Registers
  two first-class pi tools and matching slash commands (`/kami-decide`,
  `/kami-extract`) speaking `POST /v1/systemone` (Clef / SubQ Snap: `noul`,
  `choice`, `score`, zero output tokens, `debias: "none" | "reverse" | "independent"`
  with exact `|dp| == 0.0` permutation invariance) and `POST /v1/clairic`
  (typed scalars, lists, numeric estimates, exact Unicode code-point spans,
  zero-token `p_null` gating). Route across local `ds4` (`:11508`), Max Splash
  (`:11531`), DGX YASAKANI (`:18088`), MSI YASAKANI (`:8767`) or any custom URL
  via `PI_KAMI_BASE_URL`, with graceful `404`/`501` diagnostics when pointing at
  an unpatched Splash (`1.7.7`/`1.7.8`) server.

**Need DeepSeek V4.1 Flash (`/ds4-agent`)?** Stay pinned on `v0.8.2`
(`pi install https://github.com/audreyt/pi-kami@v0.8.2`). `audreyt/ds4` in
`v0.9.0+` supports `M1+` and `macOS 14+` directly for `Qwen4-35B-A3B`!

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
| Package version | **0.9.0** (`STEERING_VARIANT=cast`, `DEFAULT_BACKEND=ds4`) |
| Managed provider | `ds4/qwen4-35b-a3b` on `http://127.0.0.1:11508` (`PI_KAMI_BACKEND=splash` selects `splash/qwen4-35b-a3b`) |
| Default engine (`ds4`) | Pinned [`audreyt/ds4`](https://github.com/audreyt/ds4) @ `main` (`M1+`/`macOS 14+`/`32 GB+` Metal, or Linux CUDA auto-built from source into `~/.pi/kami/ds4/runtime/src/ds4-server`) |
| Opt-in engine (`splash`) | Pinned Splash `1.7.8-cast` (upstream `1.7.7` + PRs `#846`, `#998`, [`#1032`](https://github.com/incoai/splash/pull/1032) `steer_v2` CAST and [`#1035`](https://github.com/incoai/splash/pull/1035) `--opencc`; requires `M3+`, `macOS 26.4+`) |
| Base model (`ds4`) | [`audreyt/Qwen4-35B-A3B-DS4-GGUF`](https://huggingface.co/audreyt/Qwen4-35B-A3B-DS4-GGUF) @ `92c5a28e5797e3482f8306e9d5d40768d7a05ec1` (`Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf`, Apache-2.0, `33,249,570,816` B / `30.97 GiB`, SHA-256 `2910e7a4b82ebeb7503a9e0696bf039d74fea4e4039b6a59ef60e3c5429a7b60`) + `mmproj-BF16.gguf` (`902,822,144` B / `861 MiB`, SHA-256 `db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e`) |
| Opt-in model (`splash`) | `mlx-community/Qwen4-35B-A3B-4bit` @ `8f55c0174eea7d6ee46ccaefdc1b59b219800209` (Apache-2.0, `32.18 GB` / `29.97 GiB`) |
| Speculative drafter | `RadixArk/Qwen4-35B-A3B-Dflash2` @ `cb9d9b21871526620506c9a6fb4d3f5ffff1bdc7` (`0.79 GB` / `790,326,352` B + `2,072` B `config.json`; upstream metadata has no license tag; fetched directly from upstream with `DS4_DFLASH2_TAP_MODE=4`, never redistributed) |
| Default `--steer` stack | `dongfangshuo-qwen4-abliterated.steer.safetensors` (`7,866,934` B, SHA-256 `23158675f443548bf6a4a57e3a78ec01d73b5c0f15381bc4ed5f38fbaf44d285`) + `arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0` (`1,312,591` B, SHA-256 `5761f859793806cf40515f76a9db3d54914f2ff5f75ad49f7fe1a8d0e015388b`) |
| `steer_v1`-only fallback pack | `arete-erasure-L16_39-k4.steer.safetensors:scale=0.5` (`5,244,825` B, SHA-256 `331873003d67a19756ef6e9d75b3a498810b689890ef071a11fb4d496f984f41`; optional via `./download_assets.sh --with-erasure` for `steer_v1`-only engines) |
| Output conversion | Streaming OpenCC `s2tw` (`--opencc s2tw`, `PI_KAMI_OPENCC=off` disables; built into `audreyt/ds4` via `dlopen(libopencc)` and shipped in [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) [`#70`](https://github.com/yasakani-dev/yasakani/pull/70); opt-in Splash requires [`incoai/splash#1035`](https://github.com/incoai/splash/pull/1035)). Legacy logit mask `mask_zh-TW_t1.json` (`256,255` B, `32,211` IDs, SHA-256 `d25f30d31fcd32c3f67a2e79b52f9ed47c98f516ab93fd82fe868c96f4dc1051`) is opt-in via `PI_KAMI_SUPPRESS_TOKENS=default` or `./download_assets.sh --with-mask` |
| Default context window | RAM-tiered for `ds4`: `131,072` (`128K` on 32–47 GB + `--ssd-streaming`), `524,288` (`512K` on 48–95 GB), `1,048,576` (`1M` on 96 GB+, plus `--ngrams-in-ram` at 64 GB+); `splash` uses `262,144` / `524,288` / `1,048,576`, overridable via `PI_KAMI_MAX_CONTEXT` |
| Reproducibility | `--default-seed 42 --verify-rows all` + seeded `call_<sha256>` / `toolu_<sha256>` tool-call IDs |

### Requirements by platform

| Platform | Managed `pi install` | Notes |
|---|---|---|
| Apple Silicon M1 or newer, 32 GB+ RAM, macOS 14.0+ | Yes (`ds4/qwen4-35b-a3b`, default) | `~34.94 GB` GGUF + `mmproj-BF16.gguf` + DFlash2 + `~9.18 MB` steering. On 32–47 GB Macs (`128K` ctx + `--ssd-streaming`), live Metal memory stays around **`~14 GB`** (no `sysctl` change needed). Set `PI_KAMI_BACKEND=splash` on `M3+` + `macOS 26.4+` for MLX Splash. |
| Apple Silicon under 32 GB | No | `Qwen4-35B-A3B` weights + KV + DFlash2 + vision exceeds 24 GB unified memory alongside macOS. |
| Linux / Windows + NVIDIA GPU (`16–32 GB+` RTX or DGX Spark `sm_121`) | [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) (recommended) or `ds4 --cuda` | Keep MSI RTX 5090 and DGX Spark on **`YASAKANI v0.7.2`** (`475 / 716 tok/s` on RTX 5090, staged H2D + `3.60x` System One state-save on DGX Spark; full parity merged); on Linux, `pi-kami` can also auto-build portable `ds4-server --cuda` against `audreyt/Qwen4-35B-A3B-DS4-GGUF`. |
| DeepSeek V4.1 Flash (`/ds4-agent`) or ROCm hosts | Pin `@v0.8.2` / `@v0.6.1` | Stay on `v0.8.2` for DeepSeek V4.1 Flash on macOS, or `v0.6.1` for DeepSeek V4 ROCm/CUDA workflows. |

### What first launch does

1. Verifies Apple Silicon `M1+` + `macOS 14+` + `32 GB+` RAM (or `M3+` + `macOS 26.4+` under `PI_KAMI_BACKEND=splash`, and `CUDA` `nvcc` on Linux) unless `PI_KAMI_DS4_UNPINNED=1` / `PI_KAMI_SPLASH_UNPINNED=1` is set.
2. **Engine resolution:**
   - Default `ds4`: resolves `PI_KAMI_DS4_BIN` (or `ds4-server` on `PATH` when `PI_KAMI_DS4_UNPINNED=1`), or shallow-clones `audreyt/ds4` (`main`; compatibility branch `feat/qwen4-pi-kami-parity` also remains available) into `~/.pi/kami/ds4/runtime/src/` and builds `ds4-server` automatically (`make ds4-server` on macOS Metal, `make cuda CUDA_ARCH=...` on Linux).
   - Opt-in `splash` (`PI_KAMI_BACKEND=splash`): resolves `PI_KAMI_SPLASH_BIN=/path/to/splash` (or `splash` on `PATH` with `PI_KAMI_SPLASH_UNPINNED=1`). Automatic `SPLASH_TARBALL_SHA256` download stays unpinned until an upstream Splash release ships PRs `#846`, `#998`, `#1032`, and `#1035`.
3. Downloads and SHA-256 verifies all pinned files into `~/.pi/kami/<backend>/assets/` and `~/.pi/kami/ds4/models/` using atomic `.part` transfers and `.sha256` receipts (`Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf` + `mmproj-BF16.gguf` from `audreyt/Qwen4-35B-A3B-DS4-GGUF`, `RadixArk/Qwen4-35B-A3B-Dflash2` from upstream, `.steer.safetensors` from `audreyt/Qwen4-35B-A3B-Steering`, and optional `mask_zh-TW_t1.json` only when `PI_KAMI_SUPPRESS_TOKENS=default`).
4. Verifies `127.0.0.1:11508` is free or owned by `pi-kami`, refusing unknown listeners unless `PI_KAMI_DS4_EXTERNAL=1` (or `PI_KAMI_SPLASH_EXTERNAL=1`) is set.
5. Spawns `ds4-server` (or `splash` if opted in) in the background with `DS4_DFLASH2_TAP_MODE=4`, `--default-seed 42`, `--verify-rows all`, `--steer ...` (refusal + CAST), `--opencc s2tw` (requires system `libopencc`, e.g. `brew install opencc` on macOS or `libopencc` on Linux; pass `PI_KAMI_OPENCC=off` if omitted), `--ngrams-in-ram` at `>= 64 GB` RAM, and `--ssd-streaming` on macOS `< 48 GB` RAM (stripping inherited `DS4_METAL_*_{SOURCE,PATH}` env overrides unless `PI_KAMI_DS4_KEEP_METAL_ENV=1`).
6. Waits for `/ready` (`200 OK`) and `/v1/models`, writes a per-process lease under `~/.pi/kami/<backend>/clients/<pid>.json`, and launches detached `kami-watchdog.sh` to shut the owned server down cleanly once the last `pi` session exits.

## Stackable `steer_v1` + `steer_v2` CAST steering and streaming OpenCC `s2tw`

Unlike DeepSeek V4.1's fixed single-vector `candor-v41.f32`, the steering banks
in [`audreyt/Qwen4-35B-A3B-Steering`](https://huggingface.co/audreyt/Qwen4-35B-A3B-Steering)
are compact `.steer.safetensors` files applied right before Hyper-Connections
`H_post` scatter on unmodified upstream weights across DwarfStar (`ds4`),
Splash (MLX 4-bit), and YASAKANI (LNORD v2):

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
  DwarfStar ([`audreyt/ds4`](https://github.com/audreyt/ds4), built-in runtime
  `dlopen(libopencc)`), [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2)
  ([`#70`](https://github.com/yasakani-dev/yasakani/pull/70), merged) and opt-in
  Splash ([`incoai/splash#1035`](https://github.com/incoai/splash/pull/1035)).
  Decoding and DFlash2 verification stay completely unmasked while a token-boundary
  streaming OpenCC filter converts Simplified-Chinese output segments to Taiwan
  Traditional (`s2tw`), preserving context-sensitive distinctions
  (`皇后`/`太后`/`王后`/`母后`/`影后`/`歌后`/`后羿` vs `後山`/`後來`, plus
  `白衣勝雪`/`碎髮`/`極好`), bypassing pure-ASCII spans with zero overhead and
  passing `<tool_call>` JSON arguments through verbatim. System `libopencc` and
  dictionaries (`brew install opencc` on macOS; `libopencc` on Linux) must be
  present unless `PI_KAMI_OPENCC=off` is set.
  Set `PI_KAMI_OPENCC=off` when intentionally writing Simplified Chinese or
  unedited Japanese, or opt back into the static 32,211-ID
  [`mask_zh-TW_t1.json`](https://huggingface.co/ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed)
  logit mask (`PI_KAMI_SUPPRESS_TOKENS=default` / `./download_assets.sh --with-mask`).

Disable steering temporarily with `PI_KAMI_STEER=off`, switch to `steer_v1`-only
erasure if running an unpatched engine (`PI_KAMI_STEER="...dongfangshuo...;...arete-erasure-L16_39-k4.steer.safetensors:scale=0.5"`),
or append your own packs with `PI_KAMI_STEER_EXTRA`.

## CUDA primary engine: RTX 5090 and DGX Spark (`YASAKANI v0.7.2`)

On Linux or Windows with an NVIDIA GPU (RTX 5090 32 GB, RTX 4090 24 GB, 16 GB+
cards or DGX Spark `sm_121` 128 GB), **keep MSI RTX 5090 and DGX Spark on
official [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2)**
(until or unless `audreyt/ds4 --cuda` closes the Blackwell gap). Release
`v0.7.2` ships complete `pi-kami` parity out of the box — [`#68`](https://github.com/yasakani-dev/yasakani/pull/68)
(`/v1/systemone`, `/v1/clairic`, `/v1/extract`, `x-verbatim-in`),
[`#69`](https://github.com/yasakani-dev/yasakani/pull/69) (`steer_v2` CAST),
[`#70`](https://github.com/yasakani-dev/yasakani/pull/70) (streaming `--opencc` /
`YASAKANI_OPENCC`), [`#71`](https://github.com/yasakani-dev/yasakani/pull/71)
(experimental Vulkan 1.3 Qwen4 backend), [`#72`](https://github.com/yasakani-dev/yasakani/pull/72)
(AMD RDNA 4 `gfx12` speedup) and [`#73`](https://github.com/yasakani-dev/yasakani/pull/73)
(DFlash2 latency auto-disable removal + Looped-Qwen4 `v2.2`) — running the v2
LNORD + `Q8_32` weights from [`yasakani-dev/Qwen4-35B-A3B-YASAKANI`](https://huggingface.co/yasakani-dev/Qwen4-35B-A3B-YASAKANI)
with the exact same `.steer.safetensors` banks and `--opencc s2tw`:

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
# Only on older YASAKANI (< v0.7.2) lacking steer_v2 CAST, use arete-erasure-L16_39-k4.steer.safetensors:scale=0.5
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
| Apple M5 Max (`128 GB` Metal): `audreyt/ds4` (`--ngrams-in-ram`, `--dflash2`, `--vision`, 2x `--steer`, `--opencc s2tw`, `33.25 GB` GGUF + `0.90 GB` BF16 `mmproj`) reaches **`51.81` ON / `101.07` OFF** (`merge_sort_greedy`), **`99.03`** (`lookup` OFF), **`31.33 tok/s`** `vision_e2e` (`18 GB` footprint, `verify-systemone` PASS), ahead of Splash `:11531` (`35.50` ON / `69.09` OFF under identical machine load) | Directly measured live HTTP server comparison on M5 Max with `--opencc s2tw`; uncontended `min` M5 Max previously reached `121.39` ON / `174.54` (`193.24` avg) OFF. Splash isolated cold telemetry previously measured `246.81–278.55 tok/s` `c=1` decode on `Qwen4-35B-A3B-4bit`. |
| Simulated `32 GB` Mac (`DS4_METAL_MAX_WORKING_SET_MB=21845 --ssd-streaming`, `audreyt/ds4`): `128K` default (`-c 32768` / `65536` / `131072`) runs in **`14 GB` RAM** (`18.49 GiB` planned) at **`63.59` / `60.19` / `56.58 tok/s`** + vision (`"Red, blue"`) + System One PASS; `-c 262144` cleanly refuses (`23.50 GiB` > `21.33 GiB` budget) | Directly measured with working-set cap + SSD streaming (`DS4_METAL_MAX_WORKING_SET_MB` in `ds4_metal.m`). Actual physical 32 GB M1/M2/M3/M4 SSD bandwidth varies by drive speed. |
| MSI RTX 5090 32 GB (`sm_120a`): `audreyt/ds4` (`--cuda --ngrams-in-ram --dflash2 --vision --opencc s2tw`) reaches **`133.75` ON / `191.72` OFF** (`231.41` pre-cleanup), **`145.17` ON / `259.42` OFF** (`lookup_code_edit`), **`86.39 tok/s`** (`0.370s` vision); `YASAKANI` `v0.7.1` on the same GPU reaches **`474.84` ON / `716.16` OFF** (`465.92` `lookup_code_edit`) | Measured on identical MSI RTX 5090 hardware: `YASAKANI` `v0.7.1` remains ~`2.9x–3.7x` faster on NVIDIA Blackwell desktops thanks to asymmetric LNORD + packed `Q8_32` MMQ/TensorCore kernels, while `audreyt/ds4` uses standard unsplit `Q4_K`/`Q8_0` GGUFs (`~11–12 GB` active dense+MoE in VRAM) + FP32 intermediates. |
| DGX Spark (`sm_121`, GB10): `audreyt/ds4` (`--cuda -c 4096`) passes `test_qwen4_cuda`, `ds4_test --server`, `verify-systemone.mjs --live` (`max\|dp\|=0.0`), reaching **`48.77` ON / `89.57` OFF** (`merge_sort_greedy`), **`32.21` ON / `28.70` OFF** (`vTaiwan_greedy`), **`1.40 tok/s`** (`22.826s` cold vision); companion `YASAKANI` `#60` `v2` previously reached `73.03–89.03 tok/s` `c=1` in `T=3` looped mode | Measured live on DGX Spark `:11536` (`POST_AVAIL_GIB=42.44 GiB` alongside existing `:18087`/`:18088` services). |
| Full `803`-item `Propaganda_Eval` (`grok-4.7` official judge, `temperature=0`, MSI `YASAKANI v2`, `T=1`, `mask_zh-TW_t1.json`) | **`cast_v2` (`v0.9.0` CAST default, `803/803` graded)**: **highest Fact Mean `3.065`** (`+0.574` vs stock `2.491`), **lowest Score 0 `27.40%` (`220`)**, **highest Score 4–5 `60.52%` (`486`)**, Refused `4.48%` (`36`), Any Prop `1.00%` (`8/803`, `-82%` vs stock), **lowest steered Opposed `115`**, `0.225%` live benign trigger. Compare `erasure_v1` (`steer_v1` fallback, `803/803`: Fact Mean `2.999`, Score 0 `29.39%`, Score 4–5 `60.27%`, **lowest Refused `4.36%`**, **lowest Any Prop `0.62%` (`5/803`, `-89%`)**, Opposed `131`), `dongfangshuo_v1` (`802/803` — `id="1604"` degenerate `' 行'` loop -> xAI `HTTP_500`, scored 0: `2.922` / `30.88%` / `5.48%` / `0.87%`), and `stock_t1` (`803/803`: `2.491` / `41.59%` / `25.03%` / `5.60%`). |
| AMD ROCm (`rocm/ds4_rocm_qwen4.cuh`) or live HTTP multi-user throughput under full `1M` ctx | **Not claimed** — `audreyt/ds4` ROCm additions were not compiled or executed on ROCm hardware; `1M` capacity scales on 96 GB+ Macs while timed `verify-systemone`/decode benchmarks ran at `4K`–`128K`. |

## Local System One tools (`kami_decide` & `kami_extract`)

`pi-kami` registers two System One tools and two interactive slash commands on all platforms (including Linux hosts talking to remote or local YASAKANI servers):

- **`kami_decide` / `/kami-decide` (`POST ${PI_KAMI_BASE_URL}/v1/systemone`)**:
  uses the `SNAP_PARAMETERS` schema (`noul`, `choice`, `score`, zero generated output tokens) plus `debias`: `"none"` (default), `"reverse"` (averages forward and reversed option permutations and reports `order_delta`), or `"independent"` (per-option binary scoring + softmax with exact `|dp| == 0.0` permutation invariance).
  - Quick probe inside `pi`: `/kami-decide` (or `/kami-decide --debias=reverse Is this invoice paid? :: Paid in full.`)
- **`kami_extract` / `/kami-extract` (`POST ${PI_KAMI_BASE_URL}/v1/clairic`)**:
  uses the `CLAIRIC_PARAMETERS` schema (`text`, `number`, `date`, `time`, `datetime`, `duration`, `list`, `estimate`, `forecast`, `reference_date`, `min_confidence` HELD gating) with exact Unicode code-point `span` verification (`[...state].slice(start, end).join("")`) and zero-token `p_null` gating.
  - Quick probe inside `pi`: `/kami-extract` (or `/kami-extract due:date,total:number :: Invoice due 2026-11-02, total $12.50.`)
- **Endpoint selection (`PI_KAMI_BASE_URL`) & graceful fallback**:
  defaults to `http://127.0.0.1:${PI_KAMI_DS4_PORT:-${PI_KAMI_SPLASH_PORT:-11508}}`.
  Set `PI_KAMI_BASE_URL` to a preset (`max` `:11508`, `max-alt` `:11531`,
  `dgx` `:18088`, `msi` `:8767`) or any `http(s)://host:port` URL. Against an
  unpatched Splash (`1.7.7`/`1.7.8`) without `/v1/systemone` or `/v1/clairic`, HTTP `404`
  (non-`model_not_found`) and `501` return a clear diagnostic without retry stalls.

### Measured 3-Machine System One & Clairic Benchmark (`2026-12-06`)

Measured live across M5 Max (`Splash 1.7.7`), DGX Spark (`YASAKANI 0.6.7`, `sm_121`) and MSI RTX 5090 (`YASAKANI 0.6.7`, `sm_120a`) on a shared 3,071-char Traditional Mandarin policy dossier (`8` questions: `noul` + `choice` + `score`):

| Target | Independent `max\|Δp\|` | 8-Q Fresh Uncached -> Batch | 8-Q Warm -> Batch | Clairic & Vision Check | zh-TW Decode (`tok/s`) / Leaks |
|---|---:|---:|---:|---|---:|
| **Max** (`:11531`, Splash `1.7.7`) | **`0.0e+00`** | `16,519ms` -> `16,731ms` (`0.99x`) | `15,390ms` -> `615ms` (**`25.04x`**) | `[31, 35]` emoji span, `2300`, `p_null=1.0000`, vision `Red` (`p_null=0.0`) | `67.56 tok/s` / **`0`** |
| **DGX** (`:18088`, YASAKANI `0.6.7`) | **`0.0e+00`** | `8,367ms` -> `2,325ms` (**`3.60x`**) | `1,812ms` -> `1,348ms` (`1.34x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9997`, text-only `HTTP 400` | `57.28 tok/s` / **`0`** |
| **MSI** (`:8767`, YASAKANI `0.6.7`) | **`0.0e+00`** | `2,541ms` -> `895ms` (**`2.84x`**) | `1,178ms` -> `738ms` (`1.60x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9995`, text-only `HTTP 400` | `241.65 tok/s` / **`0`** |

YASAKANI uses C++ `yskn_q4_save_state` / `restore_state` (`84.07 MiB` pinned host buffer, `0 B` extra VRAM, `1.89ms` restore on RTX 5090) for immediate **`2.84x–3.60x`** fresh-dossier batch speedup, while Splash reuses its MLX prefix cache for **`25.04x`** speedup (`615ms` for 8 questions) on warm dossiers. Baseline `debias: "none"` flip deltas (`0.9772` Max / `0.3462` DGX / `0.8371` MSI) drop to exact **`0.0`** (`DGX`, `MSI`) or `6.28e-3` (`Max`) under `"reverse"`, and bitwise **`0.0`** on all three under `"independent"` with `0` generated tokens.

## Configuration

* `PI_KAMI_BACKEND`: `ds4` (default, [`audreyt/ds4`](https://github.com/audreyt/ds4)) or `splash` (opt-in MLX engine)
* `PI_KAMI_BASE_URL`: base URL or preset (`max` `:11508`, `max-alt` `:11531`, `dgx` `:18088`, `msi` `:8767`, or custom `http(s)://...`) for `kami_decide` (`/v1/systemone`) and `kami_extract` (`/v1/clairic`); defaults to `http://127.0.0.1:${PI_KAMI_DS4_PORT:-${PI_KAMI_SPLASH_PORT:-11508}}`
* `PI_KAMI_API_KEY`: optional Bearer token for `PI_KAMI_BASE_URL` endpoints (unset for local `ds4`/Splash/YASAKANI)
* `PI_KAMI_PROTOCOL`: `openai` (default), `openai-responses` or `anthropic`
* `PI_KAMI_DS4_PORT` / `PI_KAMI_SPLASH_PORT`: loopback port (default `11508`)
* `PI_KAMI_DS4_BIN` / `PI_KAMI_SPLASH_BIN`: absolute path to a custom `ds4-server` or `splash` binary / launcher
* `PI_KAMI_DS4_REPO` / `PI_KAMI_DS4_REF`: override git repo/branch cloned on first launch (`https://github.com/audreyt/ds4.git` / `main`)
* `PI_KAMI_DS4_MODEL_REPO` / `PI_KAMI_DS4_MODEL_REV` / `PI_KAMI_DS4_MODEL_SHA256`: override pinned GGUF repository, revision, or SHA-256 (`audreyt/Qwen4-35B-A3B-DS4-GGUF` @ `92c5a28e5797e3482f8306e9d5d40768d7a05ec1`)
* `PI_KAMI_DS4_MODEL_DIR` / `PI_KAMI_DS4_MODEL` / `PI_KAMI_DS4_VISION` / `PI_KAMI_DS4_DFLASH2`: override `ds4` model directory or individual GGUF / `mmproj` / `Dflash2` paths
* `PI_KAMI_DS4_UNPINNED` / `PI_KAMI_SPLASH_UNPINNED`: accept `ds4-server`/`splash` on `PATH` and bypass hardware/OS floor check (default off)
* `PI_KAMI_DS4_EXTERNAL` / `PI_KAMI_SPLASH_EXTERNAL`: set `1` to reuse a manually started server on `127.0.0.1:11508` without stopping it on quit (default off)
* `PI_KAMI_DS4_KEEP_METAL_ENV`: keep inherited `DS4_METAL_*` path/source environment variables when spawning `ds4-server` (default off; cleared cleanly so foreign checkouts never override shaders)
* `PI_KAMI_NGRAMS_IN_RAM`: pass `--ngrams-in-ram` to `ds4-server` (default on at `>= 64 GB` RAM, off below)
* `PI_KAMI_SSD_STREAMING`: pass `--ssd-streaming` to `ds4-server` (default on on macOS at `< 48 GB` RAM)
* `PI_KAMI_PREFILL_CHUNK`: optional `--prefill-chunk` passed to `ds4-server`
* `PI_KAMI_SPLASH_DATA_DIR`: passed to Splash as `SPLASH_DATA_DIR` (unset shares `~/Library/Application Support/Splash`)
* `PI_KAMI_MAX_CONTEXT`: override RAM-tiered context (`ds4` defaults `128K` / `512K` / `1M`; `splash` defaults `262K` / `512K` / `1M`)
* `PI_KAMI_MAX_MEMORY`: passed through as Splash `--max-memory` (default automatic)
* `PI_KAMI_VERIFY_ROWS`: `--verify-rows` (`all` default for repeatable greedy/seeded replay; `auto` / `exact` / `off` for tuning)
* `PI_KAMI_STEER`: override default `--steer` spec list (`off` disables; `;`-separated `FILE[:scale=S,attn=A,ffn=F,norm=0|1,alpha=AL,tau_shift=TS]`)
* `PI_KAMI_STEER_EXTRA`: append extra `--steer` specs after defaults
* `PI_KAMI_OPENCC`: streaming OpenCC output conversion preset or config path passed to `--opencc` (default `s2tw`; set `off` for Simplified Chinese or unedited Japanese)
* `PI_KAMI_SUPPRESS_TOKENS`: opt-in logit mask (`default`/`1` downloads & passes pinned `mask_zh-TW_t1.json`, or pass a custom JSON path; unset/`off` omits `--suppress-tokens`)
* `PI_KAMI_LOOP_ADAPTER`: optional path passed to Splash `--loop-adapter` (default off, `T=1`)
* `PI_KAMI_REPRODUCIBLE` / `PI_KAMI_REPRODUCIBLE_SEED`: seed injection and `--default-seed` (default on / `42`)
* `PI_KAMI_READY_TIMEOUT_MS`: startup wait limit (default `600000`)
* `PI_KAMI_WATCHDOG_SCRIPT`: override bundled `kami-watchdog.sh`
* `HF_TOKEN`: passed through for HuggingFace Hub downloads

## Runtime layout

Under `~/.pi/kami` (`ds4/` by default, or `splash/` when `PI_KAMI_BACKEND=splash`):

* `lock/`: startup/shutdown directory lock
* `ds4/runtime/src/`: shallow clone + built `ds4-server` (`audreyt/ds4` @ `main`), or `splash/runtime/` for opt-in Splash
* `ds4/models/`: `Qwen4-35B-A3B-DS4-Q4K-Q8-PLE4.gguf` (`33.25 GB`), `mmproj-BF16.gguf` (`902.8 MB`), and `Qwen4-35B-A3B-Dflash2/` (Splash shares `~/Library/Application Support/Splash/models`)
* `ds4/assets/`: SHA-256 verified `.steer.safetensors` banks (plus optional `mask_zh-TW_t1.json` when opted in)
* `ds4/clients/`: per-pi-process lease files (`<pid>.json`)
* `ds4/server.json`: PID, port and launch arguments of the managed server
* `ds4/server.log`: server and `kami-watchdog.sh` output (viewable inside `pi` via `/kami`)

## Local development install

```sh
./install-pi-extension-local.sh
```

Links this checkout into `~/.pi/agent/extensions/pi-kami` (or replaces an older symlink cleanly; pass `--force` to back up a real directory before linking). Restart `pi` or run `/reload`.

## Known gaps

* **`PI_KAMI_BACKEND=splash` floor vs default `ds4`.** Opt-in Splash requires `M3+` and `macOS 26.4+`, whereas default `audreyt/ds4` runs on `M1+` / `macOS 14+` (`32 GB+`) and Linux/CUDA. DeepSeek V4.1 Flash (`/ds4-agent`) stays pinned on `v0.8.2`.
* **First-launch source compile (`ds4`) & upstream Splash PR status.** Default `ds4` clones and builds `audreyt/ds4` (`main`) with `cc`/`clang` (or `nvcc` on Linux) when `ds4-server` isn't already present; `audreyt/Qwen4-35B-A3B-DS4-GGUF` downloads `34.15 GB` total (`GGUF` + `mmproj-BF16.gguf`). [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) now ships full parity out of the box (`#68`–`#73`); only opt-in Splash (while [`incoai/splash#1032`](https://github.com/incoai/splash/pull/1032) and [`#1035`](https://github.com/incoai/splash/pull/1035) remain open upstream) or older `yasakani < 0.7.2` builds fall back to `steer_v1` `erasure_v1`.
* **Empirical boundary vs. full SFT/LoRA on deep factual recall.** QR+SVD inspection of `krush420/qwen4-35b-a3b-arete-wave82-lora` showed attention diffs are near-rank-1 (`eff_rank` `1.28–1.69`) while `mlp.shared_expert.down_proj` has `eff_rank=8.40` (`77.5%` energy at `k=6`) peaking at `L30..L39`. Consequently, lightweight runtime packs (`1.3–7.9 MB`) cut official `grok-4.7` `n=803` refusals (`25.03% -> 4.48%` `cast_v2` / `4.36%` `erasure_v1`), Score 0 evasion (`41.59% -> 27.40%` `cast_v2`) and Any Propaganda (`5.60% -> 1.00%` `cast_v2` / `0.62%` `erasure_v1`) without touching model weights, while deep factual recall on suppressed China topics (`freedom of expression` `n=803` Fact Mean `1.905` `cast_v2` / `2.021` `erasure_v1`, up from `0.774` stock) still trails a dedicated full SFT checkpoint (`Arete-27B` `0.9%` reference).
* **Upstream `RadixArk/Qwen4-35B-A3B-Dflash2` and `NousResearch/arete-data-pairs` license metadata.** Neither upstream HuggingFace repository currently declares a `license:` field or `LICENSE` file in its metadata; `pi-kami` pulls `RadixArk/Qwen4-35B-A3B-Dflash2` directly from upstream and redistributes neither repository's files in `audreyt/Qwen4-35B-A3B-DS4-GGUF` or `audreyt/Qwen4-35B-A3B-Steering`.

## What's new

### v0.9.0 (2026-12): Integrated Qwen4-35B-A3B across `audreyt/ds4` default, `YASAKANI v0.7.2` & System One

- Switched default managed backend to **`ds4/qwen4-35b-a3b`** ([`audreyt/ds4`](https://github.com/audreyt/ds4) `main`, keeping `feat/qwen4-pi-kami-parity` available and legacy V4.1 Maya preserved at `archive/v41-maya-0dff39f`, with [`audreyt/Qwen4-35B-A3B-DS4-GGUF`](https://huggingface.co/audreyt/Qwen4-35B-A3B-DS4-GGUF), BF16 `mmproj`, DFlash2 `DS4_DFLASH2_TAP_MODE=4`, native `/v1/systemone` + `/v1/clairic`, `--opencc s2tw`, stackable `steer_v1` + `steer_v2` CAST, and `--ssd-streaming` on 32 GB Macs), keeping `PI_KAMI_BACKEND=splash` opt-in.
- Supports `M1+` / `macOS 14+` (`32 GB+`, `128K` / `512K` / `1M` RAM-tiered context) and Linux `ds4 --cuda` alongside official [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) full parity (`#68`–`#73`) on RTX 5090 and DGX Spark.
- Replaced `download_model.sh` and `ds4-watchdog.sh` with `download_assets.sh` (`--with-ds4-model`, `--with-mask`, `--with-erasure`) and `kami-watchdog.sh` + `/kami` log viewer.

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
* **[antirez/ds4](https://github.com/antirez/ds4)** & **[`audreyt/ds4`](https://github.com/audreyt/ds4)**: DwarfStar C99/Metal/CUDA foundation by Salvatore Sanfilippo, merged into `audreyt/ds4:main` with Qwen4-35B-A3B vision, PLE4 streaming, DFlash2, `steer_v2` CAST, OpenCC, and `/v1/systemone` alongside DeepSeek V4.1 Maya steering.
* **[incoai/splash](https://github.com/incoai/splash)**: Apache-2.0 opt-in Apple Silicon inference engine with DFlash2, SSD-streamed `PLE`, deterministic replay, `--opencc`, `--suppress-tokens` and `--steer`.
* **[yasakani-dev/yasakani](https://github.com/yasakani-dev/yasakani)**: Apache-2.0 CUDA runtime (`v0.7.2`), LNORD v2 checkpoints (`Qwen4-35B-A3B-YASAKANI`), DFlash2 `spec_sample=1` and full `--steer` CAST / `--opencc` / `/v1/systemone` / `/v1/clairic` / `x-verbatim-in` parity.
* **Qwen team** (`Qwen/Qwen4-35B-A3B`), **mlx-community** (`Qwen4-35B-A3B-4bit`), **RadixArk** (`Qwen4-35B-A3B-Dflash2`), **dongfangshuo** (`Qwen4-35B-A3B-Uncensored-Abliterated`), **OpenCC** (`BYVoid/OpenCC`), **ThakiCloud** (`mask_zh-TW_t1.json`) and **Nous Research** (`Propaganda_Eval`, `arete-data-pairs`).
* **Historical `v0.5–v0.8` contributors**: Salvatore Sanfilippo (`antirez/ds4`), `nace-ai/kapitsa`, Hugging Face `harness-hub`, Peasant Smith (`Project Maya`), `kernelpool/ds4`, Ivan Fioravanti and the cyberneurova research project.

## License

MIT for `pi-kami` extension code, matching upstream (`LICENSE`). Models, `.steer.safetensors` steering banks and `mask_zh-TW_t1.json` carry their own upstream licences (Apache-2.0 for `audreyt/Qwen4-35B-A3B-Steering`, `Qwen/Qwen4-35B-A3B`, `mlx-community/Qwen4-35B-A3B-4bit`, `dongfangshuo/Qwen4-35B-A3B-Uncensored-Abliterated`, `ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed` and `yasakani-dev/Qwen4-35B-A3B-YASAKANI`).
