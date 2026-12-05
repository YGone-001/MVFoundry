<!-- README-I18N:START -->
**English** | [中文](./README.zh.md)
<!-- README-I18N:END -->

<div align="center">

# MVFoundry

### AI Music Video Production Framework

*Local-first, song-independent. Declarative inputs in, verifiable music videos out.*

<p>
  <img alt="Node.js 20" src="https://img.shields.io/badge/Node.js-20-339933" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178C6" />
  <img alt="Remotion" src="https://img.shields.io/badge/Remotion-4.0.539-0B84FF" />
  <img alt="License" src="https://img.shields.io/badge/License-see%20LICENSE-lightgrey" />
</p>

</div>

---

> **Positioning**
>
> MVFoundry is a reusable **engine**, not a production. Every song lives in an external workspace (`MV_WORKSPACE_ROOT`): configuration describes audio, visuals, shots, assets, storyboards and timing. This repository ships engine code and synthetic, third-party-free fixtures only.

---

## Capabilities

| Capability | What it provides |
| :--- | :--- |
| **Declarative renderers** | Canvas 2D (`layered-canvas`, `pixel-canvas`, project Canvas modules), `video`, `hybrid` and asset-backed `parallax-2p5d`; six registered visual styles. |
| **Media-aware preproduction** | Beat/section evidence, manual annotations, local lyrics, creative brief, director plan, storyboard, production tasks and hash-verified asset handoff. |
| **Deterministic audio** | Multi-format master plus `sfx` / `voiceover` / `ambience` tracks, frame-locked mixing, one authoritative AAC soundtrack; preview and final share the same PCM mix. |
| **Controlled Canvas typography** | Script-free in-frame text (end cards, labels, captions) from an approved `font` asset, sampled from the integer frame clock. |
| **AI generation jobs** | Versioned jobs, offline fixture provider, Runway adapter contract, pricing snapshot and spend ledger; live execution is `NOT_GRANTED`. |
| **Evidence-based quality gates** | Seed/verify suites and real decoded renders in CI; a build or mocked response never counts as proof. |

---

## Pipeline

```mermaid
flowchart LR
  A["Config + audio"] --> B["Validate (fail closed)"]
  B --> C["Plan + storyboard"]
  C --> D["Approved assets"]
  D --> E["Render frames"]
  E --> F["Deterministic mix"]
  F --> G["Decoded acceptance"]
```

---

## Visual styles

| Style | Backend | Notes |
| :--- | :--- | :--- |
| `cinematic-illustration-2p5d` | Canvas 2D | Painterly 2.5D illustration with layered depth. |
| `anime-motion-comic` | Canvas 2D | Comic captions, motion and sound-effect lettering. |
| `ink-watercolor` | Canvas 2D | Ink and watercolor calligraphy. |
| `editorial-motion-graphics` | Canvas 2D | Editorial grid, bold typography and graphic wipes. |
| `stylized-3d-diorama` | Canvas 2D | Deterministic isometric simulation, not real 3D. |
| `retro-pixel` | Canvas 2D | Integer pixel grid and hold-based sampling. |

> `svg`, `html` and `three` renderers remain `BLOCKED_CAPABILITY`.

---

## Requirements

| Requirement | Notes |
| :--- | :--- |
| Node.js 20 and npm | Engine runtime. |
| FFmpeg and FFprobe | Must be on `PATH`; used for probing, mixing and encoding. |
| Remotion browser | Run `npx remotion browser ensure`, or set `REMOTION_BROWSER_EXECUTABLE` / `CHROME_PATH`. |
| `MV_WORKSPACE_ROOT` | Must point outside this repository; the engine fails closed without it. |

---

## Quick start

```bash
npm ci

# External workspace, outside this repository
export MV_WORKSPACE_ROOT=/path/to/external-workspace   # Windows: $env:MV_WORKSPACE_ROOT="D:\mv-workspace"

npm run typecheck
npm test

npm run seed:examples
npm run render:project -- --project synthetic-pixel-demo --mode video --frames 0-23

npm run mv:seed
npm run mv:verify -- --project synthetic-mv-signal-garden

npm run style:verify
npm run typography:verify
```

---

## Repository layout

| Path | Purpose |
| :--- | :--- |
| `factory/src/` | Engine: config/validation, timeline, renderers, media, audio, generation. |
| `factory/scripts/` | CLI tools and seed/verify suites. |
| `factory/examples/` | Synthetic, generated, third-party-free fixtures. |
| `.agents/skills/` | The five active production Skills. |
| `docs/` | Configuration, rendering, safety and preproduction. |
| `AGENTS.md`, `ARCHITECTURE.md` | Hard invariants and system design. |

Production media, renders, caches and evidence **never** live here.

---

## Safety and scope

| Rule | Detail |
| :--- | :--- |
| Engine-only repository | No songs, recordings, lyrics, reference images, scenes or rendered video are committed. |
| Workspace isolation | `MV_WORKSPACE_ROOT` is mandatory and must be outside this repository; checks fail closed. |
| P0 permissions | `externalGeneration: false`, `localOnly: true`, `allowNetwork: false`. |
| No live provider | Live provider execution and paid calls are not authorized; CI never receives credentials. |
| Blocked backends | `svg`, `html` and `three` remain `BLOCKED_CAPABILITY`. |
| Local evidence | `reports/` is excluded from Git and never committed or published. |

---

## Documentation

- `AGENTS.md` — engine invariants and closeout lifecycle.
- `ARCHITECTURE.md` — system design.
- `docs/project-config.md` — configuration schema.
- `docs/rendering.md` — rendering, audio and verification.
- `docs/preproduction.md` — analysis, planning, storyboard and asset handoff.
- `docs/workspace-safety.md` — workspace and write-boundary safety.
- `docs/official-skills.md` — Skill routing.

---

## License

See `LICENSE`.