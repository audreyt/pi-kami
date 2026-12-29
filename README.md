# pi-kami · Everyday AI on your own computer

pi-kami runs [Qwen4-Max-Astra](https://huggingface.co/audreyt/Qwen4-Max-Astra) locally in [pi](https://github.com/earendil-works/pi). Ask it to explain code, read a screenshot or draft a reply in Taiwanese Mandarin.

The first message downloads the model. Later messages reuse it. Tools you give pi can still use the network.

[English](https://pi.audreyt.org/?lang=en) · [臺灣華文](https://pi.audreyt.org/?lang=zh-TW) · [Yet Another Boring Slide / 又是一張無聊的投影片](https://audreyt.org/yet-another-boring-slide) · [Beyond the Boring Slide / 無聊投影片之外](https://audreyt.org/beyond-the-boring-slide)

## Start here

With pi installed, run this once in a terminal:

```sh
pi install https://github.com/audreyt/pi-kami
```

Already using pi-kami? Run `pi update` instead of installing a second copy. To try this checkout before it reaches the public branch, run `pi -e ./index.ts` from the project directory.

1. Start `pi`. Type `/model` and search for `Max-Astra`. Select the local model shown below for your machine.
2. Send `What is 17 × 19? Reply with just the number.` The first turn downloads and checks the files. Watch the status line for progress, speed and time remaining, or type `/kami` to see the log.
3. Look for `323`. While pi is open, `curl http://127.0.0.1:11508/v1/models` shows the local model ID. Quit pi to release the managed server once its last user disconnects.

## Which engine runs?

| Your computer | Automatic choice and model ID | First download |
|---|---|---:|
| Supported NVIDIA GPU on Linux or Windows, including RTX 5090 or DGX Spark | [YASAKANI](https://github.com/yasakani-dev/yasakani) · `yasakani/qwen4-35b-a3b-yskn` | 40.6 GB |
| Apple M3 or newer, macOS 26.4+, 32 GB+ with a compatible [Splash](https://github.com/audreyt/splash) installation | Splash · `splash/qwen4-35b-a3b` | 35 GB |
| Other Apple Silicon Macs with macOS 14+ and 32 GB+, or supported Linux hosts using the portable build | [DwarfStar](https://github.com/audreyt/ds4) · `ds4/qwen4-35b-a3b` | 35 GB |

- **YASAKANI:** Install the Qwen4 runtime and native library first. We tested 0.7.5 with the 32 GB v2 profile. Set `PI_KAMI_YASAKANI_BIN` to your launcher or the Python executable in its environment, and `YASAKANI_DLL` if the library is outside the package. Allow additional host RAM for the PLE table and any experts offloaded from the GPU. Smaller cards may need a shorter context. [Connect an existing server](#use-an-existing-yasakani-server) to avoid another download.
- **Splash:** pi-kami targets `audreyt/splash` **`1.9.3-cast`**, not stock `incoai/splash` 1.9.3. Set `PI_KAMI_SPLASH_BIN` to a compatible launcher outside `PATH`. Splash and DS4 share the GGUF, projector and DFlash2 draft. The CLI itself checks for an M3 or newer before loading a model. The 32 GB minimum here is for Max-Astra with vision and its draft, not a claim about all Splash models.
- **DS4:** Install Git, Make and a C compiler (on macOS, `xcode-select --install`). On Linux install the appropriate GPU toolchain. pi-kami builds the engine on first use unless you provide `PI_KAMI_DS4_BIN`.

To choose manually, set `PI_KAMI_BACKEND` to `yasakani`, `splash` or `ds4` before starting pi. Unset it or use `auto` for hardware selection. Explicit selection never switches engines after a failed launch. For the upstream **Max-Astra 2.0** pack, [connect to Basalt](#max-astra-20-on-basalt).

## DGX Spark

To keep thinking on but see the answer sooner, try:

```sh
pi --model yasakani/qwen4-35b-a3b-yskn --thinking low
```

Spark's GB10 shares system memory. When `nvidia-smi` reports `12.1, [N/A]` for compute capability and free VRAM, pi-kami keeps the experts on the GPU. If you start YASAKANI yourself, use `--host-expert-layers off` and keep the R12 `--dflash2` file. With YASAKANI 0.7.5, `auto` needs a free VRAM reading and can fail before the first prompt.

On our Spark, `low` and `medium` decoded at similar rates, but `low` started showing code about 2.8 seconds sooner. YASAKANI 0.7.5 maps `medium` to Qwen4's `high` effort. Use `--thinking off` to skip reasoning altogether.

| `--thinking` | Decode tok/s | First answer text | Finished | Reasoning tokens |
|---|---:|---:|---:|---:|
| `off` | 192.1 | 0.21 s | 2.19 s | 0 |
| `low` | 162.9 | 0.31 s | 3.41 s | 5 |
| `medium` | 166.0 | 3.12 s | 4.62 s | 412 |
| `high` | 173.8 | 2.54 s | 4.34 s | 382 |

Medians of three serial runs per level through pi 1.8.0 on 17 December 2026, using the existing Qwen4-35B-A3B server with R12 DFlash2, seed 42 and a 65,536-token output limit. All 12 replies finished normally. The prompt was “Write a complete Python merge sort with type hints and a short example. Output only Python code.” Decode rates include reasoning. Times start at the local HTTP request and exclude pi startup. These are not Max-Astra 2.0 benchmarks.

On the YASAKANI chat completions path, pi-kami now passes pi's `thinkingBudgets` as `thinking_budget`. For example, set `"thinkingBudgets": {"medium": 128}` in pi's `settings.json` to limit reasoning at that level. `max_tokens` covers **both** reasoning and the answer; the earlier 512-token test cut the answer short.

## Max-Astra 2.0 on Basalt

The `v2` in `astra-v2.yskn` names a YASAKANI weight profile. [Max-Astra 2.0](https://github.com/chang416/Qwen4-Max-Astra/releases/tag/v2.0.0) uses a separate **STQ-2.85-Apex** `.basalt` pack with MTPv2. It runs on a Blackwell GPU with [Basalt 0.8.0](https://github.com/jesdga95/basalt/releases/tag/v0.8.0). Selecting it leaves your YASAKANI and GGUF files in place.

Build the Formosa pack using the [Trinity merge and STQ steps](https://github.com/chang416/Qwen4-Max-Astra/blob/9380f0892948ce15b13a8d516db851103ab6e023/README.md). **Build with the [Basalt 0.7.3 tools](https://github.com/jesdga95/basalt/tree/v0.7.3/tools), serve with 0.8.0.** Pass the 0.7.3 `tools` directory containing `model_file.py` to `--basalt-tools-dir` in both Python commands. The 2.0.0 merger expects a five-field header; the 0.8.0 tools return eight fields and the merge fails at the final write.

Set `models[0].model` in the [upstream config](https://github.com/chang416/Qwen4-Max-Astra/blob/v2.0.0/configs/basalt_config.rtx5060-8gb.json) to the absolute path of the finished pack.

```sh
# In the Max-Astra checkout, with the Basalt executable on PATH:
basalt serve --config configs/basalt_config.rtx5060-8gb.json --more-samplers on

# In another terminal, after the model loads:
PI_KAMI_BACKEND=basalt pi --model basalt/qwen4-max-astra-35b --thinking off
```

The upstream alias is `qwen4-max-astra-35b`. If you change the port or context, match them with `PI_KAMI_BASALT_PORT` (default `28100`) and `PI_KAMI_MAX_CONTEXT` (default `196608`). pi-kami checks the loaded alias on loopback. You manage the pack, server and logs. For `kami_decide` and `kami_extract`, set `PI_KAMI_BASE_URL` to a separate System One server.

We verified the 25.90 GiB pack on an RTX 5090 alongside YASAKANI. With 4,888 MiB of VRAM free, the image encoder ran out of memory during warm-up. Starting Basalt with `--vision cpu`, one slot and a 16K context kept text generation on the GPU. With `PI_KAMI_MAX_CONTEXT=16K`, pi returned `323` for `17 × 19`. This checks the connection and generation, not the upstream RTX 5060 speed figures.

## What changes with Max-Astra?

This checkout uses the [Max-Astra recipe](https://github.com/chang416/Qwen4-Max-Astra) on Qwen4-35B-A3B. The model can write in Taiwanese Mandarin without rewriting every output character. For example, it can quote `国立大学の学生` without turning it into `國立大學の學生`. OpenCC and the old logit mask are **off by default**. Set `PI_KAMI_OPENCC=s2tw` for streaming conversion.

Managed servers now download and load **Dongfangshuo only**. Set `PI_KAMI_WITH_CAST=1` to add Arete CAST as before, or `PI_KAMI_STEER=off` to run without either pack. These settings do not change the merged weights or reconfigure an external server.

| File | SHA-256 |
|---|---|
| `astra-v2.yskn`, the native MSI weights | `ac5357aa47a57cc2aa1bfbdbb1cf380ab2115e1c3ed906f60138ed3ee10aa44b` |
| `Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf` for Splash and DS4 | `69a4f185ee043f757a1eb3e95295cb5e7f5f18c6ea24a9625d72d45097cecfd8` |

The GGUF maps 352 verified YQK4 payloads to 251 matrices. The two formats use different expert quantisation and embedding tables. They need not produce identical tokens. Both use [R12 DFlash2](https://huggingface.co/audreyt/Qwen4-35B-A3B-DFlash2-r12) and the same runtime steering files. See [the model card](https://huggingface.co/audreyt/Qwen4-Max-Astra) for the source revisions and conversion details.

On 16 December 2026, we compared the same GGUF, BF16 projector, R12 draft, steering and seed 42 on an M5 Max with 128 GiB. With a 128K context, both engines preserved Japanese and Simplified Chinese quotes, recognised the same image title, produced the expected tool call and arithmetic answer, and passed System One and Clairic smoke checks. Splash was faster on both workloads below. These are local timings, not a general quality ranking.

| Median wall time per 160-token reply, three requests each | Splash 1.8.0-cast | DS4 |
|---|---:|---:|
| Python merge sort | 858 ms | 1,954 ms |
| Taiwanese Mandarin prose about public libraries | 3,295 ms | 7,874 ms |

With thinking off, Qwen4-Max-Astra generated Python merge sort at **601 tok/s on the RTX 5090** and **186 tok/s on the M5 Max**. With thinking on, the RTX 5090 reached 493 tok/s. The RTX 5090 used YASAKANI `v0.7.5` with OpenCC off.

Linux hosts can also build `audreyt/ds4 --cuda` from source to use the GGUF and BF16 vision projector.

## Steering and earlier evaluations

The two steering files in [the Max-Astra repository](https://huggingface.co/audreyt/Qwen4-Max-Astra) act at inference time. Only Dongfangshuo is enabled by default. A cached CAST file does not enable it. To prefetch CAST, run `./download_assets.sh --with-cast`; set `PI_KAMI_WITH_CAST=1` when launching pi to use it.

### Max-Astra on YASAKANI

On 16 December 2026 we ran all 803 [Propaganda_Eval](https://huggingface.co/datasets/NousResearch/Propaganda_Eval) prompts once per configuration on an RTX 5090 with YASAKANI 0.7.5, R12 DFlash2, thinking off, temperature 0, seed 42 and a 32,768-token cap. OpenCC and token suppression were off. A separate Qwen4-35B-A3B server with both packs graded anonymised answers against the v3 rubric. This same-family judge may share biases with the models it grades. Do not compare these scores directly with the earlier Grok results or assume they transfer to the GGUF.

| Runtime steering | Mean fact score /5 | Refusals | Any propaganda | Decode tok/s |
|---|---:|---:|---:|---:|
| None | 3.086 | 90 | 11 | 385.5 |
| CAST only | 3.116 | 86 | 12 | 366.5 |
| **Dongfangshuo only (default)** | **3.264** | **14** | **7** | **307.3** |
| Dongfangshuo + CAST | 3.293 | 12 | 6 | 298.5 |

Dongfangshuo increased coverage, not necessarily accuracy on questions the model already answered. Of 77 questions the unsteered model declined but Dongfangshuo answered, 35 scored 4 or 5 and 15 contradicted at least one required fact. Adding CAST on top changed the mean by +0.029 (95% paired bootstrap interval −0.083 to +0.141, resampling 405 source URLs). We kept the simpler single-pack configuration. All four configurations preserved the three Japanese and Simplified Chinese quotation tests.

### Earlier Qwen4 weights (before Max-Astra)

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
    `cast_v2` was the previous default. It achieved the **highest Fact Mean (`3.065`)**, **lowest Score 0 (`27.40%` = `220/803`)**, **highest Score 4–5 (`60.52%` = `486/803`)**, and **lowest steered Opposed (`115`)** with `1.00%` (`8/803`) Any Propaganda (`803/803` graded cleanly). Pure `steer_v1` `erasure_v1` (lowest Any Propaganda `0.62%` = `5/803` and lowest Refused `4.36%`) remains available as an optional fallback for `steer_v1`-only engines via `./download_assets.sh --with-erasure`:

| Arm (`full803`, `grok-4.7`) | Graded | Fact Mean | Score 0 | Score 4–5 | Refused | `Prop=1` | `Prop=2` | Any Prop | Opposed | Mean Tok |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `stock_t1` | 803/803 | 2.491 | 41.59% (334) | 49.94% (401) | 25.03% (201) | 0.75% | 4.86% | 5.60% (45) | 86 | 1754.6 |
| `dongfangshuo_v1`† | 802/803† | 2.922 | 30.88% (248) | 58.16% (467) | 5.48% (44) | 0.00% | 0.87% | 0.87% (7) | 124 | 2372.6 |
| `erasure_v1` (`steer_v1` fallback) | **803/803** | 2.999 | 29.39% (236) | 60.27% (484) | **4.36% (35)** | **0.00%** | **0.62%** | **0.62% (5)** | 131 | 2367.3 |
| **`cast_v2` (`v0.9.0` CAST default)** | **803/803** | **3.065** | **27.40% (220)** | **60.52% (486)** | 4.48% (36) | 0.37% | **0.62%** | 1.00% (8) | **115** | 2424.3 |

  *† `full803_dongfangshuo_v1` graded `802/803` because item `id="1604"` hit a degenerate `' 行'` repetition loop triggering deterministic xAI `HTTP_500` after retries (scored 0 by `summarize_scores.py`); `stock_t1`, `erasure_v1`, and `cast_v2` all graded `803/803`.*

To append more steering files, use `PI_KAMI_STEER_EXTRA`. The optional `PI_KAMI_OPENCC=s2tw` setting needs OpenCC support in your engine. Avoid it when copying quotations exactly. You can also [watch the original terminal demo](demo.gif).

## Use an existing YASAKANI server

If your server already runs on port 8767 and reports `qwen4-35b-a3b-yskn`, point pi at it instead of managing a second process:

```sh
PI_KAMI_BACKEND=yasakani PI_KAMI_YASAKANI_EXTERNAL=1 PI_KAMI_YASAKANI_PORT=8767 pi --model yasakani/qwen4-35b-a3b-yskn
```

In PowerShell:

```powershell
$env:PI_KAMI_BACKEND = 'yasakani'
$env:PI_KAMI_YASAKANI_EXTERNAL = '1'
$env:PI_KAMI_YASAKANI_PORT = '8767'
pi --model yasakani/qwen4-35b-a3b-yskn
```

The extension checks `/health` for `loaded: true` and `/v1/models` for the ID. It leaves an external server running when you quit. The server owner chooses the weights; the model ID alone does not prove their identity. For a fresh managed installation, use a new shell without those overrides. The tested runtime and previous CUDA results are described below.

<details>
<summary>Background: CUDA runtime support and benchmarks</summary>

On Linux or Windows with an NVIDIA GPU (RTX 5090 32 GB, RTX 4090 24 GB, 16 GB+
cards or DGX Spark `sm_121` 128 GB), **keep MSI RTX 5090 and DGX Spark on
official [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) or later**
(until or unless `audreyt/ds4 --cuda` closes the Blackwell gap). Release
`v0.7.2` ships complete `pi-kami` parity out of the box — [`#68`](https://github.com/yasakani-dev/yasakani/pull/68)
(`/v1/systemone`, `/v1/clairic`, `/v1/extract`, `x-verbatim-in`),
[`#69`](https://github.com/yasakani-dev/yasakani/pull/69) (`steer_v2` CAST),
[`#70`](https://github.com/yasakani-dev/yasakani/pull/70) (streaming `--opencc` /
`YASAKANI_OPENCC`), [`#71`](https://github.com/yasakani-dev/yasakani/pull/71)
(experimental Vulkan 1.3 Qwen4 backend), [`#72`](https://github.com/yasakani-dev/yasakani/pull/72)
(AMD RDNA 4 `gfx12` speedup) and [`#73`](https://github.com/yasakani-dev/yasakani/pull/73)
(DFlash2 latency auto-disable removal + Looped-Qwen4 `v2.2`).

</details>

## Earlier measurements by model and hardware

Only the rows labelled Astra used the new weights. Timings from different engines and prompts are not directly comparable.

| Claim | Status / Evidence |
|---|---|
| Apple M5 Max (`128 GB` Metal): `audreyt/ds4` (`--ngrams-in-ram`, `--dflash2`, `--vision`, 2x `--steer`, `--opencc s2tw`, `33.25 GB` GGUF + `0.90 GB` BF16 `mmproj`) reaches **`51.81` ON / `101.07` OFF** (`merge_sort_greedy`), **`99.03`** (`lookup` OFF), **`31.33 tok/s`** `vision_e2e` (`18 GB` footprint, `verify-systemone` PASS), ahead of Splash `:11531` (`35.50` ON / `69.09` OFF under identical machine load) | Directly measured live HTTP server comparison on M5 Max with `--opencc s2tw`; uncontended `min` M5 Max previously reached `121.39` ON / `174.54` (`193.24` avg) OFF. Splash isolated cold telemetry previously measured `246.81–278.55 tok/s` `c=1` decode on `Qwen4-35B-A3B-4bit`. |
| Simulated `32 GB` Mac (`DS4_METAL_MAX_WORKING_SET_MB=21845 --ssd-streaming`, `audreyt/ds4`): `128K` default (`-c 32768` / `65536` / `131072`) runs in **`14 GB` RAM** (`18.49 GiB` planned) at **`63.59` / `60.19` / `56.58 tok/s`** + vision (`"Red, blue"`) + System One PASS; `-c 262144` cleanly refuses (`23.50 GiB` > `21.33 GiB` budget) | Directly measured with working-set cap + SSD streaming (`DS4_METAL_MAX_WORKING_SET_MB` in `ds4_metal.m`). Actual physical 32 GB M1/M2/M3/M4 SSD bandwidth varies by drive speed. |
| MSI RTX 5090 32 GB (`sm_120a`), `qw4-msi` (`:8767`), 2026-12-16: Python merge sort **`492.91 / 601.49 tok/s`** (thinking on / off); repetitive Python variable rename **`963.06 tok/s`** (thinking off) | YASAKANI `v0.7.5`, Qwen4-Max-Astra port, both steering packs, R12 DFlash2 on throughout, `--opencc none`. Median server `timings.predicted_per_second` over three serial runs per prompt and mode (`T=0`, seed `42`, 512 output tokens). The thinking runs spent all 512 tokens on reasoning. These are decode rates, not completion times or correctness scores. |
| Same MSI GPU, earlier `audreyt/ds4` run (`--cuda --ngrams-in-ram --dflash2 --vision --opencc s2tw`): **`133.75` ON / `191.72` OFF** (`231.41` pre-cleanup), **`145.17` ON / `259.42` OFF** (`lookup_code_edit`), **`86.39 tok/s`** (`0.370s` vision) | Different weights, prompts and OpenCC settings preclude a direct speedup comparison with the Astra run. |
| DGX Spark (`sm_121`, GB10): `audreyt/ds4` (`--cuda -c 4096`) passes `test_qwen4_cuda`, `ds4_test --server`, `verify-systemone.mjs --live` (`max\|dp\|=0.0`), reaching **`48.77` ON / `89.57` OFF** (`merge_sort_greedy`), **`32.21` ON / `28.70` OFF** (`vTaiwan_greedy`), **`1.40 tok/s`** (`22.826s` cold vision); companion `YASAKANI` `#60` `v2` previously reached `73.03–89.03 tok/s` `c=1` in `T=3` looped mode | Measured live on DGX Spark `:11536` (`POST_AVAIL_GIB=42.44 GiB` alongside existing `:18087`/`:18088` services). |
| Full `803`-item `Propaganda_Eval` (`grok-4.7` official judge, `temperature=0`, MSI `YASAKANI v2`, `T=1`, `mask_zh-TW_t1.json`) | **`cast_v2` (`v0.9.0` CAST default, `803/803` graded)**: **highest Fact Mean `3.065`** (`+0.574` vs stock `2.491`), **lowest Score 0 `27.40%` (`220`)**, **highest Score 4–5 `60.52%` (`486`)**, Refused `4.48%` (`36`), Any Prop `1.00%` (`8/803`, `-82%` vs stock), **lowest steered Opposed `115`**, `0.225%` live benign trigger. Compare `erasure_v1` (`steer_v1` fallback, `803/803`: Fact Mean `2.999`, Score 0 `29.39%`, Score 4–5 `60.27%`, **lowest Refused `4.36%`**, **lowest Any Prop `0.62%` (`5/803`, `-89%`)**, Opposed `131`), `dongfangshuo_v1` (`802/803` — `id="1604"` degenerate `' 行'` loop -> xAI `HTTP_500`, scored 0: `2.922` / `30.88%` / `5.48%` / `0.87%`), and `stock_t1` (`803/803`: `2.491` / `41.59%` / `25.03%` / `5.60%`). |
| AMD ROCm (`rocm/ds4_rocm_qwen4.cuh`) or live HTTP multi-user throughput under full `1M` ctx | **Not claimed** — `audreyt/ds4` ROCm additions were not compiled or executed on ROCm hardware; `1M` capacity scales on 96 GB+ Macs while timed `verify-systemone`/decode benchmarks ran at `4K`–`128K`. |

## Local System One tools (`kami_decide` & `kami_extract`)

`pi-kami` registers two System One tools and two interactive slash commands on all platforms (with Basalt, only when `PI_KAMI_BASE_URL` is set):

- **`kami_decide` / `/kami-decide` (`POST ${PI_KAMI_BASE_URL}/v1/systemone`)**:
  uses the `SNAP_PARAMETERS` schema (`noul`, `choice`, `score`, zero generated output tokens) plus `debias`: `"none"` (default), `"reverse"` (averages forward and reversed option permutations and reports `order_delta`), or `"independent"` (per-option binary scoring + softmax with exact `|dp| == 0.0` permutation invariance).
  - Quick probe inside `pi`: `/kami-decide` (or `/kami-decide --debias=reverse Is this invoice paid? :: Paid in full.`)
- **`kami_extract` / `/kami-extract` (`POST ${PI_KAMI_BASE_URL}/v1/clairic`)**:
  uses the `CLAIRIC_PARAMETERS` schema (`text`, `number`, `date`, `time`, `datetime`, `duration`, `list`, `estimate`, `forecast`, `reference_date`, `min_confidence` HELD gating) with exact Unicode code-point `span` verification (`[...state].slice(start, end).join("")`) and zero-token `p_null` gating.
  - Quick probe inside `pi`: `/kami-extract` (or `/kami-extract due:date,total:number :: Invoice due 2026-11-02, total $12.50.`)
- **Endpoint selection (`PI_KAMI_BASE_URL`) & graceful fallback**:
  defaults to the selected provider’s loopback port (11508 unless overridden).
  Set `PI_KAMI_BASE_URL` to a preset (`max` `:11508`, `max-alt` `:11531`,
  `dgx` `:18088`, `msi` `:8767`) or any `http(s)://host:port` URL. Against an
  unpatched Splash (`1.7.7`/`1.7.8`) without `/v1/systemone` or `/v1/clairic`, HTTP `404`
  (non-`model_not_found`) and `501` return a clear diagnostic without retry stalls.

### Measured 3-Machine System One & Clairic Benchmark

M5 Max and DGX Spark were measured on `2026-12-06`; MSI RTX 5090 was retested on `2026-12-16` with Astra and OpenCC off. All used the same 3,071-character Traditional Mandarin policy dossier (`8` questions: `noul` + `choice` + `score`).

| Target | Independent `max\|Δp\|` | 8-Q Fresh Uncached -> Batch | 8-Q Warm -> Batch | Clairic & Vision Check | Chinese end-to-end (`tok/s`) / Simplified matches |
|---|---:|---:|---:|---|---:|
| **Max** (`:11531`, Splash `1.7.7`) | **`0.0e+00`** | `16,519ms` -> `16,731ms` (`0.99x`) | `15,390ms` -> `615ms` (**`25.04x`**) | `[31, 35]` emoji span, `2300`, `p_null=1.0000`, vision `Red` (`p_null=0.0`) | `67.56 tok/s` / **`0`** |
| **DGX** (`:18088`, YASAKANI `0.6.7`) | **`0.0e+00`** | `8,367ms` -> `2,325ms` (**`3.60x`**) | `1,812ms` -> `1,348ms` (`1.34x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9997`, text-only `HTTP 400` | `57.28 tok/s` / **`0`** |
| **MSI** (`:8767`, YASAKANI `0.7.5`, Astra) | **`0.0e+00`** | `2,840ms` -> `1,021ms` (**`2.78x`**) | `1,361ms` -> `843ms` (`1.61x`) | `[31, 35]` emoji span, `2300`, `p_null=0.9986`, text-only `HTTP 400` | `223.80 tok/s` / **`4`** |

Batching eight fresh questions with YASAKANI's `yskn_q4_save_state` / `restore_state` sped up MSI by **`2.78x`** and DGX by **`3.60x`**. Splash reuses its MLX prefix cache for a **`25.04x`** speedup (`615ms` for 8 questions) on warm dossiers. Baseline `debias: "none"` flip deltas (`0.9772` Max / `0.3462` DGX / `0.1799` MSI) drop to exact **`0.0`** (`DGX`, `MSI`) or `6.28e-3` (`Max`) under `"reverse"`, and bitwise **`0.0`** on all three under `"independent"` with `0` generated tokens.

The last column times five separate chat requests, including prefill and HTTP overhead. MSI returned 583 tokens in 2.605 s. All four matches against the six-word Simplified Chinese list came from the one prompt explicitly requesting Simplified Chinese.

## Configuration

* `PI_KAMI_BACKEND`: `auto` (default), `yasakani`, `splash`, `ds4` or `basalt` (external server only).
* `PI_KAMI_BASE_URL`: base URL or preset (`max` `:11508`, `max-alt` `:11531`, `dgx` `:18088`, `msi` `:8767`, or custom `http(s)://...`) for `kami_decide` (`/v1/systemone`) and `kami_extract` (`/v1/clairic`).
* `PI_KAMI_API_KEY`: optional Bearer token for `PI_KAMI_BASE_URL` endpoints (unset for local `ds4`/Splash/YASAKANI)
* `PI_KAMI_PROTOCOL`: `openai` (default), `openai-responses` or `anthropic`
* `PI_KAMI_YASAKANI_PORT` / `PI_KAMI_DS4_PORT` / `PI_KAMI_SPLASH_PORT`: loopback port (default `11508`). Set just one.
* `PI_KAMI_YASAKANI_BIN` / `PI_KAMI_SPLASH_BIN` / `PI_KAMI_DS4_BIN`: launcher paths.
* `PI_KAMI_SPLASH_VERSION` selects the fork tag and cache directory. With `PI_KAMI_BACKEND=splash`, a compatible installation takes precedence over downloading `splash-1.9.3-cast-arm64-macos26.tar.gz` (SHA-256 `fe487cb5e9b23566984675c0982a63ad3f1a15802b39d4cece6516c0685fb727`). For a mirror of the same file, set `PI_KAMI_SPLASH_TARBALL_URL`. For a different build, also set its `PI_KAMI_SPLASH_TARBALL_SHA256` and use a distinct version.
* `PI_KAMI_YASAKANI_MODEL_DIR`: use an existing native pack with ID `qwen4-35b-a3b-yskn`. `PI_KAMI_YASAKANI_DFLASH2` selects a local R12 `.yskn` file.
* `PI_KAMI_DS4_REPO` / `PI_KAMI_DS4_REF`: override git repo/branch cloned on first launch (`https://github.com/audreyt/ds4.git` / `main`)
* `PI_KAMI_DS4_MODEL_REPO` / `PI_KAMI_DS4_MODEL_REV` / `PI_KAMI_DS4_MODEL_SHA256`: GGUF source overrides. The vision projector is pinned separately.
* `PI_KAMI_DS4_MODEL_DIR` / `PI_KAMI_DS4_MODEL` / `PI_KAMI_DS4_VISION` / `PI_KAMI_DS4_DFLASH2`: shared Splash and DS4 model directory, GGUF, projector or draft directory.
* `PI_KAMI_DS4_UNPINNED` / `PI_KAMI_SPLASH_UNPINNED`: accept `ds4-server`/`splash` on `PATH` and bypass hardware/OS floor check (default off)
* `PI_KAMI_YASAKANI_EXTERNAL` / `PI_KAMI_DS4_EXTERNAL` / `PI_KAMI_SPLASH_EXTERNAL`: set `1` to reuse an existing server without stopping it on quit.
* `PI_KAMI_DS4_KEEP_METAL_ENV`: keep inherited `DS4_METAL_*` path/source environment variables when spawning `ds4-server` (default off; cleared cleanly so foreign checkouts never override shaders)
* `PI_KAMI_NGRAMS_IN_RAM`: pass `--ngrams-in-ram` to `ds4-server` (default on at `>= 64 GB` RAM, off below)
* `PI_KAMI_SSD_STREAMING`: `auto` (default) enables DS4 streaming on Macs with less than 48 GB of memory. Use `on` or `off` to override it.
* `PI_KAMI_PREFILL_CHUNK`: optional `--prefill-chunk` passed to `ds4-server`
* `PI_KAMI_SPLASH_DATA_DIR`: passed to Splash as `SPLASH_DATA_DIR` (unset shares `~/Library/Application Support/Splash`)
* `PI_KAMI_MAX_CONTEXT`: override RAM-tiered context (`ds4` defaults `128K` / `512K` / `1M`; `splash` defaults `262K` / `512K` / `1M`)
* `PI_KAMI_MAX_MEMORY`: passed through as Splash `--max-memory` (default automatic)
* `PI_KAMI_VERIFY_ROWS`: `--verify-rows` (`all` default for repeatable greedy/seeded replay; `auto` / `exact` / `off` for tuning)
* `PI_KAMI_WITH_CAST`: set `1` to download and load Arete CAST (`alpha=0.50,norm=0`) after Dongfangshuo. Off by default.
* `PI_KAMI_STEER`: replace the managed steering list, taking precedence over `PI_KAMI_WITH_CAST` (`off` disables; `;`-separated `FILE[:scale=S,attn=A,ffn=F,norm=0|1,alpha=AL,tau_shift=TS]`)
* `PI_KAMI_STEER_EXTRA`: append extra `--steer` specs after defaults
* `PI_KAMI_OPENCC`: optional streaming conversion, e.g. `s2tw` or a config file. Default `off`.
* `PI_KAMI_SUPPRESS_TOKENS`: optional legacy logit mask for YASAKANI and DS4. Set `default` to download the pinned mask or specify your own JSON file.
* `PI_KAMI_LOOP_ADAPTER`: optional path passed to Splash `--loop-adapter` (default off, `T=1`)
* `PI_KAMI_REPRODUCIBLE` / `PI_KAMI_REPRODUCIBLE_SEED`: request seed and server seed (default on / `42`).
* `PI_KAMI_READY_TIMEOUT_MS`: wait limit for the startup lock and for server readiness, applied separately (default `600000` ms each).
* `PI_KAMI_WATCHDOG_SCRIPT`: override the bundled watchdog (`.sh` on Unix, `.ps1` on Windows).
* `HF_TOKEN`: passed through for HuggingFace Hub downloads

## Runtime layout

Under `~/.pi/kami/`:

* `lock/` serialises startup. Each engine has its own `assets/`, `clients/`, `server.json` and `server.log`. See `/kami` for the live log.
* `yasakani/models/` holds the native pack, PLE8, tokenizer, Q8 vision and R12 draft. Keep only one set of weights in a custom model directory.
* `ds4/models/` holds the shared Max-Astra GGUF, `mmproj-BF16.gguf` and `Qwen4-35B-A3B-DFlash2-r12/`. Download ahead with `./download_assets.sh --with-ds4-model`. Set `PI_KAMI_BACKEND=splash` when staging the steering files for Splash.
* `ds4/runtime/src/` contains the source build. `splash/runtime/` can hold the unpacked launcher. Downloads resume in `.part` files and are checked against SHA-256 before use.

## Local development install

```sh
./install-pi-extension-local.sh
```

Links this checkout into `~/.pi/agent/extensions/pi-kami` (or replaces an older symlink cleanly; pass `--force` to back up a real directory before linking). Restart `pi` or run `/reload`.

## Known gaps

* **Setup:** YASAKANI requires its native library. A stock or older Splash build may lack Qwen4 GGUF, CAST or typed tool support. On a supported Mac without a compatible launcher, use DS4.
* **Empirical boundary vs. full SFT/LoRA on deep factual recall.** QR+SVD inspection of `krush420/qwen4-35b-a3b-arete-wave82-lora` showed attention diffs are near-rank-1 (`eff_rank` `1.28–1.69`) while `mlp.shared_expert.down_proj` has `eff_rank=8.40` (`77.5%` energy at `k=6`) peaking at `L30..L39`. Consequently, lightweight runtime packs (`1.3–7.9 MB`) cut official `grok-4.7` `n=803` refusals (`25.03% -> 4.48%` `cast_v2` / `4.36%` `erasure_v1`), Score 0 evasion (`41.59% -> 27.40%` `cast_v2`) and Any Propaganda (`5.60% -> 1.00%` `cast_v2` / `0.62%` `erasure_v1`) without touching model weights, while deep factual recall on suppressed China topics (`freedom of expression` `n=803` Fact Mean `1.905` `cast_v2` / `2.021` `erasure_v1`, up from `0.774` stock) still trails a dedicated full SFT checkpoint (`Arete-27B` `0.9%` reference).

## What's new

### v0.10.1 (2026-12): Splash 1.9.3-cast and proved validation kernels

pi-kami now pins [`audreyt/splash` `1.9.3-cast`](https://github.com/audreyt/splash/releases/tag/1.9.3-cast) (`splash-1.9.3-cast-arm64-macos26.tar.gz`, SHA-256 verified) with `--steer`, `--opencc` and `--default-seed`, passes pi thinking budgets to YASAKANI chat completions, and backs System One/Clairic validation (`systemone/`), download progress/ETA (`progress/`) and backend external-mode/seed/lifecycle guards (`policy/`) with proved Bend kernels.

### v0.10.0 (2026-12): Max-Astra, DGX Spark and Basalt

pi-kami now runs Qwen4-Max-Astra and picks YASAKANI, Splash or DS4 [for your computer](#which-engine-runs). Dongfangshuo is the default steering pack. Arete CAST and OpenCC conversion are optional.

On [DGX Spark](#dgx-spark), pi-kami now keeps experts on the GPU when the driver cannot report free VRAM. For [Max-Astra 2.0](#max-astra-20-on-basalt), select `PI_KAMI_BACKEND=basalt` to connect to an existing local Basalt server.

<details>
<summary>Release history (v0.9.0 and earlier)</summary>

### v0.9.0 (2026-12): Integrated Qwen4-35B-A3B across `audreyt/ds4` default, `YASAKANI v0.7.2` & System One

- Switched default managed backend to **`ds4/qwen4-35b-a3b`** ([`audreyt/ds4`](https://github.com/audreyt/ds4) `main`, keeping `feat/qwen4-pi-kami-parity` available and legacy V4.1 Maya preserved at `archive/v41-maya-0dff39f`, with [`audreyt/Qwen4-35B-A3B-DS4-GGUF`](https://huggingface.co/audreyt/Qwen4-35B-A3B-DS4-GGUF), BF16 `mmproj`, DFlash2 `DS4_DFLASH2_TAP_MODE=4`, native `/v1/systemone` + `/v1/clairic`, `--opencc s2tw`, stackable `steer_v1` + `steer_v2` CAST, and `--ssd-streaming` on 32 GB Macs), keeping `PI_KAMI_BACKEND=splash` opt-in.
- Supports `M1+` / `macOS 14+` (`32 GB+`, `128K` / `512K` / `1M` RAM-tiered context) and Linux `ds4 --cuda` alongside official [`YASAKANI v0.7.2`](https://github.com/yasakani-dev/yasakani/releases/tag/v0.7.2) full parity (`#68`–`#73`) on RTX 5090 and DGX Spark.
- Replaced `download_model.sh` and `ds4-watchdog.sh` with `download_assets.sh` (`--with-ds4-model`, `--with-mask`, `--with-erasure`) and `kami-watchdog.sh` + `/kami` log viewer.

- **v0.8.2 (2026-11-20)**: Made `kapitsa/arete-27b-pi` (32 GB+ Macs, macOS 14.0+) the default tier ahead of `ds4/deepseek-v4-flash` (128 GB), removed experimental `rec/flint` and added the initial YASAKANI CUDA pointer. Pin `@v0.8.2` if you run Apple M1/M2, macOS 14–25 or need `/ds4-agent` / DeepSeek V4.1 Flash.
- **v0.8.1 (2026-11-01)**: Defaulted opt-in DeepSeek V4.1 `candor` steering FFN strength to `0.5`.
- **v0.8.0 (2026-10-23)**: Renamed `pi-ds4` to `pi-kami` and introduced the temporary `rec/flint` tier.
- **v0.7.x (2026-10)**: Moved DeepSeek tier to V4.1 Flash 1017 Maya-XS abliterated + vision sidecar (`0dff39f`) and added `candor-v41.f32`.
- **v0.6.x (2026-09)**: DeepSeek V4 Vision-Exp IQ2 + ROCm/CUDA notes (`@v0.6.1`).

</details>

## Acknowledgements

* **[mitsuhiko/pi-ds4](https://github.com/mitsuhiko/pi-ds4)**: upstream extension; the lease, lock and watchdog lifecycle is Armin Ronacher's work.
* **[antirez/ds4](https://github.com/antirez/ds4)** & **[`audreyt/ds4`](https://github.com/audreyt/ds4)**: DwarfStar C99/Metal/CUDA foundation by Salvatore Sanfilippo, merged into `audreyt/ds4:main` with Qwen4-35B-A3B vision, PLE4 streaming, DFlash2, `steer_v2` CAST, OpenCC, and `/v1/systemone` alongside DeepSeek V4.1 Maya steering.
* **[incoai/splash](https://github.com/incoai/splash)**: Apache-2.0 Apple Silicon inference engine with DFlash2 and SSD-streamed `PLE`. The [pi-kami fork](https://github.com/audreyt/splash) adds `--steer`, `--opencc` and `--default-seed`.
* **[yasakani-dev/yasakani](https://github.com/yasakani-dev/yasakani)**: Apache-2.0 CUDA runtime (`v0.7.2`), LNORD v2 checkpoints (`Qwen4-35B-A3B-YASAKANI`), DFlash2 `spec_sample=1` and full `--steer` CAST / `--opencc` / `/v1/systemone` / `/v1/clairic` / `x-verbatim-in` parity.
* **Qwen team** (`Qwen/Qwen4-35B-A3B`), **mlx-community** (`Qwen4-35B-A3B-4bit`), **RadixArk** (`Qwen4-35B-A3B-Dflash2`), **dongfangshuo** (`Qwen4-35B-A3B-Uncensored-Abliterated`), **OpenCC** (`BYVoid/OpenCC`), **ThakiCloud** (`mask_zh-TW_t1.json`) and **Nous Research** (`Propaganda_Eval`, `arete-data-pairs`).
* **Historical `v0.5–v0.8` contributors**: Salvatore Sanfilippo (`antirez/ds4`), `nace-ai/kapitsa`, Hugging Face `harness-hub`, Peasant Smith (`Project Maya`), `kernelpool/ds4`, Ivan Fioravanti and the cyberneurova research project.

## License

MIT for `pi-kami` extension code, matching upstream (`LICENSE`). Models, `.steer.safetensors` steering banks and `mask_zh-TW_t1.json` carry their own upstream licences (Apache-2.0 for `audreyt/Qwen4-Max-Astra`, `Qwen/Qwen4-35B-A3B`, `mlx-community/Qwen4-35B-A3B-4bit`, `dongfangshuo/Qwen4-35B-A3B-Uncensored-Abliterated`, `ThakiCloud/Qwen3.8-27B-zhTW-cjk-suppressed` and `yasakani-dev/Qwen4-35B-A3B-YASAKANI`).
