<p align="center">
  <a href="https://reels.lumtek.net"><img src="docs/img/readme/banner-en.jpg" alt="LumReels: type your content, pick a style, AI codes the scene and renders a 9:16 video" width="100%"></a>
</p>

<p align="center"><b>English</b> · <a href="README.vi.md">Tiếng Việt</a></p>

<p align="center">
  <a href="https://reels.lumtek.net"><img alt="Browse the styles" src="https://img.shields.io/badge/browse_styles-reels.lumtek.net-ff4f6d?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-a46bff?style=for-the-badge"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/node-22%2B-3c873a?style=for-the-badge&logo=node.js&logoColor=white">
  <img alt="MCP ready" src="https://img.shields.io/badge/MCP-ready-111?style=for-the-badge">
</p>

<p align="center">
  <b>LumReels</b> turns a piece of text into a 1080×1920 vertical video in one of 100+ visual styles, with new styles added every week.<br>
  No stock footage and no drag-and-drop templates. The AI reads a written description of the style and <b>codes a brand-new HTML/SVG/WebGL scene</b> for your content. Then it renders an MP4 with music, sound effects and an English or Vietnamese voice-over.
</p>

<p align="center">
  <img src="docs/img/readme/demo.webp" alt="Six videos made with LumReels: black hole, ten materials, risograph poster, nacre desert, PS1 low-poly game, long-exposure light trails" width="100%">
  <br><sub>Black hole · Ten materials · Risograph poster · Nacre desert · PS1 low-poly game · Long-exposure light trails</sub>
</p>

---

## What it does

|  |  |
|---|---|
| 🎬 **100+ styles** | Faceless explainers, ads and mixed-media: cosmic shaders, low-poly 3D, paper cut-outs, 8-bit pixel art, risograph, terminal UIs… Each style is a text file (palette, fonts, layout, beat-by-beat timing), not a video. |
| ✍️ **AI writes the scene** | Claude writes a fresh scene for every piece of content, then checks its own preview frames and fixes what it sees. A **Rewrite script** button fits your text into the style's slots. |
| 🔊 **Sound included** | 6 music styles and ~30 sound effects, all synthesized and synced to the motion. English voices come from Kokoro and Vietnamese voices from VieNeu, both running locally with edge-tts as fallback. Mixed to −14 LUFS. Swap music or voice without re-rendering the picture. |
| 🤖 **Built for AI agents** | MCP server, CLI and REST. Claude, Codex or any agent can create a video, submit a scene, preview, render, schedule, and drop the MP4 into a Google Drive folder. |
| ⏱️ **3 seconds to 10 minutes** | Type `90` or `1:30`. Long videos are split into scenes, and every frame is a pure function of time, so renders are deterministic. |
| 🔤 **Typography that holds up** | 25 font families with full Vietnamese diacritics. Missing glyphs, overflowing text and tiny type are flagged before rendering. |
| ✂️ **Edit your own footage** (beta) | Drop in a talking-head clip you filmed and pick an edit style: LumReels transcribes it (Whisper large-v3, Vietnamese), lets Claude cut the pauses, false starts and retakes, then adds word-timed captions, punch-in zooms, a 9:16 reframe that follows your face, your music ducked under your voice and sound effects, mixed to −14 LUFS. Revise in plain words ("cut the first 3 seconds", "fewer zooms") without re-analysing. One-time setup: `node edit/setup.mjs` (Python 3.10–3.12, ~6 GB with the speech model). UI tab, `node cli.mjs edit`, REST `/api/edits`, MCP `edit_video`. |

## Style library

<p align="center">
  <a href="https://reels.lumtek.net"><img src="docs/img/readme/mau.jpg" alt="Grid of LumReels styles" width="100%"></a>
  <br><sub>Every style has been test-rendered with LumReels itself. Click to watch them with sound on <a href="https://reels.lumtek.net">reels.lumtek.net</a>.</sub>
</p>

## Quick start

You need **Node 22+**, **ffmpeg** and **Google Chrome**.

```bash
git clone https://github.com/lumtekvn/lumreels.git
cd lumreels
npm install      # copies three/gsap and 25 font families
npm start        # opens http://127.0.0.1:4400
```

`npm start` checks GitHub for a newer version first and offers to update (`git pull` + `npm install` when dependencies changed). The UI also shows a banner when an update is available. Skip with `LUMREELS_SKIP_UPDATE=1`, auto-accept with `LUMREELS_AUTO_UPDATE=1`.

Pick a style, type your content, choose length, music and voice, then hit **Create video**. The web UI is in Vietnamese for now; the API, CLI and MCP tools work with content in any language.

<p align="center"><img src="docs/img/ui-luoi-mau.png" alt="LumReels UI: style grid on the left; content, length and audio on the right" width="88%"></p>

**Which AI writes the scenes?** LumReels picks the first one available:

1. `api`: an `ANTHROPIC_API_KEY` in `.env`.
2. `claude`: [Claude Code](https://claude.com/claude-code) installed on the machine.
3. `ollama` (opt-in, never picked by auto): a local model through [Ollama](https://ollama.com), no key needed. Set `--mode ollama` (or pick it in the UI) and `OLLAMA_MODEL` in `.env` (default `qwen2.5:7b`; also `OLLAMA_HOST`, `OLLAMA_NUM_CTX`, `OLLAMA_TIMEOUT_MS`). Text only: no preview-frame review, and a 7B model on CPU takes minutes per scene and writes simpler scenes. `REWRITE_ENGINE=ollama` or `--engine ollama` uses it for "Rewrite script" and voice-over lines too.
4. `agent`: neither, so the job waits for an outside agent to submit the scene over MCP/REST, then renders it.

**Voice-over** is optional. Music and sound effects need nothing extra.

```bash
pip install kokoro soundfile   # English voices, runs locally
pip install vieneu             # Vietnamese voices, runs locally
pip install edge-tts           # online fallback for both
```

## Connect an AI agent

```jsonc
// claude_desktop_config.json, .mcp.json, or any MCP client config
{
  "mcpServers": {
    "lumreels": { "command": "node", "args": ["/path/to/lumreels/mcp/server.mjs"] }
  }
}
```

Tools include `list_templates`, `rewrite_script`, `create_video`, `submit_scene`, `preview_job`, `render_job` and `set_audio`. Try asking your agent: *"Every morning at 7, take the latest news, make a 30-second video in style 009 and put it in my Drive."*

```bash
node cli.mjs make --template 009 --content script.txt --duration 30 --at 2026-12-01T07:00
```

## How it works

```
content + style ──► PROMPT (style guidance + scene-authoring rules)
                     │
                     ▼
          AI writes scene/index.html ──► 16-frame preview + font check ──► AI fixes
                     │
                     ▼
   HyperFrames (headless Chrome) renders 1080×1920 @ 30fps ──► mix music · SFX · voice ──► out.mp4
```

Each scene is an HTML page that declares `VideoScene.define({ duration, render(t) })`. Every frame is a pure function of `t`, so DOM, SVG, Canvas, WebGL shaders and Three.js all render frame-exact.

## Docs

The detailed docs are in Vietnamese for now. Machine translation handles them well, and the code and CLI flags are self-explanatory.

| | |
|---|---|
| [docs/CHI-TIET.md](docs/CHI-TIET.md) | `.env` options, job lifecycle, full CLI/REST/MCP reference, folder layout, audio, **adding a new style** |
| [docs/HUONG-DAN-KET-NOI-AGENT.md](docs/HUONG-DAN-KET-NOI-AGENT.md) | Connecting Claude, ChatGPT/Codex, scheduling, Google Drive export (with screenshots) |
| [engine/AUTHORING.md](engine/AUTHORING.md) | Scene-authoring rules for the AI (or for you) |
| [templates/GUIDANCE-SPEC.md](templates/GUIDANCE-SPEC.md) | The 12-section format for describing a style |

## License

[MIT](LICENSE). Rendering by [HyperFrames](https://www.npmjs.com/package/hyperframes) (Apache-2.0); fonts under OFL; English TTS by [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0). The repo ships no reference videos. Each style is only a written description, and all on-screen text comes from your content. Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<p align="center"><sub>Made by Lumtek · Vietnam</sub></p>
