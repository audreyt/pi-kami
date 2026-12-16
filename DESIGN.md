# pi-kami · A field guide

Use the reader's edition of [Beyond the Boring Slide](https://audreyt.org/beyond-the-boring-slide?lang=en) as the visual reference. The small masthead and cinnabar name seal belong to the [audreyt.org](https://audreyt.org/) family. The midnight cover, brass instrument, pale year and numbered chapters belong to this particular essay.

## Reading order

1. Show what an everyday model can do: explain a function or read an error in a screenshot. Name pi and Qwen4-Max-Astra once. **Copy the install command** is the primary action.
2. Let the reader find their computer, check free disk space and try one question. Show the expected answer and where to see the log.
3. Keep technical answers behind questions. Link to the [README](README.md) for engine settings, measurements and release history. Avoid a second installation recipe, a glossary rail or a wall of version numbers.

Write short, complete thoughts. Call the language **Taiwanese Mandarin** in English and **臺灣華文** in the page itself. Keep commands identical in both editions. Distinguish local inference from the network access a tool may use.

In the colophon, link to the interactive deck *Yet Another Boring Slide* (又是一張無聊的投影片) before the essay *Beyond the Boring Slide* (無聊投影片之外).

## Ink and type

| Role | Paper | Night |
| --- | --- | --- |
| `--paper` / `--warm` | `#faf8f5` / `#f4f1ec` | `#111820` / `#161e28` |
| `--heading` / `--text` | `#0f1923` / `#2a3644` | `#e8e4dc` / `#c9c4bb` |
| `--muted` / `--rule` | `#586477` / `#e0ddd7` | `#a1adbe` / `#34404e` |
| `--gold` / `--teal` | `#7d6430` / `#176873` | `#c9a961` / `#78d3db` |

Keep `--ink` (`#0f1923`) dark in both themes. Use `--brass` (`#c9a961`) on ink, `--seal` (`#c23a1c`) only for the chop. Use fine rules and the change of paper tone to separate ideas.

Set the title (4–6 rem) and prose (1.125 rem) in Spectral, the subtitle in italic. Use Noto Serif TC for 臺灣華文 and Kaiti for its subtitle. Reserve Source Sans 3 for controls and tracked labels, monospace for literal input and output.

## Layout

Layout: one installation path across different computers → [broadsheet reader](https://audreyt.org/beyond-the-boring-slide?lang=en); scroll owner: `html`. Keep one reading column and a slim chapter rail outside it. Avoid nested scrolling, cards and fixed panel heights.

Centre the cover within one viewport where space permits. Below 68 rem the chapter rail gives way to the reading column. At 54 rem move the astrolabe above the title; at 38 rem stack the copy button under the command. Let the command wrap without changing the copied string. Use a 680 px reading measure, generous space above each Roman numeral and a warm pause for the first question.

## Controls

| State | Reader sees and can do |
| --- | --- |
| No script | Read, follow links, open answers, switch languages with the native checkbox, select the command. Hide script-only controls. |
| Copy | Keep the button size steady. Announce success only after the clipboard write. On denial select the command for manual copying. |
| Language | Honour `?lang=en` or `?lang=zh-TW` and legacy language fragments before saved or browser preferences. Keep the chosen chapter in reach. |
| Theme | Start with the system setting. Offer paper, night and a return to automatic. Keep the choice across visits. |
| Motion | Keep text visible from first paint. Let the outer ring drift only when motion is welcome. |

Check both languages and themes at phone and desktop widths. At 320 px check the command and model IDs. Tab from the skip link through the controls and questions. Keep focus rings clear of the masthead and allow at least 44 px for touch controls.

## Share image

`og-image.html` pairs the two merge sort measurements inside the cover's brass and teal instruments. Keep both hardware labels, speeds, units and the thinking setting inside the central 630 px square of the 1200 × 630 image. Check the JPEG at phone width. When a reading changes, update the [benchmark notes](README.md#what-changes-with-max-astra), alternative text and preview description together. Run `bun run og:render`, set both image URLs to the first 12 hex digits of the JPEG's SHA-256 hash in `?v=`, then run `bun run og:verify` and `bun run og:check-render`.
