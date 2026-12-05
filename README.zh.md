<!-- README-I18N:START -->
[English](./README.md) | **中文**
<!-- README-I18N:END -->

<div align="center">

# MVFoundry

### AI 音乐视频制作框架

*本地优先、不绑定特定歌曲：声明式输入，可验证的成片输出。*

<p>
  <img alt="Node.js 20" src="https://img.shields.io/badge/Node.js-20-339933" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178C6" />
  <img alt="Remotion" src="https://img.shields.io/badge/Remotion-4.0.539-0B84FF" />
  <img alt="License" src="https://img.shields.io/badge/License-see%20LICENSE-lightgrey" />
</p>

</div>

---

> **项目定位**
>
> MVFoundry 是可复用的**引擎**，不包含任何具体作品。每个作品都放在外部工作区（`MV_WORKSPACE_ROOT`），用配置描述音频、画面、镜头、资产、分镜与时间轴；本仓库仅包含引擎代码与合成的、无第三方素材的测试夹。

---

## 核心能力

| 能力 | 说明 |
| :--- | :--- |
| **声明式渲染器** | Canvas 2D（`layered-canvas`、`pixel-canvas`、项目画布模块）、`video`、`hybrid` 以及基于资产的 `parallax-2p5d`；六种注册视觉风格。 |
| **媒体感知的前置生产** | 节拍/段落证据、手动标注、本地歌词、创意简报、导演计划、分镜、生产任务与哈希校验的资产交接。 |
| **确定性音频** | 多格式主音轨加 `sfx` / `voiceover` / `ambience` 音轨、按帧锁定混音、唯一权威 AAC 声轨；预览与成片共用同一 PCM 混音。 |
| **受控画布排版** | 无脚本的画面内文字（片尾卡、标签、字幕），使用已批准 `font` 资产，基于整数帧时钟采样。 |
| **AI 生成任务** | 版本化任务、离线夹具 Provider、Runway 适配契约、定价快照与花费账本；真实执行默认 `NOT_GRANTED`。 |
| **基于证据的质量门禁** | Seed/verify 套件与 CI 中真实解码渲染；类型编译或模拟响应都不算验收证据。 |

---

## 处理流程

```mermaid
flowchart LR
  A["配置与音频"] --> B["校验（失败即拒绝）"]
  B --> C["规划与分镜"]
  C --> D["已批准资产"]
  D --> E["渲染帧"]
  E --> F["确定性混音"]
  F --> G["解码验收"]
```

---

## 视觉风格

| 风格 | 后端 | 说明 |
| :--- | :--- | :--- |
| `cinematic-illustration-2p5d` | Canvas 2D | 电影感 2.5D 插画，分层景深。 |
| `anime-motion-comic` | Canvas 2D | 动漫动态漫画，含字幕与拟声字。 |
| `ink-watercolor` | Canvas 2D | 水墨水彩书法。 |
| `editorial-motion-graphics` | Canvas 2D | 编辑式网格、粗体排版与图形转场。 |
| `stylized-3d-diorama` | Canvas 2D | 确定性的等距模拟，非真 3D。 |
| `retro-pixel` | Canvas 2D | 整数像素网格与保持式采样。 |

> `svg`、`html`、`three` 渲染器保持 `BLOCKED_CAPABILITY`。

---

## 环境要求

| 要求 | 说明 |
| :--- | :--- |
| Node.js 20 与 npm | 引擎运行时。 |
| FFmpeg 与 FFprobe | 必须位于 `PATH`；用于探测、混音与编码。 |
| Remotion 浏览器 | 执行 `npx remotion browser ensure`，或设置 `REMOTION_BROWSER_EXECUTABLE` / `CHROME_PATH`。 |
| `MV_WORKSPACE_ROOT` | 必须位于本仓库之外；缺失时引擎失败即拒绝。 |

---

## 快速开始

```bash
npm ci

# 外部工作区，必须位于本仓库之外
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

## 仓库结构

| 路径 | 用途 |
| :--- | :--- |
| `factory/src/` | 引擎：配置/校验、时间线、渲染器、媒体、音频、生成。 |
| `factory/scripts/` | 命令行工具与 seed/verify 套件。 |
| `factory/examples/` | 合成的、自动生成、无第三方素材的测试夹具。 |
| `.agents/skills/` | 五个活跃的生产 Skill。 |
| `docs/` | 配置、渲染、安全与前置生产文档。 |
| `AGENTS.md`、`ARCHITECTURE.md` | 硬约束与系统架构。 |

歌曲、素材、成片、缓存与证据**从不**存放在本仓库。

---

## 安全与边界

| 规则 | 细节 |
| :--- | :--- |
| 仅引擎仓库 | 不提交歌曲、录音、歌词、参考图、场景或成片。 |
| 工作区隔离 | `MV_WORKSPACE_ROOT` 必填且必须位于本仓库之外；校验失败即拒绝。 |
| P0 权限 | `externalGeneration: false`、`localOnly: true`、`allowNetwork: false`。 |
| 不接真实 Provider | 不授权真实 Provider 执行与付费调用；CI 不接触任何凭据。 |
| 受阻塞后端 | `svg`、`html`、`three` 保持 `BLOCKED_CAPABILITY`。 |
| 本地证据 | `reports/` 受 Git 排除，不提交、不发布。 |

---

## 文档

- `AGENTS.md` —— 引擎约束与收尾流程。
- `ARCHITECTURE.md` —— 系统架构。
- `docs/project-config.md` —— 项目配置结构。
- `docs/rendering.md` —— 渲染、音频与验证。
- `docs/preproduction.md` —— 分析、规划、分镜与资产交接。
- `docs/workspace-safety.md` —— 工作区与写入边界安全。
- `docs/official-skills.md` —— Skill 路由。

---

## 许可

请参阅 `LICENSE`。