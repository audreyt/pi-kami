# pi-kami: local Arete-27B-pi and DeepSeek V4.1 Flash for pi (formerly pi-ds4)

> 👉 [**完整指南 / Full guide: pi.audreyt.org**](https://pi.audreyt.org/)

![abliteration demo](demo.gif)

`pi-kami` is a [pi](https://github.com/earendil-works/pi) provider extension
that runs two local engines on demand. It starts
[nace-ai/kapitsa](https://github.com/nace-ai/kapitsa) for `kapitsa/arete-27b-pi`
(the default tier on 32 GB+ Apple Silicon Macs running macOS 14.0+) and
[audreyt/ds4](https://github.com/audreyt/ds4) for `ds4/deepseek-v4-flash` (the
128 GB Apple Silicon heavy tier).
It used to be called `pi-ds4` and began as a personal fork of
[mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4). It keeps that
project's leases, watchdog and on-demand server, with its own engine pin,
preferred GGUF and steering defaults.

Which engine you use depends on your Mac and task:

- **32 GB or more Apple Silicon, macOS 14.0+ (default tier): Arete-27B-pi (Kapitsa).**
  `kapitsa/arete-27b-pi` is registered first on 32 GB+ Apple Silicon Macs
  running macOS 14.0 or later (including 128 GB Macs) with no `sysctl` change.
  pi-kami runs [`audreyt/Arete-27B-pi-MLX-4bit`](https://huggingface.co/audreyt/Arete-27B-pi-MLX-4bit)
  (Nous Research's Arete-27B merged with `harness-hub/Qwen3.8-27B-pi-adapted`,
  4-bit MLX g64, Apache-2.0) overlaid with the pinned Qwen3.5 ViT vision encoder
  from [`NousResearch/Arete-27B`](https://huggingface.co/NousResearch/Arete-27B)
  through pinned Kapitsa `0.2.37` and explicitly pinned DFlash2 speculative
  decoding (`nace-ai/Qwen3.8-27B-DFlash2-Kapitsa`), with RAM-tiered context
  (`64K` on 32–35 GB, `128K` on 36–47 GB, `256K` on 48 GB+). Replaces the
  experimental `rec/flint` tier. See [Arete-27B-pi tier (kapitsa)](#arete-27b-pi-tier-kapitsa).
- **128 GB Apple Silicon (heavy tier): DeepSeek V4.1 Flash.** Switch to
  `ds4/deepseek-v4-flash` when you need runtime directional
  steering, Engram world knowledge, standalone `/ds4-agent`, or byte-identical
  seeded tool-call IDs (also with vision). pi-kami runs the 1017 Maya-XS abliterated build through
  ds4. Raise Metal's wired-memory ceiling first
  (`sudo sysctl iogpu.wired_limit_mb=114688`). The model's IQ1_S experts run
  only on Metal, so pi-kami turns away CUDA and ROCm hosts before it downloads
  anything.

On Linux/Windows CUDA for NVIDIA RTX 3090/4090/5090, see
[`audreyt/Arete-27B-pi-YASAKANI-quality`](https://huggingface.co/audreyt/Arete-27B-pi-YASAKANI-quality)
with `yasakani serve` (v0.1.7 prebuilt `yskn.dll` is Windows x64 while Linux
builds `libyskn.so` from source). For DeepSeek on Linux CUDA/ROCm, or on a 96 GB
Mac wanting DeepSeek V4, stay on `v0.6.1` (V4 Vision-Exp IQ2 on a 96 GB Mac) or
bring your own GGUF and binary (see below); the CUDA and ROCm build targets
below still apply to those runs.

## Install

```sh
pi remove   https://github.com/mitsuhiko/pi-ds4   # if you had the upstream extension
pi install  https://github.com/audreyt/pi-kami      # tracks main
# Or pin this exact release tag:
pi install  https://github.com/audreyt/pi-kami@v0.8.2
```

Already installed from `https://github.com/audreyt/pi-ds4`? GitHub redirects
that URL here, so keep it and run `pi update` as usual. Don't add the pi-kami
URL as well. pi treats the two URLs as two packages, and the second copy stays
inactive and prints a warning at startup.

### What this release serves (`v0.8.2`)

| Item | Value |
|---|---|
| Package version | **0.8.2** |
| Default tier (32 GB+ Apple Silicon, macOS 14.0+) | `kapitsa/arete-27b-pi`: Kapitsa `0.2.37` (`a8fc2f85c98f…`), model `audreyt/Arete-27B-pi-MLX-4bit@1e17dd1` (~15.15 GB) + pinned DFlash2 (`nace-ai/Qwen3.8-27B-DFlash2-Kapitsa@4f950469`, ~3.85 GB, **~19.0 GB** weights+draft) + pinned Qwen3.5 ViT encoder (`NousResearch/Arete-27B@108f0afb`, ~0.92 GB, **~20.0 GB** total); RAM-tiered context (64K / 128K / 256K), no `sysctl` |
| Heavy tier `SUPPORT_PIN` (128 GB) | `0dff39f` (`audreyt/ds4`: Q8 embedding, compressor and indexer support for Maya-XS) |
| Heavy tier preferred GGUF | DeepSeek V4.1 Flash 1017 Maya-XS abliterated from [`audreyt/DeepSeek-V4.1-Flash-Abliterated-GGUF`](https://huggingface.co/audreyt/DeepSeek-V4.1-Flash-Abliterated-GGUF) plus the 1017 vision sidecar from [`audreyt/deepseek-v4.1-flash-1017-gguf`](https://huggingface.co/audreyt/deepseek-v4.1-flash-1017-gguf) (selector `maya-xs`, aliases `q1` and `preferred`) |
| Heavy tier language revision | `89cba799fcddca88bde8c8cfa8006d28dbf8dc79` |
| Heavy tier language SHA-256 | `f414995b3797f77009634fac995f50834e70393771f9423fca984c892503b42a` |
| Heavy tier default context | 128 k tokens (`DS4_CONTEXT_KB=128`). The managed vision path fits with 512-row prefill on a 128 GB M5 Max |
| Guide | **v0.8.2** Arete-27B-pi (Kapitsa, default 32 GB+ / macOS 14.0+ tier, ~19 GB weights+draft / ~20 GB with vision, 64K–256K ctx) and DeepSeek V4.1 Flash Maya-XS (ds4, 128 GB heavy tier, ~107.35 GiB resident + vision sidecar) |

The bare `pi install https://github.com/audreyt/pi-kami` command tracks `main`;
use `pi install https://github.com/audreyt/pi-kami@v0.8.2` to pin this exact tag.

### Fork-specific behaviour (vs mitsuhiko/pi-ds4)

1. **Pulls [`audreyt/ds4`](https://github.com/audreyt/ds4) at a pinned commit**
   (`SUPPORT_PIN`), not floating `antirez/ds4` `main`. The pin is enforced on
   launch: mismatch → fetch + hard reset + delete cached binaries so they rebuild.
2. **Ships its own `download_model.sh`** for V4.1 Flash 1017 Maya-XS abliterated
   (365.7 GB file, ~107.35 GiB resident, with the Engram tables on disk)
   plus the 926 MiB vision sidecar, language file symlinked as
   `ds4flash.gguf`. `ds4-server` / `ds4-agent` are started with `--vision`.
3. **No speculative decoding.** On a 128 GB Mac the DSpark drafter does not fit
   next to this model, and on V4.1 it measured slower than plain decode anyway.
   Directional steering stays off by default. The engine bundles one V4.1
   direction, `candor-v41`. Opt-in via env (below).

### Requirements by platform

| Platform | Managed `pi install` | Notes |
|---|---|---|
| Apple Silicon, 32 GB or more (macOS 14.0+) | Yes, default Arete-27B-pi tier | Default `kapitsa/arete-27b-pi` (~19.0 GB weights + pinned DFlash2, ~20.0 GB with Qwen3.5 ViT vision; RAM-tiered context: 64K on 32–35 GB, 128K on 36–47 GB, 256K on 48 GB+; no `sysctl`). |
| Apple Silicon, 128 GB (heavy tier) | Yes, after a wired-limit raise | Switch to `ds4/deepseek-v4-flash` when you need runtime directional steering, Engram breadth, `/ds4-agent`, or seeded tool IDs (with vision). macOS leaves Metal about 107.5 GiB by default, less than Maya-XS plus vision needs under ds4's 112 GiB budget. Run `sudo sysctl iogpu.wired_limit_mb=114688` (persist via `/etc/sysctl.conf`); the extension checks it before the model download and prints the command. |
| Apple Silicon, more than 128 GB (heavy tier) | Yes | Both tiers fit; for `ds4`, the extension does not check the wired limit here, so if ds4 refuses the model at open, raise it the same way. |
| Apple Silicon under 32 GB or before macOS 14.0 | No | Arete-27B-pi (4-bit) with pinned DFlash2 and vision needs 32 GB+ and macOS 14.0+ (required by Kapitsa `0.2.37`); the DeepSeek tier needs 128 GB (`~107.35 GiB` stays resident). Use `v0.6.1` only if you have a 96 GB Mac wanting DeepSeek V4. |
| Linux / Windows + NVIDIA or AMD | No managed model | ds4 refuses these IQ1_S weights on CUDA and ROCm. For Arete-27B-pi on NVIDIA RTX 3090/4090/5090, use [`audreyt/Arete-27B-pi-YASAKANI-quality`](https://huggingface.co/audreyt/Arete-27B-pi-YASAKANI-quality) + `yasakani serve` (`v0.1.7` prebuilt `yskn.dll` is Windows x64 while Linux builds `libyskn.so` from source). For DeepSeek on CUDA/ROCm, use `v0.6.1`, or bring your own GGUF and binary; the Makefile CUDA/ROCm targets below still apply there. |
| CPU-only | Opt-in only | `DS4_ALLOW_CPU=1` or `DS4_BACKEND=cpu` (ds4 tier only). Reference/debug only. |

**Disk (managed Maya-XS):** language 365713686528 B + vision sidecar 970555552 B = 366684242080 B (~341.5 GiB / 366.7 GB). The Engram tables (~189 GiB of that) stay on disk, so an internal SSD helps. The downloader retains the old model while fetching the new pair. A Q1 upgrade therefore needs another ~341 GiB free. It removes obsolete v0.6 files only after the new pair verifies and the symlink switches. To free space before a v0.6 upgrade (this removes the working v0.6 model):

```sh
rm -f ~/.pi/ds4/support/gguf/DeepSeek-V4-Flash-Vision-Exp-Abliterated-IQ2XXS-w2Q2K-AProjQ8-SExpQ8-OutQ8.gguf \
      ~/.pi/ds4/support/gguf/DeepSeek-V4-Flash-Vision-Encoder.gguf
```

### What first launch does

1. Clone `audreyt/ds4` at `SUPPORT_PIN` into `~/.pi/ds4/support/` (or hard-reset an
   existing checkout to the pin and delete cached `ds4-server` / `ds4-agent`).
2. **Select a build plan and run the matching `make` target** (see table below).
3. Run bundled `download_model.sh` for Maya-XS abliterated and the vision sidecar.
4. On non-Metal backends, run a **generation smoke test** (asserts non-empty
   `choices[0].message.content` — not merely HTTP 200) with `--vision`.
5. Spawn `ds4-server --vision gguf/DeepSeek-V4.1-Flash-1017-Vision.gguf` on
   `127.0.0.1:8000` and register `ds4/deepseek-v4-flash` (shown as
   “DeepSeek V4.1 Flash”; the provider ID is unchanged so existing settings
   keep working).

Subsequent launches are idempotent when the pin, build plan, and GGUF already match.

### Arete-27B-pi tier (kapitsa)

`kapitsa/arete-27b-pi` is the default provider on 32 GB+ Apple Silicon Macs running
macOS 14.0+ (you can also pick it explicitly via `/model` or
`pi --model kapitsa/arete-27b-pi`). It advertises `input: ["text", "image"]`
and RAM-tiered context (`65536` on 32–35 GB, `131072` on 36–47 GB, `262144` on
48 GB+). On the first turn, pi-kami:

1. Downloads and SHA-256 verifies the pinned Kapitsa `0.2.37` macOS arm64 release
   (macOS 14.0+ minimum) into `~/.pi/kami/kapitsa/kapitsa-0.2.37-darwin-arm64/kapitsa`.
2. Downloads and SHA-256 verifies:
   - Base 4-bit weights: `audreyt/Arete-27B-pi-MLX-4bit@1e17dd13` (~15.15 GB via `kapitsa pull`).
   - Pinned DFlash2 drafter: `nace-ai/Qwen3.8-27B-DFlash2-Kapitsa@4f950469` (~3.85 GB, passed explicitly with `--dflash <dir>`, never `--dflash auto`; ~19.0 GB weights+draft).
   - Pinned Qwen3.5 ViT vision encoder overlay (~0.92 GB BF16 tensor slice + `preprocessor_config.json` from `NousResearch/Arete-27B@108f0afb`), merged cleanly via symlinks and `vision_config`/`model.safetensors.index.json` (~20.0 GB total disk).
3. Verifies port `127.0.0.1:11505` is free or belongs to pi-kami's own managed server
   (`/health` + `/v1/models` check + PID/config match). Unowned listeners are refused
   unless you explicitly opt in with `PI_KAMI_KAPITSA_EXTERNAL=1`. Otherwise it launches
   `kapitsa serve --model <overlay-dir> --model-id arete-27b-pi --dflash <drafter-dir> --context <tier> --slots 1 --profile fast --disk-cache 0 --idle-unload auto`
   and confirms in `server.log` that both DFlash2 and `images on` initialized.
4. Passes seed `42` by default (`DS4_REPRODUCIBLE` / `DS4_REPRODUCIBLE_SEED`).

When the last pi-kami window quits, pi-kami stops the Kapitsa server only if
pi-kami started it (never stopping an opted-in external server). Leases and state
live in `~/.pi/kami/kapitsa/`. Set `PI_KAMI_KAPITSA_UNPINNED=1` to use a `kapitsa`
binary on `PATH`, or `PI_KAMI_KAPITSA_CONTEXT=65536` to override the tiered context window.

Arete-27B-pi here supports text, tools, and image inputs (Qwen3.5 ViT loads lazily
on the first image), with no runtime directional steering or `ds4-agent`. On a
Mac under 192 GB, switching between Arete and DeepSeek stops an idle owned server
from the other tier automatically, and refuses if another pi session holds a lease
or an external server is running.

### Build target selection

The extension calls **ds4 Makefile product targets**. It does not re-encode nvcc
`-gencode` tables. Mapping:

| Detection | `make` invocation |
|---|---|
| macOS (default) | `make ds4-server` (Metal); `make ds4-agent` when needed |
| `nvidia-smi` compute_cap `12.1` / name GB10·Spark | `make cuda-spark` → `CUDA_ARCH=sm_121` (+ MXFP4 gencode in ds4) |
| Other single NVIDIA cap `M.N` | `make cuda CUDA_ARCH=sm_MN` |
| `DS4_CUDA_ARCH=sm_XX` / `native` | `make cuda CUDA_ARCH=…` or `make cuda-generic` |
| No NVIDIA, `hipcc` present | `make strix-halo` |
| `DS4_ALLOW_CPU=1` | `make cpu` |
| Unknown / mixed caps / no smi | **Fail loud** with remediation — never bare `make ds4-server` on Linux |

Last plan is recorded in `~/.pi/ds4/build.json`. If the selected plan changes,
the extension runs `make clean` before rebuilding so stale arch-less objects
cannot survive into a new link.

Overrides: `DS4_BUILD_TARGET`, `DS4_CUDA_ARCH`, `DS4_BACKEND`,
`DS4_CUDA_ALLOW_NATIVE=1`, `DS4_ALLOW_CPU=1`, `DS4_SKIP_BUILD_SMOKE=1` (dev only).

### Wrong-arch / degenerate CUDA output (read this)

A mis-targeted CUDA binary often **starts fine**, serves `/v1/models`, and even
returns HTTP 200 chat completions — with **empty** `choices[0].message.content`,
generation stuck in THINKING, or early death on a repetition guard (`ngram=…`).
The same weights + source on Metal produce full prose.

That is a **build-target bug**, not a “model quality” mystery. Fix:

```sh
rm -f ~/.pi/ds4/support/ds4-server ~/.pi/ds4/support/ds4-agent ~/.pi/ds4/build.json
# On GB10 / DGX Spark:
#   cd ~/.pi/ds4/support && make clean && make cuda-spark
# Or set DS4_CUDA_ARCH / DS4_BUILD_TARGET and relaunch pi so the extension rebuilds.
```

The managed path’s post-build smoke is meant to catch this before you chat.

### Bring-your-own binary (recommended when debugging CUDA)

```sh
git clone https://github.com/audreyt/ds4 && cd ds4
git checkout <pin>   # e.g. published d0c2b43
make cuda-spark      # or: make cuda CUDA_ARCH=sm_90 / make strix-halo

export DS4_RUNTIME_DIR=/path/to/that/checkout
# or: ./install-pi-extension-local.sh /path/to/that/checkout
```

With `DS4_RUNTIME_DIR` set, the extension will not delete your binaries to force
a retarget.

### What landed in v0.5.4 (patch, 2026-08)

* **Engine pin `67acbd8`** — fixes the `client_main` self-deadlock introduced in `057f62f` (double-lock of `j.mu` stalled every HTTP request); still carries PR #755 Metal decode fusions + truncated DSML tool recovery.
* **Platform-aware build + generation smoke:** `Darwin → make ds4-server`; `GB10/sm_121 → make cuda-spark`; other single caps `→ make cuda CUDA_ARCH=…`; no NVIDIA + `hipcc → make strix-halo`; unknown/mixed → fail loud (no arch-less binary). After weights land, non-Metal builds run a generation smoke requiring non-empty `choices[0].message.content`.
* **Managed DSpark on by default when present:** `download_model.sh` best-effort fetches the matching Headroom128 DSpark support GGUF (~5.6 GiB, same `apetersson/Headroom128` repo); `ds4-server` starts with `--dspark --mtp gguf/…` when the file is present. Set `DS4_DSPARK=0` to skip the fetch and run plain decode. **No performance claim** — re-measure on a correct `cuda-spark`/Metal binary.

### Benchmarks — what we will and will not claim

| Claim | Status |
|---|---|
| v0.7.0 M5 Max 128 GB, V4.1 Q1 abliterated: ~37.9 t/s generation | `ds4` CLI on `d3f4cd6`, ctx 8192, 128 greedy tokens, High Power energy mode (Low Power is far slower). Not a `ds4-bench` sweep. |
| v0.7.0 vision, second 128 GB M5 Max: 194 t/s prefill on a 533-token image turn, 148 t/s on a 195-token `earth.jpg` turn, ~37 t/s generation | pi-ds4's exact `ds4-server` launch (ctx 256000 + vision sidecar, wired limit 114688); strict OCR fixture read back exactly. Single runs, not a `ds4-bench` sweep. |
| v0.5.4 M5 Max ~622 t/s prefill / ~42 t/s gen @ 2k Headroom128 | Published Metal bench on `67acbd8` (same fusions as `e4812d8`) |
| Any DSpark drafter tok/s or “+N%” figure | **Not claimed** — prior numbers void; re-measure on a correct build |
| CUDA GB10 tokens/s after `cuda-spark` | **Unverified on this README surface** — measure before claiming |

## Local development install

```sh
./install-pi-extension-local.sh /path/to/audreyt-ds4-checkout
```

If `~/.pi/agent/extensions/pi-ds4` is an existing real directory (not a symlink)
or `~/.pi/ds4/support` already exists, the script refuses to overwrite it and
exits non-zero. Pass `--force` to move existing entries aside to a timestamped
backup before installing the symlinks. GGUFs are preserved when possible (APFS
clone-on-write on macOS). Restart `pi` or run `/reload`.

## What the upstream extension does (and this fork preserves)

Everything the [upstream `mitsuhiko/pi-ds4`](https://github.com/mitsuhiko/pi-ds4)
README documents still applies:

* On-demand `ds4-server` via per-process leases in `~/.pi/ds4/clients/<pid>.json`,
  with bundled `ds4-watchdog.sh` when no leases remain.
* Shared inference backend across `pi` processes.
* Logs at `~/.pi/ds4/log`; KV disk cache at `~/.pi/ds4/kv` (RAM-tiered default when
  `DS4_KV_DISK_SPACE_MB` is unset: 64 GB on 128 GB+ Macs, 32 GB on 96–127 GB,
  else 8 GB).
* `/ds4` shows the live log; `/ds4-agent` launches the native agent TUI.

## Native ds4-agent foreground mode

`ds4-agent` is not an HTTP provider. It is a native terminal application with
its own session loop and tools. Supported integration:

```text
/ds4-agent
```

The extension prepares the runtime, builds `ds4-agent` if needed (same plan as
the server), ensures the GGUF, waits for Pi to go idle, then yields the terminal.
Type `/quit` inside `ds4-agent` to return. An idle managed `ds4-server` is stopped
first so the model is not loaded twice; other leases or HTTP clients cause a
refusal instead of a kill.

## Runtime layout

Under `~/.pi/ds4`:

* `support/` — shallow checkout of `audreyt/ds4` at `SUPPORT_PIN`
* `support/gguf/` — downloaded GGUF(s)
* `support/ds4flash.gguf` — symlink consumed by `ds4-server`
* `build.json` — last successful build plan (key, make args, pin, smoke preview)
* `kv/` — on-disk KV cache
* `clients/` — active pi process leases
* `agent.json` — foreground `ds4-agent` guard
* `log` — build / download / server / smoke / watchdog log

## Directional steering

The engine supports runtime
[directional steering](https://github.com/audreyt/ds4/blob/main/dir-steering/README.md).
**Default: off.** V4.1 needs one f32 direction per layer at its own width
(40 × 5120). Historical V4 vectors (such as `uncertainty_ablit_imatrix.f32`,
43 × 4096) do not fit V4.1. The pinned engine bundles one V4.1 direction,
`dir-steering/out/candor-v41.f32`, built from contrast prompts on politically
sensitive history. Its measurements are in the
[dir-steering README](https://github.com/audreyt/ds4/blob/main/dir-steering/README.md).
`DS4_DIR_STEERING_FILE` defaults to empty. Opt in:

```sh
export DS4_DIR_STEERING_FILE=dir-steering/out/candor-v41.f32   # 40 x 5120 float32
export DS4_DIR_STEERING_FFN=0.5
export DS4_DIR_STEERING_ATTN=0
```

FFN **0.5 remains the recommended setting for coding and tool use**. A
same-model comparison on abliterated Maya-XS tested strengths 0, 0.5 and 1.0
on the same 68 held-out prompts, without and with the stakeholder system
prompt. Fresh blinded Snap grading marked 29/48, 19/48 and 16/48 targeted
answers evasive without the prompt, and 21/48, 9/48 and 10/48 with it,
respectively. At 0.5, all 20 arithmetic, fact and code checks and both
single-turn tool-call checks passed. Strength 1.0 won more blind preferences
but missed one exact-output instruction despite returning the correct result.
Each strength had three answers hit the 768-token cap. The
[guide](https://audreyt.github.io/pi-kami/#candor-half-check) records the
aggregate comparison separately from the earlier Q1 measurements.

![uncertainty demo](uncertainty.gif)

The demo above is V4. On V4, `ffn=-0.75, attn=0` was the guarded magnitude;
stronger settings leaked into tool-call grammar on long agent prompts.
Reproducibility uses seed `42` by default (`DS4_REPRODUCIBLE=1`) and
deterministic tool-call IDs from seeded requests on audreyt/ds4.

## Configuration

* `DS4_SUPPORT_REPO` — git URL (default `https://github.com/audreyt/ds4`)
* `DS4_SUPPORT_BRANCH` — branch when cloning (default `main`)
* `DS4_SUPPORT_PIN` — exact commit to enforce; set **empty** to disable pin reset
* `DS4_PROTOCOL` — `openai` (default), `openai-responses`, or `anthropic`
* `DS4_BUILD_TARGET` — raw `make` args override (e.g. `cuda-spark`, `strix-halo`)
* `DS4_CUDA_ARCH` — e.g. `sm_90`, `sm_121`, `native`
* `DS4_BACKEND` — `metal` / `cuda` / `rocm` / `cpu`
* `DS4_CUDA_ALLOW_NATIVE` — opt-in `make cuda-generic`
* `DS4_ALLOW_CPU` — opt-in CPU fallback when no GPU backend is detected
* `DS4_SKIP_BUILD_SMOKE` — skip post-build generation smoke (dev only; default off)
* `DS4_DOWNLOAD_SCRIPT` — absolute path to model download script
* `DS4_REPRODUCIBLE` / `DS4_REPRODUCIBLE_SEED` — seed injection (default on / `42`)
* `DS4_CONTEXT_KB` — context kilotokens (default `128`; `100` is a tight override and caps advertised `maxTokens`)
* `DS4_KV_DISK_SPACE_MB` — KV disk budget (RAM-tiered default when unset)
* `DS4_DIR_STEERING_FILE` / `_FFN` / `_ATTN` — steering controls (file defaults to empty; needs a V4.1-shaped vector; applied to every token)
* `DS4_RUNTIME_DIR` — use an existing ds4 checkout; do not clobber its binaries
* `DS4_SERVER_BINARY` / `DS4_AGENT_BINARY` — custom binary paths
* `DS4_AGENT_TOKENS` / `DS4_AGENT_THINK` / `DS4_AGENT_SYSTEM` / `DS4_AGENT_TRACE`
* `DS4_MODEL_QUANT` — `maya-xs`, `q1`, `preferred` or unset all select Maya-XS abliterated and the 1017 vision sidecar. `q1` remains accepted for existing configurations
* `DS4_READY_TIMEOUT_MS` — server ready timeout
* `DS4_WATCHDOG_SCRIPT` — absolute path to the watchdog; default bundled `ds4-watchdog.sh`
* `HF_TOKEN` — passed through for HuggingFace downloads
* `PI_KAMI_KAPITSA_UNPINNED` — Kapitsa / Arete-27B-pi tier: accept a `kapitsa` binary already on `PATH` other than pinned `0.2.37` and skip pi-kami's macOS 14.0+ / 32 GB+ hardware check (default off)
* `PI_KAMI_KAPITSA_EXTERNAL` — Kapitsa / Arete-27B-pi tier: set to `1` to reuse an unowned external Kapitsa server already running on `127.0.0.1:11505` (validated via `/health` and `/v1/models` active `arete-27b-pi` owned by `nace`); pi-kami never stops external servers on quit (default off)
* `PI_KAMI_KAPITSA_CONTEXT` — override RAM-tiered default Kapitsa context (`65536` on 32–35 GB, `131072` on 36–47 GB, `262144` on 48 GB+)

## Known gaps

* **Arete-27B-pi M5 Max readings are single-workload samples, and post-merge evals are un-re-scored.**
  On a 128 GB M5 Max with Kapitsa `0.2.37` (`--profile fast`), the model card
  records `271.3 t/s` (Python coding), `218.9 t/s` (thinking + math), and
  `34.7 t/s` (Traditional Chinese prose); treat those as single-workload
  readings rather than a 32 GB Mac benchmark sweep (hardware tests here verified
  `kapitsa doctor` fits on 32 GB / 64K, 36 GB / 128K, and 48 GB+ / 256K budgets,
  while live end-to-end execution ran on 128 GB). The `Qwen3.8-27B-pi-adapted`
  LoRA was trained on stock `Qwen3.8-27B` rather than upstream BF16 `Arete-27B`,
  and the merged 4-bit MLX build has not yet been re-scored on Terminal-Bench,
  SWE-bench, or `Propaganda_Eval`.
* **Arete-27B-pi differences vs `ds4` and manual zh-TW token suppression.**
  `kapitsa/arete-27b-pi` supports vision (`input: ["text", "image"]`) through
  its Qwen3.5 ViT overlay, but has no runtime directional steering, no
  standalone `/ds4-agent`, and uses Kapitsa's `seed: 42` sampling rather than
  ds4's deterministic seeded tool-call IDs. For Traditional Chinese runs that
  need to prevent Simplified-only glyph leakage, start `kapitsa serve` by hand
  on `127.0.0.1:11505` with `--model-id arete-27b-pi --suppress-tokens mask_zh-TW_t1.json`
  (from `ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed`, pointing `--model` and
  `--dflash` at `~/.pi/kami/kapitsa/models/...` and `drafters/...`) and pass
  `PI_KAMI_KAPITSA_EXTERNAL=1` so pi-kami connects to it without stopping it.
* **No automated test in this repo** spawns `ds4-server` and exercises
  `/v1/chat/completions` with large tool schemas. Tool-call quality lives in
  `audreyt/ds4` (`test_tool_call_quality`) and live agent runs. The build smoke
  only checks short non-empty prose on non-Metal backends.
* **CUDA and DSpark performance** are not claimed here until measured on a
  correctly targeted binary (both require `make cuda-spark` / correct arch).
* **The quality comparison precedes abliteration.** On 100 prompts and 6160
  continuation tokens, stock Maya-XS scored mean NLL 0.51923 against the old
  stock Q1's 0.62063 (16.34% lower). These September fixtures support a paired
  comparison, not a claim of fidelity to the original 1017 weights. The
  abliterated artifact passed English, Traditional Chinese and retrieval
  smoke tests, but has not run that full scoring suite.
* **Context headroom is lower.** Text-only Maya-XS admitted a 262144-token
  allocation and retrieved a key from 10237 input tokens. It refused 393216
  under the 112 GiB guard. The managed vision default is 128000.

## What's new

### v0.8.2 (2026-11-20): Arete-27B-pi is the default tier (through Kapitsa)

- `kapitsa/arete-27b-pi` is now registered before `ds4/deepseek-v4-flash`,
  making Arete-27B-pi (Kapitsa `0.2.37`, ~19.0 GB weights + pinned DFlash2,
  ~20.0 GB with Qwen3.5 ViT vision, RAM-tiered 64K/128K/256K context, no `sysctl`)
  the default tier on 32 GB+ Apple Silicon Macs running macOS 14.0+.
- `ds4/deepseek-v4-flash` (128 GB Apple Silicon, `0dff39f`, Maya-XS + 1017
  vision sidecar) remains intact as the heavy tier for
  runtime directional steering, Engram world knowledge, standalone `/ds4-agent`,
  and deterministic seeded tool-call IDs (with vision).
- Removed stale `rec/flint` references in configuration and known gaps,
  explicitly pinned DFlash2 + Qwen3.5 ViT vision overlay + `PI_KAMI_KAPITSA_EXTERNAL=1`
  port 11505 validation + two-way tier switching guard + watchdog respawn fix +
  local installer collision check, added Arete-27B-pi known gaps, and
  added a CUDA pointer to `audreyt/Arete-27B-pi-YASAKANI-quality` +
  `yasakani serve` for NVIDIA RTX 3090/4090/5090.

### v0.8.1 (2026-11-01): candor at 0.5

- When a direction file is selected, FFN steering now defaults to 0.5.
  Steering remains opt-in; no direction file means no steering.
- Keep 0.5 as the recommended setting for coding and tool use, based on the
  matched Maya-XS comparison at strengths 0, 0.5 and 1.0.
- Document aggregate comparison results in both languages, with no named
  test examples. Explicit strength overrides and the zero-strength off
  switch remain available.
- The DeepSeek and Flint engine pins and model downloads are unchanged.

### v0.8.0 (2026-10-23): pi-kami and an experimental Flint tier

pi-ds4 is now pi-kami, and the old URL keeps working. `rec/flint` (experimental) runs
Recursive's Flint through a pinned rec 0.1.0 on M4 Pro, M5 Pro and M5 Max Macs
with 48 GB or more, the Macs the DeepSeek tier turns away. The DeepSeek tier
keeps the v0.7.3 pin `0dff39f` and its Maya-XS weights. If both the old and the
new URL are installed, the second copy stays inactive instead of registering
everything twice.

<details>
<summary>Earlier releases (0.7.3 and before)</summary>

### v0.7.3 (Maya-XS)

- Pin the native Maya-XS abliterated model and engine `0dff39f`.
- Use a 128000-token vision context by default, with 64000 advertised output
  tokens so the agent's start budget fits.
- Preserve the `q1` selector as an alias for the new preferred model.
- Back-to-back text decode on a 128 GB M5 Max measured 37.24 tokens/s for
  Maya-XS against 37.99 for the old Q1. This is one paired CLI sample.

### Published v0.7.2 (`d6d6320` pin, 2026-10-21)

Same weights. The engine pin adds a V4.1 activation capture for building
steering directions and bundles one, `candor-v41`: opt-in, used at FFN 1,
built from contrast prompts on politically sensitive history. On 48 held-out
prompts it cut evasive answers from 23 to 9 (3 with the guide's stakeholder
prompt) and left 20 short quality checks unchanged. The extension no longer
passes `--dir-steering-policy`, which this engine rejects. On 0.7.0 and 0.7.1
opting in to steering stopped `ds4-server` from starting.

### Published v0.7.1 (`d3f4cd6` pin, 2026-10-21)

No weight or engine change. If something other than a ds4-server already
answers on port 8000, the extension now stops with an error that names the
`lsof` command to find it, instead of treating it as a ready server and
skipping the memory and model checks. The memory checks print the size Apple
sells (a 128 GB Mac reads as 128 GB, not 137.4 GB). On phones the guide's
opening screen sizes its lower half to its text, so the scroll cue clears the
footer.

### Published v0.7.0 (`d3f4cd6` pin, 2026-10-20)

The managed model moves from V4 Vision-Exp IQ2 to **DeepSeek V4.1 Flash 1017
abliterated Q1**: Unsloth's UD-IQ1_S routed experts and Q5_K/Q6_K dense
weights in a ds4-native file, with the abliterated 1017 attention-output
tensors, from `audreyt/DeepSeek-V4.1-Flash-Abliterated-GGUF` @ `54ee865`, plus
the 1017 vision sidecar from `audreyt/deepseek-v4.1-flash-1017-gguf` @ `5ab6e05`. About 106 GiB stays
resident on a 128 GB Mac; the Engram tables are read from disk. Engine pin
`d3f4cd6` adds IQ1_S on Metal, a single-token Q5_K/Q6_K matvec route, a V4.1
context fit that keeps the 256 k default window open with a narrower prefill,
and kernelpool's V4.1 Metal work. On an M5 Max this decodes at about 37.9 t/s
(ctx 8192, 128 greedy tokens, High Power); with the vision sidecar at the managed
256 k window, an image turn prefilled at 148–194 t/s. Macs below 128 GB and Linux hosts
are refused before download and should stay on `v0.6.1`. The V4 steering
vectors do not fit V4.1, so the steering file now defaults to empty.

### Published v0.6.1 (`d0c2b43` pin + `7855b7a` ds4, 2026-09-02)

Patch: `download_model.sh` and `DS4_MODEL_QUANT` now accept `preferred` as an alias to the historic `q2` selector — both map to the same Vision-Exp abliterated IQ2 + encoder pair. `audreyt/ds4` `preferred` default now also fetches that pair (so `pi` and bare `ds4` agree). No engine or weight change; `d0c2b43` engine + `367a1fef`/`f71f23d` GGUFs unchanged.

### Published v0.6.0 (`d0c2b43` pin, 2026-09-01)

Managed preferred model cuts over from Headroom128 0731 Flash to **Vision-Exp
abliterated IQ2** (`audreyt/DeepSeek-V4-Flash-Vision-Exp-Abliterated-GGUF` @
`367a1fef`, official 80.76 GiB recipe with 33 grafted `attn_output_b` Q8_0
payloads) plus the unmodified 316-tensor encoder (`antirez/deepseek-v4-gguf` @
`f71f23d`). Pair sum 87652969536 B (~81.63 GiB / 87.653 GB). Engine pin
`d0c2b43` (Vision-Exp `--vision`). `ds4-server` and `ds4-agent` start with
`--vision` and advertise `input: text+image`. No 0731 DSpark attach.
`download_model.sh` pins both HF URLs to those commits (not `/resolve/main/`),
and switches `ds4flash.gguf` / deletes the four 0731 Headroom128/DSpark names
only after both size checks. M5 Max smoke on the grafted sibling: `/read
earth.jpg` (207 input tokens, `--ctx 2048`) 285.75 prefill / 44.94 gen t/s —
not a 2k-token prefill bench.

### Published v0.5.4 (`67acbd8` pin, 2026-08)

v0.5.4 advances the `audreyt/ds4` pin to `67acbd8` — fixing the `client_main`
self-deadlock introduced in `057f62f` — while retaining PR #755 Metal decode
optimizations (pre-M5/M5 Q2 + MXFP4), long-context inverse-RoPE/top-k fix,
truncated DSML tool-call recovery inside unclosed thinking, and OpenAI
tool-schema JSON spelling. Platform-aware Makefile targets and the managed DSpark
support fetch (default-on when present; `DS4_DSPARK=0` disables) also land here
but carry no perf claim until re-measured on a correct `cuda-spark` binary.
Preferred Headroom128 and the conservative 100 k default context are unchanged.
M5 Max re-validated at about 622 t/s prefill and 42 t/s generation at 2k context.

### Published v0.5.3 (`e4812d8` pin, 2026-08)

v0.5.3 advanced the pin to `e4812d8` (PR #755 merge) with the same 622/42 M5 Max
headlines.

### Earlier 0.5.x

* **v0.5.2 (`a768f37`)** — Metal MoE/indexed prefill, MXFP4/CUDA mmq, tool-in-think
  recovery; contemporaneous M5 Max notes ~638 t/s prefill / ~37 t/s gen @ 2k.
* **v0.5.1** — thinking-level map: `off→none`, `high→high`, `max→max`; intermediate
  levels unavailable instead of silent collapse.
* **v0.5.0** — managed preferred model cut over to Headroom128; steering default off.

Engine features available when the pinned ds4 tree includes them (not all are
flags the extension passes by default): `/health`+`/stats`, agent-loop KV
improvements, disconnect cancel, exact-DSML replay fixes. Opt-in by hand when
running `ds4-server` yourself: `--ssd-streaming`, MTP/DSpark flags, `--max-queue`,
distributed / ROCm workflows documented upstream in audreyt/ds4.

</details>

## Acknowledgements

* **[mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4)** — upstream extension;
  lifecycle / watchdog / lease machinery is Armin Ronacher's work.
* **[antirez/ds4](https://github.com/antirez/ds4)** — DeepSeek V4 / V4.1 Flash engine.
* **[Project Maya](https://huggingface.co/peasantsmith/DeepSeek-V4.1-Flash-1017-Maya-GGUF)**
  by Peasant Smith — the IQ1_S experts and Q8 tensors in the Maya-XS build.
* **[kernelpool/ds4](https://github.com/kernelpool/ds4)** and
  **[Ivan Fioravanti](https://github.com/ivanfioravanti/ds4)** — the V4.1 Metal
  decode and prefill work merged into the pinned engine.
* **[ivanfioravanti's PR #15](https://github.com/antirez/ds4/pull/15)** and the
  wider 2026 engine round (SSD streaming, distributed inference, ROCm, DSpark,
  observability).
* **[@tjansn](https://x.com/thomasjansn)** — KV disk cap pain on long agent sessions.
* **The cyberneurova research project** — abliterated GGUFs that motivated this fork.

## License

MIT, matching upstream. See `LICENSE`.
